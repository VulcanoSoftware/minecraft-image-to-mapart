/* MapArt Studio – UI */
(function () {
  'use strict';

  const P = window.MapArtPalette;
  const C = window.MapArtConverter;
  const X = window.MapArtExport;
  const NBT = window.NBT;
  const $ = function (id) { return document.getElementById(id); };
  const STORAGE_KEY = 'mapart-studio-settings-v1';

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const DEFAULTS = {
    mode: 'simple',
    mapsX: 1, mapsY: 1,
    fitMode: 'cover', cropX: 50, cropY: 50, resample: 'high',
    customSize: false, pxW: 128, pxH: 128,
    template: 'full', version: P.VERSIONS[0].id,
    buildStyle: 'flat', stairMethod: 'valley',
    dither: 'floyd-steinberg', ditherStrength: 100, serpentine: true, colorMethod: 'lab',
    brightness: 0, contrast: 0, saturation: 0, gamma: 1, hue: 0,
    transparency: 'background', bgColor: '#ffffff', alphaThreshold: 128,
    support: 'needed', supportBlock: 'minecraft:cobblestone', nooblineBlock: 'minecraft:cobblestone',
    artName: 'mapart', splitMaps: false, mapIdStart: 0, author: '',
    showGrid: true, posX: 0, posZ: 0, posY: 64, posY2: 64,
    placeMode: 'point', c1x: -64, c1z: -64, c2x: 63, c2z: 63,
    customPalette: null,
    panelHeight: 270,
  };

  let S = Object.assign({}, DEFAULTS);
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved) S = Object.assign(S, saved);
  } catch (e) { /* ignore */ }
  if (!P.VERSIONS.some(function (v) { return v.id === S.version; })) S.version = DEFAULTS.version;

  // palette[colorId] = { enabled: bool, block: state | null }
  let palette = {};
  let image = null, imageName = '';
  let result = null; // { codes, preview, w, h, rgba, style }
  let zoom = 1, view = 'map', comparePos = 0.5;
  let jobId = 0;
  let worker = null;

  const BLOCK_INFO = {}; // state -> block entry
  const BLOCK_COLOR = {}; // state -> color id
  P.COLORS.forEach(function (c) {
    c.blocks.forEach(function (bl) { BLOCK_INFO[bl.id] = bl; BLOCK_COLOR[bl.id] = c.id; });
  });
  const SUPPORT_NAMES = {};
  P.SUPPORT_BLOCKS.forEach(function (s) { SUPPORT_NAMES[s.id] = s.name; });

  function save() {
    const out = Object.assign({}, S);
    if (S.template === 'custom') out.customPalette = palette;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(out)); } catch (e) { /* ignore */ }
  }

  function version() {
    return P.VERSIONS.find(function (v) { return v.id === S.version; }) || P.VERSIONS[0];
  }

  function blockName(state) {
    if (BLOCK_INFO[state]) return BLOCK_INFO[state].name;
    if (SUPPORT_NAMES[state]) return SUPPORT_NAMES[state];
    return state.replace('minecraft:', '').replace(/\[.*\]/, '').replace(/_/g, ' ')
      .replace(/\b\w/g, function (m) { return m.toUpperCase(); });
  }

  // ---------------------------------------------------------------------------
  // Palette / templates
  // ---------------------------------------------------------------------------
  function colorAvailable(c) {
    return !c.unsupported && (!c.v || c.v <= version().minor);
  }
  function availableBlocks(c) {
    const minor = version().minor;
    return c.blocks.filter(function (bl) { return !bl.v || bl.v <= minor; });
  }

  function templatePalette(id) {
    const t = P.TEMPLATES.find(function (x) { return x.id === id; }) || P.TEMPLATES[0];
    const out = {};
    P.COLORS.forEach(function (c) {
      const blocks = colorAvailable(c) ? availableBlocks(c) : [];
      let pick = null;
      if (!t.colors || t.colors.indexOf(c.id) >= 0) {
        pick = blocks.find(t.pick) || null;
        if (!pick && t.fallback) pick = blocks[0] || null;
      }
      out[c.id] = { enabled: !!pick, block: pick ? pick.id : (blocks[0] ? blocks[0].id : null) };
    });
    return out;
  }

  function applyTemplate(id) {
    S.template = id;
    if (id === 'custom') {
      palette = S.customPalette && typeof S.customPalette === 'object' ? S.customPalette : templatePalette('full');
      validatePalette();
    } else {
      palette = templatePalette(id);
    }
  }

  function validatePalette() {
    P.COLORS.forEach(function (c) {
      const blocks = colorAvailable(c) ? availableBlocks(c) : [];
      let p = palette[c.id];
      if (!p) p = palette[c.id] = { enabled: false, block: null };
      if (!blocks.some(function (bl) { return bl.id === p.block; })) p.block = blocks[0] ? blocks[0].id : null;
      if (!p.block) p.enabled = false;
    });
  }

  function enabledColors() {
    return P.COLORS.filter(function (c) { return palette[c.id] && palette[c.id].enabled && palette[c.id].block; });
  }

  function shadesForStyle(style) {
    return style === 'flat' ? [1] : style === 'staircase' ? [0, 1, 2] : [0, 1, 2, 3];
  }

  function paletteEntries() {
    const shades = shadesForStyle(S.buildStyle);
    const out = [];
    enabledColors().forEach(function (c) {
      shades.forEach(function (s) { out.push({ code: c.id * 4 + s, rgb: c.shades[s] }); });
    });
    return out;
  }

  function colorBlocks() {
    const m = {};
    enabledColors().forEach(function (c) { m[c.id] = palette[c.id].block; });
    return m;
  }

  // ---------------------------------------------------------------------------
  // UI setup
  // ---------------------------------------------------------------------------
  function fillSelect(sel, items) {
    sel.innerHTML = '';
    items.forEach(function (it) {
      const o = document.createElement('option');
      o.value = it.value; o.textContent = it.label;
      sel.appendChild(o);
    });
  }

  function populate() {
    fillSelect($('template'), P.TEMPLATES.map(function (t) { return { value: t.id, label: t.name }; })
      .concat([{ value: 'custom', label: 'Custom' }]));
    fillSelect($('version'), P.VERSIONS.map(function (v) { return { value: v.id, label: v.label }; }));
    refreshSupportSelects();
  }

  function refreshSupportSelects() {
    const minor = version().minor;
    const items = P.SUPPORT_BLOCKS.filter(function (s) { return !s.v || s.v <= minor; })
      .map(function (s) { return { value: s.id, label: s.name }; });
    fillSelect($('supportBlock'), items);
    fillSelect($('nooblineBlock'), items);
    if (!items.some(function (i) { return i.value === S.supportBlock; })) S.supportBlock = items[0].value;
    if (!items.some(function (i) { return i.value === S.nooblineBlock; })) S.nooblineBlock = items[0].value;
    $('supportBlock').value = S.supportBlock;
    $('nooblineBlock').value = S.nooblineBlock;
  }

  // Inputs bound to settings. kind: 'convert' re-runs conversion, 'build' refreshes stats only.
  const BINDINGS = [
    ['mapsX', 'int', 'convert'], ['mapsY', 'int', 'convert'],
    ['fitMode', 'str', 'convert'], ['cropX', 'int', 'convert'], ['cropY', 'int', 'convert'],
    ['resample', 'str', 'convert'], ['customSize', 'bool', 'convert'],
    ['pxW', 'int', 'convert'], ['pxH', 'int', 'convert'],
    ['stairMethod', 'str', 'build'],
    ['dither', 'str', 'convert'], ['ditherStrength', 'int', 'convert'], ['serpentine', 'bool', 'convert'],
    ['colorMethod', 'str', 'convert'],
    ['brightness', 'int', 'convert'], ['contrast', 'int', 'convert'], ['saturation', 'int', 'convert'],
    ['gamma', 'float', 'convert'], ['hue', 'int', 'convert'],
    ['transparency', 'str', 'convert'], ['bgColor', 'str', 'convert'], ['alphaThreshold', 'int', 'convert'],
    ['support', 'str', 'build'], ['supportBlock', 'str', 'build'], ['nooblineBlock', 'str', 'build'],
    ['artName', 'str', 'none'], ['splitMaps', 'bool', 'build'], ['mapIdStart', 'int', 'none'], ['author', 'str', 'none'],
    ['showGrid', 'bool', 'view'],
    ['posX', 'int', 'placement'], ['posZ', 'int', 'placement'], ['posY', 'int', 'placement'], ['posY2', 'int', 'placement'],
    ['c1x', 'int', 'placement'], ['c1z', 'int', 'placement'], ['c2x', 'int', 'placement'], ['c2z', 'int', 'placement'],
  ];

  function readInput(el, type) {
    if (type === 'bool') return el.checked;
    if (type === 'int') { const v = parseInt(el.value, 10); return isNaN(v) ? 0 : v; }
    if (type === 'float') { const v = parseFloat(el.value); return isNaN(v) ? 0 : v; }
    return el.value;
  }

  function writeInputs() {
    BINDINGS.forEach(function (b) {
      const el = $(b[0]);
      if (!el) return;
      if (b[1] === 'bool') el.checked = !!S[b[0]]; else el.value = S[b[0]];
    });
    $('template').value = S.template;
    $('version').value = S.version;
    document.querySelectorAll('input[name=buildStyle]').forEach(function (r) { r.checked = r.value === S.buildStyle; });
    updateOutputs();
  }

  function updateOutputs() {
    $('ditherStrengthOut').textContent = S.ditherStrength + '%';
    document.querySelectorAll('output[data-for]').forEach(function (o) {
      const k = o.getAttribute('data-for');
      let v = S[k];
      if (k === 'gamma') v = Number(v).toFixed(2);
      if (k === 'hue') v = v + '°';
      if ((k === 'brightness' || k === 'contrast' || k === 'saturation') && v > 0) v = '+' + v;
      o.textContent = v;
    });
  }

  function clampSettings() {
    S.mapsX = Math.max(1, Math.min(20, S.mapsX || 1));
    S.mapsY = Math.max(1, Math.min(20, S.mapsY || 1));
    S.pxW = Math.max(1, Math.min(2560, S.pxW || 128));
    S.pxH = Math.max(1, Math.min(2560, S.pxH || 128));
    S.mapIdStart = Math.max(0, S.mapIdStart || 0);
  }

  function targetSize() {
    if (S.customSize) return { w: S.pxW, h: S.pxH };
    return { w: S.mapsX * 128, h: S.mapsY * 128 };
  }

  function mapGrid(w, h) {
    return { cols: Math.ceil(w / 128), rows: Math.ceil(h / 128) };
  }

  function updateUIState() {
    document.body.classList.toggle('simple', S.mode === 'simple');
    $('modeSimple').classList.toggle('active', S.mode === 'simple');
    $('modeAdvanced').classList.toggle('active', S.mode !== 'simple');
    $('modeSimple').setAttribute('aria-checked', S.mode === 'simple');
    $('modeAdvanced').setAttribute('aria-checked', S.mode !== 'simple');
    $('exportStep').textContent = S.mode === 'simple' ? '6' : '9';
    $('customSizeRow').classList.toggle('hidden', !S.customSize);
    $('mapsX').disabled = $('mapsY').disabled = S.customSize;
    $('cropPosRow').classList.toggle('hidden', S.fitMode !== 'cover');
    $('staircaseOpts').classList.toggle('hidden', S.buildStyle !== 'staircase');
    $('bgColorField').classList.toggle('hidden', S.transparency !== 'background');
    $('alphaField').classList.toggle('hidden', S.transparency !== 'air');

    const sz = targetSize();
    const g = mapGrid(sz.w, sz.h);
    const n = g.cols * g.rows;
    $('sizeHint').textContent = sz.w + ' × ' + sz.h + ' pixels · ' + n + ' map' + (n > 1 ? 's' : '') +
      (S.customSize && (sz.w % 128 || sz.h % 128) ? ' (partially filled)' : '');

    const t = P.TEMPLATES.find(function (x) { return x.id === S.template; });
    $('templateDesc').textContent = t ? t.desc : 'Your own selection of colors and blocks.';
    const ec = enabledColors().length;
    const shades = shadesForStyle(S.buildStyle).length;
    $('paletteHint').textContent = ec + ' block colors × ' + shades + ' shade' + (shades > 1 ? 's' : '') +
      ' = ' + ec * shades + ' map colors available.';
    $('paletteHint').className = 'hint' + (ec === 0 ? ' error' : '');

    const mapOnly = result && result.imported ? false : S.buildStyle === 'mapfile';
    document.querySelectorAll('[data-export]').forEach(function (btn) {
      const f = btn.getAttribute('data-export');
      const structural = f === 'litematic' || f === 'schem' || f === 'nbt' || f === 'csv';
      btn.disabled = !result || (mapOnly && structural);
    });
    let hint = '';
    if (mapOnly) hint = 'Map file only mode uses an unobtainable shade, so it can\'t be built. Export map_#.dat files instead.';
    else if (S.splitMaps && n > 1) hint = 'Each map gets its own file with its own noobline. Build each one in its own map area.';
    $('exportHint').textContent = hint;
  }

  // ---------------------------------------------------------------------------
  // Image loading
  // ---------------------------------------------------------------------------
  const SCHEM_EXT = /\.(litematic|schem|schematic|nbt)$/i;

  function loadFile(file) {
    if (file && SCHEM_EXT.test(file.name)) { importSchematic(file); return; }
    if (!file || !/^image\//.test(file.type)) { toast('Please choose an image, or a .litematic, .schem or .nbt file.', true); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = function () {
      setImage(img, file.name.replace(/\.[^.]+$/, ''));
    };
    img.onerror = function () { toast('This image could not be loaded.', true); URL.revokeObjectURL(url); };
    img.src = url;
  }

  async function importSchematic(file) {
    setBusy(true, 'Reading ' + file.name + '…', 0);
    $('emptyState').classList.add('hidden');
    await tick();
    let imp;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      imp = await window.MapArtImport.importFile(bytes, file.name);
    } catch (err) {
      console.error(err);
      setBusy(false);
      if (!result) $('emptyState').classList.remove('hidden');
      toast('Could not import ' + file.name + ': ' + err.message, true);
      return;
    }
    setBusy(false);
    image = null;
    clearTimeout(convertTimer);
    jobId++; // ignore a conversion that is still running
    const name = file.name.replace(/\.[^.]+$/, '');
    imageName = name;
    const slug = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
    if (slug) { S.artName = slug; $('artName').value = slug; }

    // Preview pixels from the reconstructed map colors.
    const preview = new Uint8ClampedArray(imp.w * imp.h * 4);
    for (let i = 0; i < imp.codes.length; i++) {
      const code = imp.codes[i];
      if (!code) continue;
      const rgb = P.COLOR_BY_ID[code >> 2].shades[code & 3];
      preview[i * 4] = rgb[0]; preview[i * 4 + 1] = rgb[1]; preview[i * 4 + 2] = rgb[2]; preview[i * 4 + 3] = 255;
    }
    result = {
      codes: imp.codes, preview: preview, w: imp.w, h: imp.h, source: null,
      style: imp.style, blocks: imp.blocks, imported: imp,
    };
    view = 'map';
    zoom = 0;
    const pc = $('previewCanvas');
    pc.width = imp.w; pc.height = imp.h;
    pc.getContext('2d').putImageData(new ImageData(preview, imp.w, imp.h), 0, 0);
    $('stage').classList.remove('hidden');
    zoomFit();

    // Dropzone + info box.
    const dz = $('dropzone');
    dz.classList.add('has-image');
    $('dzInner').innerHTML = '';
    const badge = document.createElement('div');
    badge.className = 'dz-schem';
    badge.textContent = (file.name.split('.').pop() || '').toUpperCase().slice(0, 9);
    const txt = document.createElement('div');
    txt.innerHTML = '<strong></strong><br><span></span>';
    txt.querySelector('strong').textContent = file.name;
    txt.querySelector('span').textContent = imp.size.join(' × ') + ' blocks · click to replace';
    $('dzInner').appendChild(badge);
    $('dzInner').appendChild(txt);

    const unknownNames = Object.keys(imp.unknown);
    let unknownCount = 0;
    unknownNames.forEach(function (k) { unknownCount += imp.unknown[k]; });
    const info = $('fileInfo');
    info.classList.remove('hidden');
    info.classList.add('import-info');
    info.innerHTML = '<b>Imported ' + escapeHtml(imp.format) + '</b><br>' +
      'Map art: ' + imp.w + ' × ' + imp.h + ' px · ' + (imp.style === 'staircase' ? '3D staircase' : 'flat') +
      (imp.noobline ? ' · noobline detected' : '') +
      (imp.name && imp.name !== name ? '<br>Name: ' + escapeHtml(imp.name) : '') +
      (imp.author ? '<br>Author: ' + escapeHtml(imp.author) : '') +
      (unknownCount ? '<br><span class="warn">' + unknownCount + ' pixel' + (unknownCount > 1 ? 's' : '') + ' use blocks without a known map color (' +
        escapeHtml(unknownNames.slice(0, 4).map(function (n) { return n.replace('minecraft:', ''); }).join(', ')) +
        (unknownNames.length > 4 ? ', …' : '') + ') and are shown as empty.</span>' : '') +
      '<br><span class="muted">Settings that change the image do not apply to an imported schematic. You can still export it to another format.</span>';

    refreshBuildInfo();
    updateUIState();
    applyView();
    toast('Imported ' + file.name + (unknownCount ? ' – some blocks have no known map color.' : '.'));
  }

  function setImage(img, name) {
    $('fileInfo').classList.add('hidden');
    $('fileInfo').classList.remove('import-info');
    image = img;
    imageName = name || 'image';
    const slug = imageName.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
    if (slug) { S.artName = slug; $('artName').value = slug; }
    const dz = $('dropzone');
    dz.classList.add('has-image');
    $('dzInner').innerHTML = '';
    const thumb = document.createElement('img');
    thumb.className = 'dz-thumb';
    thumb.src = img.src;
    thumb.alt = '';
    const txt = document.createElement('div');
    txt.innerHTML = '<strong></strong><br><span></span>';
    txt.querySelector('strong').textContent = imageName;
    txt.querySelector('span').textContent = (img.naturalWidth || img.width) + ' × ' + (img.naturalHeight || img.height) + ' px · click to replace';
    $('dzInner').appendChild(thumb);
    $('dzInner').appendChild(txt);
    $('emptyState').classList.add('hidden');
    $('stage').classList.remove('hidden');
    zoom = 0; // fit on first render
    convert();
  }

  function demoImage() {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 512;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, 340);
    sky.addColorStop(0, '#1b2a6b'); sky.addColorStop(0.5, '#d9547a'); sky.addColorStop(1, '#ffc46b');
    g.fillStyle = sky; g.fillRect(0, 0, 512, 512);
    const sun = g.createRadialGradient(256, 300, 10, 256, 300, 120);
    sun.addColorStop(0, '#fff7c2'); sun.addColorStop(0.4, '#ffd24a'); sun.addColorStop(1, 'rgba(255,180,60,0)');
    g.fillStyle = sun; g.beginPath(); g.arc(256, 300, 120, 0, Math.PI * 2); g.fill();
    function hill(y, amp, freq, color, phase) {
      g.fillStyle = color; g.beginPath(); g.moveTo(0, 512);
      for (let x = 0; x <= 512; x += 4) g.lineTo(x, y + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2.7) * amp * 0.3);
      g.lineTo(512, 512); g.fill();
    }
    hill(330, 18, 0.012, '#5b3b7a', 1);
    hill(370, 22, 0.018, '#2f6b3a', 2);
    hill(420, 16, 0.025, '#1f4a27', 0.3);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    for (let i = 0; i < 40; i++) { g.fillRect((i * 97) % 512, (i * 53) % 150, 2, 2); }
    const img = new Image();
    img.onload = function () { setImage(img, 'demo_sunset'); };
    img.src = c.toDataURL('image/png');
  }

  // ---------------------------------------------------------------------------
  // Conversion
  // ---------------------------------------------------------------------------
  function drawSource(w, h) {
    const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
    let sx = 0, sy = 0, sw = iw, sh = ih, dx = 0, dy = 0, dw = w, dh = h;
    if (S.fitMode === 'cover') {
      const scale = Math.max(w / iw, h / ih);
      sw = w / scale; sh = h / scale;
      sx = (iw - sw) * (S.cropX / 100); sy = (ih - sh) * (S.cropY / 100);
    } else if (S.fitMode === 'contain') {
      const scale = Math.min(w / iw, h / ih);
      dw = iw * scale; dh = ih * scale;
      dx = (w - dw) / 2; dy = (h - dh) / 2;
    }
    let src = image;
    // Progressive halving for better downscaling quality.
    if (S.resample === 'high') {
      let cw = sw, ch = sh, cx = sx, cy = sy;
      while (cw / 2 >= dw && ch / 2 >= dh && cw > 2 && ch > 2) {
        const t = document.createElement('canvas');
        t.width = Math.max(1, Math.round(cw / 2)); t.height = Math.max(1, Math.round(ch / 2));
        const tc = t.getContext('2d');
        tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high';
        tc.drawImage(src, cx, cy, cw, ch, 0, 0, t.width, t.height);
        src = t; cx = 0; cy = 0; cw = t.width; ch = t.height;
      }
      sx = cx; sy = cy; sw = cw; sh = ch;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = S.resample !== 'pixel';
    if (S.resample !== 'pixel') ctx.imageSmoothingQuality = S.resample === 'high' ? 'high' : 'low';
    ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
    return ctx.getImageData(0, 0, w, h);
  }

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    const n = m ? parseInt(m[1], 16) : 0xffffff;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function getWorker() {
    if (worker !== null) return worker;
    try {
      worker = new Worker('js/worker.js');
      worker.onerror = function (e) {
        e.preventDefault();
        worker = false; // fall back to main thread
        if (pending) runOnMainThread(pending);
      };
    } catch (e) {
      worker = false;
    }
    return worker;
  }

  let pending = null;
  let convertTimer = null;

  function scheduleConvert() {
    clearTimeout(convertTimer);
    convertTimer = setTimeout(convert, 220);
  }

  function convert() {
    clearTimeout(convertTimer);
    updateUIState();
    if (!image) return;
    const entries = paletteEntries();
    if (!entries.length) { toast('Enable at least one color in the palette.', true); return; }
    const sz = targetSize();
    const imgData = drawSource(sz.w, sz.h);
    const id = ++jobId;
    const opts = {
      width: sz.w, height: sz.h, palette: entries,
      method: S.colorMethod, dither: S.dither, ditherStrength: S.ditherStrength / 100,
      serpentine: S.serpentine, transparency: S.transparency, alphaThreshold: S.alphaThreshold,
      background: hexToRgb(S.bgColor),
      brightness: S.brightness, contrast: S.contrast, saturation: S.saturation, gamma: S.gamma, hue: S.hue,
    };
    const job = { id: id, rgba: imgData.data, opts: opts, sourceImage: imgData, style: S.buildStyle };
    pending = job;
    setBusy(true, 'Converting…', 0);
    const w = getWorker();
    if (w) {
      w.onmessage = function (e) {
        const m = e.data;
        if (m.id !== jobId) return;
        if (m.type === 'progress') setBusy(true, 'Converting…', m.progress);
        else if (m.type === 'done') { pending = null; onConverted(job, m.codes, m.preview); }
        else if (m.type === 'error') { pending = null; setBusy(false); toast(m.message, true); }
      };
      const copy = new Uint8ClampedArray(imgData.data);
      w.postMessage({ type: 'convert', id: id, rgba: copy, opts: opts }, [copy.buffer]);
    } else {
      runOnMainThread(job);
    }
  }

  function runOnMainThread(job) {
    setTimeout(function () {
      if (job.id !== jobId) return;
      try {
        const r = C.convert(job.rgba, job.opts);
        pending = null;
        onConverted(job, r.codes, r.preview);
      } catch (err) {
        pending = null; setBusy(false); toast(err.message, true);
      }
    }, 10);
  }

  function onConverted(job, codes, preview) {
    setBusy(false);
    if (result && (result.w !== job.opts.width || result.h !== job.opts.height)) zoom = 0;
    result = {
      codes: codes, preview: preview, w: job.opts.width, h: job.opts.height,
      source: job.sourceImage, style: job.style, blocks: colorBlocks(),
    };
    const pc = $('previewCanvas');
    pc.width = result.w; pc.height = result.h;
    pc.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(preview), result.w, result.h), 0, 0);
    const oc = $('originalCanvas');
    oc.width = result.w; oc.height = result.h;
    oc.getContext('2d').putImageData(job.sourceImage, 0, 0);
    if (!zoom) zoomFit(); else applyZoom();
    refreshBuildInfo();
    updateUIState();
  }

  // ---------------------------------------------------------------------------
  // Stats, materials, colors
  // ---------------------------------------------------------------------------
  function regions() {
    // Returns list of {x, y, w, h, col, row} – the whole image or one per map.
    const w = result.w, h = result.h;
    const g = mapGrid(w, h);
    if (!S.splitMaps || g.cols * g.rows === 1) return [{ x: 0, y: 0, w: w, h: h, col: 0, row: 0 }];
    const out = [];
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        out.push({ x: c * 128, y: r * 128, w: Math.min(128, w - c * 128), h: Math.min(128, h - r * 128), col: c, row: r });
      }
    }
    return out;
  }

  function heightMethod() {
    return result.style === 'flat' ? 'flat' : S.stairMethod;
  }

  function computeMaterials() {
    if (result.imported) return { list: result.imported.materials, height: result.imported.height };
    const blocks = result.blocks;
    const counts = {}; // key state|kind
    const add = function (state, kind, n) {
      const k = state + '|' + kind;
      counts[k] = (counts[k] || 0) + n;
    };
    let maxHeight = 0, anySupport = false;
    const needs = function (state) {
      if (S.support === 'all') return true;
      if (S.support === 'none') return false;
      const i = BLOCK_INFO[state];
      return !!(i && (i.g || i.s));
    };
    regions().forEach(function (reg) {
      const codes = reg.w === result.w && reg.h === result.h ? result.codes : X.crop(result.codes, result.w, reg.x, reg.y, reg.w, reg.h);
      const H = C.computeHeights(codes, reg.w, reg.h, heightMethod());
      for (let i = 0; i < H.length; i++) if (H[i] > maxHeight) maxHeight = H[i];
      let nooblines = 0;
      for (let x = 0; x < reg.w; x++) if (codes[x]) nooblines++;
      for (let i = 0; i < codes.length; i++) {
        const code = codes[i];
        if (!code) continue;
        const st = blocks[code >> 2];
        if (!st) continue;
        add(st, 'art', 1);
        if (needs(st) && H[i + reg.w] >= 0) {
          add(S.supportBlock, 'support', 1);
          anySupport = true;
        }
      }
      add(S.nooblineBlock, 'noobline', nooblines);
      if (S.support === 'all') add(S.supportBlock, 'support', nooblines);
    });
    const list = Object.keys(counts).map(function (k) {
      const p = k.split('|');
      return { state: p[0], kind: p[1], count: counts[k] };
    }).filter(function (m) { return m.count > 0; });
    list.sort(function (a, b) {
      const order = { art: 0, noobline: 1, support: 2 };
      return order[a.kind] - order[b.kind] || b.count - a.count;
    });
    return { list: list, height: maxHeight + 1 + (anySupport ? 1 : 0) };
  }

  function stackText(n) {
    const st = Math.floor(n / 64), rem = n % 64;
    if (!st) return rem + '';
    return st + ' × 64' + (rem ? ' + ' + rem : '');
  }

  let lastMaterials = null;

  function refreshBuildInfo() {
    if (!result) return;
    const mapOnly = result.style === 'mapfile';
    const used = {};
    let total = 0;
    for (let i = 0; i < result.codes.length; i++) {
      const c = result.codes[i];
      if (!c) continue;
      used[c] = (used[c] || 0) + 1;
      total++;
    }
    const usedCodes = Object.keys(used).map(Number).sort(function (a, b) { return used[b] - used[a]; });
    const baseColors = {};
    usedCodes.forEach(function (c) { baseColors[c >> 2] = (baseColors[c >> 2] || 0) + used[c]; });

    const g = mapGrid(result.w, result.h);
    const stats = [];
    stats.push('<span><b>' + result.w + ' × ' + result.h + '</b> px</span>');
    stats.push('<span><b>' + g.cols * g.rows + '</b> map' + (g.cols * g.rows > 1 ? 's' : '') + ' (' + g.cols + ' × ' + g.rows + ')</span>');
    stats.push('<span><b>' + usedCodes.length + '</b> map colors · <b>' + Object.keys(baseColors).length + '</b> block types</span>');

    if (!mapOnly) {
      const mats = computeMaterials();
      lastMaterials = mats;
      let blocksTotal = 0;
      mats.list.forEach(function (m) { blocksTotal += m.count; });
      stats.push('<span><b>' + blocksTotal.toLocaleString('en-US') + '</b> blocks</span>');
      const limit = version().minor >= 18 ? 384 : 256;
      const warn = mats.height > limit;
      stats.push('<span class="' + (warn ? 'warn' : '') + '">Height <b>' + mats.height + '</b> block' + (mats.height > 1 ? 's' : '') +
        (warn ? ' – exceeds the ' + limit + ' block build limit! Try “Valley”, “One file per map” or fewer colors.' : '') + '</span>');
      renderMaterials(mats.list);
    } else {
      lastMaterials = null;
      $('tab-materials').innerHTML = '<p class="muted">Map file only mode does not need any blocks. Export the map_#.dat files and copy them to your world\'s data folder.</p>';
    }
    $('stats').innerHTML = stats.join('');
    renderColorsUsed(usedCodes, used, total);
    renderPlacement();
  }

  function swatchColor(state) {
    const cid = BLOCK_COLOR[state] || (window.MapArtImport ? window.MapArtImport.colorOf(state) : 0);
    if (cid) { const c = P.COLOR_BY_ID[cid].shades[1]; return 'rgb(' + c.join(',') + ')'; }
    return '#777';
  }

  function renderMaterials(list) {
    if (!list.length) { $('tab-materials').innerHTML = '<p class="muted">No blocks.</p>'; return; }
    let html = '<table class="mat"><thead><tr><th>Block</th><th class="num">Count</th><th class="num">Stacks</th><th class="num">Shulker boxes</th></tr></thead><tbody>';
    list.forEach(function (m) {
      const tag = m.kind === 'support' ? '<span class="tag">support</span>' : m.kind === 'noobline' ? '<span class="tag">noobline</span>' : '';
      html += '<tr><td><i class="sw" style="background:' + swatchColor(m.state) + '"></i>' + escapeHtml(blockName(m.state)) + tag +
        '</td><td class="num">' + m.count.toLocaleString('en-US') + '</td><td class="num">' + stackText(m.count) +
        '</td><td class="num">' + (m.count / 1728).toFixed(2) + '</td></tr>';
    });
    html += '</tbody></table>';
    $('tab-materials').innerHTML = html;
  }

  const SHADE_NAMES = ['dark (lower)', 'normal (flat)', 'light (higher)', 'darkest (unobtainable)'];

  function renderColorsUsed(codes, used, total) {
    if (!codes.length) { $('tab-colors').innerHTML = '<p class="muted">No colors (fully transparent image).</p>'; return; }
    let html = '<div class="color-chips">';
    codes.forEach(function (code) {
      const c = P.COLOR_BY_ID[code >> 2];
      const rgb = c.shades[code & 3];
      html += '<span class="chip" title="' + escapeHtml(c.name + ' – ' + SHADE_NAMES[code & 3]) + '"><i style="background:rgb(' + rgb.join(',') + ')"></i>' +
        escapeHtml(c.name) + ' <span class="muted">' + ((used[code] / total) * 100).toFixed(1) + '%</span></span>';
    });
    $('tab-colors').innerHTML = html + '</div>';
  }

  function renderPlacement() {
    const out = $('placementOut');
    const sz = result ? { w: result.w, h: result.h } : targetSize();
    const place = placementOrigin(sz);
    const cx = place.cx, cz = place.cz;
    renderPlaceCheck(place);
    const g = mapGrid(sz.w, sz.h);
    const multi = g.cols * g.rows > 1;
    const buildable = !result || result.style !== 'mapfile';
    const split = buildable && S.splitMaps && multi;
    const coord = function (x, z) { return '<code>X ' + x + ', Z ' + z + '</code>'; };
    const html = [];

    // Summary for the whole painting.
    const ex = cx + g.cols * 128 - 1, ez = cz + g.rows * 128 - 1;
    html.push('<div class="place-summary">');
    const kv = function (k, v) { html.push('<div class="kv"><span>' + k + '</span><span>' + v + '</span></div>'); };
    kv(multi ? 'Whole painting (' + g.cols + ' × ' + g.rows + ' maps)' : 'Map area', coord(cx, cz) + ' → ' + coord(ex, ez));
    if (buildable && !split) {
      kv('Schematic origin (min corner)', '<code>X ' + cx + ', Y ' + S.posY + ', Z ' + (cz - 1) + '</code>');
    }
    html.push('</div>');

    // Visual grid of the maps.
    if (multi) {
      html.push('<div class="place-grid" style="grid-template-columns:repeat(' + g.cols + ', minmax(0, 1fr))">');
      for (let r = 0; r < g.rows; r++) {
        for (let c = 0; c < g.cols; c++) {
          const x = cx + c * 128, z = cz + r * 128;
          html.push('<div class="place-cell" data-map="' + r + ',' + c + '"><b>Map ' + (r + 1) + '-' + (c + 1) + '</b>' +
            '<span>X ' + x + ' … ' + (x + 127) + '</span><span>Z ' + z + ' … ' + (z + 127) + '</span></div>');
        }
      }
      html.push('</div>');
      html.push('<p class="hint">Map numbers are <b>row-column</b>: rows go south (+Z), columns go east (+X). North is at the top, like the preview. Hover a map to highlight it in the preview.</p>');
    }

    // Table with all four corners of every map.
    html.push('<div class="place-table-wrap"><table class="mat place-table"><thead><tr><th>Map</th>' +
      '<th>North-west corner</th><th>North-east corner</th><th>South-west corner</th><th>South-east corner</th>' +
      '<th>Stand here to make it</th>' + (split ? '<th>Schematic origin</th>' : '') + '<th></th><th title="Tick off maps you have made">Done</th></tr></thead><tbody>');
    const gridKey = g.cols + 'x' + g.rows;
    if (mapDone.key !== gridKey) { mapDone.key = gridKey; mapDone.set = {}; }
    const lines = [];
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        const x = cx + c * 128, z = cz + r * 128;
        const label = 'Map ' + (r + 1) + '-' + (c + 1);
        const origin = 'X ' + x + ', Y ' + S.posY + ', Z ' + (z - 1);
        html.push('<tr data-map="' + r + ',' + c + '"><td><b>' + label + '</b></td>' +
          '<td>' + coord(x, z) + '</td><td>' + coord(x + 127, z) + '</td>' +
          '<td>' + coord(x, z + 127) + '</td><td>' + coord(x + 127, z + 127) + '</td>' +
          '<td><code>' + standText(x, z) + '</code></td>' +
          (split ? '<td><code>' + origin + '</code></td>' : '') +
          '<td><button type="button" class="btn small ghost copy-row" data-copy="' + r + ',' + c + '">Copy</button></td>' +
          '<td><input type="checkbox" class="map-done" data-done="' + r + ',' + c + '"' + (mapDone.set[r + ',' + c] ? ' checked' : '') +
          ' aria-label="' + label + ' done"></td></tr>');
        lines.push(label + ': NW ' + x + ' ' + z + ' | NE ' + (x + 127) + ' ' + z + ' | SW ' + x + ' ' + (z + 127) +
          ' | SE ' + (x + 127) + ' ' + (z + 127) + ' | stand at ' + standText(x, z) + (split ? ' | origin ' + origin : ''));
      }
    }
    html.push('</tbody></table></div>');
    html.push('<div class="place-actions"><button type="button" class="btn small" id="copyAllCorners">Copy all coordinates</button></div>');

    html.push(placementGuide(cx, cz, g, buildable, split));
    out.innerHTML = html.join('');
    out._lines = lines;
  }

  function mod128(n) { return ((n % 128) + 128) % 128; }
  function floorBorder(n) { return Math.floor((n + 64) / 128) * 128 - 64; }
  function roundBorder(n) { return Math.round((n + 64) / 128) * 128 - 64; }

  // Y level to stand on: just above the highest block of the build.
  function standY() {
    const height = lastMaterials ? lastMaterials.height : 1;
    return S.posY + height;
  }
  function standText(x, z) { return 'X ' + (x + 64) + ', Y ' + standY() + ', Z ' + (z + 64); }
  function tpCommand(x, z) { return '/tp @s ' + (x + 64) + '.5 ' + standY() + ' ' + (z + 64) + '.5'; }

  /**
   * Works out the north-west corner of the image area (cx, cz) from the
   * placement inputs. In corner mode the corners are validated against the
   * map grid and the painting size; on errors a corrected position is used.
   */
  function placementOrigin(sz) {
    if (S.placeMode !== 'corners') {
      return { cx: floorBorder(S.posX), cz: floorBorder(S.posZ), mode: 'point' };
    }
    const minX = Math.min(S.c1x, S.c2x), maxX = Math.max(S.c1x, S.c2x);
    const minZ = Math.min(S.c1z, S.c2z), maxZ = Math.max(S.c1z, S.c2z);
    const width = maxX - minX + 1, depth = maxZ - minZ + 1;
    const W = sz.w, H = sz.h;
    const g = mapGrid(W, H);
    const alignedX = mod128(minX + 64) === 0;
    const alignedZ = mod128(minZ + 64) === 0;
    const alignedZNoob = mod128(minZ + 1 + 64) === 0;

    if (width === W && alignedX) {
      if (depth === H && alignedZ) return { cx: minX, cz: minZ, mode: 'corners', ok: true, noob: false };
      if (depth === H + 1 && alignedZNoob) return { cx: minX, cz: minZ + 1, mode: 'corners', ok: true, noob: true };
    }

    // Something is wrong: describe it and suggest the nearest correct corners.
    const problems = [];
    const near = function (axis, v) {
      const lo = floorBorder(v), hi = lo + 128;
      return axis + ' ' + v + ' is not on a map border. The nearest map borders are ' + axis + ' ' + lo + ' and ' + axis + ' ' + hi + '.';
    };
    if (!alignedX) problems.push('The west side: ' + near('X', minX));
    const zLooksLikeNoob = alignedZNoob && depth === H + 1;
    if (!alignedZ && !zLooksLikeNoob) problems.push('The north side: ' + near('Z', minZ));
    if (width !== W) problems.push('Your corners are ' + width + ' blocks wide (X), but this painting is ' + W + ' blocks wide (' + g.cols + ' map' + (g.cols > 1 ? 's' : '') + ').');
    if (depth !== H && depth !== H + 1) problems.push('Your corners are ' + depth + ' blocks long (Z), but this painting is ' + H + ' blocks long (' + g.rows + ' map' + (g.rows > 1 ? 's' : '') + '), or ' + (H + 1) + ' including the noobline row.');
    else if (depth === H + 1 && !alignedZNoob) problems.push('With the noobline row included (' + depth + ' blocks long), the north corner should be one block north of a map border.');
    else if (depth === H && !alignedZ && alignedZNoob) problems.push('It looks like you included the noobline row but not the last image row.');

    const sx = roundBorder(minX);
    const sz2 = roundBorder(zLooksLikeNoob ? minZ + 1 : minZ);
    return {
      cx: sx, cz: sz2, mode: 'corners', ok: false, problems: problems,
      suggest: { x1: sx, z1: sz2, x2: sx + W - 1, z2: sz2 + H - 1 },
    };
  }

  function renderPlaceCheck(place) {
    const box = $('placeCheck');
    if (place.mode !== 'corners') { box.innerHTML = ''; return; }
    const c = function (x, z) { return '<code>X ' + x + ', Z ' + z + '</code>'; };
    const sz = result ? { w: result.w, h: result.h } : targetSize();
    if (place.ok) {
      box.innerHTML = '<div class="place-msg ok"><b>✓ These are valid map corners.</b> Your build covers ' + c(place.cx, place.cz) + ' → ' +
        c(place.cx + sz.w - 1, place.cz + sz.h - 1) + (place.noob ? ' (you included the noobline row at Z ' + (place.cz - 1) + ').' : '. The noobline row goes at Z ' + (place.cz - 1) + '.') + '</div>';
      return;
    }
    const s = place.suggest;
    box.innerHTML = '<div class="place-msg error"><b>⚠ These are not correct map corner coordinates.</b><ul>' +
      place.problems.map(function (p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('') + '</ul>' +
      '<div>The correct corners would be: north-west ' + c(s.x1, s.z1) + ' and south-east ' + c(s.x2, s.z2) +
      ' (noobline row at Z ' + (s.z1 - 1) + ').</div>' +
      '<div class="place-msg-actions"><button type="button" class="btn small primary" id="useSuggested">Use these corners</button>' +
      '<span class="muted">The coordinates below already use the corrected position.</span></div></div>';
    $('useSuggested').addEventListener('click', function () {
      S.c1x = s.x1; S.c1z = s.z1; S.c2x = s.x2; S.c2z = s.z2;
      ['c1x', 'c1z', 'c2x', 'c2z'].forEach(function (k) { $(k).value = S[k]; });
      save(); renderPlacement();
    });
  }

  function setPlaceMode(mode) {
    S.placeMode = mode;
    document.querySelectorAll('[data-place-mode]').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-place-mode') === mode); });
    $('placePointRow').classList.toggle('hidden', mode === 'corners');
    $('placeCornersRow').classList.toggle('hidden', mode !== 'corners');
  }

  const mapDone = { key: '', set: {} };

  function placementGuide(cx, cz, g, buildable, split) {
    const n = g.cols * g.rows;
    const multi = n > 1;
    const v = version();
    const newGive = v.minor >= 20.5;
    const c = function (t) { return '<code>' + t + '</code>'; };
    const origin = 'X ' + cx + ', Y ' + S.posY + ', Z ' + (cz - 1);
    const steps = [];
    const h = [];
    h.push('<details class="place-guide" open><summary>Step-by-step: how to make ' + (multi ? 'the ' + n + ' maps' : 'the map') + '</summary>');

    if (!buildable) {
      // Map file only mode.
      steps.push('<b>Close the world</b> (or stop the server) and make a backup.');
      steps.push('Copy the exported ' + c('map_#.dat') + ' files into ' + c('&lt;world&gt;/data/') + '. Files with the same map ID are overwritten, so pick a “First map ID” that is not in use yet.');
      let cmds = '<table class="mat place-cmds"><tbody>';
      let id = S.mapIdStart;
      for (let r = 0; r < g.rows; r++) {
        for (let col = 0; col < g.cols; col++) {
          const cmd = newGive ? '/give @s minecraft:filled_map[minecraft:map_id=' + id + ']' : '/give @s minecraft:filled_map{map:' + id + '}';
          cmds += '<tr><td><b>Map ' + (r + 1) + '-' + (col + 1) + '</b></td><td>' + c(cmd) + '</td></tr>';
          id++;
        }
      }
      cmds += '</tbody></table>';
      steps.push('Open the world and get the maps with these commands (cheats must be enabled):' + cmds);
      steps.push(hangStep(g, multi));
      h.push('<ol class="place-steps">' + steps.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol></details>');
      return h.join('');
    }

    // 1. Build
    if (split) {
      steps.push('<b>Build one map at a time in the same map area.</b> Your exported zip has one file per map. Paste the file of <b>Map 1-1</b> with its origin at ' + c(origin) +
        '. After you have made and locked that map (steps below), clear the area and paste the next file at the <em>same</em> origin. Repeat for every map.' +
        '<div class="hint warn">Do not build the separate files directly next to each other: the noobline of a map would overlap the last row of the map above it. If you want to build everything side by side, turn off “One file per map” and use a single file instead.</div>');
    } else {
      steps.push('<b>Build the whole painting at once.</b> Place the schematic with its origin (lowest north-west corner) at ' + c(origin) + '. ' +
        'Litematica: load the schematic and set the placement origin to these coordinates. WorldEdit: stand exactly on this block and run ' + c('//paste -a') + '. ' +
        (multi ? 'One schematic covers all ' + n + ' map areas (' + g.cols + ' going east, ' + g.rows + ' going south). ' : '') +
        'The extra row at ' + c('Z ' + (cz - 1)) + ' is the noobline: it must stay in place, otherwise the top row of the map gets the wrong shade.');
    }

    // 2. Empty maps
    steps.push('<b>Prepare ' + (split ? 'an empty map for each file' : n + ' empty map' + (n > 1 ? 's' : '')) + '.</b> Craft them from 8 paper around a compass in a crafting table, or 1 paper + 1 compass in a cartography table. ' +
      'Never zoom them out in a cartography table – map art needs the closest zoom level (1:1, one block per pixel). ' +
      'Optional: rename them in an anvil (' + c('Map 1-1') + ', ' + c('Map 1-2') + ' …) so you do not mix them up.');

    // 3. Create each map
    let walk;
    const standRow = function (label, x, z) {
      return '<tr><td><b>' + label + '</b></td><td>' + c(standText(x, z)) + '</td><td>' + c(tpCommand(x, z)) + '</td></tr>';
    };
    const standHead = '<table class="mat place-cmds"><thead><tr><th>Map</th><th>Stand exactly here</th><th>Or teleport (creative / cheats)</th></tr></thead><tbody>';
    if (split) {
      walk = 'After pasting a file, go and stand exactly at ' + c(standText(cx, cz)) + ' and use (right-click) a new empty map. ' +
        'This is the same spot for every file, because every file is built in the same map area.' +
        standHead + standRow('Every map', cx, cz) + '</tbody></table>';
    } else if (multi) {
      let rowsHtml = '';
      for (let r = 0; r < g.rows; r++) {
        for (let col = 0; col < g.cols; col++) rowsHtml += standRow('Map ' + (r + 1) + '-' + (col + 1), cx + col * 128, cz + r * 128);
      }
      walk = 'For <b>each</b> map, go and stand exactly on its coordinate below and use (right-click) a <b>new</b> empty map there. ' +
        'Each map only shows the 128 × 128 area it was created in, so use one empty map per spot. Tick “Done” in the table above when a map is finished.' +
        standHead + rowsHtml + '</tbody></table>';
    } else {
      walk = 'Go and stand exactly at ' + c(standText(cx, cz)) + ' and use (right-click) the empty map.' +
        standHead + standRow('Map', cx, cz) + '</tbody></table>';
    }
    steps.push('<b>Create the map' + (multi ? 's' : '') + '.</b> ' + walk +
      '<div class="hint">These spots are the exact centers of the map areas, on top of your build (Y ' + standY() + '). The X and Z matter, the height does not – you can also fly or stand on a pillar. Keep the map in your hand until every pixel is drawn; parts that are not loaded stay empty, so use a render distance of at least 8 chunks.</div>');

    // 4. Lock
    steps.push('<b>Lock ' + (multi ? 'each map' : 'the map') + '.</b> Put the filled map and a glass pane in a cartography table. A locked map never changes again, even if the build is removed or edited. Copy it with an empty map in the same table as often as you want.');

    // 5. Hang
    steps.push(hangStep(g, multi));
    h.push('<ol class="place-steps">' + steps.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol></details>');
    return h.join('');
  }

  function hangStep(g, multi) {
    if (!multi) {
      return '<b>Display it.</b> Place an item frame on a wall and put the map in it. A map in a frame on a wall always shows north at the top.';
    }
    let wall = '<div class="place-wall" style="grid-template-columns:repeat(' + g.cols + ', minmax(0, 72px))">';
    for (let r = 0; r < g.rows; r++) {
      for (let col = 0; col < g.cols; col++) wall += '<span>' + (r + 1) + '-' + (col + 1) + '</span>';
    }
    wall += '</div>';
    return '<b>Hang the maps on a wall.</b> Place a block of ' + g.cols + ' × ' + g.rows + ' item frames (' + g.cols + ' wide, ' + g.rows + ' high). ' +
      'Seen from the front, put <b>Map 1-1 in the top-left frame</b>, then fill each row from left to right:' + wall +
      '<div class="hint">This works on any wall: maps in wall frames always show north at the top, so the layout is the same as the preview. ' +
      'On a floor or ceiling the maps follow the direction you are facing – right-click a frame to rotate a map. Tip: glow item frames make the art light up in the dark.</div>';
  }

  function copyText(text) {
    const done = function () { toast('Coordinates copied to the clipboard.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove();
  }

  function highlightMap(key) {
    const hl = $('mapHighlight');
    if (!key || !result) { hl.classList.add('hidden'); return; }
    const p = key.split(',').map(Number);
    const x = p[1] * 128, y = p[0] * 128;
    if (x >= result.w || y >= result.h) { hl.classList.add('hidden'); return; }
    hl.style.left = (x / result.w) * 100 + '%';
    hl.style.top = (y / result.h) * 100 + '%';
    hl.style.width = (Math.min(128, result.w - x) / result.w) * 100 + '%';
    hl.style.height = (Math.min(128, result.h - y) / result.h) * 100 + '%';
    hl.innerHTML = '<span>Map ' + (p[0] + 1) + '-' + (p[1] + 1) + '</span>';
    hl.classList.remove('hidden');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------------------------------------------------------------------------
  // Preview: zoom, grid, compare, tooltip
  // ---------------------------------------------------------------------------
  function applyZoom() {
    if (!result) return;
    const w = result.w * zoom, h = result.h * zoom;
    ['previewCanvas', 'originalCanvas'].forEach(function (id) {
      $(id).style.width = w + 'px';
      $(id).style.height = h + 'px';
    });
    $('zoomLabel').textContent = Math.round(zoom * 100) + '%';
    const grid = $('gridOverlay');
    const g = mapGrid(result.w, result.h);
    if (S.showGrid && g.cols * g.rows > 1) {
      const s = 128 * zoom;
      grid.style.backgroundImage =
        'linear-gradient(to right, rgba(255,255,255,.55) 1px, transparent 1px),' +
        'linear-gradient(to bottom, rgba(255,255,255,.55) 1px, transparent 1px)';
      grid.style.backgroundSize = s + 'px ' + s + 'px';
      grid.style.backgroundPosition = '-1px -1px';
    } else {
      grid.style.backgroundImage = 'none';
    }
    applyView();
  }

  function zoomFit() {
    if (!result) return;
    const vp = $('viewport');
    const z = Math.min((vp.clientWidth - 48) / result.w, (vp.clientHeight - 48) / result.h);
    zoom = Math.max(0.1, Math.min(16, z));
    if (zoom > 1) zoom = Math.floor(zoom * 4) / 4;
    applyZoom();
  }

  function setZoom(z) {
    zoom = Math.max(0.1, Math.min(32, z));
    applyZoom();
  }

  function applyView() {
    const noSource = !!(result && !result.source);
    if (noSource) view = 'map';
    document.querySelectorAll('[data-view]').forEach(function (b) {
      if (b.getAttribute('data-view') !== 'map') { b.disabled = noSource; b.title = noSource ? 'Not available for an imported schematic' : ''; }
    });
    const stage = $('stage');
    const oc = $('originalCanvas');
    const handle = $('compareHandle');
    stage.classList.toggle('split', view === 'split');
    oc.classList.toggle('hidden', view === 'map');
    handle.classList.toggle('hidden', view !== 'split');
    if (view === 'original') {
      oc.style.clipPath = 'none';
    } else if (view === 'split') {
      oc.style.clipPath = 'inset(0 ' + ((1 - comparePos) * 100) + '% 0 0)';
      handle.style.left = comparePos * 100 + '%';
    }
    document.querySelectorAll('[data-view]').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-view') === view); });
  }

  function onHover(e) {
    const tip = $('tooltip');
    if (!result || view === 'original') { tip.classList.add('hidden'); return; }
    const rect = $('previewCanvas').getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * result.w);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * result.h);
    if (x < 0 || y < 0 || x >= result.w || y >= result.h) { tip.classList.add('hidden'); return; }
    const code = result.codes[y * result.w + x];
    let html = '<div>Pixel <b>' + x + ', ' + y + '</b> · map <b>' + (Math.floor(y / 128) + 1) + '-' + (Math.floor(x / 128) + 1) + '</b></div>';
    if (!code && result.imported && result.imported.pixelState[y * result.w + x]) {
      html += '<div class="muted">' + escapeHtml(blockName(result.imported.palette[result.imported.pixelState[y * result.w + x]])) + ' (no known map color)</div>';
    } else if (!code) {
      html += '<div class="muted">Transparent (no block)</div>';
    } else {
      const c = P.COLOR_BY_ID[code >> 2];
      const rgb = c.shades[code & 3];
      html += '<div><i class="sw" style="background:rgb(' + rgb.join(',') + ')"></i>' + escapeHtml(c.name) + ' · ' + SHADE_NAMES[code & 3] + '</div>';
      if (result.imported) html += '<div class="muted">' + escapeHtml(blockName(result.imported.palette[result.imported.pixelState[y * result.w + x]])) + '</div>';
      else if (result.style !== 'mapfile' && result.blocks[c.id]) html += '<div class="muted">' + escapeHtml(blockName(result.blocks[c.id])) + '</div>';
    }
    tip.innerHTML = html;
    tip.classList.remove('hidden');
    const tx = Math.min(window.innerWidth - tip.offsetWidth - 10, e.clientX + 16);
    const ty = Math.min(window.innerHeight - tip.offsetHeight - 10, e.clientY + 16);
    tip.style.left = tx + 'px';
    tip.style.top = ty + 'px';
  }

  // ---------------------------------------------------------------------------
  // Palette editor
  // ---------------------------------------------------------------------------
  function renderPaletteEditor() {
    const list = $('paletteList');
    const q = $('paletteSearch').value.trim().toLowerCase();
    list.innerHTML = '';
    P.COLORS.forEach(function (c) {
      const avail = colorAvailable(c);
      const blocks = avail ? availableBlocks(c) : [];
      const p = palette[c.id] || { enabled: false, block: null };
      const hay = (c.name + ' ' + c.blocks.map(function (b) { return b.name; }).join(' ')).toLowerCase();
      if (q && hay.indexOf(q) < 0) return;
      const row = document.createElement('div');
      row.className = 'pal-row' + (p.enabled ? '' : ' off');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!p.enabled;
      cb.disabled = !blocks.length;
      cb.setAttribute('aria-label', 'Use ' + c.name);
      cb.addEventListener('change', function () {
        palette[c.id].enabled = cb.checked;
        row.classList.toggle('off', !cb.checked);
        paletteChanged();
      });
      const sh = document.createElement('div');
      sh.className = 'pal-shades';
      [0, 1, 2].forEach(function (s) {
        const i = document.createElement('i');
        i.style.background = 'rgb(' + c.shades[s].join(',') + ')';
        sh.appendChild(i);
      });
      const nm = document.createElement('div');
      nm.className = 'pal-name';
      nm.textContent = c.name;
      const small = document.createElement('small');
      small.textContent = c.unsupported ? 'Not supported (needs water depth)' :
        !avail ? 'Requires Minecraft 1.' + c.v + '+' : blocks.length + ' block' + (blocks.length !== 1 ? 's' : '');
      nm.appendChild(small);
      const sel = document.createElement('select');
      sel.disabled = !blocks.length;
      blocks.forEach(function (bl) {
        const o = document.createElement('option');
        o.value = bl.id;
        const flags = [];
        if (bl.s) flags.push('needs support');
        if (bl.g) flags.push('falls');
        if (bl.x) flags.push('expensive');
        o.textContent = bl.name + (flags.length ? ' (' + flags.join(', ') + ')' : '');
        sel.appendChild(o);
      });
      if (p.block) sel.value = p.block;
      sel.addEventListener('change', function () {
        palette[c.id].block = sel.value;
        paletteChanged();
      });
      row.appendChild(cb); row.appendChild(sh); row.appendChild(nm); row.appendChild(sel);
      list.appendChild(row);
    });
    $('paletteCount').textContent = enabledColors().length + ' of ' + P.COLORS.filter(colorAvailable).length + ' colors enabled';
  }

  function paletteChanged() {
    if (S.template !== 'custom') {
      S.template = 'custom';
      $('template').value = 'custom';
    }
    S.customPalette = palette;
    $('paletteCount').textContent = enabledColors().length + ' of ' + P.COLORS.filter(colorAvailable).length + ' colors enabled';
    save();
    scheduleConvert();
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------
  function download(data, filename, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  function safeName() {
    return (S.artName || 'mapart').replace(/[^a-zA-Z0-9_\-]+/g, '_').slice(0, 64) || 'mapart';
  }

  function structureOpts() {
    const info = {};
    Object.keys(BLOCK_INFO).forEach(function (k) { info[k] = BLOCK_INFO[k]; });
    return {
      colorBlocks: result.blocks,
      blockInfo: info,
      heightMethod: heightMethod(),
      support: S.support,
      supportBlock: S.supportBlock,
      nooblineBlock: S.nooblineBlock,
    };
  }

  async function exportAs(fmt) {
    if (!result) return;
    const name = safeName();
    const v = version();
    const meta = { name: name, author: S.author || 'MapArt Studio', description: 'Map art created with MapArt Studio' };
    try {
      if (fmt === 'png') {
        $('previewCanvas').toBlob(function (b) { download(b, name + '.png'); }, 'image/png');
        return;
      }
      if (fmt === 'csv') {
        const mats = lastMaterials || computeMaterials();
        let csv = 'Block,Block ID,Type,Count,Stacks (64),Shulker boxes\n';
        mats.list.forEach(function (m) {
          csv += '"' + blockName(m.state) + '",' + m.state.replace(/\[.*\]/, '') + ',' + m.kind + ',' + m.count + ',' +
            (m.count / 64).toFixed(2) + ',' + (m.count / 1728).toFixed(2) + '\n';
        });
        download(csv, name + '_materials.csv', 'text/csv');
        return;
      }
      setBusy(true, 'Exporting…', 0);
      await tick();

      if (fmt === 'dat') {
        const g = mapGrid(result.w, result.h);
        const files = [];
        let readme = 'Map files created with MapArt Studio\n\n' +
          'Copy these files into <world>/data/ while the world is closed (make a backup first!).\n' +
          'Existing maps with the same ID will be overwritten.\n\nGive commands:\n';
        let id = S.mapIdStart;
        for (let r = 0; r < g.rows; r++) {
          for (let c = 0; c < g.cols; c++) {
            const colors = new Uint8Array(128 * 128);
            const cw = Math.min(128, result.w - c * 128), ch = Math.min(128, result.h - r * 128);
            for (let y = 0; y < ch; y++) {
              colors.set(result.codes.subarray((r * 128 + y) * result.w + c * 128, (r * 128 + y) * result.w + c * 128 + cw), y * 128);
            }
            files.push({ name: 'map_' + id + '.dat', data: await X.toMapDat(colors, v.dataVersion, v.minor) });
            readme += 'Row ' + (r + 1) + ', column ' + (c + 1) + ': ' +
              (v.minor >= 20.5 ? '/give @s minecraft:filled_map[minecraft:map_id=' + id + ']' : '/give @s minecraft:filled_map{map:' + id + '}') + '\n';
            id++;
            setBusy(true, 'Exporting…', files.length / (g.rows * g.cols));
          }
        }
        if (files.length === 1) {
          download(files[0].data, files[0].name);
          toast('Saved ' + files[0].name + ' – put it in <world>/data and run ' +
            (v.minor >= 20.5 ? '/give @s filled_map[map_id=' + S.mapIdStart + ']' : '/give @s filled_map{map:' + S.mapIdStart + '}'));
        } else {
          files.push({ name: 'README.txt', data: new TextEncoder().encode(readme) });
          download(NBT.zip(files), name + '_maps.zip', 'application/zip');
          toast('Saved ' + (files.length - 1) + ' map files. See README.txt in the zip for the give commands.');
        }
        return;
      }

      const ext = fmt === 'litematic' ? 'litematic' : fmt === 'schem' ? 'schem' : 'nbt';
      const regs = regions();
      const opts = structureOpts();
      const outFiles = [];
      let tooBigForStructureBlock = false;
      for (let i = 0; i < regs.length; i++) {
        const r = regs[i];
        const codes = regs.length === 1 ? result.codes : X.crop(result.codes, result.w, r.x, r.y, r.w, r.h);
        const s = X.buildStructure(codes, r.w, r.h, opts);
        if (s.sizeX > 48 || s.sizeY > 48 || s.sizeZ > 48) tooBigForStructureBlock = true;
        const partName = regs.length === 1 ? name : name + '_r' + (r.row + 1) + '_c' + (r.col + 1);
        const m = Object.assign({}, meta, { name: partName });
        let data;
        if (fmt === 'litematic') data = await X.toLitematic(s, v.dataVersion, m, v.minor);
        else if (fmt === 'schem') data = await X.toSchem(s, v.dataVersion, m);
        else data = await X.toStructure(s, v.dataVersion);
        outFiles.push({ name: partName + '.' + ext, data: data });
        setBusy(true, 'Exporting…', (i + 1) / regs.length);
        await tick();
      }
      if (outFiles.length === 1) download(outFiles[0].data, outFiles[0].name);
      else download(NBT.zip(outFiles), name + '_' + ext + '.zip', 'application/zip');
      let msg = 'Saved ' + (outFiles.length === 1 ? outFiles[0].name : outFiles.length + ' files (zip)') + '.';
      if (fmt === 'nbt' && tooBigForStructureBlock) msg += ' Note: vanilla structure blocks only load up to 48×48×48 – use /place template (1.19+) or a mod.';
      toast(msg);
    } catch (err) {
      console.error(err);
      toast('Export failed: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  // ---------------------------------------------------------------------------
  // Misc UI helpers
  // ---------------------------------------------------------------------------
  function setBusy(on, text, progress) {
    $('busy').classList.toggle('hidden', !on);
    if (text) $('busyText').textContent = text;
    $('progressBar').style.width = Math.round((progress || 0) * 100) + '%';
  }

  let toastTimer = null;
  function toast(msg, isError) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('error', !!isError);
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, isError ? 6000 : 5000);
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  function bind() {
    BINDINGS.forEach(function (b) {
      const el = $(b[0]);
      if (!el) return;
      const evt = el.type === 'range' || el.type === 'text' || el.type === 'number' ? 'input' : 'change';
      el.addEventListener(evt, function () {
        S[b[0]] = readInput(el, b[1]);
        if (b[0] === 'posY2') { S.posY = S.posY2; $('posY').value = S.posY; }
        if (b[0] === 'posY') { S.posY2 = S.posY; $('posY2').value = S.posY; }
        if (b[1] === 'int' && el.type === 'number') clampSettings();
        updateOutputs();
        save();
        if (b[2] === 'convert') { updateUIState(); scheduleConvert(); renderPlacement(); }
        else if (b[2] === 'build') { updateUIState(); refreshBuildInfo(); }
        else if (b[2] === 'view') applyZoom();
        else if (b[2] === 'placement') renderPlacement();
      });
      if (el.type === 'number') {
        el.addEventListener('change', function () { clampSettings(); writeInputs(); });
      }
    });

    $('template').addEventListener('change', function () {
      applyTemplate($('template').value);
      save(); updateUIState(); scheduleConvert();
    });
    $('version').addEventListener('change', function () {
      S.version = $('version').value;
      if (S.template === 'custom') validatePalette(); else applyTemplate(S.template);
      refreshSupportSelects();
      save(); updateUIState(); scheduleConvert();
    });
    document.querySelectorAll('input[name=buildStyle]').forEach(function (r) {
      r.addEventListener('change', function () {
        if (!r.checked) return;
        S.buildStyle = r.value;
        save(); updateUIState(); scheduleConvert();
      });
    });

    $('modeSimple').addEventListener('click', function () { S.mode = 'simple'; save(); updateUIState(); });
    $('modeAdvanced').addEventListener('click', function () { S.mode = 'advanced'; save(); updateUIState(); });

    $('autoAspect').addEventListener('click', function () {
      if (!image) { toast('Load an image first.'); return; }
      const iw = image.naturalWidth || image.width, ih = image.naturalHeight || image.height;
      const ratio = iw / ih;
      let best = { x: 1, y: 1, err: Infinity };
      const maxMaps = Math.max(S.mapsX * S.mapsY, 1);
      for (let mx = 1; mx <= 20; mx++) {
        for (let my = 1; my <= 20; my++) {
          if (mx * my > Math.max(maxMaps, 4) * 2) continue;
          const err = Math.abs(Math.log((mx / my) / ratio)) + (Math.abs(mx * my - maxMaps) * 0.02);
          if (err < best.err) best = { x: mx, y: my, err: err };
        }
      }
      S.mapsX = best.x; S.mapsY = best.y; S.customSize = false;
      writeInputs(); save(); updateUIState(); zoom = 0; convert();
    });

    $('resetAdjust').addEventListener('click', function () {
      ['brightness', 'contrast', 'saturation', 'gamma', 'hue'].forEach(function (k) { S[k] = DEFAULTS[k]; });
      writeInputs(); save(); scheduleConvert();
    });

    // File input / drop / paste
    $('fileInput').addEventListener('change', function (e) { if (e.target.files[0]) loadFile(e.target.files[0]); e.target.value = ''; });
    const dz = $('dropzone');
    dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); } });
    ['dragenter', 'dragover'].forEach(function (ev) {
      document.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag'); });
    });
    document.addEventListener('dragleave', function (e) { if (!e.relatedTarget) dz.classList.remove('drag'); });
    document.addEventListener('drop', function (e) {
      dz.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadFile(f);
    });
    document.addEventListener('paste', function (e) {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image/') === 0) { loadFile(items[i].getAsFile()); e.preventDefault(); return; }
      }
    });
    $('emptyPick').addEventListener('click', function () { $('fileInput').click(); });
    $('emptyDemo').addEventListener('click', demoImage);
    $('emptyImport').addEventListener('click', function () { $('fileInput').click(); });

    // Zoom & view
    $('zoomIn').addEventListener('click', function () { setZoom(zoom < 1 ? zoom * 1.25 : Math.floor(zoom) + 1); });
    $('zoomOut').addEventListener('click', function () { setZoom(zoom <= 1 ? zoom / 1.25 : Math.ceil(zoom) - 1); });
    $('zoomFit').addEventListener('click', zoomFit);
    $('zoom1').addEventListener('click', function () { setZoom(1); });
    $('viewport').addEventListener('wheel', function (e) {
      if (!result || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    }, { passive: false });
    document.querySelectorAll('[data-view]').forEach(function (b) {
      b.addEventListener('click', function () { view = b.getAttribute('data-view'); applyView(); });
    });
    const stage = $('stage');
    stage.addEventListener('mousemove', onHover);
    stage.addEventListener('mouseleave', function () { $('tooltip').classList.add('hidden'); });
    let dragging = false;
    const moveCompare = function (e) {
      const rect = $('previewCanvas').getBoundingClientRect();
      const cx = (e.touches ? e.touches[0].clientX : e.clientX);
      comparePos = Math.max(0, Math.min(1, (cx - rect.left) / rect.width));
      applyView();
    };
    stage.addEventListener('mousedown', function (e) { if (view === 'split') { dragging = true; moveCompare(e); } });
    stage.addEventListener('touchstart', function (e) { if (view === 'split') { dragging = true; moveCompare(e); } }, { passive: true });
    window.addEventListener('mousemove', function (e) { if (dragging) moveCompare(e); });
    window.addEventListener('touchmove', function (e) { if (dragging) moveCompare(e); }, { passive: true });
    window.addEventListener('mouseup', function () { dragging = false; });
    window.addEventListener('touchend', function () { dragging = false; });

    // Tabs
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () {
        document.querySelectorAll('.tab').forEach(function (x) { x.classList.toggle('active', x === t); });
        document.querySelectorAll('.tab-body').forEach(function (b) { b.classList.toggle('hidden', b.id !== 'tab-' + t.getAttribute('data-tab')); });
      });
    });

    // Palette editor
    $('editPalette').addEventListener('click', function () {
      $('paletteSearch').value = '';
      renderPaletteEditor();
      $('paletteDialog').showModal();
    });
    $('paletteSearch').addEventListener('input', renderPaletteEditor);
    $('palAll').addEventListener('click', function () {
      P.COLORS.forEach(function (c) { if (palette[c.id] && palette[c.id].block) palette[c.id].enabled = true; });
      paletteChanged(); renderPaletteEditor();
    });
    $('palNone').addEventListener('click', function () {
      P.COLORS.forEach(function (c) { if (palette[c.id]) palette[c.id].enabled = false; });
      paletteChanged(); renderPaletteEditor();
    });
    $('palReset').addEventListener('click', function () {
      const base = S.template === 'custom' ? 'full' : S.template;
      applyTemplate(base);
      $('template').value = base;
      save(); renderPaletteEditor(); updateUIState(); scheduleConvert();
    });
    $('paletteDialog').addEventListener('close', function () { updateUIState(); });

    document.querySelectorAll('[data-place-mode]').forEach(function (b) {
      b.addEventListener('click', function () { setPlaceMode(b.getAttribute('data-place-mode')); save(); renderPlacement(); });
    });
    const placeOut = $('placementOut');
    placeOut.addEventListener('click', function (e) {
      const t = e.target;
      if (t.id === 'copyAllCorners') copyText((placeOut._lines || []).join('\n'));
      else if (t.classList.contains('copy-row')) {
        const p = t.getAttribute('data-copy').split(',').map(Number);
        const g = result ? mapGrid(result.w, result.h) : mapGrid(targetSize().w, targetSize().h);
        copyText((placeOut._lines || [])[p[0] * g.cols + p[1]] || '');
      }
    });
    placeOut.addEventListener('change', function (e) {
      const t = e.target;
      if (t.classList.contains('map-done')) mapDone.set[t.getAttribute('data-done')] = t.checked;
    });
    placeOut.addEventListener('mouseover', function (e) {
      const el = e.target.closest('[data-map]');
      highlightMap(el ? el.getAttribute('data-map') : null);
    });
    placeOut.addEventListener('mouseleave', function () { highlightMap(null); });

    $('helpBtn').addEventListener('click', function () { $('helpDialog').showModal(); });

    document.querySelectorAll('[data-export]').forEach(function (btn) {
      btn.addEventListener('click', function () { exportAs(btn.getAttribute('data-export')); });
    });

    window.addEventListener('resize', function () { setPanelHeight(S.panelHeight, false); if (result && zoom === 0) zoomFit(); });
    bindPanelResize();
  }

  // ---------------------------------------------------------------------------
  // Resizable bottom panel
  // ---------------------------------------------------------------------------
  const PANEL_DEFAULT = 270, PANEL_MIN = 42, VIEWPORT_MIN = 120;

  function panelMax() {
    const ws = document.querySelector('.workspace');
    const fixed = document.querySelector('.toolbar').offsetHeight + $('stats').offsetHeight;
    return Math.max(PANEL_MIN, ws.clientHeight - fixed - VIEWPORT_MIN);
  }

  function setPanelHeight(h, persist) {
    const panel = $('bottomPanel');
    const max = panelMax();
    h = Math.round(Math.max(PANEL_MIN, Math.min(max, h || PANEL_DEFAULT)));
    panel.style.height = h + 'px';
    panel.classList.toggle('collapsed', h <= PANEL_MIN + 8);
    $('panelResizer').setAttribute('aria-valuenow', h);
    $('panelMax').textContent = h >= max - 2 ? '⤡' : '⤢';
    $('panelMax').title = h >= max - 2 ? 'Restore panel size' : 'Maximize panel';
    if (persist !== false) { S.panelHeight = h; save(); }
  }

  function bindPanelResize() {
    const handle = $('panelResizer');
    const panel = $('bottomPanel');
    let startY = 0, startH = 0, dragging = false, beforeMax = PANEL_DEFAULT;

    handle.addEventListener('pointerdown', function (e) {
      dragging = true;
      startY = e.clientY;
      startH = panel.offsetHeight;
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('dragging');
      document.body.classList.add('resizing-panel');
      e.preventDefault();
    });
    handle.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      setPanelHeight(startH + (startY - e.clientY), false);
    });
    const end = function () {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      document.body.classList.remove('resizing-panel');
      setPanelHeight(panel.offsetHeight);
      if (result && zoom === 0) zoomFit();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('dblclick', function () { setPanelHeight(PANEL_DEFAULT); });
    handle.addEventListener('keydown', function (e) {
      const step = e.shiftKey ? 100 : 20;
      if (e.key === 'ArrowUp') { setPanelHeight(panel.offsetHeight + step); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { setPanelHeight(panel.offsetHeight - step); e.preventDefault(); }
      else if (e.key === 'Home') { setPanelHeight(panelMax()); e.preventDefault(); }
      else if (e.key === 'End') { setPanelHeight(PANEL_MIN); e.preventDefault(); }
    });
    $('panelBigger').addEventListener('click', function () { setPanelHeight(panel.offsetHeight + 120); });
    $('panelSmaller').addEventListener('click', function () { setPanelHeight(panel.offsetHeight - 120); });
    $('panelMax').addEventListener('click', function () {
      const max = panelMax();
      if (panel.offsetHeight >= max - 2) setPanelHeight(beforeMax);
      else { beforeMax = panel.offsetHeight; setPanelHeight(max); }
    });
    // Clicking a tab while collapsed opens the panel again.
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () { if (panel.classList.contains('collapsed')) setPanelHeight(PANEL_DEFAULT); });
    });
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  populate();
  if (!P.TEMPLATES.some(function (t) { return t.id === S.template; }) && S.template !== 'custom') S.template = 'full';
  applyTemplate(S.template);
  S.posY2 = S.posY;
  writeInputs();
  updateUIState();
  bind();
  setPlaceMode(S.placeMode === 'corners' ? 'corners' : 'point');
  setPanelHeight(S.panelHeight, false);
  renderPlacement();
})();
