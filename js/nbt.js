/*
 * Minimal NBT writer, gzip helper and ZIP (store) writer.
 */
(function (root) {
  'use strict';

  const T = {
    END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6,
    BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12,
  };

  // Tag constructors ---------------------------------------------------------
  const NBT = {
    T: T,
    byte: function (v) { return { type: T.BYTE, value: v }; },
    short: function (v) { return { type: T.SHORT, value: v }; },
    int: function (v) { return { type: T.INT, value: v }; },
    // Long: either a Number (safe integer) or {hi, lo} 32-bit halves.
    long: function (v) { return { type: T.LONG, value: v }; },
    float: function (v) { return { type: T.FLOAT, value: v }; },
    double: function (v) { return { type: T.DOUBLE, value: v }; },
    string: function (v) { return { type: T.STRING, value: String(v) }; },
    byteArray: function (v) { return { type: T.BYTE_ARRAY, value: v }; },
    intArray: function (v) { return { type: T.INT_ARRAY, value: v }; },
    // Long array stored as Uint32Array of [hi0, lo0, hi1, lo1, ...]
    longArray: function (pairs) { return { type: T.LONG_ARRAY, value: pairs }; },
    list: function (itemType, items) { return { type: T.LIST, itemType: itemType, value: items || [] }; },
    compound: function (obj) { return { type: T.COMPOUND, value: obj || {} }; },
  };

  // Writer -----------------------------------------------------------------
  function Writer(initial) {
    this.buf = new Uint8Array(initial || 1 << 16);
    this.view = new DataView(this.buf.buffer);
    this.pos = 0;
  }
  Writer.prototype.ensure = function (n) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf.subarray(0, this.pos));
    this.buf = nb;
    this.view = new DataView(nb.buffer);
  };
  Writer.prototype.u8 = function (v) { this.ensure(1); this.view.setInt8(this.pos, v); this.pos += 1; };
  Writer.prototype.i16 = function (v) { this.ensure(2); this.view.setInt16(this.pos, v); this.pos += 2; };
  Writer.prototype.u16 = function (v) { this.ensure(2); this.view.setUint16(this.pos, v); this.pos += 2; };
  Writer.prototype.i32 = function (v) { this.ensure(4); this.view.setInt32(this.pos, v); this.pos += 4; };
  Writer.prototype.u32 = function (v) { this.ensure(4); this.view.setUint32(this.pos, v >>> 0); this.pos += 4; };
  Writer.prototype.f32 = function (v) { this.ensure(4); this.view.setFloat32(this.pos, v); this.pos += 4; };
  Writer.prototype.f64 = function (v) { this.ensure(8); this.view.setFloat64(this.pos, v); this.pos += 8; };
  Writer.prototype.i64 = function (v) {
    if (typeof v === 'number') {
      const hi = Math.floor(v / 4294967296);
      const lo = v - hi * 4294967296;
      this.i32(hi | 0);
      this.u32(lo);
    } else {
      this.u32(v.hi);
      this.u32(v.lo);
    }
  };
  Writer.prototype.bytes = function (arr) {
    this.ensure(arr.length);
    this.buf.set(arr, this.pos);
    this.pos += arr.length;
  };
  Writer.prototype.str = function (s) {
    const enc = new TextEncoder().encode(s);
    this.u16(enc.length);
    this.bytes(enc);
  };
  Writer.prototype.result = function () { return this.buf.slice(0, this.pos); };

  function writePayload(w, tag) {
    const v = tag.value;
    switch (tag.type) {
      case T.BYTE: w.u8(v); break;
      case T.SHORT: w.i16(v); break;
      case T.INT: w.i32(v); break;
      case T.LONG: w.i64(v); break;
      case T.FLOAT: w.f32(v); break;
      case T.DOUBLE: w.f64(v); break;
      case T.STRING: w.str(v); break;
      case T.BYTE_ARRAY:
        w.i32(v.length);
        w.bytes(v instanceof Uint8Array ? v : new Uint8Array(v.buffer || v));
        break;
      case T.INT_ARRAY:
        w.i32(v.length);
        for (let i = 0; i < v.length; i++) w.i32(v[i]);
        break;
      case T.LONG_ARRAY: {
        const n = v.length >> 1;
        w.i32(n);
        w.ensure(n * 8);
        for (let i = 0; i < v.length; i++) {
          w.view.setUint32(w.pos, v[i]);
          w.pos += 4;
        }
        break;
      }
      case T.LIST:
        w.u8(v.length ? tag.itemType : (tag.itemType || T.END));
        w.i32(v.length);
        for (let i = 0; i < v.length; i++) writePayload(w, v[i]);
        break;
      case T.COMPOUND:
        Object.keys(v).forEach(function (k) {
          const child = v[k];
          if (child == null) return;
          w.u8(child.type);
          w.str(k);
          writePayload(w, child);
        });
        w.u8(T.END);
        break;
      default:
        throw new Error('Unknown NBT tag type ' + tag.type);
    }
  }

  /** Serialize a root compound with the given name to raw (uncompressed) bytes. */
  NBT.write = function (rootName, compound) {
    const w = new Writer();
    w.u8(T.COMPOUND);
    w.str(rootName || '');
    writePayload(w, compound);
    return w.result();
  };

  // Reader ---------------------------------------------------------------------
  /**
   * Parse uncompressed NBT bytes into plain JavaScript values:
   * compound -> object, list -> array, numbers -> Number (longs may lose
   * precision), byte array -> Int8Array, int array -> Int32Array,
   * long array -> Uint32Array of [hi, lo] pairs (same layout as the writer).
   * Returns {name, value} of the root tag.
   */
  NBT.read = function (bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dec = new TextDecoder('utf-8');
    let pos = 0;
    function need(n) { if (pos + n > bytes.length) throw new Error('Unexpected end of NBT data.'); }
    function str() {
      need(2);
      const len = view.getUint16(pos); pos += 2;
      need(len);
      const s = dec.decode(bytes.subarray(pos, pos + len)); pos += len;
      return s;
    }
    function payload(type, depth) {
      if (depth > 512) throw new Error('NBT data is nested too deeply.');
      let v, len, i;
      switch (type) {
        case T.BYTE: need(1); v = view.getInt8(pos); pos += 1; return v;
        case T.SHORT: need(2); v = view.getInt16(pos); pos += 2; return v;
        case T.INT: need(4); v = view.getInt32(pos); pos += 4; return v;
        case T.LONG: need(8); v = view.getInt32(pos) * 4294967296 + view.getUint32(pos + 4); pos += 8; return v;
        case T.FLOAT: need(4); v = view.getFloat32(pos); pos += 4; return v;
        case T.DOUBLE: need(8); v = view.getFloat64(pos); pos += 8; return v;
        case T.BYTE_ARRAY:
          need(4); len = view.getInt32(pos); pos += 4; need(len);
          v = new Int8Array(bytes.slice(pos, pos + len).buffer); pos += len; return v;
        case T.STRING: return str();
        case T.LIST: {
          need(5);
          const it = view.getUint8(pos); len = view.getInt32(pos + 1); pos += 5;
          const arr = new Array(Math.max(0, len));
          for (i = 0; i < len; i++) arr[i] = payload(it, depth + 1);
          return arr;
        }
        case T.COMPOUND: {
          const obj = {};
          for (;;) {
            need(1);
            const t = view.getUint8(pos); pos += 1;
            if (t === T.END) break;
            const k = str();
            obj[k] = payload(t, depth + 1);
          }
          return obj;
        }
        case T.INT_ARRAY:
          need(4); len = view.getInt32(pos); pos += 4; need(len * 4);
          v = new Int32Array(len);
          for (i = 0; i < len; i++) { v[i] = view.getInt32(pos); pos += 4; }
          return v;
        case T.LONG_ARRAY:
          need(4); len = view.getInt32(pos); pos += 4; need(len * 8);
          v = new Uint32Array(len * 2);
          for (i = 0; i < len * 2; i++) { v[i] = view.getUint32(pos); pos += 4; }
          return v;
        default:
          throw new Error('Unknown NBT tag type ' + type + ' – this does not look like a valid file.');
      }
    }
    need(1);
    const rootType = view.getUint8(pos); pos += 1;
    if (rootType !== T.COMPOUND) throw new Error('This file does not contain NBT data.');
    const name = str();
    return { name: name, value: payload(T.COMPOUND, 0) };
  };

  /** Decompress gzip / zlib data; uncompressed data is returned as is. */
  NBT.decompress = async function (bytes) {
    let format = null;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) format = 'gzip';
    else if (bytes[0] === 0x78 && (bytes[1] === 0x01 || bytes[1] === 0x5e || bytes[1] === 0x9c || bytes[1] === 0xda)) format = 'deflate';
    if (!format) return bytes;
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Your browser does not support DecompressionStream. Please use a recent Chrome, Edge, Firefox or Safari.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };

  // Gzip -----------------------------------------------------------------------
  NBT.gzip = async function (bytes) {
    if (typeof CompressionStream === 'undefined') {
      throw new Error('Your browser does not support CompressionStream. Please use a recent Chrome, Edge, Firefox or Safari.');
    }
    const cs = new CompressionStream('gzip');
    const stream = new Blob([bytes]).stream().pipeThrough(cs);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  };

  // ZIP (store only) -----------------------------------------------------------
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(data) {
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** files: [{name, data: Uint8Array}] -> Uint8Array (zip archive, no compression) */
  NBT.zip = function (files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    files.forEach(function (f) {
      const name = enc.encode(f.name);
      const data = f.data;
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, 0, true);
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), name, data);

      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, dosTime, true);
      cen.setUint16(14, dosDate, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, data.length, true);
      cen.setUint32(24, data.length, true);
      cen.setUint16(28, name.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);

      offset += 30 + name.length + data.length;
    });

    let cenSize = 0;
    central.forEach(function (p) { cenSize += p.length; });
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cenSize, true);
    end.setUint32(16, offset, true);

    const all = parts.concat(central, [new Uint8Array(end.buffer)]);
    let total = 0;
    all.forEach(function (p) { total += p.length; });
    const out = new Uint8Array(total);
    let pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  };

  root.NBT = NBT;
})(typeof self !== 'undefined' ? self : this);
