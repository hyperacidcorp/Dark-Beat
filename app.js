const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const say = t => { $('#status').textContent = t; };

/* ---------- definición de parámetros: [id, nombre, mín, máx, inicial, unidad, curva] ---------- */
const DEF = {}, params = {}, views = {};
const P = (id, name, min, max, def, unit = '', curve = 1, mod = true) => (DEF[id] = { id, name, min, max, def, unit, curve, mod }, params[id] = def, id);
const C = (id, name, def, options) => (DEF[id] = { id, name, def, options }, params[id] = def, id);
const T = (id, name, def) => (DEF[id] = { id, name, def, toggle: true }, params[id] = def, id);

const oscDef = o => [
  [P(o+'pos','Posición',0,1,.2,'%'), P(o+'scan','Barrido',-4,4,.25,'x'), P(o+'spray','Dispersión',0,1,.04,'%'), P(o+'start','Inicio',0,1,0,'%'), P(o+'end','Fin',0,1,1,'%')],
  [P(o+'size','Tamaño',.005,1,.12,'s',2.5), P(o+'srand','Azar tam.',0,1,.1,'%'), P(o+'density','Densidad',.5,200,25,'/s',2.5), P(o+'jitter','Irregular.',0,1,.2,'%'), P(o+'skew','Inclinación',0,1,.5,'%')],
  [P(o+'pitch','Tono',-48,48,0,'st'), P(o+'fine','Afinación',-100,100,0,'ct'), P(o+'prand','Azar tono',0,24,0,'st',2), P(o+'reverse','Reversa',0,1,0,'%')],
  [P(o+'level','Nivel',0,1,.7,'%'), P(o+'lrand','Azar nivel',0,1,0,'%'), P(o+'pan','Paneo',-1,1,0,''), P(o+'spread','Estéreo',0,1,.5,'%'), P(o+'root','Nota raíz',24,96,60,'nota',1,false)],
  [C(o+'shape','Ventana del grano',0,['Hann','Triangular','Tukey','Gauss','Percusiva','Inversa']),
   C(o+'quant','Cuantizar tono',0,['Libre','Cromática','Mayor','Menor','Pentatónica','Quintas','Octavas']),
   T(o+'keytrack','Seguir teclado',1), T(o+'freeze','Congelar barrido',0)]
];
const oscA = oscDef('a'), oscB = oscDef('b');
T('aon','Activado',1); T('bon','Activado',0);

const PAGES = {
  'Filtro': [[C('ftype','Tipo',1,['Sin filtro','Paso bajo','Paso banda','Paso alto','Rechaza banda'])],
    [P('cutoff','Corte',20,18000,12000,'Hz',3), P('res','Resonancia',0,1,.15,'%'), P('fenv','Env. a corte',-1,1,0,'',1,false), P('fkey','Seguim.',0,1,0,'%',1,false)]],
  'Envolventes': [['Amplitud'], [P('atk','Ataque',.001,8,.02,'s',3,false), P('dec','Caída',.01,8,.4,'s',3,false), P('sus','Sostén',0,1,.8,'%',1,false), P('rel','Relajación',.01,12,.6,'s',3,false), P('velsens','Sens. veloc.',0,1,.6,'%',1,false)],
    ['Modulación'], [P('matk','Ataque',.001,8,.5,'s',3,false), P('mdec','Caída',.01,8,1,'s',3,false), P('msus','Sostén',0,1,.5,'%',1,false), P('mrel','Relajación',.01,12,1,'s',3,false)]],
  'LFO': [1,2].flatMap(n => [['LFO '+n], [C('l'+n+'shape','Forma',0,['Seno','Triángulo','Sierra','Cuadrada','Aleatoria'])], [P('l'+n+'rate','Velocidad',.02,30,n===1?.3:4,'Hz',3,false), T('l'+n+'retrig','Reiniciar por nota',0)]]),
  'Matriz': [],
  'Efectos': [['Saturación'], [P('drive','Saturación',0,1,0,'%',1,false)], ['Eco'], [P('dmix','Mezcla',0,1,.15,'%',1,false), P('dtime','Tiempo',.02,1.5,.38,'s',2,false), P('dfb','Repetición',0,.92,.35,'%',1,false)],
    ['Reverberación'], [P('rmix','Mezcla',0,1,.25,'%',1,false), P('rsize','Duración',.3,8,2.5,'s',2,false)]],
  'Global': [[P('volume','Volumen',0,1,.6,'%',1,false), P('voices','Voces',1,8,6,'',1,false), P('glide','Portamento',0,2,0,'s',2,false), P('bendrange','Rango bend',0,24,2,'st',1,false)], [T('mono','Monofónico',0)],
    ['Macros (asignables en la matriz)'], [P('m1','Macro 1',0,1,0,'%',1,false), P('m2','Macro 2',0,1,0,'%',1,false), P('m3','Macro 3',0,1,0,'%',1,false), P('m4','Macro 4',0,1,0,'%',1,false)]]
};
P('voices','Voces',1,8,6,'',1,false); DEF.voices.step = 1; DEF.aroot.step = DEF.broot.step = DEF.bendrange.step = 1;

