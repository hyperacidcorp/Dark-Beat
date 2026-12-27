/* Motor granular: corre en el hilo de audio (AudioWorklet). */
const MAXV = 8, MAXG = 220;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rnd = () => Math.random() * 2 - 1;
const SCALES = [null, [0,1,2,3,4,5,6,7,8,9,10,11], [0,2,4,5,7,9,11], [0,2,3,5,7,8,10], [0,3,5,7,10], [0,7], [0]];

function windowAt(shape, x, skew) {
  // skew desplaza el punto medio de la envolvente del grano
  const m = clamp(skew, 0.02, 0.98);
  const t = x < m ? 0.5 * x / m : 0.5 + 0.5 * (x - m) / (1 - m);
  switch (shape | 0) {
    case 1: return 1 - Math.abs(2 * t - 1);                       // triangular
    case 2: return t < .15 ? .5 - .5 * Math.cos(Math.PI * t / .15) : t > .85 ? .5 - .5 * Math.cos(Math.PI * (1 - t) / .15) : 1; // tukey
    case 3: { const d = (t - .5) / .17; return Math.exp(-.5 * d * d); } // gauss
    case 4: return Math.min(1, x * 100) * Math.exp(-5 * x) * Math.min(1, (1 - x) * 20);      // percusiva
    case 5: return Math.min(1, (1 - x) * 100) * Math.exp(-5 * (1 - x)) * Math.min(1, x * 20); // inversa
    default: return .5 - .5 * Math.cos(2 * Math.PI * t);          // hann
  }
}

class Env {
  constructor() { this.v = 0; this.s = 0; }
  on() { this.s = 1; }
  off() { if (this.s) this.s = 4; }
  step(dt, a, d, sus, r) {
    if (this.s === 1) { this.v += dt / Math.max(a, .001); if (this.v >= 1) { this.v = 1; this.s = 2; } }
    else if (this.s === 2) { this.v += (sus - this.v) * Math.min(1, dt * 5 / Math.max(d, .001)); }
    else if (this.s === 4) { this.v -= this.v * Math.min(1, dt * 6 / Math.max(r, .001)); if (this.v < .0005) { this.v = 0; this.s = 0; } }
    return this.v;
  }
}

class Voice {
  constructor() {
    this.note = -1; this.vel = 0; this.held = false; this.sus = false; this.age = 0;
    this.amp = new Env(); this.mod = new Env(); this.grains = [];
    this.next = [0, 0]; this.scan = [0, 0]; this.ic = [0, 0, 0, 0];
    this.phase = [0, 0]; this.sh = [rnd(), rnd()]; this.glide = 60; this.rand = 0;
  }
}

