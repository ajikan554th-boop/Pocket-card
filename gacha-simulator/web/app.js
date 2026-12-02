(() => {
'use strict';

/* ============================================================
   Util
   ============================================================ */
const $ = (s, r = document) => r.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/* ============================================================
   Kelangkaan
   ============================================================ */
const TIERS = [
  { key: 'C',  rank: 0, name: 'Common',     marks: ['d'],           aliases: ['c', 'common', 'biasa', '1'] },
  { key: 'U',  rank: 1, name: 'Uncommon',   marks: ['d', 'd'],      aliases: ['u', 'uncommon', 'bagus', '2'] },
  { key: 'R',  rank: 2, name: 'Rare',       marks: ['d', 'd', 'd'], aliases: ['r', 'rare', 'langka', '3'] },
  { key: 'SR', rank: 3, name: 'Super Rare', marks: ['s'],           aliases: ['sr', 'superrare', 'super', '4'] },
  { key: 'UR', rank: 4, name: 'Ultra Rare', marks: ['c'],           aliases: ['ur', 'ultrarare', 'ultra', 'legenda', 'legend', 'legendary', '5'] },
];
const TIER = Object.fromEntries(TIERS.map(t => [t.key, t]));

const DEFAULT_CFG = {
  title: 'Photo Pack',
  packName: 'Kenangan',
  card_folder_path: '',
  cardsPerPack: 5,
  levelup_rules: {
    C:  { next: 'U',  duplicates_required: 1 },
    U:  { next: 'R',  duplicates_required: 2 },
    R:  { next: 'SR', duplicates_required: 3 },
    SR: { next: 'UR', duplicates_required: 5 },
  },
  sound: true,
  packRates: { C: 78, U: 18, R: 4 },
};

function resolveTier(str) {
  const s = String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return null;
  return TIERS.find(t => t.aliases.includes(s)) || null;
}

function hash32(str) { // FNV-1a
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/* ============================================================
   State
   ============================================================ */
const S = {
  cfg: DEFAULT_CFG,
  cards: [],
  byId: new Map(),
  byTier: {},
  dir: '',
  save: null,
  screen: 'open',
  opening: false,
  sig: '',
  filter: 'all',
};

const LS_KEY = 'photopack.save.v1';
const emptySave = () => ({ v: 1, updated: 0, packs: 0, owned: {}, first: {}, history: [], muted: false });

async function loadSave() {
  let srv = null, loc = null;
  try { const r = await fetch('/api/save', { cache: 'no-store' }); if (r.ok) srv = await r.json(); } catch {}
  try { loc = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch {}
  const best = [srv, loc].filter(x => x && x.v === 1).sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
  return Object.assign(emptySave(), best || {});
}

let saveTimer = 0;
function persist(now) {
  S.save.updated = Date.now();
  try { localStorage.setItem(LS_KEY, JSON.stringify(S.save)); } catch {}
  const run = () => fetch('/api/save', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S.save),
  }).catch(() => {});
  clearTimeout(saveTimer);
  if (now) run(); else saveTimer = setTimeout(run, 250);
}

/* ============================================================
   Kartu dari folder
   ============================================================ */
function prettyName(id) {
  let n = id.split('/').pop().replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) n = id;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

function pickAutoTier(id) {
  const w = S.cfg.autoRarity || DEFAULT_CFG.autoRarity;
  const total = TIERS.reduce((a, t) => a + (w[t.key] || 0), 0) || 1;
  let r = (hash32(id) / 4294967296) * total;
  for (const t of TIERS) { r -= (w[t.key] || 0); if (r < 0) return t; }
  return TIERS[0];
}

function buildCardData(raw, overrides) {
  const ov = overrides[raw.id] || overrides[raw.id.split('/').pop()] || {};
  // Semua foto awalnya bernilai Common (C), kecuali ada override dari cards.json
  let tier = resolveTier(ov.rarity) || TIERS[0];
  return {
    id: raw.id,
    src: `${raw.url}?v=${raw.mtime}`,
    name: ov.name ? String(ov.name) : prettyName(raw.id),
    tier,
  };
}

async function fetchCards() {
  const r = await fetch('/api/cards', { cache: 'no-store' });
  if (!r.ok) throw new Error('api');
  const j = await r.json();
  let overrides = {};
  if (j.hasMeta) {
    try { const o = await fetch('/cards/cards.json', { cache: 'no-store' }); if (o.ok) overrides = await o.json(); } catch {}
  }
  return { dir: j.dir || '', list: j.cards.map(c => buildCardData(c, overrides)) };
}

function applyCards(list, dir) {
  S.cards = list;
  S.dir = dir;
  S.byId = new Map(list.map(c => [c.id, c]));
  S.byTier = Object.fromEntries(TIERS.map(t => [t.key, []]));
  list.forEach(c => S.byTier[c.tier.key].push(c));
  S.sig = list.map(c => c.id + '|' + c.tier.key + '|' + c.name + '|' + c.src).join('\n');
}

async function refreshCards(announce) {
  let res;
  try { res = await fetchCards(); } catch { return false; }
  const sig = res.list.map(c => c.id + '|' + c.tier.key + '|' + c.name + '|' + c.src).join('\n');
  if (sig === S.sig) return false;
  const before = new Set(S.cards.map(c => c.id));
  applyCards(res.list, res.dir);
  if (announce) {
    const added = res.list.filter(c => !before.has(c.id)).length;
    if (added > 0) toast(added === 1 ? '1 kartu baru ditambahkan ke pool' : `${added} kartu baru ditambahkan ke pool`);
  }
  renderPackFace();
  updateStats();
  if (S.screen === 'collection') renderCollection();
  return true;
}

/* ============================================================
   Gacha
   ============================================================ */
function weightedTier(rates, avail) {
  const entries = Object.entries(rates || {}).filter(([k, w]) => avail.has(k) && w > 0);
  if (!entries.length) {
    const a = [...avail];
    return a[Math.floor(Math.random() * a.length)];
  }
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of entries) { r -= w; if (r < 0) return k; }
  return entries[entries.length - 1][0];
}

function pullPack() {
  const n = clamp(parseInt(S.cfg.cardsPerPack, 10) || 5, 1, 10);
  const lateFrom = clamp(parseInt(S.cfg.lateSlotsFrom, 10) || 4, 1, 99);
  const avail = new Set(TIERS.filter(t => S.byTier[t.key].length).map(t => t.key));
  const used = new Set();
  const picks = [];
  const seenNow = new Set();
  for (let i = 0; i < n; i++) {
    const rates = i + 1 >= lateFrom ? S.cfg.ratesLate : S.cfg.ratesEarly;
    const key = weightedTier(rates, avail);
    const pool = S.byTier[key];
    let cands = pool.filter(c => !used.has(c.id));
    if (!cands.length) cands = pool;
    const card = cands[Math.floor(Math.random() * cands.length)];
    used.add(card.id);
    const isNew = !(S.save.owned[card.id] > 0) && !seenNow.has(card.id);
    seenNow.add(card.id);
    picks.push({ card, isNew });
  }
  return picks;
}

function commitPack(picks) {
  const now = Date.now();
  S.save.packs++;
  for (const { card } of picks) {
    S.save.owned[card.id] = (S.save.owned[card.id] || 0) + 1;
    if (!S.save.first[card.id]) S.save.first[card.id] = now;
  }
  S.save.history.unshift({ t: now, ids: picks.map(p => p.card.id) });
  S.save.history = S.save.history.slice(0, 50);
  persist(true);
  updateStats();
}

/* ============================================================
   Suara (disintesis, tanpa file)
   ============================================================ */
const Snd = {
  ctx: null,
  get on() { return S.cfg.sound !== false && !S.save.muted; },
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) this.ctx = new AC();
  },
  tone(freq, at, dur, o = {}) {
    if (!this.on || !this.ctx) return;
    const c = this.ctx, t = c.currentTime + at;
    const osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t + dur);
    const peak = o.gain ?? .14;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + .012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(c.destination);
    osc.start(t); osc.stop(t + dur + .05);
  },
  noise(dur, o = {}) {
    if (!this.on || !this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = o.type || 'bandpass';
    f.frequency.setValueAtTime(o.from || 1500, t);
    f.frequency.exponentialRampToValueAtTime(o.to || 4000, t + dur);
    const g = c.createGain(); g.gain.value = o.gain ?? .25;
    src.connect(f).connect(g).connect(c.destination);
    src.start(t);
  },
  tear() { this.noise(.42, { from: 900, to: 5200, gain: .32 }); this.tone(180, 0, .25, { type: 'triangle', slide: 70, gain: .12 }); },
  whoosh() { this.noise(.22, { type: 'lowpass', from: 1800, to: 300, gain: .12 }); },
  flip(rank) {
    const seq = [
      [520], [523, 784], [523, 659, 880], [523, 659, 784, 1047, 1319], [523, 659, 784, 1047, 1319, 1568, 2093],
    ][rank];
    seq.forEach((f, i) => this.tone(f, i * (rank >= 3 ? .07 : .09), rank >= 3 ? .5 : .22, { type: rank >= 3 ? 'triangle' : 'sine', gain: rank >= 3 ? .12 : .1 }));
    if (rank >= 4) this.noise(.9, { type: 'highpass', from: 6000, to: 9000, gain: .08 });
  },
};