const SOURCES = ['—','LFO 1','LFO 2','Env. mod.','Velocidad','Rueda mod.','Aftertouch','Nota','Azar por nota','Macro 1','Macro 2','Macro 3','Macro 4'];
const DESTS = [['','—']].concat(Object.values(DEF).filter(d => d.mod && !d.options && !d.toggle).map(d => [d.id, (/^[ab]/.test(d.id) && d.id !== 'atk' ? d.id[0].toUpperCase() + ' · ' : '') + d.name]));
const blankMatrix = () => Array.from({ length: 8 }, () => ({ src: 0, dst: '', amt: 0 }));
let matrix = blankMatrix();

/* ---------- audio ---------- */
let ctx, synth, fx, master, ready;
function initAudio() {
  if (ready) { ctx.resume(); return ready; }
  ctx = new AudioContext({ latencyHint: 'interactive' });
  ctx.resume();
  ready = (async () => {
    await ctx.audioWorklet.addModule('engine.js');
    synth = new AudioWorkletNode(ctx, 'granular', { numberOfInputs: 0, outputChannelCount: [2] });
    synth.port.onmessage = e => { grainsNow = e.data.pos; };
    const g = () => ctx.createGain();
    fx = { in: g(), shaper: ctx.createWaveShaper(), delay: ctx.createDelay(2), fb: g(), dwet: g(), sum: g(), conv: ctx.createConvolver(), rwet: g() };
    master = ctx.createDynamicsCompressor(); master.threshold.value = -6; master.ratio.value = 12; master.attack.value = .003;
    synth.connect(fx.shaper); fx.shaper.connect(fx.sum);
    fx.shaper.connect(fx.delay); fx.delay.connect(fx.fb); fx.fb.connect(fx.delay); fx.delay.connect(fx.dwet); fx.dwet.connect(fx.sum);
    fx.sum.connect(master); fx.sum.connect(fx.conv); fx.conv.connect(fx.rwet); fx.rwet.connect(master);
    master.connect(ctx.destination);
    applyFx(true); push();
    samples.forEach((s, i) => s || (i === 0 && (samples[0] = demo())));
    samples.forEach((s, i) => s && sendSample(i));
    draw();
  })();
  ready.catch(e => say('No se pudo iniciar el audio: ' + e.message + '. La app debe abrirse por https o localhost.'));
  return ready;
}
let lastDrive, lastSize;
function applyFx(force) {
  if (!fx) return;
  const t = ctx.currentTime;
  if (force || lastDrive !== params.drive) {
    lastDrive = params.drive;
    const k = 1 + params.drive * 20, c = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; c[i] = params.drive ? Math.tanh(k * x) / Math.tanh(k) : x; }
    fx.shaper.curve = c;
  }
  fx.delay.delayTime.setTargetAtTime(params.dtime, t, .05); fx.fb.gain.setTargetAtTime(params.dfb, t, .02);
  fx.dwet.gain.setTargetAtTime(params.dmix, t, .02); fx.rwet.gain.setTargetAtTime(params.rmix, t, .02);
  if (force || lastSize !== params.rsize) {
    lastSize = params.rsize;
    const n = Math.floor(ctx.sampleRate * params.rsize), ir = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3) * .5; }
    fx.conv.buffer = ir;
  }
}
const post = m => synth && synth.port.postMessage(m);
let queued;
function push() {
  if (queued) return;
  queued = setTimeout(() => {
    queued = 0;
    post({ t: 'params', p: params });
    post({ t: 'matrix', m: matrix.map(m => {
      const d = DEF[m.dst];
      return { src: m.src, dst: m.dst, amt: m.amt, range: !d ? 0 : m.dst === 'cutoff' ? 6 : (d.max - d.min) };
    }) });
    applyFx();
  }, 15);
}

