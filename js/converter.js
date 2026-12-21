/*
 * Image -> map color conversion (adjustments, color matching, dithering)
 * and staircase height calculation. Works in a Web Worker and on the main thread.
 */
(function (root) {
  'use strict';

  // ---- Color space helpers --------------------------------------------------
  function srgbToLinear(c) {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  const LIN = new Float64Array(256);
  for (let i = 0; i < 256; i++) LIN[i] = srgbToLinear(i);

  function linOf(v) {
    if (v <= 0) return 0;
    if (v >= 255) return 1;
    const i = v | 0, f = v - i;
    return LIN[i] * (1 - f) + LIN[Math.min(255, i + 1)] * f;
  }

  function rgbToLab(r, g, b) {
    const R = linOf(r), G = linOf(g), B = linOf(b);
    let x = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
    let y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
    let z = (R * 0.0193339 + G * 0.119192 + B * 0.9503041) / 1.08883;
    const f = function (t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; };
    x = f(x); y = f(y); z = f(z);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }

  function rgbToOklab(r, g, b) {
    const R = linOf(r), G = linOf(g), B = linOf(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }

  function ciede2000(L1, a1, b1, L2, a2, b2) {
    const rad = Math.PI / 180;
    const C1 = Math.sqrt(a1 * a1 + b1 * b1), C2 = Math.sqrt(a2 * a2 + b2 * b2);
    const Cb = (C1 + C2) / 2;
    const Cb7 = Math.pow(Cb, 7);
    const G = 0.5 * (1 - Math.sqrt(Cb7 / (Cb7 + 6103515625)));
    const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
    const C1p = Math.sqrt(a1p * a1p + b1 * b1), C2p = Math.sqrt(a2p * a2p + b2 * b2);
    let h1p = Math.atan2(b1, a1p) / rad; if (h1p < 0) h1p += 360;
    let h2p = Math.atan2(b2, a2p) / rad; if (h2p < 0) h2p += 360;
    const dLp = L2 - L1, dCp = C2p - C1p;
    let dhp = 0;
    if (C1p * C2p !== 0) {
      dhp = h2p - h1p;
      if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360;
    }
    const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * rad) / 2);
    const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
    let hbp = h1p + h2p;
    if (C1p * C2p !== 0) {
      if (Math.abs(h1p - h2p) > 180) hbp += h1p + h2p < 360 ? 360 : -360;
      hbp /= 2;
    }
    const Tt = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad) +
      0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
    const dTheta = 30 * Math.exp(-Math.pow((hbp - 275) / 25, 2));
    const Cbp7 = Math.pow(Cbp, 7);
    const Rc = 2 * Math.sqrt(Cbp7 / (Cbp7 + 6103515625));
    const Sl = 1 + (0.015 * Math.pow(Lbp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbp - 50, 2));
    const Sc = 1 + 0.045 * Cbp, Sh = 1 + 0.015 * Cbp * Tt;
    const Rt = -Math.sin(2 * dTheta * rad) * Rc;
    const l = dLp / Sl, c = dCp / Sc, h = dHp / Sh;
    return Math.sqrt(l * l + c * c + h * h + Rt * c * h);
  }

  // ---- Matcher -----------------------------------------------------------------
  /**
   * palette: [{code, rgb:[r,g,b]}]  (code = colorId * 4 + shade)
   * method: 'rgb' | 'weighted' | 'lab' | 'ciede2000' | 'oklab'
   */
  function createMatcher(palette, method) {
    const n = palette.length;
    const pr = new Float64Array(n), pg = new Float64Array(n), pb = new Float64Array(n);
    const p1 = new Float64Array(n), p2 = new Float64Array(n), p3 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const c = palette[i].rgb;
      pr[i] = c[0]; pg[i] = c[1]; pb[i] = c[2];
      let t = c;
      if (method === 'lab' || method === 'ciede2000') t = rgbToLab(c[0], c[1], c[2]);
      else if (method === 'oklab') t = rgbToOklab(c[0], c[1], c[2]);
      p1[i] = t[0]; p2[i] = t[1]; p3[i] = t[2];
    }
    const cache = new Map();

    function nearest(r, g, b) {
      let best = 0, bestD = Infinity;
      if (method === 'rgb') {
        for (let i = 0; i < n; i++) {
          const dr = r - pr[i], dg = g - pg[i], db = b - pb[i];
          const d = dr * dr + dg * dg + db * db;
          if (d < bestD) { bestD = d; best = i; }
        }
      } else if (method === 'weighted') {
        for (let i = 0; i < n; i++) {
          const rm = (r + pr[i]) / 2;
          const dr = r - pr[i], dg = g - pg[i], db = b - pb[i];
          const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
          if (d < bestD) { bestD = d; best = i; }
        }
      } else {
        const t = method === 'oklab' ? rgbToOklab(r, g, b) : rgbToLab(r, g, b);
        if (method === 'ciede2000') {
          for (let i = 0; i < n; i++) {
            const d = ciede2000(t[0], t[1], t[2], p1[i], p2[i], p3[i]);
            if (d < bestD) { bestD = d; best = i; }
          }
        } else {
          for (let i = 0; i < n; i++) {
            const d1 = t[0] - p1[i], d2 = t[1] - p2[i], d3 = t[2] - p3[i];
            const d = d1 * d1 + d2 * d2 + d3 * d3;
            if (d < bestD) { bestD = d; best = i; }
          }
        }
      }
      return best;
    }

    return function (r, g, b) {
      r = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
      g = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
      b = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
      const key = (r << 16) | (g << 8) | b;
      let idx = cache.get(key);
      if (idx === undefined) {
        idx = nearest(r, g, b);
        cache.set(key, idx);
      }
      return idx;
    };
  }

  // ---- Dithering kernels --------------------------------------------------------
  // [dx, dy, weight] ; divisor
  const KERNELS = {
    'floyd-steinberg': { d: 16, k: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]] },
    'false-floyd-steinberg': { d: 8, k: [[1, 0, 3], [0, 1, 3], [1, 1, 2]] },
    'atkinson': { d: 8, k: [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]] },
    'jarvis-judice-ninke': {
      d: 48,
      k: [[1, 0, 7], [2, 0, 5], [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3],
        [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1]],
    },
    'stucki': {
      d: 42,
      k: [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2],
        [-2, 2, 1], [-1, 2, 2], [0, 2, 4], [1, 2, 2], [2, 2, 1]],
    },
    'burkes': { d: 32, k: [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2]] },
    'sierra': {
      d: 32,
      k: [[1, 0, 5], [2, 0, 3], [-2, 1, 2], [-1, 1, 4], [0, 1, 5], [1, 1, 4], [2, 1, 2],
        [-1, 2, 2], [0, 2, 3], [1, 2, 2]],
    },
    'sierra-two-row': { d: 16, k: [[1, 0, 4], [2, 0, 3], [-2, 1, 1], [-1, 1, 2], [0, 1, 3], [1, 1, 2], [2, 1, 1]] },
    'sierra-lite': { d: 4, k: [[1, 0, 2], [-1, 1, 1], [0, 1, 1]] },
  };

  function bayer(n) {
    let m = [[0]];
    while (m.length < n) {
      const s = m.length, nm = [];
      for (let y = 0; y < s * 2; y++) {
        nm.push([]);
        for (let x = 0; x < s * 2; x++) {
          const base = m[y % s][x % s] * 4;
          const q = (y < s ? 0 : 2) + (x < s ? 0 : 1);
          nm[y].push(base + [0, 2, 3, 1][q]);
        }
      }
      m = nm;
    }
    const size = m.length, total = size * size;
    return { size: size, m: m.map(function (row) { return row.map(function (v) { return (v + 0.5) / total - 0.5; }); }) };
  }
  const BAYER = { 'bayer-2': bayer(2), 'bayer-4': bayer(4), 'bayer-8': bayer(8) };

  // ---- Adjustments -------------------------------------------------------------
  function adjustPixels(data, opts) {
    const bright = (opts.brightness || 0) * 2.55;
    const contrast = opts.contrast || 0;
    const cf = (259 * (contrast * 2.55 + 255)) / (255 * (259 - contrast * 2.55));
    const sat = 1 + (opts.saturation || 0) / 100;
    const gamma = opts.gamma || 1;
    const hue = ((opts.hue || 0) * Math.PI) / 180;
    const doHue = hue !== 0;
    const cosH = Math.cos(hue), sinH = Math.sin(hue);
    // Hue rotation matrix (luminance preserving)
    const hm = [
      0.213 + cosH * 0.787 - sinH * 0.213, 0.715 - cosH * 0.715 - sinH * 0.715, 0.072 - cosH * 0.072 + sinH * 0.928,
      0.213 - cosH * 0.213 + sinH * 0.143, 0.715 + cosH * 0.285 + sinH * 0.14, 0.072 - cosH * 0.072 - sinH * 0.283,
      0.213 - cosH * 0.213 - sinH * 0.787, 0.715 - cosH * 0.715 + sinH * 0.715, 0.072 + cosH * 0.928 + sinH * 0.072,
    ];
    const invGamma = 1 / gamma;
    const identity = !bright && !contrast && sat === 1 && gamma === 1 && !doHue;
    const out = new Float32Array((data.length / 4) * 3);
    for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
      let r = data[i], g = data[i + 1], b = data[i + 2];
      if (!identity) {
        if (doHue) {
          const nr = hm[0] * r + hm[1] * g + hm[2] * b;
          const ng = hm[3] * r + hm[4] * g + hm[5] * b;
          const nb = hm[6] * r + hm[7] * g + hm[8] * b;
          r = nr; g = ng; b = nb;
        }
        if (sat !== 1) {
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
        }
        if (contrast) {
          r = cf * (r - 128) + 128; g = cf * (g - 128) + 128; b = cf * (b - 128) + 128;
        }
        r += bright; g += bright; b += bright;
        if (gamma !== 1) {
          r = 255 * Math.pow(Math.max(0, Math.min(255, r)) / 255, invGamma);
          g = 255 * Math.pow(Math.max(0, Math.min(255, g)) / 255, invGamma);
          b = 255 * Math.pow(Math.max(0, Math.min(255, b)) / 255, invGamma);
        }
      }
      out[j] = r < 0 ? 0 : r > 255 ? 255 : r;
      out[j + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      out[j + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
    return out;
  }

  /**
   * Convert an RGBA image to map color codes.
   * opts: {width, height, palette:[{code,rgb}], method, dither, ditherStrength,
   *        serpentine, transparency:'air'|'background', alphaThreshold,
   *        background:[r,g,b], brightness, contrast, saturation, gamma, hue}
   * Returns {codes: Uint8Array (0 = transparent), preview: Uint8ClampedArray RGBA}
   */
  function convert(rgba, opts, onProgress) {
    const w = opts.width, h = opts.height;
    const pal = opts.palette;
    if (!pal.length) throw new Error('No colors enabled in the palette.');
    const px = adjustPixels(rgba, opts);
    const alphaThreshold = opts.alphaThreshold == null ? 128 : opts.alphaThreshold;
    const transparentAir = opts.transparency === 'air';
    const bg = opts.background || [255, 255, 255];
    const transparent = new Uint8Array(w * h);

    // Alpha handling: blend with background or mark transparent.
    for (let i = 0; i < w * h; i++) {
      const a = rgba[i * 4 + 3];
      if (transparentAir && a < alphaThreshold) {
        transparent[i] = 1;
      } else if (a < 255 && !transparentAir) {
        const f = a / 255;
        px[i * 3] = px[i * 3] * f + bg[0] * (1 - f);
        px[i * 3 + 1] = px[i * 3 + 1] * f + bg[1] * (1 - f);
        px[i * 3 + 2] = px[i * 3 + 2] * f + bg[2] * (1 - f);
      }
    }

    const match = createMatcher(pal, opts.method || 'lab');
    const codes = new Uint8Array(w * h);
    const preview = new Uint8ClampedArray(w * h * 4);
    const dither = opts.dither || 'none';
    const strength = opts.ditherStrength == null ? 1 : opts.ditherStrength;
    const kernel = KERNELS[dither];
    const ordered = BAYER[dither];
    const orderedSpread = 64 * strength;
    const serp = !!opts.serpentine;
    const progressEvery = Math.max(1, Math.floor(h / 50));

    function put(i, idx) {
      const p = pal[idx];
      codes[i] = p.code;
      preview[i * 4] = p.rgb[0];
      preview[i * 4 + 1] = p.rgb[1];
      preview[i * 4 + 2] = p.rgb[2];
      preview[i * 4 + 3] = 255;
    }

    for (let y = 0; y < h; y++) {
      const rev = serp && kernel && (y & 1);
      for (let xi = 0; xi < w; xi++) {
        const x = rev ? w - 1 - xi : xi;
        const i = y * w + x;
        if (transparent[i]) { codes[i] = 0; continue; }
        let r = px[i * 3], g = px[i * 3 + 1], b = px[i * 3 + 2];
        if (ordered) {
          const t = ordered.m[y % ordered.size][x % ordered.size] * orderedSpread;
          r += t; g += t; b += t;
        } else if (dither === 'noise') {
          const t = (Math.random() - 0.5) * orderedSpread;
          r += t; g += t; b += t;
        }
        const idx = match(r, g, b);
        put(i, idx);
        if (kernel) {
          const c = pal[idx].rgb;
          const er = (r - c[0]) * strength, eg = (g - c[1]) * strength, eb = (b - c[2]) * strength;
          const k = kernel.k, d = kernel.d;
          for (let q = 0; q < k.length; q++) {
            const nx = x + (rev ? -k[q][0] : k[q][0]), ny = y + k[q][1];
            if (nx < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (transparent[ni]) continue;
            const f = k[q][2] / d;
            px[ni * 3] += er * f;
            px[ni * 3 + 1] += eg * f;
            px[ni * 3 + 2] += eb * f;
          }
        }
      }
      if (onProgress && y % progressEvery === 0) onProgress(y / h);
    }
    return { codes: codes, preview: preview };
  }

  // ---- Staircase heights ----------------------------------------------------------
  /**
   * Compute the Y level of every block. Returns Int32Array of size w * (h + 1)
   * where row 0 is the "noobline" (the row north of the image) and row r + 1
   * is image row r. Transparent pixels (code 0) get height -1 and break the
   * column (the next pixel compares to nothing, so it is treated as a new start).
   * method: 'flat' | 'classic' | 'valley'
   */
  function computeHeights(codes, w, h, method) {
    const H = new Int32Array(w * (h + 1));
    if (method === 'flat') {
      for (let i = 0; i < H.length; i++) H[i] = 0;
      for (let i = 0; i < codes.length; i++) if (!codes[i]) H[i + w] = -1;
      return H;
    }
    const col = new Int32Array(h + 1);
    const rel = new Int8Array(h + 1); // relation of row z to row z-1: -1 lower, 0 same, 1 higher
    for (let x = 0; x < w; x++) {
      // Split the column into segments separated by transparent pixels.
      let z = 0;
      while (z <= h) {
        // A segment starts at the noobline (row 0) or at a transparent pixel,
        // which acts as an invisible reference for the pixels south of it.
        const start = z;
        let end = start + 1;
        while (end <= h && codes[(end - 1) * w + x]) end++;
        for (let r = start + 1; r < end; r++) {
          const shade = codes[(r - 1) * w + x] & 3;
          rel[r] = shade === 0 ? -1 : shade === 2 ? 1 : 0;
        }
        const len = end - start;
        if (method === 'classic') {
          col[start] = 0;
          for (let r = start + 1; r < end; r++) col[r] = col[r - 1] + rel[r];
        } else {
          // Valley: least heights satisfying the relations (fixed point iteration).
          for (let r = start; r < end; r++) col[r] = 0;
          let changed = true, guard = 0;
          while (changed && guard++ < len * 8 + 100) {
            changed = false;
            for (let r = start + 1; r < end; r++) {
              const a = col[r - 1], c = col[r];
              if (rel[r] === 1 && c <= a) { col[r] = a + 1; changed = true; }
              else if (rel[r] === 0 && c !== a) { const m = Math.max(a, c); col[r] = m; col[r - 1] = m; changed = true; }
              else if (rel[r] === -1 && a <= c) { col[r - 1] = c + 1; changed = true; }
            }
            for (let r = end - 1; r > start; r--) {
              const a = col[r - 1], c = col[r];
              if (rel[r] === 1 && c <= a) { col[r] = a + 1; changed = true; }
              else if (rel[r] === 0 && c !== a) { const m = Math.max(a, c); col[r] = m; col[r - 1] = m; changed = true; }
              else if (rel[r] === -1 && a <= c) { col[r - 1] = c + 1; changed = true; }
            }
          }
        }
        const first = start === 0 ? 0 : start + 1;
        let min = Infinity;
        for (let r = first; r < end; r++) if (col[r] < min) min = col[r];
        for (let r = first; r < end; r++) H[r * w + x] = col[r] - min;
        if (start > 0) H[start * w + x] = -1;
        z = end;
      }
    }
    return H;
  }

  root.MapArtConverter = {
    convert: convert,
    computeHeights: computeHeights,
    KERNELS: KERNELS,
    rgbToLab: rgbToLab,
  };
})(typeof self !== 'undefined' ? self : this);