/* ============================================================
   Efek partikel + kilat
   ============================================================ */
const FX = {
  cv: $('#fx'), ctx: null, ps: [], raf: 0, dpr: 1,
  palette: {
    C: ['#ffffff', '#dfe3ee'], U: ['#9ff5d4', '#ffffff'], R: ['#a9ceff', '#ffffff', '#6aa7ff'],
    SR: ['#e0c8ff', '#ffffff', '#b58cff', '#8ee8f2'], UR: ['#ffd96b', '#fff4c9', '#ff8fb7', '#8ee8f2', '#ffffff'],
  },
  resize() {
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.cv.width = innerWidth * this.dpr; this.cv.height = innerHeight * this.dpr;
    this.ctx = this.cv.getContext('2d'); this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  },
  burst(x, y, key, n, power = 1) {
    if (reduceMotion) return;
    if (!this.ctx) this.resize();
    const cols = this.palette[key] || this.palette.C;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (2 + Math.random() * 7) * power;
      this.ps.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2 * power,
        life: 0, max: 50 + Math.random() * 50, size: 3 + Math.random() * 6,
        col: cols[Math.floor(Math.random() * cols.length)], rot: Math.random() * 6, vr: (Math.random() - .5) * .3,
        star: Math.random() < .55,
      });
    }
    if (!this.raf) this.raf = requestAnimationFrame(() => this.tick());
  },
  tick() {
    const c = this.ctx;
    c.clearRect(0, 0, innerWidth, innerHeight);
    this.ps = this.ps.filter(p => p.life < p.max);
    for (const p of this.ps) {
      p.life++; p.x += p.vx; p.y += p.vy; p.vy += .13; p.vx *= .985; p.rot += p.vr;
      const a = 1 - p.life / p.max;
      c.save(); c.globalAlpha = Math.max(0, a); c.translate(p.x, p.y); c.rotate(p.rot); c.fillStyle = p.col;
      const s = p.size * (p.star ? 1 : .6);
      c.beginPath();
      if (p.star) { c.moveTo(0, -s * 1.5); c.lineTo(s * .35, -s * .35); c.lineTo(s * 1.5, 0); c.lineTo(s * .35, s * .35); c.lineTo(0, s * 1.5); c.lineTo(-s * .35, s * .35); c.lineTo(-s * 1.5, 0); c.lineTo(-s * .35, -s * .35); c.closePath(); }
      else c.arc(0, 0, s, 0, Math.PI * 2);
      c.fill(); c.restore();
    }
    if (this.ps.length) this.raf = requestAnimationFrame(() => this.tick());
    else { this.raf = 0; c.clearRect(0, 0, innerWidth, innerHeight); }
  },
};
addEventListener('resize', () => { if (FX.ctx) FX.resize(); });

function flash(color, strength = 1) {
  if (reduceMotion) return;
  const f = $('#flash');
  f.style.setProperty('--fc', color);
  f.style.opacity = String(.8 * strength);
  f.className = 'on';
  void f.offsetWidth;
  f.style.opacity = '';
  f.className = 'fade';
}

function shake() {
  if (reduceMotion) return;
  const a = $('#app'); a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake');
}

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ============================================================
   Komponen kartu
   ============================================================ */
function marksEl(tier) {
  const m = el('span', 'marks');
  m.setAttribute('aria-label', tier.name);
  tier.marks.forEach(k => m.appendChild(el('i', 'm ' + k)));
  return m;
}

function makeCard(card, o = {}) {
  const t = card.tier;
  const c = el('div', `card t-${t.key}` + (o.flipped ? ' flipped' : '') + (o.ghost ? ' ghost-card' : ''));
  c.dataset.id = card.id;
  const inner = el('div', 'inner');
  const back = el('div', 'face back');
  const front = el('div', 'face front');

  const art = el('div', 'art');
  if (o.ghost) {
    art.classList.add('ghost');
  } else {
    const img = new Image();
    img.alt = card.name; img.draggable = false; img.decoding = 'async';
    if (o.lazy) img.loading = 'lazy';
    img.onerror = () => { img.remove(); art.classList.add('broken'); art.dataset.name = card.name; };
    img.src = card.src;
    art.appendChild(img);
  }
  const plate = el('div', 'plate');
  plate.appendChild(el('span', 'nm', o.ghost ? '???' : card.name));
  plate.appendChild(marksEl(t));
  front.append(art, el('div', 'foil'), el('div', 'shine'), plate);
  if (o.isNew) front.appendChild(el('span', 'badge-new', 'Baru!'));

  inner.append(back, front);
  c.appendChild(inner);
  if (o.count > 1) c.appendChild(el('span', 'count', '×' + o.count));
  if (!o.ghost && o.tilt !== false) bindTilt(c);
  return c;
}