/* ---------- controles ---------- */
const toNorm = (d, v) => Math.pow((v - d.min) / (d.max - d.min), 1 / d.curve);
const fromNorm = (d, n) => { const v = d.min + Math.pow(Math.max(0, Math.min(1, n)), d.curve) * (d.max - d.min); return d.step ? Math.round(v) : v; };
const NOTES = ['Do','Do#','Re','Re#','Mi','Fa','Fa#','Sol','Sol#','La','La#','Si'];
const noteName = n => NOTES[n % 12] + (Math.floor(n / 12) - 1);
function fmt(d, v) {
  if (d.unit === '%') return Math.round(v * 100) + '%';
  if (d.unit === 'nota') return noteName(Math.round(v));
  if (d.unit === 's') return v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
  if (d.unit === 'Hz') return v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : v.toFixed(v < 10 ? 2 : 0) + ' Hz';
  return (d.step || Math.abs(v) >= 10 ? Math.round(v) : v.toFixed(2)) + ' ' + d.unit;
}
function set(id, v) { params[id] = v; views[id] && views[id](); push(); if (/pos|start|end/.test(id)) draw(); }

let learning = null, ccMap = {};
try { ccMap = JSON.parse(localStorage.getItem('cc') || '{}'); } catch {}
function control(id) {
  const d = DEF[id];
  if (d.toggle) {
    const b = el('button', { textContent: d.name, type: 'button' });
    b.onclick = () => set(id, params[id] ? 0 : 1);
    views[id] = () => { b.classList.toggle('on', !!params[id]); b.setAttribute('aria-pressed', !!params[id]); };
    views[id](); return b;
  }
  if (d.options) {
    const s = el('select', {}, ...d.options.map((o, i) => new Option(o, i)));
    s.onchange = () => set(id, +s.value);
    views[id] = () => { s.value = params[id]; }; views[id]();
    return el('label', { className: 'sel' }, d.name, s);
  }
  const small = el('small'), k = el('div', { className: 'knob', tabIndex: 0, title: 'Arrastra arriba o abajo. Doble toque: valor inicial. Mantén pulsado: aprender CC MIDI' },
    el('div', { className: 'dial' }, el('i')), el('b', { textContent: d.name }), small);
  k.setAttribute('role', 'slider'); k.setAttribute('aria-label', d.name);
  views[id] = () => { k.style.setProperty('--v', toNorm(d, params[id])); small.textContent = fmt(d, params[id]); k.setAttribute('aria-valuetext', small.textContent); };
  views[id]();
  let y, n, timer, lastTap = 0;
  k.onpointerdown = e => {
    k.setPointerCapture(e.pointerId); y = e.clientY; n = toNorm(d, params[id]);
    if (Date.now() - lastTap < 300) { set(id, d.def); n = toNorm(d, d.def); }
    lastTap = Date.now();
    timer = setTimeout(() => { learning = id; document.querySelectorAll('.learn').forEach(x => x.classList.remove('learn')); k.classList.add('learn'); say('Mueve un control de tu dispositivo MIDI para asignarlo a «' + d.name + '»'); }, 700);
  };
  k.onpointermove = e => {
    if (!k.hasPointerCapture(e.pointerId)) return;
    if (Math.abs(e.clientY - y) > 3) clearTimeout(timer);
    set(id, fromNorm(d, n + (y - e.clientY) / 180));
  };
  k.onpointerup = k.onpointercancel = () => clearTimeout(timer);
  k.oncontextmenu = e => e.preventDefault();
  k.onkeydown = e => { const s = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (s) { e.preventDefault(); set(id, d.step ? params[id] + s * d.step : fromNorm(d, toNorm(d, params[id]) + s * .02)); params[id] = Math.min(d.max, Math.max(d.min, params[id])); views[id](); } };
  return k;
}
function group(ids) {
  if (typeof ids[0] === 'string' && !DEF[ids[0]]) return el('h2', { textContent: ids[0] });
  const knobs = ids.every(i => !DEF[i].options && !DEF[i].toggle);
  return el('div', { className: knobs ? 'knobs' : 'bar' }, ...ids.map(control));
}
function buildOsc(sel, o, rows, title) {
  $(sel).append(el('div', { className: 'head' }, el('h2', { textContent: title }), control(o + 'on')), ...rows.map(group));
}
buildOsc('#oscA', 'a', oscA, 'Nube A'); buildOsc('#oscB', 'b', oscB, 'Nube B');

