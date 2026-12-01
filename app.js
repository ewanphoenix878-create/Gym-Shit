'use strict';

/* ================= Game rules ================= */

const CLASSES = {
  warrior: { name: 'Warrior', icon: '⚔️', desc: '+10% XP on weightlifting', bonus: { strength: 0.10, cardio: 0 } },
  rogue:   { name: 'Rogue',   icon: '🗡️', desc: '+10% XP on cardio',        bonus: { strength: 0, cardio: 0.10 } },
  ranger:  { name: 'Ranger',  icon: '🏹', desc: '+5% XP on weights and cardio', bonus: { strength: 0.05, cardio: 0.05 } },
};

const PRESETS = {
  strength: ['Bench press', 'Squat', 'Deadlift', 'Overhead press', 'Barbell row', 'Pull-ups', 'Lat pulldown',
             'Dumbbell curl', 'Tricep pushdown', 'Leg press', 'Lunges', 'Push-ups', 'Dips', 'Romanian deadlift'],
  cardio:   ['Running', 'Treadmill', 'Cycling', 'Rowing', 'Stairmaster', 'Elliptical', 'Swimming', 'Walking', 'HIIT', 'Skipping'],
};

const LB_TO_KG = 0.453592;

// Strength: per set = 5 + reps + (reps * kg / 100). Bodyweight still counts.
// e.g. 3 x 10 @ 60kg -> 3 * (5 + 10 + 6) = 63 XP
function strengthBaseXp(sets) {
  return sets.reduce((sum, s) => sum + 5 + s.reps + (s.reps * s.weightKg) / 100, 0);
}
// Cardio: 4 XP/minute + 5 XP/km. e.g. 30 min, 5 km -> 145 XP
function cardioBaseXp(minutes, km) {
  return minutes * 4 + (km || 0) * 5;
}

// XP needed to go from `level` to `level + 1`
function xpForLevel(level) { return 100 + (level - 1) * 50; }

function levelFromXp(total) {
  let level = 1, rest = total;
  while (rest >= xpForLevel(level)) { rest -= xpForLevel(level); level++; }
  return { level, into: rest, need: xpForLevel(level) };
}

const TITLES = [
  [1, 'Gym Peasant'], [3, 'Squire of Sweat'], [5, 'Iron Initiate'], [8, 'Rep Knight'],
  [12, 'Champion of Gains'], [16, 'Plate Lord'], [20, 'Legend of the Rack'], [30, 'Mythic Titan'],
];
function titleFor(level) {
  let t = TITLES[0][1];
  for (const [lv, name] of TITLES) if (level >= lv) t = name;
  return t;
}

const ACHIEVEMENTS = [
  { id: 'first',   icon: '🐣', name: 'First Blood',    desc: 'Log your first exercise',     test: s => s.entries.length >= 1 },
  { id: 'ten',     icon: '📜', name: 'Regular',        desc: 'Train on 10 different days',  test: s => s.days >= 10 },
  { id: 'fifty',   icon: '🏰', name: 'Veteran',        desc: 'Train on 50 different days',  test: s => s.days >= 50 },
  { id: 'streak3', icon: '🔥', name: 'On Fire',        desc: '3 day streak',                test: s => s.bestStreak >= 3 },
  { id: 'streak7', icon: '☄️', name: 'Unstoppable',    desc: '7 day streak',                test: s => s.bestStreak >= 7 },
  { id: 'ton',     icon: '🦍', name: 'Ton Lifter',     desc: 'Move 1,000 kg in one day',     test: s => s.bestDayVolume >= 1000 },
  { id: 'heavy',   icon: '🐂', name: 'Heavy Hitter',   desc: 'Lift 100 kg in a single set',  test: s => s.heaviest >= 100 },
  { id: '5k',      icon: '👟', name: '5K Runner',      desc: 'Do 5 km of cardio in one go',  test: s => s.longestKm >= 5 },
  { id: 'hour',    icon: '⏱️', name: 'Endurance',      desc: '60 min cardio in one go',      test: s => s.longestMin >= 60 },
  { id: 'lvl10',   icon: '👑', name: 'Double Digits',  desc: 'Reach level 10',               test: s => s.level >= 10 },
];

/* ================= State ================= */