class Granular extends AudioWorkletProcessor {
  constructor() {
    super();
    this.p = {}; this.matrix = []; this.samples = [null, null];
    this.voices = Array.from({ length: MAXV }, () => new Voice());
    this.bend = 0; this.wheel = 0; this.touch = 0; this.pedal = false;
    this.clock = 0; this.stack = []; this.lastNote = 60; this.block = 0;
    this.port.onmessage = e => this.msg(e.data);
  }
  msg(m) {
    if (m.t === 'params') this.p = m.p;
    else if (m.t === 'matrix') this.matrix = m.m;
    else if (m.t === 'sample') {
      this.samples[m.i] = { ch: m.ch, len: m.ch[0].length, rate: m.rate };
      for (const v of this.voices) v.grains = v.grains.filter(g => g.i !== m.i);
    }
    else if (m.t === 'on') this.noteOn(m.n, m.v);
    else if (m.t === 'off') this.noteOff(m.n);
    else if (m.t === 'bend') this.bend = m.v;
    else if (m.t === 'wheel') this.wheel = m.v;
    else if (m.t === 'touch') this.touch = m.v;
    else if (m.t === 'pedal') { this.pedal = m.v; if (!m.v) for (const v of this.voices) if (v.sus) { v.sus = false; v.held = false; v.amp.off(); v.mod.off(); } }
    else if (m.t === 'panic') { this.stack = []; this.pedal = false; for (const v of this.voices) { v.amp = new Env(); v.mod = new Env(); v.grains = []; v.held = v.sus = false; } }
  }
  start(v, n, vel, legato) {
    v.note = n; v.vel = vel; v.held = true; v.sus = false; v.age = ++this.clock;
    if (!legato) {
      v.amp.on(); v.mod.on(); v.next = [0, 0]; v.scan = [0, 0]; v.rand = rnd();
      for (let k = 0; k < 2; k++) if (this.p['l' + (k + 1) + 'retrig']) v.phase[k] = 0;
    }
  }
  noteOn(n, vel) {
    const mono = this.p.mono;
    this.stack = this.stack.filter(x => x !== n); this.stack.push(n);
    let v;
    if (mono) {
      v = this.voices[0];
      const legato = v.held && v.amp.s > 0;
      if (!legato) v.glide = this.p.glide > 0 ? this.lastNote : n;
      this.start(v, n, vel, legato);
    } else {
      const max = clamp(this.p.voices | 0 || 6, 1, MAXV), pool = this.voices.slice(0, max);
      v = pool.find(x => x.note === n && x.amp.s) || pool.find(x => !x.amp.s) ||
          pool.slice().sort((a, b) => (a.held - b.held) || (a.age - b.age))[0];
      v.glide = this.p.glide > 0 ? this.lastNote : n;
      this.start(v, n, vel, false);
    }
    this.lastNote = n;
  }
  noteOff(n) {
    this.stack = this.stack.filter(x => x !== n);
    for (const v of this.voices) {
      if (v.note !== n || !v.held) continue;
      if (this.p.mono && this.stack.length) { v.note = this.stack[this.stack.length - 1]; this.lastNote = v.note; continue; }
      if (this.pedal) v.sus = true; else { v.held = false; v.amp.off(); v.mod.off(); }
    }
  }
  lfo(v, k, dt) {
    const pre = 'l' + (k + 1), p = this.p;
    v.phase[k] += (p[pre + 'rate'] || 0) * dt;
    if (v.phase[k] >= 1) { v.phase[k] %= 1; v.sh[k] = rnd(); }
    const x = v.phase[k];
    switch (p[pre + 'shape'] | 0) {
      case 1: return 1 - 4 * Math.abs(x - .5);
      case 2: return 2 * x - 1;
      case 3: return x < .5 ? 1 : -1;
      case 4: return v.sh[k];
      default: return Math.sin(2 * Math.PI * x);
    }
  }
  spawn(v, i, q, offset) {
    const s = this.samples[i], o = i ? 'b' : 'a';
    let total = 0; for (const x of this.voices) total += x.grains.length;
    if (total >= MAXG) return;
    let st = q('start'), en = q('end'); if (en < st) [st, en] = [en, st];
    const span = Math.max(en - st, .001);
    let pos = q('pos') + v.scan[i] + rnd() * q('spray') * .5;
    pos = st + ((((pos - st) / span) % 1) + 1) % 1 * span;
    let semi = q('pitch') + q('fine') / 100 + rnd() * q('prand');
    const sc = SCALES[this.p[o + 'quant'] | 0];
    if (sc) {
      const oct = Math.floor(semi / 12), r = semi - oct * 12;
      let best = 0, d = 99;
      for (const n of [...sc, 12]) if (Math.abs(n - r) < d) { d = Math.abs(n - r); best = n; }
      semi = oct * 12 + best;
    }
    const key = this.p[o + 'keytrack'] ? v.glide - this.p[o + 'root'] : 0;
    const bend = this.bend * (this.p.bendrange || 2);
    const ratio = Math.pow(2, (semi + key + bend) / 12) * s.rate / sampleRate;
    const dur = Math.max(32, Math.round(clamp(q('size') * (1 + rnd() * q('srand')), .005, 1) * sampleRate));
    const rev = Math.random() < q('reverse');
    const pan = clamp(q('pan') + rnd() * q('spread'), -1, 1), a = (pan + 1) * Math.PI / 4;
    const level = q('level') * (1 - Math.random() * q('lrand'));
    let idx = pos * (s.len - 1);
    if (rev) idx += dur * ratio;
    v.grains.push({ i, idx, inc: rev ? -ratio : ratio, t: 0, dur, gl: Math.cos(a) * level, gr: Math.sin(a) * level,
      wait: offset, shape: this.p[o + 'shape'], skew: q('skew') });
  }
  process(_, outputs) {
    const L = outputs[0][0], R = outputs[0][1] || L, N = L.length, p = this.p;
    L.fill(0); R.fill(0);
    if (p.volume === undefined) return true;
    const dt = N / sampleRate;
    let lead = null;
    for (const v of this.voices) {
      if (!v.amp.s) { v.grains.length = 0; continue; }
      if (!lead || v.age > lead.age) lead = v;
      const prev = v.amp.v;
      const amp = v.amp.step(dt, p.atk, p.dec, p.sus, p.rel);
      const env = v.mod.step(dt, p.matk, p.mdec, p.msus, p.mrel);
      const src = [0, this.lfo(v, 0, dt), this.lfo(v, 1, dt), env, v.vel, this.wheel, this.touch, (v.note - 60) / 36, v.rand,
        p.m1, p.m2, p.m3, p.m4];
      const mods = {};
      for (const m of this.matrix) if (m.src && m.dst) mods[m.dst] = (mods[m.dst] || 0) + src[m.src] * m.amt * m.range;
      const get = (id, lo, hi) => mods[id] ? clamp(p[id] + mods[id], lo, hi) : p[id];
      const LIM = { pos:[0,1], start:[0,1], end:[0,1], spray:[0,1], scan:[-4,4], size:[.005,1], srand:[0,1], density:[.5,200],
        jitter:[0,1], pitch:[-48,48], fine:[-100,100], prand:[0,24], reverse:[0,1], skew:[0,1], pan:[-1,1], spread:[0,1], level:[0,1], lrand:[0,1] };
      if (p.glide > 0) v.glide += (v.note - v.glide) * Math.min(1, dt * 5 / p.glide); else v.glide = v.note;
      for (let i = 0; i < 2; i++) {
        const s = this.samples[i], o = i ? 'b' : 'a';
        if (!s || !p[o + 'on']) continue;
        const q = k => get(o + k, LIM[k][0], LIM[k][1]);
        if (!p[o + 'freeze']) v.scan[i] += q('scan') * dt * s.rate / s.len;
        const density = q('density');
        while (v.next[i] < N) {
          this.spawn(v, i, q, Math.max(0, v.next[i] | 0));
          v.next[i] += sampleRate / density * Math.max(.05, 1 + rnd() * q('jitter'));
        }
        v.next[i] -= N;
      }
      const bl = new Float32Array(N), br = new Float32Array(N);
      for (let g = v.grains.length - 1; g >= 0; g--) {
        const gr = v.grains[g], s = this.samples[gr.i];
        const cl = s.ch[0], cr = s.ch[1] || cl;
        let n = gr.wait; gr.wait = 0;
        for (; n < N && gr.t < gr.dur; n++, gr.t++) {
          const i0 = Math.floor(gr.idx);
          if (i0 >= 0 && i0 < s.len - 1) {
            const f = gr.idx - i0, w = windowAt(gr.shape, gr.t / gr.dur, gr.skew);
            bl[n] += (cl[i0] + (cl[i0 + 1] - cl[i0]) * f) * w * gr.gl;
            br[n] += (cr[i0] + (cr[i0 + 1] - cr[i0]) * f) * w * gr.gr;
          }
          gr.idx += gr.inc;
        }
        if (gr.t >= gr.dur) v.grains.splice(g, 1);
      }
      // filtro de estado variable por voz
      const oct = p.fenv * env * 6 + p.fkey * (v.note - 60) / 12;
      const base = p.cutoff * Math.pow(2, oct + (mods.cutoff || 0));
      const fc = clamp(base, 20, sampleRate * .45);
      const g = Math.tan(Math.PI * fc / sampleRate), k = 2 - 1.95 * get('res', 0, 1);
      const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
      const type = p.ftype | 0, gain = 1 - p.velsens * (1 - v.vel);
      for (let c = 0; c < 2; c++) {
        const buf = c ? br : bl, out = c ? R : L;
        let e1 = v.ic[c * 2], e2 = v.ic[c * 2 + 1];
        for (let n = 0; n < N; n++) {
          const x = buf[n], v3 = x - e2, v1 = a1 * e1 + a2 * v3, v2 = e2 + a2 * e1 + a3 * v3;
          e1 = 2 * v1 - e1; e2 = 2 * v2 - e2;
          const y = type === 0 ? x : type === 1 ? v2 : type === 2 ? k * v1 : type === 3 ? x - k * v1 - v2 : x - k * v1;
          out[n] += y * (prev + (amp - prev) * n / N) * gain;
        }
        v.ic[c * 2] = e1; v.ic[c * 2 + 1] = e2;
      }
    }
    const vol = p.volume;
    for (let n = 0; n < N; n++) { L[n] *= vol; if (R !== L) R[n] *= vol; }
    if (++this.block % 12 === 0) {
      const pos = [];
      if (lead) for (const g of lead.grains) if (pos.length < 60) pos.push([g.i, g.idx / this.samples[g.i].len]);
      this.port.postMessage({ pos });
    }
    return true;
  }
}
registerProcessor('granular', Granular);

/* Captura PCM sin compresión para grabar en WAV */
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const i = inputs[0];
    if (i.length) this.port.postMessage(i.slice(0, 2).map(c => c.slice()));
    return true;
  }
}
registerProcessor('tap', Tap);