const matrixViews = [];
Object.entries(PAGES).forEach(([name, rows], i) => {
  const page = el('div', { hidden: i > 0 }, ...rows.map(group));
  if (name === 'Matriz') {
    page.append(el('div', { className: 'row' }, el('b', { textContent: 'Fuente' }), el('b', { textContent: 'Destino' }), el('b', { textContent: 'Cantidad (±)' })));
    for (let r = 0; r < 8; r++) {
      const s = el('select', { ariaLabel: 'Fuente' }, ...SOURCES.map((n, j) => new Option(n, j)));
      const d = el('select', { ariaLabel: 'Destino' }, ...DESTS.map(([v, n]) => new Option(n, v)));
      const a = el('input', { type: 'range', min: -1, max: 1, step: .005, ariaLabel: 'Cantidad' });
      s.onchange = () => { matrix[r].src = +s.value; push(); };
      d.onchange = () => { matrix[r].dst = d.value; push(); };
      a.oninput = () => { matrix[r].amt = +a.value; push(); };
      matrixViews.push(() => { s.value = matrix[r].src; d.value = matrix[r].dst; a.value = matrix[r].amt; });
      matrixViews[r](); page.append(el('div', { className: 'row' }, s, d, a));
    }
  }
  const tab = el('button', { textContent: name, className: i ? '' : 'on' });
  tab.onclick = () => { [...$('#pages').children].forEach(c => c.hidden = c !== page); [...$('#tabs').children].forEach(c => c.classList.toggle('on', c === tab)); };
  $('#tabs').append(tab); $('#pages').append(page);
});

/* ---------- muestras ---------- */
const samples = [null, null];
let slot = 0, grainsNow = [], peaks = [];
function demo() {
  const rate = ctx.sampleRate, n = rate * 4, d = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate; let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * 261.63 * h * t * (1 + .0006 * Math.sin(t * h))) / h * (.55 + .45 * Math.sin(t * h * .8 + h));
    d[i] = v * .22 * Math.min(1, i / 500, (n - i) / 500);
  }
  return { ch: [d], rate, name: 'Ejemplo (Do central)' };
}
function sendSample(i) { const s = samples[i]; post({ t: 'sample', i, ch: s.ch, rate: s.rate }); }
function setSample(i, s) {
  samples[i] = s; sendSample(i);
  set((i ? 'b' : 'a') + 'on', 1); draw();
}
async function decode(buf) {
  const aiff = decodeAiff(buf);
  if (aiff) return aiff;
  const a = await ctx.decodeAudioData(buf);
  return { ch: Array.from({ length: Math.min(2, a.numberOfChannels) }, (_, c) => a.getChannelData(c).slice()), rate: a.sampleRate };
}
async function loadBlob(blob, name, i = slot) {
  await initAudio();
  say('Cargando ' + name + '…');
  try {
    const s = await decode(await blob.arrayBuffer());
    const max = s.rate * 300;
    const cut = s.ch[0].length > max;
    s.ch = s.ch.slice(0, 2).map(c => cut ? c.slice(0, max) : c);
    s.name = name; setSample(i, s);
    say(name + ' cargado en la fuente ' + 'AB'[i] + (cut ? ' (solo los primeros 5 minutos)' : ''));
  } catch { say('El navegador no puede decodificar «' + name + '». Conviértelo a WAV, MP3, M4A, FLAC u OGG.'); }
}
$('#file').onchange = e => { const f = e.target.files[0]; if (f) loadBlob(f, f.name); e.target.value = ''; };
document.querySelectorAll('[data-slot]').forEach(b => b.onclick = () => {
  slot = +b.dataset.slot; document.querySelectorAll('[data-slot]').forEach(x => x.classList.toggle('on', x === b)); draw();
});