function bindTilt(c) {
  let raf = 0;
  c.addEventListener('pointermove', e => {
    if (!c.classList.contains('flipped')) return;
    const r = c.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / r.width, 0, 1), y = clamp((e.clientY - r.top) / r.height, 0, 1);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      c.classList.add('tilting');
      c.style.setProperty('--mx', x.toFixed(3));
      c.style.setProperty('--my', y.toFixed(3));
      c.style.setProperty('--rx', ((.5 - y) * 18).toFixed(2) + 'deg');
      c.style.setProperty('--ry', ((x - .5) * 18).toFixed(2) + 'deg');
      c.style.setProperty('--shine', '1');
    });
  });
  const reset = () => {
    cancelAnimationFrame(raf);
    c.classList.remove('tilting');
    c.style.setProperty('--rx', '0deg'); c.style.setProperty('--ry', '0deg'); c.style.setProperty('--shine', '0');
  };
  c.addEventListener('pointerleave', reset);
  c.addEventListener('pointercancel', reset);
}

/* ============================================================
   Pack: bentuk, sobekan
   ============================================================ */
function setupPackShapes() {
  const n = 22, a = 7;
  const bottom = [];
  for (let i = n; i >= 0; i--) bottom.push(`${(i / n * 100).toFixed(2)}% ${i % 2 ? `calc(100% - ${a}px)` : '100%'}`);
  const topZig = [];
  for (let i = 0; i <= n; i++) topZig.push(`${(i / n * 100).toFixed(2)}% ${i % 2 ? a + 'px' : '0'}`);
  const jag = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const off = (i % 2 ? 1 : -1) * (1 + Math.random() * 5);
    jag.push(`${(i / steps * 100).toFixed(2)}% calc(var(--sh) + ${off.toFixed(1)}px)`);
  }
  const root = document.documentElement.style;
  root.setProperty('--clip-closed', `polygon(0 0, 100% 0, ${bottom.join(', ')})`);
  root.setProperty('--clip-torn', `polygon(${jag.join(', ')}, ${bottom.join(', ')})`);
  root.setProperty('--clip-strip', `polygon(${topZig.join(', ')}, 100% 100%, 0 100%)`);
}

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function renderPackFace() {
  $('#packName').textContent = S.cfg.packName || '';
  const n = S.cards.length;
  $('#packFoot').textContent = n ? `${clamp(parseInt(S.cfg.cardsPerPack, 10) || 5, 1, 10)} kartu per pack` : '';
  const win = $('#packWindow');
  win.textContent = '';
  const pick = shuffled(S.cards).slice(0, 3);
  const pos = pick.length === 1 ? ['c'] : pick.length === 2 ? ['l', 'r'] : ['l', 'c', 'r'];
  if (!pick.length) win.appendChild(el('div', 'q', '?'));
  pick.forEach((c, i) => {
    const m = el('div', 'mini ' + pos[i]);
    const img = new Image(); img.alt = ''; img.draggable = false; img.decoding = 'async'; img.src = c.src;
    m.appendChild(img); win.appendChild(m);
  });
  const empty = n === 0;
  $('#emptyState').hidden = !empty;
  $('#cardsPath').textContent = S.dir || '';
  $('#packWrap').classList.toggle('disabled', empty);
  $('#packHint').hidden = empty;
  $('#btnQuickOpen').hidden = empty;
}

const Open = { drag: null, torn: false };

function setTear(p, dir) {
  const w = $('#packWrap');
  w.style.setProperty('--tear', p.toFixed(3));
  if (dir) {
    w.style.setProperty('--dir', dir);
    $('#packStrip').classList.toggle('left', dir < 0);
  }
}

function initPack() {
  const pack = $('#pack');
  pack.addEventListener('pointerdown', e => {
    if (Open.torn || S.opening || !S.cards.length) return;
    Snd.init();
    pack.setPointerCapture(e.pointerId);
    Open.drag = { x0: e.clientX, id: e.pointerId, dir: 1, p: 0, moved: false };
    pack.classList.add('dragging');
  });
  pack.addEventListener('pointermove', e => {
    const d = Open.drag; if (!d || Open.torn) return;
    const dx = e.clientX - d.x0;
    if (Math.abs(dx) > 6) d.moved = true;
    if (Math.abs(dx) > 3) d.dir = dx > 0 ? 1 : -1;
    d.p = clamp(Math.abs(dx) / (pack.getBoundingClientRect().width * .72), 0, 1);
    setTear(d.p, d.dir);
    if (d.p >= 1) { Open.drag = null; pack.classList.remove('dragging'); tearOpen(d.dir); }
  });
  const end = () => {
    const d = Open.drag; if (!d) return;
    Open.drag = null; pack.classList.remove('dragging');
    if (Open.torn) return;
    setTear(0);
    if (!d.moved) nudge();
  };
  pack.addEventListener('pointerup', end);
  pack.addEventListener('pointercancel', end);
  pack.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); quickOpen(); }
  });
  $('#btnQuickOpen').addEventListener('click', quickOpen);
}

function nudge() {
  const w = $('#packWrap');
  w.classList.remove('nudge'); void w.offsetWidth; w.classList.add('nudge');
  const h = $('#packHint');
  h.textContent = 'Tahan lalu geser ke samping di bagian atas pack';
}

function quickOpen() {
  if (Open.torn || S.opening || !S.cards.length) return;
  Snd.init();
  setTear(1, 1);
  tearOpen(1);
}

