/* Web Worker: runs the image conversion off the main thread. */
importScripts('converter.js');

self.onmessage = function (e) {
  const msg = e.data;
  if (msg.type !== 'convert') return;
  try {
    let last = 0;
    const result = self.MapArtConverter.convert(msg.rgba, msg.opts, function (p) {
      const now = Date.now();
      if (now - last > 80) {
        last = now;
        self.postMessage({ type: 'progress', id: msg.id, progress: p });
      }
    });
    self.postMessage(
      { type: 'done', id: msg.id, codes: result.codes, preview: result.preview },
      [result.codes.buffer, result.preview.buffer]
    );
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, message: err && err.message ? err.message : String(err) });
  }
};