const cv = $('#wave'), g2 = cv.getContext('2d');
function draw() {
  const w = cv.width = cv.clientWidth * devicePixelRatio, h = cv.height = cv.clientHeight * devicePixelRatio;
  const s = samples[slot], o = slot ? 'b' : 'a', color = slot ? '#4fd1bd' : '#ff8a6b';
  $('#name').textContent = s ? s.name + ' · ' + (s.ch[0].length / s.rate).toFixed(1) + ' s' : 'Sin audio';
  if (!s) return;
  if (s.peakW !== w) {
    const step = s.ch[0].length / w;
    s.peaks = Array.from({ length: w }, (_, x) => { let m = 0; for (let i = x * step | 0; i < (x + 1) * step; i += Math.max(1, step / 200 | 0)) m = Math.max(m, Math.abs(s.ch[0][i] || 0)); return m; });
    s.peakW = w;
  }
  peaks = s.peaks; paint(color, o);
}
function paint(color, o) {
  const w = cv.width, h = cv.height;
  g2.clearRect(0, 0, w, h); g2.fillStyle = color;
  for (let x = 0; x < w; x++) { const a = peaks[x] * h * .46; g2.fillRect(x, h / 2 - a, 1, a * 2 || 1); }
  g2.fillStyle = 'rgba(13,18,32,.7)';
  const a = Math.min(params[o+'start'], params[o+'end']), b = Math.max(params[o+'start'], params[o+'end']);
  g2.fillRect(0, 0, a * w, h); g2.fillRect(b * w, 0, w, h);
  g2.fillStyle = '#fff'; g2.fillRect(params[o+'pos'] * w - 1, 0, 3, h);
  g2.fillStyle = '#ffd36b';
  for (const [i, p] of grainsNow) if (i === slot) g2.fillRect(p * w, h * (.1 + .8 * ((p * 977) % 1)), 5, 5);
}
let hadGrains = false;
(function frame() { if (samples[slot] && peaks.length && (grainsNow.length || hadGrains)) { paint(slot ? '#4fd1bd' : '#ff8a6b', slot ? 'b' : 'a'); hadGrains = grainsNow.length > 0; } requestAnimationFrame(frame); })();
cv.onpointerdown = cv.onpointermove = e => {
  if (e.type === 'pointerdown') { cv.setPointerCapture(e.pointerId); initAudio(); }
  if (!cv.hasPointerCapture(e.pointerId)) return;
  const r = cv.getBoundingClientRect();
  set((slot ? 'b' : 'a') + 'pos', Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
};
addEventListener('resize', draw);

/* ---------- grabador WAV ---------- */
let db;
const dbReady = new Promise(res => {
  try { const r = indexedDB.open('nube', 1); r.onupgradeneeded = () => r.result.createObjectStore('takes', { keyPath: 'name' }); r.onsuccess = () => res(db = r.result); r.onerror = () => res(); }
  catch { res(); }
});
const store = () => db.transaction('takes', 'readwrite').objectStore('takes');
function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name }); a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function addTake(name, blob) {
  const btn = (t, f) => el('button', { textContent: t, onclick: f });
  const li = el('li', {}, el('span', { textContent: name }),
    btn('A', () => loadBlob(blob, name, 0)), btn('B', () => loadBlob(blob, name, 1)),
    btn('Guardar WAV', () => download(blob, name)));
  const file = new File([blob], name, { type: 'audio/wav' });
  if (navigator.canShare?.({ files: [file] })) li.append(btn('Compartir', () => navigator.share({ files: [file] }).catch(() => {})));
  li.append(btn('Borrar', () => { if (confirm('¿Borrar ' + name + '?')) { db && store().delete(name); li.remove(); } }));
  $('#takes').prepend(li);
}
dbReady.then(() => { if (db) store().getAll().onsuccess = e => e.target.result.forEach(t => addTake(t.name, t.blob)); });