async function tearOpen(dir) {
  if (Open.torn) return;
  Open.torn = true; S.opening = true;
  $('#tabs').classList.add('hidden');
  await refreshCards(false);
  if (!S.cards.length) { resetPackStage(); return; }
  const picks = pullPack();
  commitPack(picks);

  const wrap = $('#packWrap');
  setTear(1, dir);
  Snd.tear();
  wrap.classList.add('opened');
  $('#packStrip').classList.add('gone');
  const b = $('#burst'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
  flash('#fff3cf', 1.0); // Intense flash
  shake(); // Intense shake
  const r = wrap.getBoundingClientRect();
  FX.burst(r.left + r.width / 2, r.top + r.height * .12, 'UR', 120, 1.5); // Way more particles
  FX.burst(r.left + r.width / 2, r.top + r.height * .12, 'SR', 60, 1.2);

  await sleep(reduceMotion ? 50 : 750);
  $('#packStage').classList.add('leaving');
  await sleep(reduceMotion ? 50 : 350);
  $('#packStage').hidden = true;
  startReveal(picks);
}

function resetPackStage() {
  const wrap = $('#packWrap');
  wrap.classList.remove('opened', 'nudge');
  wrap.classList.remove('enter'); void wrap.offsetWidth; wrap.classList.add('enter');
  $('#packStrip').classList.remove('gone', 'left');
  setTear(0, 1);
  setupPackShapes();
  Open.torn = false; Open.drag = null; S.opening = false;
  $('#packHint').textContent = 'Geser di bagian atas pack untuk membuka';
  renderPackFace();
  $('#packStage').classList.remove('leaving');
  $('#packStage').hidden = false;
  $('#revealStage').hidden = true;
  $('#summaryStage').hidden = true;
  $('#tabs').classList.remove('hidden');
}

/* ============================================================
   Reveal kartu satu per satu
   ============================================================ */
const RV = { picks: [], els: [], idx: 0, busy: false };

function startReveal(picks) {
  RV.picks = picks; RV.idx = 0; RV.busy = false; RV.els = [];
  const stack = $('#stack'); stack.textContent = '';
  const n = picks.length;
  picks.forEach((p, i) => {
    const c = makeCard(p.card, { isNew: p.isNew });
    const depth = n - 1 - i;
    c.style.setProperty('--z', String(n - i));
    c.style.setProperty('--ox', (depth ? (i % 2 ? 1 : -1) * Math.min(depth, 4) * 1.6 : 0) + 'px');
    c.style.setProperty('--oy', (-Math.min(depth, 4) * 1.5) + 'px');
    c.style.setProperty('--or', (depth ? (i % 2 ? 1 : -1) * Math.min(depth, 4) * .6 : 0) + 'deg');
    c.style.setProperty('--d', (i * .07) + 's');
    c.style.cursor = 'pointer';
    c.addEventListener('click', () => onStackTap(c));
    stack.appendChild(c);
    RV.els.push(c);
  });
  const dots = $('#dots'); dots.textContent = '';
  picks.forEach(() => dots.appendChild(el('i')));
  $('#revealStage').hidden = false;
  updateRevealUI();
}

function updateRevealUI() {
  RV.els.forEach((c, i) => {
    c.classList.toggle('under', i > RV.idx);
    c.classList.remove('hint');
  });
  const top = RV.els[RV.idx];
  if (top && !top.classList.contains('flipped') && RV.picks[RV.idx].card.tier.rank >= 3) top.classList.add('hint');
  [...$('#dots').children].forEach((d, i) => { d.className = i < RV.idx ? 'done' : i === RV.idx ? 'on' : ''; });
  $('#revealHint').textContent = top ? (top.classList.contains('flipped') ? 'Ketuk untuk lanjut' : 'Ketuk kartu untuk membalik') : '';
}

function onStackTap(c) {
  if (RV.busy || c !== RV.els[RV.idx]) return;
  Snd.init();
  if (!c.classList.contains('flipped')) flipTop(c); else dismissTop(c);
}

async function flipTop(c) {
  RV.busy = true;
  c.classList.remove('hint');
  c.classList.add('flipped');
  const pick = RV.picks[RV.idx], tier = pick.card.tier;
  $('#revealHint').textContent = `${tier.name}${pick.isNew ? ' · kartu baru' : ' · sudah dimiliki'}`;
  await sleep(reduceMotion ? 30 : 280);
  celebrate(tier, c);
  await sleep(reduceMotion ? 30 : 380);
  RV.busy = false;
  $('#revealHint').textContent = `${tier.name}${pick.isNew ? ' · kartu baru' : ' · sudah dimiliki'}  (ketuk untuk lanjut)`;
}

function celebrate(tier, c) {
  const r = c.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  Snd.flip(tier.rank);
  if (tier.rank === 2) FX.burst(x, y, tier.key, 22, .8);
  if (tier.rank === 3) { flash('#d9c2ff', .55); FX.burst(x, y, tier.key, 54, 1); }
  if (tier.rank === 4) { flash('#ffe9a8', .9); FX.burst(x, y, tier.key, 120, 1.3); setTimeout(() => FX.burst(x, y, 'UR', 60, 1), 260); shake(); }
}

async function dismissTop(c) {
  RV.busy = true;
  Snd.whoosh();
  c.classList.add('out');
  RV.idx++;
  updateRevealUI();
  await sleep(reduceMotion ? 30 : 420);
  RV.busy = false;
  if (RV.idx >= RV.els.length) showSummary();
}

function skipReveal() {
  if (RV.busy) return;
  RV.idx = RV.els.length;
  showSummary();
}

function showSummary() {
  $('#revealStage').hidden = true;
  const picks = RV.picks;
  const best = picks.reduce((a, p) => p.card.tier.rank > a.card.tier.rank ? p : a, picks[0]);
  const fresh = picks.filter(p => p.isNew).length;
  $('#sumTitle').textContent = best.card.tier.rank >= 3 ? `Dapat kartu ${best.card.tier.name.toLowerCase()}!` : 'Pack terbuka';
  $('#sumSub').textContent = fresh ? `${fresh} kartu baru, ${picks.length - fresh} sudah dimiliki` : 'Semua kartu sudah kamu miliki';
  const grid = $('#sumGrid'); grid.textContent = '';
  picks.forEach((p, i) => {
    const c = makeCard(p.card, { flipped: true, isNew: p.isNew });
    c.style.setProperty('--d', (i * .08) + 's');
    c.addEventListener('click', () => openViewer(p.card, picks.map(x => x.card)));
    grid.appendChild(c);
  });
  $('#summaryStage').hidden = false;
  $('#tabs').classList.remove('hidden');
  S.opening = false;
}

/* ============================================================
   Koleksi
   ============================================================ */
function ownedCount() { return S.cards.filter(c => S.save.owned[c.id] > 0).length; }

function updateStats() {
  $('#statOwned').textContent = S.cards.length ? `${ownedCount()}/${S.cards.length} kartu` : '';
}

function renderCollection() {
  const total = S.cards.length, own = ownedCount();
  $('#colProgress').textContent = total
    ? `${own} dari ${total} kartu · ${S.save.packs} pack dibuka`
    : 'Folder cards masih kosong';
  $('#colBar').style.width = total ? (own / total * 100) + '%' : '0%';
  $('#colBar').parentElement.setAttribute('aria-valuenow', total ? Math.round(own / total * 100) : 0);

  const chips = $('#chips'); chips.textContent = '';
  const mk = (key, label, marks, own, tot) => {
    const b = el('button', 'chip'); b.type = 'button';
    b.setAttribute('aria-pressed', String(S.filter === key));
    if (marks) b.appendChild(marksEl(marks)); else b.appendChild(el('span', null, label));
    b.appendChild(el('small', null, `${own}/${tot}`));
    b.addEventListener('click', () => { S.filter = key; renderCollection(); });
    chips.appendChild(b);
  };
  mk('all', 'Semua', null, own, total);
  TIERS.slice().reverse().forEach(t => {
    const list = S.byTier[t.key] || [];
    if (list.length) mk(t.key, t.name, t, list.filter(c => S.save.owned[c.id] > 0).length, list.length);
  });
  if (S.filter !== 'all' && !(S.byTier[S.filter] || []).length) S.filter = 'all';

  const only = $('#onlyOwned').checked, sort = $('#sortSel').value;
  let list = S.cards.filter(c => (S.filter === 'all' || c.tier.key === S.filter) && (!only || S.save.owned[c.id] > 0));
  const nm = (a, b) => a.name.localeCompare(b.name, 'id', { numeric: true });
  if (sort === 'name') list.sort(nm);
  else if (sort === 'newest') list.sort((a, b) => (S.save.first[b.id] || 0) - (S.save.first[a.id] || 0) || nm(a, b));
  else list.sort((a, b) => b.tier.rank - a.tier.rank || nm(a, b));

  const grid = $('#grid'); grid.textContent = '';
  if (!list.length) {
    grid.appendChild(el('p', 'none', total ? 'Belum ada kartu yang cocok dengan filter ini.' : 'Taruh foto ke folder cards untuk mulai mengoleksi.'));
    return;
  }
  const frag = document.createDocumentFragment();
  const ownedList = list.filter(c => S.save.owned[c.id] > 0);
  for (const c of list) {
    const count = S.save.owned[c.id] || 0;
    const t = makeCard(c, { flipped: true, ghost: !count, lazy: true, count });
    if (count) t.addEventListener('click', () => openViewer(c, ownedList));
    frag.appendChild(t);
  }
  grid.appendChild(frag);
}

/* ============================================================
   Penampil kartu: zoom scroll, geser, foto asli
   ============================================================ */
const View = {
  open: false, list: [], i: 0, mode: 'card',
  s: 1, x: 0, y: 0, MIN: .4, MAX: 12,
  ptrs: new Map(), pinch: null, drag: null, node: null, hintTimer: 0,

  init() {
    const st = $('#vstage');
    st.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    st.addEventListener('pointerdown', e => this.onDown(e));
    st.addEventListener('pointermove', e => this.onMove(e));
    st.addEventListener('pointerup', e => this.onUp(e));
    st.addEventListener('pointercancel', e => this.onUp(e));
    st.addEventListener('pointerleave', () => this.resetTilt());
    st.addEventListener('dblclick', e => this.onDbl(e));
    $('#btnCloseViewer').addEventListener('click', () => this.close());
    $('#vPrev').addEventListener('click', () => this.step(-1));
    $('#vNext').addEventListener('click', () => this.step(1));
    $('#zIn').addEventListener('click', () => this.zoomBy(1.4));
    $('#zOut').addEventListener('click', () => this.zoomBy(1 / 1.4));
    $('#zReset').addEventListener('click', () => this.reset(true));
    $('#zOne').addEventListener('click', () => this.oneToOne());
    document.getElementById('btnLevelUp')?.addEventListener('click', () => this.onLevelUp());
    $('#zRange').addEventListener('input', e => this.zoomBy(this.fromSlider(+e.target.value) / this.s));
    document.querySelectorAll('[data-vmode]').forEach(b => b.addEventListener('click', () => this.setMode(b.dataset.vmode)));
  },

  show(card, list) {
    this.list = list && list.length ? list : [card];
    this.i = Math.max(0, this.list.findIndex(c => c.id === card.id));
    this.mode = 'card';
    this.open = true;
    document.body.style.overflow = 'hidden';
    $('#viewer').hidden = false;
    this.syncMode();
    this.render();
    this.showHint();
    $('#btnCloseViewer').focus();
  },

  close() {
    this.open = false; this.ptrs.clear(); this.pinch = this.drag = null;
    $('#viewer').hidden = true;
    document.body.style.overflow = '';
    clearTimeout(this.hintTimer);
  },

  showHint() {
    const h = $('#vHint');
    h.textContent = matchMedia('(pointer: coarse)').matches
      ? 'Cubit untuk zoom · seret untuk menggeser · ketuk dua kali untuk zoom cepat'
      : 'Scroll untuk zoom · seret untuk menggeser · klik dua kali untuk zoom cepat';
    h.classList.remove('hide');
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => h.classList.add('hide'), 5500);
  },
  hideHint() { clearTimeout(this.hintTimer); $('#vHint').classList.add('hide'); },

  render() {
    const card = this.list[this.i];
    const pan = $('#vpan');
    pan.textContent = ''; this.node = null;
    if (this.mode === 'card') {
      this.node = makeCard(card, { flipped: true, tilt: false });
      pan.appendChild(this.node);
    } else {
      const img = new Image();
      img.className = 'vphoto'; img.alt = card.name; img.draggable = false; img.decoding = 'async';
      img.onload = () => this.meta();
      img.src = card.src;
      pan.appendChild(img);
    }
    this.s = 1; this.x = 0; this.y = 0;
    this.apply(false);
    this.meta();
    const many = this.list.length > 1;
    $('#vPrev').hidden = $('#vNext').hidden = !many;
  },

  meta() {
    const card = this.list[this.i];
    $('#vName').textContent = card.name;
    const m = $('#vMeta'); m.textContent = '';
    const tier = el('span', 'tier'); tier.append(marksEl(card.tier), document.createTextNode(card.tier.name));
    m.appendChild(tier);
    m.appendChild(el('span', null, `Dimiliki ${S.save.owned[card.id] || 0}×`));
    const first = S.save.first[card.id];
    if (first) m.appendChild(el('span', null, new Date(first).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })));
    const img = $('#vpan .vphoto');
    if (img && img.naturalWidth) m.appendChild(el('span', null, `${img.naturalWidth} × ${img.naturalHeight} px`));
    if (this.list.length > 1) m.appendChild(el('span', null, `${this.i + 1} / ${this.list.length}`));

    this.syncLevelUp(card);
  },

  syncLevelUp(card) {
    const btn = $('#btnLevelUp');
    if (!btn) return;

    // Pastikan card.tier terdefinisi
    if (!card.tier) {
        btn.hidden = true;
        return;
    }

    const r = levelUpRequirement(card);
    if (!r.next) {
      btn.hidden = true;
      return;
    }

    const have = S.save.owned[card.id] || 0;
    const ready = have >= r.need;

    // Tampilkan tombol dan perbarui teks
    btn.hidden = false;
    btn.textContent = ready ? `Level Up → ${TIER[r.next].name}` : `Butuh ${r.need}× (${have}/${r.need})`;
    btn.disabled = !ready;
    btn.classList.toggle('ready', ready);
  },

  syncMode() {
    document.querySelectorAll('[data-vmode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.vmode === this.mode)));
    $('#zOne').hidden = this.mode !== 'photo';
  },
  setMode(m) { if (m === this.mode) return; this.mode = m; this.syncMode(); this.render(); },
  step(d) { const n = this.list.length; if (n < 2) return; this.i = (this.i + d + n) % n; this.render(); },

  center() { const r = $('#vstage').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; },
  toSlider(s) { return Math.round(Math.log(s / this.MIN) / Math.log(this.MAX / this.MIN) * 1000); },
  fromSlider(v) { return this.MIN * Math.pow(this.MAX / this.MIN, v / 1000); },

  /* zoom dengan titik (px,py) layar tetap berada di bawah kursor */
  zoomAt(f, px, py, smooth = true) {
    const ns = clamp(this.s * f, this.MIN, this.MAX);
    if (ns === this.s) return;
    const [cx, cy] = this.center(), k = ns / this.s, rx = px - cx, ry = py - cy;
    this.x = rx - (rx - this.x) * k;
    this.y = ry - (ry - this.y) * k;
    this.s = ns;
    this.apply(smooth);
  },
  zoomBy(f) { const [cx, cy] = this.center(); this.zoomAt(f, cx, cy); },
  reset(smooth) { this.s = 1; this.x = 0; this.y = 0; this.apply(smooth); },

  oneToOne() {
    const img = $('#vpan .vphoto');
    if (!img || !img.naturalWidth || !img.offsetWidth) return;
    const target = clamp(img.naturalWidth / img.offsetWidth / (devicePixelRatio || 1), this.MIN, this.MAX);
    this.zoomBy(target / this.s);
  },

  /* Batas geser: kartu tidak boleh terseret makin jauh keluar layar.
     Posisi yang sudah di luar batas (hasil zoom ke kursor) tidak dipaksa balik. */
  panBy(dx, dy) {
    const p = $('#vpan'), st = $('#vstage');
    const w = p.offsetWidth * this.s, h = p.offsetHeight * this.s, vw = st.clientWidth, vh = st.clientHeight;
    const lim = (size, view, cur) => Math.max(Math.abs(size - view) / 2 + 80 + .2 * Math.min(size, view), Math.abs(cur));
    const mx = lim(w, vw, this.x), my = lim(h, vh, this.y);
    this.x = clamp(this.x + dx, -mx, mx);
    this.y = clamp(this.y + dy, -my, my);
  },

  apply(smooth) {
    if (this.s <= 1) { this.x = 0; this.y = 0; }
    const p = $('#vpan');
    p.classList.toggle('smooth', !!smooth);
    p.style.transform = `translate(${this.x.toFixed(1)}px, ${this.y.toFixed(1)}px) scale(${this.s.toFixed(4)})`;
    const zoomed = this.s > 1.02;
    $('#vstage').classList.toggle('zoomed', zoomed);
    $('#zVal').textContent = Math.round(this.s * 100) + '%';
    $('#zRange').value = this.toSlider(this.s);
    if (zoomed) this.tiltOff();
  },

  onWheel(e) {
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16; else if (e.deltaMode === 2) dy *= 400;
    dy = clamp(dy, -240, 240);
    this.zoomAt(Math.exp(-dy * (e.ctrlKey ? .01 : .0018)), e.clientX, e.clientY, true);
    this.hideHint();
  },

  onDbl(e) {
    if (this.s > 1.2) this.reset(true); else this.zoomAt(2.6 / this.s, e.clientX, e.clientY, true);
    this.hideHint();
  },

  onDown(e) {
    try { $('#vstage').setPointerCapture(e.pointerId); } catch {}
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      this.drag = null;
    } else if (this.ptrs.size === 1) {
      this.drag = { lx: e.clientX, ly: e.clientY };
    }
  },

  onMove(e) {
    const had = this.ptrs.has(e.pointerId);
    if (had) this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      this.zoomAt(d / this.pinch.d, mx, my, false);
      this.panBy(mx - this.pinch.mx, my - this.pinch.my);
      this.apply(false);
      this.pinch = { d, mx, my };
      this.hideHint();
      return;
    }
    if (this.drag && had && this.s > 1.02) {
      this.panBy(e.clientX - this.drag.lx, e.clientY - this.drag.ly);
      this.drag.lx = e.clientX; this.drag.ly = e.clientY;
      $('#vstage').classList.add('dragging');
      this.apply(false);
      this.hideHint();
      return;
    }
    this.hover(e);
  },

  onUp(e) {
    this.ptrs.delete(e.pointerId);
    $('#vstage').classList.remove('dragging');
    if (this.ptrs.size < 2) this.pinch = null;
    if (this.ptrs.size === 0) this.drag = null;
    else if (this.ptrs.size === 1) { const p = [...this.ptrs.values()][0]; this.drag = { lx: p.x, ly: p.y }; }
  },

  /* kilau holo mengikuti kursor; miring 3D hanya saat tidak di-zoom */
  hover(e) {
    const c = this.node; if (!c) return;
    const r = c.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) { this.resetTilt(); return; }
    c.style.setProperty('--mx', x.toFixed(3));
    c.style.setProperty('--my', y.toFixed(3));
    c.style.setProperty('--shine', '1');
    if (this.s <= 1.02) {
      c.classList.add('tilting');
      c.style.setProperty('--rx', ((.5 - y) * 18).toFixed(2) + 'deg');
      c.style.setProperty('--ry', ((x - .5) * 18).toFixed(2) + 'deg');
    } else this.tiltOff();
  },
  tiltOff() {
    const c = this.node; if (!c) return;
    c.classList.remove('tilting');
    c.style.setProperty('--rx', '0deg'); c.style.setProperty('--ry', '0deg');
  },
  resetTilt() { this.tiltOff(); if (this.node) this.node.style.setProperty('--shine', '0'); },

  key(e) {
    const map = {
      Escape: () => this.close(),
      '+': () => this.zoomBy(1.4), '=': () => this.zoomBy(1.4),
      '-': () => this.zoomBy(1 / 1.4), _: () => this.zoomBy(1 / 1.4),
      '0': () => this.reset(true),
      ArrowLeft: () => this.step(-1), ArrowRight: () => this.step(1),
    };
    const fn = map[e.key];
    if (fn) { e.preventDefault(); fn(); }
  },
};

