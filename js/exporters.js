/*
 * Builds a 3D block structure from map color codes and writes it as
 * Sponge schematic (.schem), Litematica (.litematic), vanilla structure (.nbt)
 * or map item data (map_#.dat).
 */
(function (root) {
  'use strict';
  const NBT = root.NBT;

  function parseState(state) {
    const m = /^([^\[]+)(?:\[(.*)\])?$/.exec(state);
    const out = { name: m[1], props: null };
    if (m[2]) {
      out.props = {};
      m[2].split(',').forEach(function (kv) {
        const p = kv.split('=');
        out.props[p[0].trim()] = (p[1] || '').trim();
      });
    }
    return out;
  }

  function stateTag(state) {
    const p = parseState(state);
    const c = { Name: NBT.string(p.name) };
    if (p.props) {
      const props = {};
      Object.keys(p.props).forEach(function (k) { props[k] = NBT.string(p.props[k]); });
      c.Properties = NBT.compound(props);
    }
    return NBT.compound(c);
  }

  /**
   * opts: {
   *   colorBlocks: {colorId: blockState},
   *   blockInfo: {blockState: {g, s}},
   *   heightMethod: 'flat'|'classic'|'valley',
   *   support: 'none'|'needed'|'all',
   *   supportBlock, nooblineBlock
   * }
   */
  function buildStructure(codes, w, h, opts) {
    const H = root.MapArtConverter.computeHeights(codes, w, h, opts.heightMethod);
    const info = opts.blockInfo || {};
    const needsSupport = function (state) {
      if (opts.support === 'all') return true;
      if (opts.support === 'none') return false;
      const i = info[state];
      return !!(i && (i.g || i.s));
    };

    // Determine if any support is used (shifts everything up by one).
    let anySupport = false, maxH = 0;
    for (let z = 0; z <= h; z++) {
      for (let x = 0; x < w; x++) {
        const hh = H[z * w + x];
        if (hh > maxH) maxH = hh;
        if (z > 0 && hh >= 0 && !anySupport) {
          const code = codes[(z - 1) * w + x];
          if (code && needsSupport(opts.colorBlocks[code >> 2])) anySupport = true;
        }
      }
    }
    const baseY = anySupport ? 1 : 0;
    const sizeX = w, sizeZ = h + 1, sizeY = maxH + 1 + baseY;
    const volume = sizeX * sizeY * sizeZ;
    if (volume > 400e6) {
      throw new Error('The structure is too large (' + sizeX + '×' + sizeY + '×' + sizeZ +
        '). Try the "Valley" staircase, a flat build, or "One file per map".');
    }

    const palette = ['minecraft:air'];
    const paletteIndex = { 'minecraft:air': 0 };
    const counts = {};
    function idx(state) {
      let i = paletteIndex[state];
      if (i === undefined) {
        i = palette.length;
        palette.push(state);
        paletteIndex[state] = i;
      }
      return i;
    }
    const blocks = new Uint8Array(volume);
    function set(x, y, z, state, kind) {
      const i = (y * sizeZ + z) * sizeX + x;
      if (blocks[i] !== 0) return;
      blocks[i] = idx(state);
      const key = state + '|' + kind;
      counts[key] = (counts[key] || 0) + 1;
    }

    for (let z = 0; z <= h; z++) {
      for (let x = 0; x < w; x++) {
        const hh = H[z * w + x];
        if (hh < 0) continue;
        const y = hh + baseY;
        if (z === 0) {
          // Noobline: only needed if the first image pixel is not transparent.
          if (!codes[x]) continue;
          set(x, y, 0, opts.nooblineBlock, 'noobline');
          if (opts.support === 'all' && y > 0) set(x, y - 1, 0, opts.supportBlock, 'support');
          continue;
        }
        const code = codes[(z - 1) * w + x];
        if (!code) continue;
        const state = opts.colorBlocks[code >> 2];
        if (!state) continue;
        set(x, y, z, state, 'art');
        if (y > 0 && needsSupport(state)) set(x, y - 1, z, opts.supportBlock, 'support');
      }
    }
    if (palette.length > 255) throw new Error('Too many different blocks (max 255).');

    const materials = [];
    Object.keys(counts).forEach(function (k) {
      const p = k.split('|');
      materials.push({ state: p[0], kind: p[1], count: counts[k] });
    });
    materials.sort(function (a, b) { return b.count - a.count; });

    return {
      sizeX: sizeX, sizeY: sizeY, sizeZ: sizeZ,
      palette: palette, blocks: blocks, materials: materials,
      maxHeight: sizeY, heights: H,
    };
  }

  function nonAirCount(s) {
    let n = 0;
    for (let i = 0; i < s.blocks.length; i++) if (s.blocks[i]) n++;
    return n;
  }

  // ---- Sponge schematic v2 (.schem) ----------------------------------------------
  async function toSchem(s, dataVersion, meta) {
    const pal = {};
    s.palette.forEach(function (st, i) { pal[st] = NBT.int(i); });
    // Varint encoded block data (all indices < 128 fit in one byte, but encode properly).
    const out = new Uint8Array(s.blocks.length * 2);
    let p = 0;
    for (let i = 0; i < s.blocks.length; i++) {
      let v = s.blocks[i];
      while (v & ~0x7f) { out[p++] = (v & 0x7f) | 0x80; v >>>= 7; }
      out[p++] = v;
    }
    const root = NBT.compound({
      Version: NBT.int(2),
      DataVersion: NBT.int(dataVersion),
      Metadata: NBT.compound({
        Name: NBT.string(meta.name || 'Map Art'),
        Author: NBT.string(meta.author || 'MapArt Studio'),
        Date: NBT.long(Date.now()),
        WEOffsetX: NBT.int(0),
        WEOffsetY: NBT.int(0),
        WEOffsetZ: NBT.int(0),
      }),
      Width: NBT.short(s.sizeX),
      Height: NBT.short(s.sizeY),
      Length: NBT.short(s.sizeZ),
      Offset: NBT.intArray([0, 0, 0]),
      PaletteMax: NBT.int(s.palette.length),
      Palette: NBT.compound(pal),
      BlockData: NBT.byteArray(out.subarray(0, p)),
      BlockEntities: NBT.list(NBT.T.COMPOUND, []),
    });
    return NBT.gzip(NBT.write('Schematic', root));
  }

  // ---- Litematica (.litematic) -------------------------------------------------------
  async function toLitematic(s, dataVersion, meta, versionMinor) {
    const bits = Math.max(2, Math.ceil(Math.log2(s.palette.length)));
    const volume = s.blocks.length;
    const longs = Math.ceil((volume * bits) / 64);
    const words = new Uint32Array(longs * 2); // little-endian 32 bit words
    for (let i = 0; i < volume; i++) {
      const v = s.blocks[i];
      if (!v) continue;
      const bitPos = i * bits;
      const wi = Math.floor(bitPos / 32);
      const off = bitPos - wi * 32;
      words[wi] = (words[wi] | (v << off)) >>> 0;
      if (off + bits > 32) words[wi + 1] = (words[wi + 1] | (v >>> (32 - off))) >>> 0;
    }
    const pairs = new Uint32Array(longs * 2);
    for (let j = 0; j < longs; j++) {
      pairs[j * 2] = words[j * 2 + 1];
      pairs[j * 2 + 1] = words[j * 2];
    }
    const now = Date.now();
    const size = function () {
      return NBT.compound({ x: NBT.int(s.sizeX), y: NBT.int(s.sizeY), z: NBT.int(s.sizeZ) });
    };
    const regions = {};
    regions[meta.name || 'MapArt'] = NBT.compound({
      Position: NBT.compound({ x: NBT.int(0), y: NBT.int(0), z: NBT.int(0) }),
      Size: size(),
      BlockStatePalette: NBT.list(NBT.T.COMPOUND, s.palette.map(stateTag)),
      BlockStates: NBT.longArray(pairs),
      TileEntities: NBT.list(NBT.T.COMPOUND, []),
      Entities: NBT.list(NBT.T.COMPOUND, []),
      PendingBlockTicks: NBT.list(NBT.T.COMPOUND, []),
      PendingFluidTicks: NBT.list(NBT.T.COMPOUND, []),
    });
    const version = versionMinor >= 20.5 ? 6 : versionMinor >= 16 ? 5 : 4;
    const rootTag = {
      MinecraftDataVersion: NBT.int(dataVersion),
      Version: NBT.int(version),
      Metadata: NBT.compound({
        Name: NBT.string(meta.name || 'Map Art'),
        Author: NBT.string(meta.author || 'MapArt Studio'),
        Description: NBT.string(meta.description || 'Created with MapArt Studio'),
        RegionCount: NBT.int(1),
        TotalBlocks: NBT.int(nonAirCount(s)),
        TotalVolume: NBT.int(volume),
        TimeCreated: NBT.long(now),
        TimeModified: NBT.long(now),
        EnclosingSize: size(),
      }),
      Regions: NBT.compound(regions),
    };
    if (version >= 6) rootTag.SubVersion = NBT.int(1);
    return NBT.gzip(NBT.write('', NBT.compound(rootTag)));
  }

  // ---- Vanilla structure (.nbt) -----------------------------------------------------
  async function toStructure(s, dataVersion) {
    const blocks = [];
    for (let y = 0; y < s.sizeY; y++) {
      for (let z = 0; z < s.sizeZ; z++) {
        for (let x = 0; x < s.sizeX; x++) {
          const v = s.blocks[(y * s.sizeZ + z) * s.sizeX + x];
          if (!v) continue;
          blocks.push(NBT.compound({
            state: NBT.int(v),
            pos: NBT.list(NBT.T.INT, [NBT.int(x), NBT.int(y), NBT.int(z)]),
          }));
        }
      }
    }
    const rootTag = NBT.compound({
      DataVersion: NBT.int(dataVersion),
      size: NBT.list(NBT.T.INT, [NBT.int(s.sizeX), NBT.int(s.sizeY), NBT.int(s.sizeZ)]),
      palette: NBT.list(NBT.T.COMPOUND, s.palette.map(stateTag)),
      blocks: NBT.list(NBT.T.COMPOUND, blocks),
      entities: NBT.list(NBT.T.COMPOUND, []),
    });
    return NBT.gzip(NBT.write('', rootTag));
  }

  // ---- Map item data (map_#.dat) ------------------------------------------------------
  async function toMapDat(colors128, dataVersion, versionMinor) {
    const data = {
      scale: NBT.byte(0),
      dimension: versionMinor >= 16 ? NBT.string('minecraft:overworld') : NBT.byte(0),
      trackingPosition: NBT.byte(0),
      unlimitedTracking: NBT.byte(0),
      locked: NBT.byte(1),
      xCenter: NBT.int(0),
      zCenter: NBT.int(0),
      banners: NBT.list(NBT.T.COMPOUND, []),
      frames: NBT.list(NBT.T.COMPOUND, []),
      colors: NBT.byteArray(colors128),
    };
    const rootTag = NBT.compound({ data: NBT.compound(data), DataVersion: NBT.int(dataVersion) });
    return NBT.gzip(NBT.write('', rootTag));
  }

  /** Extract a sub rectangle of the codes array. */
  function crop(codes, w, x0, y0, cw, ch) {
    const out = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      out.set(codes.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + cw), y * cw);
    }
    return out;
  }

  root.MapArtExport = {
    parseState: parseState,
    buildStructure: buildStructure,
    toSchem: toSchem,
    toLitematic: toLitematic,
    toStructure: toStructure,
    toMapDat: toMapDat,
    crop: crop,
  };
})(typeof self !== 'undefined' ? self : this);