let recording = null;
async function record(kind, button) {
  if (recording) return recording.stop();
  recording = { stop() {} };
  let stream, source, tap, mute;
  try {
    await initAudio();
    if (kind === 'mic') {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      source = ctx.createMediaStreamSource(stream);
    } else source = master;
    tap = new AudioWorkletNode(ctx, 'tap'); mute = ctx.createGain(); mute.gain.value = 0;
    source.connect(tap); tap.connect(mute); mute.connect(ctx.destination);
  } catch (e) { recording = null; return say('No se pudo grabar: ' + (e.name === 'NotAllowedError' ? 'permite el acceso al micrófono' : e.message)); }
  const chunks = []; let frames = 0;
  const original = button.textContent; button.textContent = '■ Detener'; button.classList.add('on');
  tap.port.onmessage = e => {
    chunks.push(e.data); frames += e.data[0].length;
    if (chunks.length % 16 === 0) {
      let m = 0; for (const v of e.data[0]) m = Math.max(m, Math.abs(v));
      $('#meter').value = m;
      const s = frames / ctx.sampleRate | 0; $('#time').textContent = (s / 60 | 0) + ':' + String(s % 60).padStart(2, '0');
    }
    if (frames >= ctx.sampleRate * 300) recording.stop();
  };
  recording = { button, stop() {
    recording = null; tap.port.onmessage = null; source.disconnect(tap); tap.disconnect(); mute.disconnect();
    stream?.getTracks().forEach(t => t.stop());
    button.textContent = original; button.classList.remove('on'); $('#meter').value = 0;
    if (!chunks.length) return say('No llegó audio.');
    const ch = chunks[0].map((_, c) => { const out = new Float32Array(frames); let o = 0; for (const k of chunks) { out.set(k[c] || k[0], o); o += k[0].length; } return out; });
    const name = (kind === 'mic' ? 'Grabacion ' : 'Sintetizador ') + new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-') + '.wav';
    const blob = encodeWav(ch, ctx.sampleRate, +$('#bits').value);
    addTake(name, blob);
    if (db) store().put({ name, blob }).onerror = () => say('Sin espacio para conservarla: pulsa «Guardar WAV».');
    if (kind === 'mic') loadBlob(blob, name); else say('Grabado: ' + name);
  } };
}
$('#rec').onclick = () => record('mic', $('#rec'));
$('#resample').onclick = () => record('synth', $('#resample'));

/* ---------- notas y MIDI ---------- */
const keyEls = {};
let holding = false; const held = new Set();
async function noteOn(n, v = .8) { await initAudio(); post({ t: 'on', n, v }); keyEls[n]?.classList.add('down'); }
async function noteOff(n) { await initAudio(); post({ t: 'off', n }); keyEls[n]?.classList.remove('down'); }
function midi(d) {
  if (!d) return panic();
  const [st, a, b] = d, type = st & 0xf0;
  if (type === 0x90 && b) noteOn(a, b / 127);
  else if (type === 0x80 || type === 0x90) noteOff(a);
  else if (type === 0xe0) post({ t: 'bend', v: ((b << 7 | a) - 8192) / 8192 });
  else if (type === 0xd0) post({ t: 'touch', v: a / 127 });
  else if (type === 0xb0) {
    if (learning) {
      ccMap[a] = learning; say('CC ' + a + ' asignado a «' + DEF[learning].name + '»');
      try { localStorage.setItem('cc', JSON.stringify(ccMap)); } catch {}
      learning = null; document.querySelectorAll('.learn').forEach(x => x.classList.remove('learn'));
    }
    if (ccMap[a]) set(ccMap[a], fromNorm(DEF[ccMap[a]], b / 127));
    else if (a === 1) post({ t: 'wheel', v: b / 127 });
    if (a === 64) post({ t: 'pedal', v: b >= 64 });
    if (a === 120 || a === 123) panic();
  }
}
const midiState = t => { $('#midiState').textContent = t; };
$('#ble').onclick = async () => { initAudio(); try { await connectBle(midi, midiState); } catch (e) { if (e.name !== 'NotFoundError') say(e.message); } };
$('#usb').onclick = async () => { initAudio(); try { await connectWebMidi(midi, midiState); } catch (e) { say(e.message); } };
function panic() { post({ t: 'panic' }); held.clear(); Object.values(keyEls).forEach(k => k.classList.remove('down')); }
$('#panic').onclick = panic;