function openViewer(card, list) { View.show(card, list); }

/* ============================================================
   Navigasi & event
   ============================================================ */
function go(name) {
  if (S.opening && name !== 'open') return;
  S.screen = name;
  $('#screen-open').hidden = name !== 'open';
  $('#screen-collection').hidden = name !== 'collection';
  document.querySelectorAll('.tab').forEach(t => {
    if (t.dataset.go === name) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (name === 'collection') { renderCollection(); refreshCards(false); }
}

function updateSoundBtn() {
  const b = $('#btnSound'), on = Snd.on;
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? 'Suara menyala' : 'Suara mati');
  $('#sndIcon').setAttribute('d', on
    ? 'M3 9v6h4l5 4V5L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z'
    : 'M3 9v6h4l5 4V5L7 9H3zm13.6 3 2.4-2.4-1.4-1.4-2.4 2.4-2.4-2.4-1.4 1.4 2.4 2.4-2.4 2.4 1.4 1.4 2.4-2.4 2.4 2.4 1.4-1.4-2.4-2.4z');
}

function bindUI() {
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => go(t.dataset.go)));
  $('#btnSkip').addEventListener('click', skipReveal);
  $('#btnAgain').addEventListener('click', () => { resetPackStage(); go('open'); });
  $('#btnToCol').addEventListener('click', () => { resetPackStage(); go('collection'); });
  $('#btnSound').addEventListener('click', () => {
    S.save.muted = !S.save.muted; persist(); updateSoundBtn();
    if (Snd.on) { Snd.init(); Snd.tone(660, 0, .15); }
  });
  $('#sortSel').addEventListener('change', renderCollection);
  $('#onlyOwned').addEventListener('change', renderCollection);
  View.init();
  Puzzle.init();
  const btnPlay = $('#btnPlayGame');
  if (btnPlay) {
    btnPlay.addEventListener('click', () => {
      const card = View.list[View.i];
      if (card) Puzzle.start(card);
    });
  }
  const btnLevelUp = $('#btnLevelUp');
  if (btnLevelUp) {
    btnLevelUp.addEventListener('click', () => {
      const card = View.list[View.i];
      if (card) Puzzle.doLevelUp(card);
    });
  }
  $('#btnReset').addEventListener('click', () => {
    if (!confirm('Hapus semua kartu yang sudah kamu dapatkan dan mulai dari awal?')) return;
    const muted = S.save.muted;
    S.save = emptySave(); S.save.muted = muted;
    persist(true); updateStats(); renderCollection();
    toast('Progres dihapus');
  });
  document.addEventListener('keydown', e => {
    if (View.open) { View.key(e); return; }
    if (!$('#revealStage').hidden && (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const c = RV.els[RV.idx]; if (c) onStackTap(c);
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !S.opening) refreshCards(true); });
  addEventListener('focus', () => { if (!S.opening) refreshCards(true); });
  setInterval(() => { if (document.visibilityState === 'visible' && !S.opening) refreshCards(true); }, 4000);
}