const STORE_KEY = 'gymquest.v1';
const emptyState = () => ({ character: null, entries: [], settings: { unit: 'kg' } });
let state = emptyState();

/*
 * Storage. Two backends with the same interface:
 *  - local: this browser's localStorage (when opened as a plain file / website)
 *  - cloud: the claude.ai artifact database, private to the signed-in person,
 *           so the log follows you across devices.
 */
const localStore = {
  kind: 'local',
  async load() {
    try { const raw = localStorage.getItem(STORE_KEY); if (raw) return JSON.parse(raw); } catch (e) { /* ignore */ }
    return emptyState();
  },
  write() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); },
  async saveProfile() { this.write(); },
  async addEntry() { this.write(); },
  async deleteEntry() { this.write(); },
  async replaceAll() { this.write(); },
};

function cloudStore(db, uid) {
  const profile = db.doc(`data/users/${uid}/profile`);
  const entries = profile.collection('entries');
  return {
    kind: 'cloud',
    async load() {
      const [p, list] = await Promise.all([profile.get(), entries.get()]);
      const data = p.exists ? p.data() : {};
      return {
        character: data.character || null,
        settings: data.settings || { unit: 'kg' },
        entries: list.docs.map(d => d.data()).sort((a, b) => a.ts - b.ts),
      };
    },
    saveProfile() { return profile.set({ character: state.character, settings: state.settings }); },
    addEntry(e) { return entries.doc(e.id).set(e); },
    deleteEntry(id) { return entries.doc(id).delete(); },
    async replaceAll() {
      const existing = await entries.get();
      await Promise.all(existing.docs.map(d => entries.doc(d.id).delete()));
      await Promise.all(state.entries.map(e => entries.doc(e.id).set(e)));
      if (state.character) await this.saveProfile(); else await profile.delete();
    },
  };
}

let store = localStore;

