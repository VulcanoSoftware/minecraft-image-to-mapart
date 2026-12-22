/*
 * Import of existing map art schematics (.litematic, .schem, .nbt).
 * Reads the blocks, finds the block a map would show in every column and
 * reconstructs the map colors (including shades from the block heights).
 */
(function (root) {
  'use strict';
  const NBT = root.NBT;
  const P = root.MapArtPalette;

  // Block name (without properties) -> map color id.
  const NAME_TO_COLOR = {};
  P.COLORS.forEach(function (c) {
    c.blocks.forEach(function (bl) { NAME_TO_COLOR[baseName(bl.id)] = c.id; });
  });
  // Extra blocks that other map art tools commonly use.
  const EXTRA = {
    snow: 8, powder_snow: 8, white_glazed_terracotta: 8,
    moss_carpet: 27,
    smooth_sandstone: 2, cut_sandstone: 2, chiseled_sandstone: 2, sandstone_slab: 2, birch_slab: 2, ochre_froglight: 2,
    smooth_red_sandstone: 15, cut_red_sandstone: 15, chiseled_red_sandstone: 15, acacia_slab: 15, honeycomb_block: 15,
    smooth_quartz: 14, quartz_pillar: 14, chiseled_quartz_block: 14, quartz_bricks: 14, quartz_slab: 14,
    polished_andesite: 11, mossy_cobblestone: 11, cracked_stone_bricks: 11, mossy_stone_bricks: 11,
    chiseled_stone_bricks: 11, cobblestone_slab: 11, stone_slab: 11, smooth_stone_slab: 11, stone_brick_slab: 11,
    oak_slab: 13, oak_log: 13, stripped_oak_log: 13, stripped_oak_wood: 13,
    spruce_slab: 34, jungle_slab: 10, rooted_dirt: 10, dark_oak_slab: 26,
    red_nether_bricks: 35, nether_brick_slab: 35, nether_gold_ore: 35,
    crimson_slab: 53, warped_slab: 56, crying_obsidian: 29, polished_blackstone: 29, polished_basalt: 29,
    smooth_basalt: 29, ancient_debris: 29, polished_blackstone_bricks: 29,
    deepslate: 59, polished_deepslate_slab: 59, cobbled_deepslate_slab: 59, deepslate_tiles: 59,
    raw_copper_block: 15, cut_copper: 15, waxed_copper_block: 15, waxed_cut_copper: 15,
    birch_leaves: 7, oak_leaves: 7, jungle_leaves: 7, acacia_leaves: 7, dark_oak_leaves: 7, azalea_leaves: 7,
    lily_pad: 7, water: 12,
  };
  Object.keys(EXTRA).forEach(function (k) {
    if (!NAME_TO_COLOR['minecraft:' + k]) NAME_TO_COLOR['minecraft:' + k] = EXTRA[k];
  });

  // Blocks that do not show up on maps (the map shows what is below them).
  const INVISIBLE = {};
  ['air', 'cave_air', 'void_air', 'glass', 'glass_pane', 'barrier', 'light', 'structure_void', 'tripwire',
    'string', 'moving_piston'].forEach(function (k) { INVISIBLE['minecraft:' + k] = true; });

  const AIR = { 'minecraft:air': 1, 'minecraft:cave_air': 1, 'minecraft:void_air': 1, 'minecraft:structure_void': 1 };

  function baseName(state) {
    const i = state.indexOf('[');
    let n = i >= 0 ? state.slice(0, i) : state;
    if (n.indexOf(':') < 0) n = 'minecraft:' + n;
    return n;
  }

  function colorOf(state) {
    const c = NAME_TO_COLOR[baseName(state)];
    return c === undefined ? 0 : c;
  }

  function stateString(entry) {
    // entry: {Name, Properties?}
    let s = entry.Name || 'minecraft:air';
    if (s.indexOf(':') < 0) s = 'minecraft:' + s;
    if (entry.Properties && typeof entry.Properties === 'object') {
      const keys = Object.keys(entry.Properties).sort();
      if (keys.length) s += '[' + keys.map(function (k) { return k + '=' + entry.Properties[k]; }).join(',') + ']';
    }
    return s;
  }

  /**
   * Dense block volume: {sizeX, sizeY, sizeZ, palette: [state], data: Uint16Array}
   * index = (y * sizeZ + z) * sizeX + x, palette[0] is always air.
   */
  function makeVolume(sx, sy, sz) {
    const vol = sx * sy * sz;
    if (!(vol > 0)) throw new Error('The schematic is empty.');
    if (vol > 150e6) throw new Error('The schematic is too large to import (' + sx + '×' + sy + '×' + sz + ').');
    return { sizeX: sx, sizeY: sy, sizeZ: sz, palette: ['minecraft:air'], index: { 'minecraft:air': 0 }, data: new Uint16Array(vol) };
  }
  function volIdx(v, state) {
    let i = v.index[state];
    if (i === undefined) {
      if (AIR[baseName(state)]) return 0;
      i = v.palette.length;
      if (i > 65535) throw new Error('Too many different blocks.');
      v.palette.push(state);
      v.index[state] = i;
    }
    return i;
  }

  // ---- Litematica -----------------------------------------------------------------
  function readLitematic(root) {
    const regions = root.Regions || {};
    const names = Object.keys(regions);
    if (!names.length) throw new Error('This .litematic file has no regions.');
    // Work out the bounds of all regions.
    const boxes = names.map(function (n) {
      const r = regions[n];
      const pos = r.Position || { x: 0, y: 0, z: 0 }, size = r.Size || { x: 0, y: 0, z: 0 };
      const ax = Math.abs(size.x), ay = Math.abs(size.y), az = Math.abs(size.z);
      return {
        r: r, sx: ax, sy: ay, sz: az,
        x0: pos.x + (size.x < 0 ? size.x + 1 : 0),
        y0: pos.y + (size.y < 0 ? size.y + 1 : 0),
        z0: pos.z + (size.z < 0 ? size.z + 1 : 0),
      };
    });
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    boxes.forEach(function (b) {
      minX = Math.min(minX, b.x0); minY = Math.min(minY, b.y0); minZ = Math.min(minZ, b.z0);
      maxX = Math.max(maxX, b.x0 + b.sx - 1); maxY = Math.max(maxY, b.y0 + b.sy - 1); maxZ = Math.max(maxZ, b.z0 + b.sz - 1);
    });
    const v = makeVolume(maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1);
    boxes.forEach(function (b) {
      const pal = (b.r.BlockStatePalette || []).map(function (e) { return volIdx(v, stateString(e)); });
      const words = b.r.BlockStates;
      if (!words || !pal.length) return;
      const bits = Math.max(2, Math.ceil(Math.log2(pal.length)));
      const mask = (1 << bits) - 1;
      const total = b.sx * b.sy * b.sz;
      // words is [hi, lo] pairs; 32-bit word w (little-endian order) = long w>>1, lo when w even.
      const word = function (w) { const j = w >> 1; return (w & 1) ? words[j * 2] : words[j * 2 + 1]; };
      const maxWord = words.length;
      for (let i = 0; i < total; i++) {
        const bitPos = i * bits;
        const w = Math.floor(bitPos / 32);
        const off = bitPos - w * 32;
        if (w >= maxWord) break;
        let val = word(w) >>> off;
        if (off + bits > 32 && w + 1 < maxWord) val |= word(w + 1) << (32 - off);
        val &= mask;
        if (!val) continue;
        const p = pal[val];
        if (!p) continue;
        const x = i % b.sx, rest = (i - x) / b.sx, z = rest % b.sz, y = (rest - z) / b.sz;
        const gx = b.x0 + x - minX, gy = b.y0 + y - minY, gz = b.z0 + z - minZ;
        v.data[(gy * v.sizeZ + gz) * v.sizeX + gx] = p;
      }
    });
    const meta = root.Metadata || {};
    return { volume: v, name: meta.Name || '', author: meta.Author || '', format: 'Litematica (.litematic)' };
  }

  // ---- Sponge schematic (v1, v2, v3) ------------------------------------------------
  function readSchem(root) {
    const s = root.Schematic && typeof root.Schematic === 'object' && root.Schematic.Width !== undefined ? root.Schematic : root;
    if (s.Blocks && !s.Palette && s.Blocks.Palette === undefined && s.Materials) {
      throw new Error('Old MCEdit .schematic files (before Minecraft 1.13) are not supported. Re-save it as .schem with WorldEdit.');
    }
    const W = s.Width & 0xffff, H = s.Height & 0xffff, L = s.Length & 0xffff;
    let paletteObj, data;
    if (s.Blocks && s.Blocks.Palette) { paletteObj = s.Blocks.Palette; data = s.Blocks.Data; } // v3
    else { paletteObj = s.Palette; data = s.BlockData; } // v1 / v2
    if (!paletteObj || !data) throw new Error('This schematic has no block data.');
    const v = makeVolume(W, H, L);
    const map = [];
    Object.keys(paletteObj).forEach(function (k) { map[paletteObj[k]] = volIdx(v, normaliseState(k)); });
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let p = 0;
    const total = W * H * L;
    for (let i = 0; i < total && p < bytes.length; i++) {
      let val = 0, shift = 0, b;
      do { b = bytes[p++]; val |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80 && p < bytes.length);
      const st = map[val];
      if (!st) continue;
      // Sponge index: x + z * W + y * W * L (same as our volume order).
      v.data[i] = st;
    }
    const meta = s.Metadata || {};
    return { volume: v, name: meta.Name || '', author: meta.Author || '', format: 'Sponge schematic (.schem)' };
  }

  function normaliseState(k) {
    // Sort properties so the same block always gets the same key.
    const i = k.indexOf('[');
    let name = i >= 0 ? k.slice(0, i) : k;
    if (name.indexOf(':') < 0) name = 'minecraft:' + name;
    if (i < 0) return name;
    const props = k.slice(i + 1, k.lastIndexOf(']')).split(',').filter(Boolean).sort();
    return props.length ? name + '[' + props.join(',') + ']' : name;
  }

  // ---- Vanilla structure (.nbt) ------------------------------------------------------
  function readStructure(root) {
    const size = root.size;
    if (!size || size.length !== 3) throw new Error('This .nbt file is not a structure file.');
    const v = makeVolume(size[0], size[1], size[2]);
    const palette = root.palette || (root.palettes && root.palettes[0]) || [];
    const pal = palette.map(function (e) { return volIdx(v, stateString(e)); });
    (root.blocks || []).forEach(function (bl) {
      const st = pal[bl.state];
      if (!st || !bl.pos) return;
      const x = bl.pos[0], y = bl.pos[1], z = bl.pos[2];
      if (x < 0 || y < 0 || z < 0 || x >= v.sizeX || y >= v.sizeY || z >= v.sizeZ) return;
      v.data[(y * v.sizeZ + z) * v.sizeX + x] = st;
    });
    return { volume: v, name: '', author: root.author || '', format: 'Structure (.nbt)' };
  }

  // ---- Analysis ----------------------------------------------------------------------
  /**
   * Turn a block volume into map colors.
   * Returns {codes, w, h, blocks: {colorId: state}, materials, pixelState: Int32Array,
   *          palette, unknown: {state: count}, style, height, noobline}
   */
  function analyse(v) {
    const sx = v.sizeX, sy = v.sizeY, sz = v.sizeZ;
    const colorOfIdx = v.palette.map(colorOf);
    const invisible = v.palette.map(function (s) { return !!INVISIBLE[baseName(s)]; });
    const topY = new Int32Array(sx * sz).fill(-1);
    const topIdx = new Int32Array(sx * sz);
    for (let z = 0; z < sz; z++) {
      for (let x = 0; x < sx; x++) {
        for (let y = sy - 1; y >= 0; y--) {
          const p = v.data[(y * sz + z) * sx + x];
          if (p && !invisible[p]) { topY[z * sx + x] = y; topIdx[z * sx + x] = p; break; }
        }
      }
    }

    // Detect the noobline: an extra row on the north side.
    let noobline = false;
    if (sz > 1) {
      if (sz % 128 === 1) noobline = true;
      else if (sz % 128 !== 0) {
        const seen = {};
        let n = 0, filled = 0;
        for (let x = 0; x < sx; x++) {
          if (topY[x] >= 0) { filled++; if (!seen[topIdx[x]]) { seen[topIdx[x]] = 1; n++; } }
        }
        noobline = n === 1 && filled > 0;
      }
    }
    const z0 = noobline ? 1 : 0;
    const w = sx, h = sz - z0;
    const codes = new Uint8Array(w * h);
    const pixelState = new Int32Array(w * h);
    const unknown = {};
    const perColor = {};
    let staircase = false;
    for (let r = 0; r < h; r++) {
      const z = r + z0;
      for (let x = 0; x < w; x++) {
        const t = topY[z * sx + x];
        const i = r * w + x;
        if (t < 0) continue;
        const p = topIdx[z * sx + x];
        pixelState[i] = p;
        const cid = colorOfIdx[p];
        if (!cid) { const nm = baseName(v.palette[p]); unknown[nm] = (unknown[nm] || 0) + 1; continue; }
        let shade = 1;
        if (z > 0 && cid !== 12) {
          const n = topY[(z - 1) * sx + x];
          if (n >= 0) shade = t > n ? 2 : t < n ? 0 : 1;
        }
        if (shade !== 1) staircase = true;
        codes[i] = cid * 4 + shade;
        const pc = perColor[cid] || (perColor[cid] = {});
        pc[p] = (pc[p] || 0) + 1;
      }
    }

    // Most used block for each color (used when exporting again).
    const blocks = {};
    Object.keys(perColor).forEach(function (cid) {
      let best = 0, bestN = -1;
      Object.keys(perColor[cid]).forEach(function (p) { if (perColor[cid][p] > bestN) { bestN = perColor[cid][p]; best = +p; } });
      blocks[cid] = v.palette[best];
    });

    // Material counts: visible blocks = art (or noobline), everything else = hidden / support.
    const counts = {};
    let minY = sy, maxY = -1;
    for (let y = 0; y < sy; y++) {
      for (let z = 0; z < sz; z++) {
        for (let x = 0; x < sx; x++) {
          const p = v.data[(y * sz + z) * sx + x];
          if (!p) continue;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          const isTop = topY[z * sx + x] === y;
          const kind = isTop ? (z < z0 ? 'noobline' : 'art') : 'support';
          const key = v.palette[p] + '|' + kind;
          counts[key] = (counts[key] || 0) + 1;
        }
      }
    }
    const materials = Object.keys(counts).map(function (k) {
      const i = k.lastIndexOf('|');
      return { state: k.slice(0, i), kind: k.slice(i + 1), count: counts[k] };
    });
    const order = { art: 0, noobline: 1, support: 2 };
    materials.sort(function (a, b) { return order[a.kind] - order[b.kind] || b.count - a.count; });

    return {
      codes: codes, w: w, h: h, blocks: blocks, materials: materials, pixelState: pixelState,
      palette: v.palette, unknown: unknown, style: staircase ? 'staircase' : 'flat',
      height: maxY >= minY ? maxY - minY + 1 : 0, noobline: noobline,
      size: [sx, sy, sz],
    };
  }

  /** Parse a file (Uint8Array) and analyse it. */
  async function importFile(bytes, filename) {
    const raw = await NBT.decompress(bytes);
    const nbt = NBT.read(raw).value;
    const ext = (filename.split('.').pop() || '').toLowerCase();
    let parsed;
    if (nbt.Regions) parsed = readLitematic(nbt);
    else if (nbt.size && (nbt.blocks || nbt.palette || nbt.palettes)) parsed = readStructure(nbt);
    else if (nbt.Width !== undefined || (nbt.Schematic && nbt.Schematic.Width !== undefined)) parsed = readSchem(nbt);
    else if (ext === 'schematic' && nbt.Materials) throw new Error('Old MCEdit .schematic files (before Minecraft 1.13) are not supported. Re-save it as .schem with WorldEdit.');
    else throw new Error('Unknown file format. Supported: .litematic, .schem and .nbt (structure).');
    const res = analyse(parsed.volume);
    res.format = parsed.format;
    res.name = parsed.name;
    res.author = parsed.author;
    return res;
  }

  root.MapArtImport = { importFile: importFile, analyse: analyse, colorOf: colorOf, baseName: baseName };
})(typeof self !== 'undefined' ? self : this);