/* ============================================================
   Puzzle Jigsaw Game
   ============================================================ */
function levelUpRequirement(card) {
  const tiers = ['C', 'U', 'R', 'SR', 'UR'];
  const currentRank = tiers.indexOf(card.tier.key);
  if (currentRank >= tiers.length - 1) return { next: null, need: 0 };
  const requiredDuplicates = [1, 2, 3, 5][currentRank]; // C->U:1, U->R:2, R->SR:3, SR->UR:5
  return { next: tiers[currentRank + 1], need: requiredDuplicates + 1 };
}

const Puzzle = {
  open: false,
  card: null,
  img: null,
  diff: 'easy',
  cols: 3, rows: 4,
  pieces: [],
  seconds: 0,
  timerInterval: null,
  activePiece: null,
  startX: 0, startY: 0, pieceStartX: 0, pieceStartY: 0,

  init() {
    $('#pzClose').addEventListener('click', () => this.close());
    $('#pzCloseComplete').addEventListener('click', () => this.close());
    $('#pzPlayAgain').addEventListener('click', () => this.start(this.card));
    $('#pzShuffle').addEventListener('click', () => this.shufflePieces());
    $('#pzReset').addEventListener('click', () => this.start(this.card));
    $('#pzOriginal').addEventListener('click', () => {
      const hint = $('#pzHintImg');
      hint.hidden = !hint.hidden;
    });
    document.querySelectorAll('#pzDiff button').forEach(b => {
      b.addEventListener('click', () => {
        this.diff = b.dataset.diff;
        document.querySelectorAll('#pzDiff button').forEach(btn => btn.setAttribute('aria-pressed', String(btn === b)));
        this.setupGridSize();
        this.start(this.card);
      });
    });
  },

  setupGridSize() {
    const w = this.img ? this.img.naturalWidth : 3;
    const h = this.img ? this.img.naturalHeight : 4;
    const isPortrait = h >= w;

    if (this.diff === 'easy') {
      this.cols = isPortrait ? 3 : 4;
      this.rows = isPortrait ? 4 : 3;
    } else if (this.diff === 'medium') {
      this.cols = isPortrait ? 4 : 6;
      this.rows = isPortrait ? 6 : 4;
    } else {
      this.cols = isPortrait ? 6 : 8;
      this.rows = isPortrait ? 8 : 6;
    }
  },

  start(card) {
    this.card = card;
    this.open = true;
    $('#puzzle').hidden = false;
    $('#pzComplete').hidden = true;
    $('#pzName').textContent = card.name;
    $('#pzInfo').textContent = `Kesulitan: ${this.diff === 'easy' ? 'Mudah' : this.diff === 'medium' ? 'Sedang' : 'Sulit'}`;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.img = img;
      this.setupGridSize();
      this.initPuzzleBoard();
    };
    img.src = card.src;

    $('#pzHintImg').src = card.src;
    $('#pzHintImg').hidden = true;

    this.startTimer();
  },

  close() {
    this.open = false;
    $('#puzzle').hidden = true;
    clearInterval(this.timerInterval);
  },

  startTimer() {
    clearInterval(this.timerInterval);
    this.seconds = 0;
    $('#pzTimer').textContent = '00:00';
    this.timerInterval = setInterval(() => {
      this.seconds++;
      const m = String(Math.floor(this.seconds / 60)).padStart(2, '0');
      const s = String(this.seconds % 60).padStart(2, '0');
      $('#pzTimer').textContent = `${m}:${s}`;
    }, 1000);
  },

  initPuzzleBoard() {
    const board = $('#pzBoard');
    const target = $('#pzTarget');
    const grid = $('#pzGrid');
    const scatter = $('#pzScatter');
    grid.textContent = '';
    scatter.textContent = '';

    const boardRect = board.getBoundingClientRect();
    const maxW = boardRect.width * 0.55;
    const maxH = boardRect.height * 0.75;

    const imgW = this.img.naturalWidth;
    const imgH = this.img.naturalHeight;
    const scale = Math.min(maxW / imgW, maxH / imgH);

    const targetW = imgW * scale;
    const targetH = imgH * scale;

    const targetLeft = (boardRect.width - targetW) / 2;
    const targetTop = (boardRect.height - targetH) / 2;

    target.style.width = targetW + 'px';
    target.style.height = targetH + 'px';
    target.style.left = targetLeft + 'px';
    target.style.top = targetTop + 'px';

    const pieceW = targetW / this.cols;
    const pieceH = targetH / this.rows;

    this.pieces = [];
    let id = 0;

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const canvas = document.createElement('canvas');
        canvas.width = pieceW * devicePixelRatio;
        canvas.height = pieceH * devicePixelRatio;
        canvas.style.width = pieceW + 'px';
        canvas.style.height = pieceH + 'px';
        canvas.className = 'pz-piece';

        const ctx = canvas.getContext('2d');
        ctx.scale(devicePixelRatio, devicePixelRatio);

        const srcX = (c * imgW) / this.cols;
        const srcY = (r * imgH) / this.rows;
        const srcW = imgW / this.cols;
        const srcH = imgH / this.rows;

        ctx.drawImage(this.img, srcX, srcY, srcW, srcH, 0, 0, pieceW, pieceH);

        const piece = {
          id: id++,
          r, c,
          correctX: targetLeft + c * pieceW,
          correctY: targetTop + r * pieceH,
          placed: false,
          canvas
        };

        scatter.appendChild(canvas);
        this.pieces.push(piece);

        canvas.addEventListener('pointerdown', e => this.onPieceDown(e, piece));
      }
    }
    this.shufflePieces();
  },

  shufflePieces() {
    const board = $('#pzBoard');
    const boardRect = board.getBoundingClientRect();
    const target = $('#pzTarget');
    const tRect = target.getBoundingClientRect();
    const tLeft = tRect.left - boardRect.left;
    const tTop = tRect.top - boardRect.top;
    const tWidth = tRect.width;
    const tHeight = tRect.height;

    const unplaced = this.pieces.filter(p => !p.placed);
    unplaced.forEach(p => {
      let rx, ry;
      const side = Math.random();
      if (side < 0.5) {
        rx = Math.random() < 0.5 ? Math.random() * (tLeft - 30) : tLeft + tWidth + Math.random() * (boardRect.width - tLeft - tWidth - 80);
        ry = Math.random() * (boardRect.height - 80);
      } else {
        rx = Math.random() * (boardRect.width - 80);
        ry = Math.random() < 0.5 ? Math.random() * (tTop - 30) : tTop + tHeight + Math.random() * (boardRect.height - tTop - tHeight - 80);
      }
      p.canvas.style.left = Math.max(10, Math.min(boardRect.width - 90, rx)) + 'px';
      p.canvas.style.top = Math.max(10, Math.min(boardRect.height - 90, ry)) + 'px';
    });
  },

  onPieceDown(e, piece) {
    if (piece.placed) return;
    this.activePiece = piece;
    const canvas = piece.canvas;
    canvas.setPointerCapture(e.pointerId);

    this.startX = e.clientX;
    this.startY = e.clientY;

    const rect = canvas.getBoundingClientRect();
    const boardRect = $('#pzBoard').getBoundingClientRect();

    this.pieceStartX = rect.left - boardRect.left;
    this.pieceStartY = rect.top - boardRect.top;

    canvas.style.zIndex = 1000;

    const moveHandler = ev => {
      if (this.activePiece !== piece) return;
      const dx = ev.clientX - this.startX;
      const dy = ev.clientY - this.startY;
      canvas.style.left = (this.pieceStartX + dx) + 'px';
      canvas.style.top = (this.pieceStartY + dy) + 'px';
    };

    const upHandler = ev => {
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
      document.removeEventListener('pointermove', moveHandler);
      document.removeEventListener('pointerup', upHandler);

      const bRect = $('#pzBoard').getBoundingClientRect();
      const pRect = canvas.getBoundingClientRect();
      const curX = pRect.left - bRect.left;
      const curY = pRect.top - bRect.top;

      const dist = Math.hypot(curX - piece.correctX, curY - piece.correctY);

      if (dist < 45) {
        piece.placed = true;
        canvas.style.left = piece.correctX + 'px';
        canvas.style.top = piece.correctY + 'px';
        canvas.style.zIndex = 1;
        $('#pzGrid').appendChild(canvas);
        Snd.tone(800, 0, 0.1);

        // Level up logic based on duplicates
        if (this.pieces.every(pc => pc.placed)) {
          this.win();
        }
      } else {
        canvas.style.zIndex = 10;
      }
      this.activePiece = null;
    };

    document.addEventListener('pointermove', moveHandler);
    document.addEventListener('pointerup', upHandler);
  },

  win() {
    clearInterval(this.timerInterval);
    const m = String(Math.floor(this.seconds / 60)).padStart(2, '0');
    const s = String(this.seconds % 60).padStart(2, '0');
    $('#pzCompleteTime').textContent = `Waktu penyelesaian: ${m}:${s}`;
    $('#pzComplete').hidden = false;
    Snd.tone(523, 0, 0.2);
    Snd.tone(659, 0.2, 0.2);
    Snd.tone(784, 0.4, 0.4);
    FX.burst(innerWidth / 2, innerHeight / 2, 'UR', 120, 1.5);
    FX.burst(innerWidth / 2, innerHeight / 2, 'SR', 150, 1.5);

    // Auto level up when puzzle completed
    const cardCount = S.save.owned[this.card.id] || 0;
    this.doLevelUpLogic(this.card, cardCount);
  },

  doLevelUp(card) {
    const cardCount = S.save.owned[card.id] || 0;
    this.doLevelUpLogic(card, cardCount);
  },

  doLevelUpLogic(card, cardCount) {
    const r = levelUpRequirement(card);
    if (!r.next) {
      toast('Kartu sudah mencapai level maksimal!');
      return;
    }

    if (cardCount >= r.need) {
      card.tier = TIER[r.next];
      toast(`Level Up! ${card.name} sekarang ${card.tier.name}!`);

      // Efek visual & suara
      Snd.tone(523, 0, 0.15);
      Snd.tone(659, 0.15, 0.15);
      Snd.tone(784, 0.3, 0.3);
      FX.burst(innerWidth / 2, innerHeight / 2, 'UR', 100, 1.5);

      // Update data simpanan: kurangi jumlah kartu yang digunakan untuk level up
      S.save.owned[card.id] -= r.need;
      persist();

      // Update UI
      View.render();
      View.syncLevelUp(card); // Refresh tombol level up
    } else {
      toast(`Perlu ${r.need} duplikat (total) untuk level up ke ${TIER[r.next].name}!`);
    }
  }
};