let octave = 4;
function keyboard() {
  const box = $('#keys'); box.textContent = ''; for (const k in keyEls) delete keyEls[k];
  const total = innerWidth < 600 ? 8 : 15, base = 12 * (octave + 1), w = 100 / total;
  let whites = 0;
  for (let n = base; whites < total; n++) {
    const black = [1,3,6,8,10].includes(n % 12), k = el('div', { className: 'key ' + (black ? 'k' : 'w') });
    k.style.left = (black ? whites * w - w * .3 : whites * w) + '%'; k.style.width = (black ? w * .6 : w) + '%';
    k.dataset.n = n; keyEls[n] = k; box.append(k); if (!black) whites++;
  }
  $('#octave').textContent = 'Desde ' + noteName(base);
}
const fingers = new Map();
$('#keys').onpointerdown = e => {
  const n = +e.target.dataset.n; if (!n) return;
  e.target.releasePointerCapture?.(e.pointerId);
  if (holding && held.has(n)) { held.delete(n); return noteOff(n); }
  if (holding) held.add(n); else fingers.set(e.pointerId, n);
  noteOn(n);
};
const lift = e => { const n = fingers.get(e.pointerId); if (n !== undefined) { fingers.delete(e.pointerId); noteOff(n); } };
addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
$('#hold').onclick = () => { holding = !holding; $('#hold').classList.toggle('on', holding); if (!holding) { held.forEach(noteOff); held.clear(); } };
$('#octDown').onclick = () => { panic(); octave = Math.max(1, octave - 1); keyboard(); };
$('#octUp').onclick = () => { panic(); octave = Math.min(7, octave + 1); keyboard(); };
keyboard(); addEventListener('resize', () => { if (!fingers.size) keyboard(); });

/* ---------- presets ---------- */
const FACTORY = {
  'Inicial': {},
  'Nube suave': { p: { asize: .35, adensity: 30, aspray: .15, ascan: .1, atk: 1.2, rel: 3, rmix: .5, rsize: 5 } },
  'Congelado': { p: { afreeze: 1, asize: .2, adensity: 45, aspray: .02, cutoff: 4000 }, m: [{ src: 1, dst: 'apos', amt: .05 }] },
  'Polvo rítmico': { p: { asize: .03, adensity: 12, ajitter: 0, ashape: 4, aprand: 12, aquant: 4, dmix: .45, atk: .005 } },
  'Reversa doble': { p: { areverse: 1, bon: 1, breverse: .5, bpitch: -12, blevel: .5, cutoff: 6000 } }
};
let user = {};
try { user = JSON.parse(localStorage.getItem('presets') || '{}'); } catch {}
function state() { return { p: { ...params }, m: matrix.map(x => ({ ...x })) }; }
function apply(s) {
  for (const id in DEF) {
    const d = DEF[id]; let v = +(s.p?.[id] ?? d.def);
    if (!Number.isFinite(v)) v = d.def;
    if (d.min !== undefined) v = Math.min(d.max, Math.max(d.min, v));
    if (d.options) v = Math.min(d.options.length - 1, Math.max(0, v | 0));
    params[id] = v; views[id]?.();
  }
  matrix = blankMatrix().map((row, i) => {
    const m = s.m?.[i];
    return m && DESTS.some(x => x[0] === m.dst) ? { src: Math.min(12, Math.max(0, m.src | 0)), dst: m.dst, amt: Math.max(-1, Math.min(1, +m.amt || 0)) } : row;
  });
  matrixViews.forEach(f => f()); push(); draw();
}
function list(sel) {
  $('#preset').replaceChildren(...Object.keys(FACTORY).map(n => new Option(n, 'f:' + n)), ...Object.keys(user).map(n => new Option('★ ' + n, 'u:' + n)));
  if (sel) $('#preset').value = sel;
}
$('#preset').onchange = e => { const [t, ...n] = e.target.value.split(':'); apply((t === 'f' ? FACTORY : user)[n.join(':')]); };
function keep(name, s) { user[name] = s; try { localStorage.setItem('presets', JSON.stringify(user)); } catch { say('No se pudo guardar; usa Exportar.'); } list('u:' + name); }
$('#save').onclick = () => { const n = prompt('Nombre del preset'); if (n) keep(n, state()); };
$('#expPreset').onclick = () => download(new Blob([JSON.stringify(state())], { type: 'application/json' }), 'preset nube.json');
$('#impPreset').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const s = JSON.parse(await f.text()); apply(s); keep(f.name.replace(/\.json$/i, ''), state()); } catch { say('Ese archivo no es un preset válido.'); }
  e.target.value = '';
};
list();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
