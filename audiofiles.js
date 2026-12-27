/* Escritura WAV y lectura AIFF (Chrome no decodifica AIFF por sí solo) */
function encodeWav(channels, rate, bits = 24) {
  const nc = channels.length, len = channels[0].length, bytes = bits / 8;
  const size = len * nc * bytes, b = new ArrayBuffer(44 + size + (size & 1)), d = new DataView(b);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); d.setUint32(4, b.byteLength - 8, true); str(8, 'WAVE'); str(12, 'fmt ');
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, nc, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * nc * bytes, true);
  d.setUint16(32, nc * bytes, true); d.setUint16(34, bits, true); str(36, 'data'); d.setUint32(40, size, true);
  let o = 44; const max = 2 ** (bits - 1) - 1;
  for (let i = 0; i < len; i++) for (let c = 0; c < nc; c++) {
    const v = Math.round(Math.max(-1, Math.min(1, channels[c][i])) * max);
    for (let k = 0; k < bytes; k++) d.setUint8(o++, (v >> (8 * k)) & 255);
  }
  return new Blob([b], { type: 'audio/wav' });
}
function decodeAiff(buf) {
  const d = new DataView(buf);
  const id = o => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));
  if (buf.byteLength < 12 || id(0) !== 'FORM' || !/AIF[FC]/.test(id(8))) return null;
  let nc, frames, bits, rate, data, comp = 'NONE';
  for (let o = 12; o + 8 <= buf.byteLength;) {
    const tag = id(o), n = d.getUint32(o + 4), p = o + 8;
    if (tag === 'COMM') {
      nc = d.getUint16(p); frames = d.getUint32(p + 2); bits = d.getUint16(p + 6);
      const exp = (d.getUint16(p + 8) & 0x7fff) - 16383;
      rate = d.getUint32(p + 10) * 2 ** (exp - 31);
      if (id(8) === 'AIFC') comp = id(p + 18);
    } else if (tag === 'SSND') data = p + 8 + d.getUint32(p);
    o = p + n + (n & 1);
  }
  if (!nc || !data || !['NONE', 'sowt', 'twos'].includes(comp)) return null;
  const bytes = Math.ceil(bits / 8), le = comp === 'sowt';
  frames = Math.min(frames, Math.floor((buf.byteLength - data) / (nc * bytes)));
  const ch = Array.from({ length: nc }, () => new Float32Array(frames));
  for (let i = 0, o = data; i < frames; i++) for (let c = 0; c < nc; c++, o += bytes) {
    let v = 0;
    for (let k = 0; k < bytes; k++) v = v * 256 + d.getUint8(o + (le ? bytes - 1 - k : k));
    if (v >= 2 ** (bytes * 8 - 1)) v -= 2 ** (bytes * 8);
    ch[c][i] = v / 2 ** (bytes * 8 - 1);
  }
  return { ch, rate };
}