// Run a storage write; warn instead of failing silently.
function persist(fn) {
  Promise.resolve().then(fn).catch(() => toast('⚠️ Could not save that. Check your connection.'));
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

async function pickStore() {
  if (!window.claude || typeof window.claude.use !== 'function') return localStore;
  try {
    const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    const uid = db && user ? await user.id() : null;
    if (db && uid) return cloudStore(db, uid);
  } catch (e) { /* fall through */ }
  return localStore;
}

const $ = id => document.getElementById(id);
const todayStr = () => toDateStr(new Date());
function toDateStr(d) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
function parseDate(str) { const [y, m, d] = str.split('-').map(Number); return new Date(y, m - 1, d); }
const totalXp = () => state.entries.reduce((s, e) => s + e.xp, 0);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function displayWeight(kg) {
  if (state.settings.unit === 'lb') return Math.round((kg / LB_TO_KG) * 10) / 10;
  return Math.round(kg * 10) / 10;
}

/* ================= Derived stats ================= */

function computeStats() {
  const days = [...new Set(state.entries.map(e => e.date))].sort();
  // streaks
  let bestStreak = 0, run = 0, prev = null;
  for (const d of days) {
    const cur = parseDate(d);
    run = prev && (cur - prev) / 86400000 === 1 ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    prev = cur;
  }
  // current streak: counts back from today (or yesterday, so it doesn't reset before you train today)
  const daySet = new Set(days);
  let current = 0;
  const cursor = new Date();
  if (!daySet.has(toDateStr(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (daySet.has(toDateStr(cursor))) { current++; cursor.setDate(cursor.getDate() - 1); }

  const volumeByDay = {};
  let heaviest = 0, longestKm = 0, longestMin = 0;
  const prs = {};
  const xpByCat = { strength: 0, cardio: 0 };
  for (const e of state.entries) {
    xpByCat[e.category] = (xpByCat[e.category] || 0) + e.xp;
    if (e.category === 'strength') {
      for (const s of e.sets) {
        volumeByDay[e.date] = (volumeByDay[e.date] || 0) + s.reps * s.weightKg;
        heaviest = Math.max(heaviest, s.weightKg);
        const key = e.name.toLowerCase();
        if (!prs[key] || s.weightKg > prs[key].weightKg || (s.weightKg === prs[key].weightKg && s.reps > prs[key].reps)) {
          prs[key] = { name: e.name, weightKg: s.weightKg, reps: s.reps, date: e.date, category: 'strength' };
        }
      }
    } else {
      longestKm = Math.max(longestKm, e.km || 0);
      longestMin = Math.max(longestMin, e.minutes);
      const key = e.name.toLowerCase();
      if (!prs[key] || e.minutes > prs[key].minutes) prs[key] = { name: e.name, minutes: e.minutes, km: e.km, date: e.date, category: 'cardio' };
    }
  }

  // workouts (distinct days) this week, Monday-based
  const weekStart = new Date(); weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const week = days.filter(d => parseDate(d) >= weekStart).length;

  return {
    entries: state.entries, days: days.length, bestStreak, current, week,
    bestDayVolume: Math.max(0, ...Object.values(volumeByDay)),
    heaviest, longestKm, longestMin, prs, xpByCat,
    level: levelFromXp(totalXp()).level,
  };
}

/* ================= Character creation ================= */

let pickedClass = null;
function renderClassPicker(container, onPick, current) {
  container.innerHTML = '';
  for (const [key, c] of Object.entries(CLASSES)) {
    const b = document.createElement('button');
    b.className = 'class-card' + (key === current ? ' selected' : '');
    b.innerHTML = `<span class="ic">${c.icon}</span><span><b>${c.name}</b><small>${c.desc}</small></span>`;
    b.onclick = () => {
      container.querySelectorAll('.class-card').forEach(x => x.classList.remove('selected'));
      b.classList.add('selected');
      onPick(key);
    };
    container.appendChild(b);
  }
}

function showCreate() {
  $('create').classList.remove('hidden');
  $('main').classList.add('hidden');
  pickedClass = null;
  $('create-name').value = '';
  $('create-go').disabled = true;
  const check =() => { $('create-go').disabled = !($('create-name').value.trim() && pickedClass); };
  renderClassPicker($('class-picker'), k => { pickedClass = k; check(); });
  $('create-name').oninput = check;
  $('create-go').onclick = () => {
    state.character = { name: $('create-name').value.trim(), cls: pickedClass, createdAt: Date.now() };
    persist(() => store.saveProfile());
    showMain();
  };
}

/* ================= Logging ================= */

let category = 'strength';

function addSetRow(reps = '', weight = '') {
  const row = document.createElement('div');
  row.className = 'set-row';
  row.innerHTML = `
    <span class="n"></span>
    <input type="number" inputmode="numeric" min="0" placeholder="10" class="reps" value="${reps}">
    <input type="number" inputmode="decimal" min="0" step="0.5" placeholder="0" class="weight" value="${weight}">
    <button class="x" title="Remove set">×</button>`;
  row.querySelector('.x').onclick = () => { row.remove(); renumberSets(); updatePreview(); };
  row.querySelectorAll('input').forEach(i => i.oninput = updatePreview);
  $('sets').appendChild(row);
  renumberSets();
}
function renumberSets() {
  [...$('sets').children].forEach((r, i) => r.querySelector('.n').textContent = i + 1);
}

function readForm() {
  const name = $('ex-name').value.trim();
  if (category === 'strength') {
    const toKg = state.settings.unit === 'lb' ? LB_TO_KG : 1;
    const sets = [...$('sets').children].map(r => ({
      reps: parseInt(r.querySelector('.reps').value, 10) || 0,
      weightKg: (parseFloat(r.querySelector('.weight').value) || 0) * toKg,
    })).filter(s => s.reps > 0);
    return { name, category, sets, base: strengthBaseXp(sets), valid: sets.length > 0 };
  }
  const minutes = parseFloat($('c-min').value) || 0;
  const km = parseFloat($('c-km').value) || 0;
  return { name, category, minutes, km, base: cardioBaseXp(minutes, km), valid: minutes > 0 };
}

function bonusFor(cat) { return CLASSES[state.character.cls].bonus[cat] || 0; }

function updatePreview() {
  const f = readForm();
  const bonus = bonusFor(category);
  const xp = Math.round(f.base * (1 + bonus));
  const cls = CLASSES[state.character.cls];
  $('xp-preview').innerHTML = `+${xp} XP` +
    (bonus ? `<small>includes +${Math.round(bonus * 100)}% ${cls.name} bonus</small>` : `<small>no class bonus for this</small>`);
}

function setCategory(cat) {
  category = cat;
  document.querySelectorAll('#cat-seg button').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
  $('strength-fields').classList.toggle('hidden', cat !== 'strength');
  $('cardio-fields').classList.toggle('hidden', cat !== 'cardio');
  $('ex-name').placeholder = cat === 'strength' ? 'Bench press' : 'Running';
  renderPresets();
  updatePreview();
}

function renderPresets() {
  // Recently used first, then presets
  const recent = [...new Set(state.entries.filter(e => e.category === category).slice().reverse().map(e => e.name))];
  const all = [...new Set([...recent, ...PRESETS[category]])];
  $('ex-list').innerHTML = all.map(n => `<option value="${esc(n)}">`).join('');
  $('quick-picks').innerHTML = all.slice(0, 8).map(n => `<button class="chip">${esc(n)}</button>`).join('');
  $('quick-picks').querySelectorAll('.chip').forEach(c => c.onclick = () => { $('ex-name').value = c.textContent; prefillFromLast(); });
}

// When picking an exercise, copy the sets from last time you did it
function prefillFromLast() {
  const name = $('ex-name').value.trim().toLowerCase();
  const last = [...state.entries].reverse().find(e => e.name.toLowerCase() === name && e.category === category);
  if (!last) return;
  if (category === 'strength') {
    $('sets').innerHTML = '';
    last.sets.forEach(s => addSetRow(s.reps, s.weightKg ? displayWeight(s.weightKg) : ''));
  } else {
    $('c-min').value = last.minutes;
    $('c-km').value = last.km || '';
  }
  updatePreview();
}

function logEntry() {
  const f = readForm();
  if (!f.name) return toast('Name the exercise first');
  if (!f.valid) return toast(category === 'strength' ? 'Add at least one set with reps' : 'Enter how many minutes');

  const before = levelFromXp(totalXp()).level;
  const achBefore = new Set(ACHIEVEMENTS.filter(a => a.test(computeStats())).map(a => a.id));
  const bonus = bonusFor(category);
  const entry = {
    id: uid(), date: $('ex-date').value || todayStr(), ts: Date.now(),
    name: f.name, category, baseXp: Math.round(f.base), bonusPct: bonus, cls: state.character.cls,
    xp: Math.round(f.base * (1 + bonus)),
  };
  if (category === 'strength') entry.sets = f.sets; else { entry.minutes = f.minutes; entry.km = f.km; }
  state.entries.push(entry);
  persist(() => store.addEntry(entry));

  // reset form
  $('ex-name').value = '';
  $('sets').innerHTML = ''; addSetRow(); addSetRow(); addSetRow();
  $('c-min').value = ''; $('c-km').value = '';

  render();
  toast(`+${entry.xp} XP — ${esc(entry.name)}`);

  const stats = computeStats();
  const newAch = ACHIEVEMENTS.filter(a => !achBefore.has(a.id) && a.test(stats));
  if (stats.level > before) {
    showModal(`<div class="big-ic">🎉</div><h2>LEVEL UP!</h2><p>You are now level <b>${stats.level}</b></p>
      <p class="muted">${titleFor(stats.level)}</p>${newAch.map(a => `<p>${a.icon} Unlocked: <b>${a.name}</b></p>`).join('')}`);
  } else if (newAch.length) {
    showModal(`<div class="big-ic">${newAch[0].icon}</div><h2>Achievement!</h2>${newAch.map(a => `<p><b>${a.name}</b><br><span class="muted">${a.desc}</span></p>`).join('')}`);
  }
}

/* ================= Rendering ================= */

function entryHtml(e) {
  let detail;
  if (e.category === 'strength') {
    const u = state.settings.unit;
    detail = e.sets.map(s => s.weightKg ? `${s.reps}×${displayWeight(s.weightKg)}${u}` : `${s.reps} reps`).join(', ');
  } else {
    detail = `${e.minutes} min` + (e.km ? ` · ${e.km} km` : '');
  }
  const bonus = e.bonusPct ? ` <span title="class bonus">(+${Math.round(e.bonusPct * 100)}%)</span>` : '';
  return `<div class="entry ${e.category}">
    <div class="body"><div class="title">${esc(e.name)}</div><div class="detail">${detail}</div></div>
    <div class="xp">+${e.xp}${bonus}</div>
    <button class="del" data-id="${e.id}" title="Delete">🗑</button></div>`;
}

function bindDeletes(container) {
  container.querySelectorAll('.del').forEach(b => b.onclick = async () => {
    const e = state.entries.find(x => x.id === b.dataset.id);
    if (!e || !(await askConfirm(`Delete ${esc(e.name)} (${e.xp} XP)?`, 'Delete'))) return;
    state.entries = state.entries.filter(x => x.id !== e.id);
    persist(() => store.deleteEntry(e.id));
    render();
  });
}

function renderHero(stats) {
  const c = state.character, cls = CLASSES[c.cls];
  const total = totalXp(), lv = levelFromXp(total);
  $('hero-icon').textContent = cls.icon;
  $('hero-name').textContent = c.name;
  $('hero-sub').textContent = `${cls.name} · ${titleFor(lv.level)}`;
  $('hero-level').textContent = lv.level;
  $('xp-fill').style.width = `${(lv.into / lv.need) * 100}%`;
  $('xp-text').textContent = `${lv.into} / ${lv.need} XP to level ${lv.level + 1}`;
  $('stat-streak').textContent = stats.current;
  $('stat-week').textContent = stats.week;
  $('stat-total').textContent = total.toLocaleString();
}

function renderToday() {
  const today = state.entries.filter(e => e.date === todayStr()).reverse();
  $('today-list').innerHTML = today.length ? today.map(entryHtml).join('') : `<div class="empty">Nothing logged today. Go get it.</div>`;
  bindDeletes($('today-list'));
}

function renderHistory() {
  const byDay = {};
  for (const e of state.entries) (byDay[e.date] ||= []).push(e);
  const days = Object.keys(byDay).sort().reverse();
  if (!days.length) { $('history-list').innerHTML = `<div class="empty">No quests completed yet.</div>`; return; }
  $('history-list').innerHTML = days.map(d => {
    const list = byDay[d];
    const xp = list.reduce((s, e) => s + e.xp, 0);
    const label = parseDate(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return `<div class="day-group"><div class="day-head"><span>${label}</span><span>+${xp} XP</span></div>
      <div class="list">${list.map(entryHtml).join('')}</div></div>`;
  }).join('');
  bindDeletes($('history-list'));
}

function renderStats(stats) {
  const s = stats.xpByCat.strength || 0, c = stats.xpByCat.cardio || 0, t = s + c || 1;
  $('split').innerHTML = `<div class="split-bar">
      <div style="width:${(s / t) * 100}%;background:var(--strength)"></div>
      <div style="width:${(c / t) * 100}%;background:var(--cardio)"></div></div>
    <div class="split-legend"><span>🏋️ Weights <b>${s.toLocaleString()}</b></span><span>🏃 Cardio <b>${c.toLocaleString()}</b></span></div>`;

  $('achievements').innerHTML = ACHIEVEMENTS.map(a => {
    const done = a.test(stats);
    return `<div class="ach ${done ? 'done' : ''}"><div class="ic">${a.icon}</div><b>${a.name}</b><small>${a.desc}</small></div>`;
  }).join('');

  const prs = Object.values(stats.prs).sort((a, b) => a.name.localeCompare(b.name));
  const u = state.settings.unit;
  $('prs').innerHTML = prs.length ? prs.map(p => `<div class="entry ${p.category}"><div class="body">
      <div class="title">${esc(p.name)}</div><div class="detail">${p.date}</div></div>
      <div class="xp">${p.category === 'strength'
        ? (p.weightKg ? `${displayWeight(p.weightKg)}${u} × ${p.reps}` : `${p.reps} reps`)
        : `${p.minutes} min${p.km ? ` · ${p.km} km` : ''}`}</div></div>`).join('')
    : `<div class="empty">Log some lifts to see your PRs.</div>`;
  $('unit-select').value = state.settings.unit;
}

function render() {
  const stats = computeStats();
  renderHero(stats);
  renderToday();
  renderHistory();
  renderStats(stats);
  renderPresets();
  document.querySelectorAll('.unit-label').forEach(el => el.textContent = state.settings.unit);
  updatePreview();
}

/* ================= UI helpers ================= */

let toastTimer;
function toast(html) {
  const t = $('toast');
  t.innerHTML = html;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

function showModal(html, { closable = true } = {}) {
  $('modal-card').innerHTML = html + (closable ? `<button class="btn primary big" id="modal-ok">Nice</button>` : '');
  $('modal').classList.remove('hidden');
  if (closable) $('modal-ok').onclick = closeModal;
}
function closeModal() { $('modal').classList.add('hidden'); }

// In-page yes/no dialog (browser confirm() popups don't work everywhere)
function askConfirm(html, yesLabel = 'Yes') {
  return new Promise(resolve => {
    showModal(`<p>${html}</p>
      <button class="btn danger big" id="confirm-yes">${yesLabel}</button>
      <button class="btn ghost big" id="confirm-no">Cancel</button>`, { closable: false });
    $('confirm-yes').onclick = () => { closeModal(); resolve(true); };
    $('confirm-no').onclick = () => { closeModal(); resolve(false); };
  });
}

async function exportBackup() {
  const json = JSON.stringify(state, null, 2);
  const filename = `gym-quest-backup-${todayStr()}.json`;
  const downloads = window.claude && typeof window.claude.use === 'function' ? await window.claude.use('downloads') : null;
  if (downloads) {
    try { await downloads.save({ filename, data: json }); } catch (e) { toast('Backup not saved'); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ================= Main wiring ================= */

function showMain() {
  $('create').classList.add('hidden');
  $('main').classList.remove('hidden');
  $('ex-date').value = todayStr();
  if (!$('sets').children.length) { addSetRow(); addSetRow(); addSetRow(); }
  setCategory(category);
  render();
}

function wire() {
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + b.dataset.tab));
  });
  document.querySelectorAll('#cat-seg button').forEach(b => b.onclick = () => setCategory(b.dataset.cat));
  $('add-set').onclick = () => {
    // new set copies the previous one, since most sets repeat
    const last = $('sets').lastElementChild;
    addSetRow(last ? last.querySelector('.reps').value : '', last ? last.querySelector('.weight').value : '');
    updatePreview();
  };
  $('ex-name').addEventListener('change', prefillFromLast);
  ['c-min', 'c-km'].forEach(id => $(id).oninput = updatePreview);
  $('log-go').onclick = logEntry;

  $('unit-select').onchange = e => {
    state.settings.unit = e.target.value;
    persist(() => store.saveProfile());
    $('sets').innerHTML = ''; addSetRow(); addSetRow(); addSetRow();
    render();
  };

  $('respec').onclick = () => {
    let choice = state.character.cls;
    showModal(`<h2>Change class</h2><p class="muted small">XP you've already earned stays. New class bonus applies from now on.</p>
      <div class="class-grid" id="respec-grid"></div>
      <button class="btn primary big" id="respec-ok">Confirm</button>
      <button class="btn ghost big" id="respec-cancel">Cancel</button>`, { closable: false });
    renderClassPicker($('respec-grid'), k => choice = k, choice);
    $('respec-ok').onclick = () => {
      state.character.cls = choice;
      persist(() => store.saveProfile());
      closeModal(); render(); toast(`You are now a ${CLASSES[choice].name}`);
    };
    $('respec-cancel').onclick = closeModal;
  };

  $('export').onclick = exportBackup;
  $('import').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
      if (!data.character || !Array.isArray(data.entries)) throw new Error('bad file');
    } catch { return toast('That file is not a Gym Quest backup'); }
    if (!(await askConfirm(`Replace your current log with this backup (${data.entries.length} entries)?`, 'Replace'))) return;
    state = { ...emptyState(), ...data };
    persist(() => store.replaceAll());
    showMain(); toast('Backup restored');
  };
  $('reset').onclick = async () => {
    if (!(await askConfirm('Delete your character and <b>all</b> logged workouts? This cannot be undone.', 'Delete everything'))) return;
    state = emptyState();
    persist(() => store.replaceAll());
    showCreate();
  };
}

async function boot() {
  wire();
  try {
    store = await withTimeout(pickStore(), 12000);
    state = await withTimeout(store.load(), 10000);
  } catch (e) {
    store = localStore;
    state = await localStore.load();
    toast('Could not reach your saved log. Saving on this device for now.');
  }
  $('loading').classList.add('hidden');
  if (state.character) showMain(); else showCreate();
}

boot();