/* ============================================================
   Mulai
   ============================================================ */
function fatal(html) {
  const f = $('#fatal'); f.innerHTML = html; f.hidden = false;
}

async function main() {
  if (location.protocol === 'file:') {
    fatal('<div><b>Jangan buka file ini langsung.</b><br>Jalankan <b>Mulai-Windows.bat</b> (atau <b>gacha-windows.exe</b>) di folder app,<br>lalu app akan terbuka di browser sendiri.</div>');
    return;
  }
  try {
    const r = await fetch('/config.json', { cache: 'no-store' });
    if (r.ok) S.cfg = Object.assign({}, DEFAULT_CFG, await r.json());
  } catch {}
  document.title = S.cfg.title;
  $('#gameTitle').textContent = S.cfg.title;

  S.save = await loadSave();
  let res;
  try { res = await fetchCards(); }
  catch { fatal('<div><b>Server app tidak merespons.</b><br>Pastikan jendela hitam (konsol) app masih terbuka,<br>atau jalankan ulang <b>Mulai-Windows.bat</b>.</div>'); return; }
  applyCards(res.list, res.dir);

  setupPackShapes();
  initPack();
  bindUI();
  renderPackFace();
  updateStats();
  updateSoundBtn();
  $('#packWrap').classList.add('enter');
}

main();
})();
