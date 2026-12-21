// @ts-check
'use strict';
/* Simple Fitness Tracker — offline. All data lives in localStorage under KEY. */

/**
 * @typedef {{ id: string, name: string }} Exercise
 * @typedef {{ id: string, exId: string, date: string, reps: number, weight: number, ts: number }} LoggedSet
 *   date is a local calendar day 'YYYY-MM-DD'; weight is kg (0 = bodyweight); ts orders sets within a day.
 * @typedef {{ version: 1, exercises: Exercise[], sets: LoggedSet[], lastBackup: string | null }} Db
 * @typedef {{ date: string, sets: LoggedSet[] }} Day
 * @typedef {{ k: string, label: string, unit: string, fn: (sets: LoggedSet[]) => number }} Metric
 * @typedef {{ date: string, reps: number | string, weight: number | string }} LogForm
 *   reps/weight hold whatever is typed until a set is added.
 */

const KEY = 'fitness.v1';

/** Element the current screen must contain. Throws instead of silently returning null. @param {string} id */
const $ = id => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing`);
  return el;
};
/** @param {string} id */
const $input = id => /** @type {HTMLInputElement} */ ($(id));
const app = $('app');

/** @type {Record<string, string>} */
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** HTML-escapes any value for use in text or attribute positions. @param {unknown} s */
const esc = s => String(s).replace(/[&<>"']/g, c => ENTITIES[c]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/** Local calendar day as 'YYYY-MM-DD'. @param {Date | number | string} when */
const isoDay = when => {
  const d = new Date(when);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
};
const today = () => isoDay(new Date());
/** @param {number | string} n */
const fmtNum = n => (+n).toLocaleString('en', { maximumFractionDigits: 2 });
/** @param {string} iso */
const fmtDate = iso => {
  const d = new Date(`${iso}T00:00`);
  /** @type {Intl.DateTimeFormatOptions} */
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = '2-digit';
  return d.toLocaleDateString('en', opts);
};
// Whole calendar days, so a backup at 23:00 reads "yesterday" the next morning.
/** @param {string} iso */
const ago = iso => {
  const d = Math.round((Date.parse(today()) - Date.parse(isoDay(iso))) / 864e5);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};
/** @param {number} n @param {string} word */
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** @param {string} s */
const normName = s => s.trim().replace(/\s+/g, ' ');
/** @param {string} a @param {string} b */
const sameName = (a, b) => normName(a).toLowerCase() === normName(b).toLowerCase();
// Accepts "62.5" and "62,5" (comma keyboards). Returns NaN for anything else.
/** @param {unknown} v */
const parseNum = v => {
  const t = String(v).trim().replace(',', '.');
  return /^\d+(\.\d+)?$|^\.\d+$/.test(t) ? +t : NaN;
};

/* ---------- Storage ---------- */
/** @returns {Db} */
const empty = () => ({ version: 1, exercises: [], sets: [], lastBackup: null });
// Ids end up in HTML attributes and URLs, so only this charset is allowed.
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** @param {unknown} v @returns {v is string} */
const validDate = v =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00Z`)) &&
  new Date(`${v}T00:00Z`).toISOString().slice(0, 10) === v;

// Validates and normalises data from storage or a backup file.
// Returns { data, skipped } (skipped = entries that were dropped), or null if it isn't our data.
/** @param {any} d untrusted parsed JSON @returns {{ data: Db, skipped: number } | null} */
function clean(d) {
  if (!d || !Array.isArray(d.exercises) || !Array.isArray(d.sets)) return null;
  let skipped = 0;
  /** @type {Map<string, string>} */
  const idMap = new Map();
  /** @type {Exercise[]} */
  const exercises = [];
  for (const e of d.exercises) {
    const key = typeof e?.id === 'string' || typeof e?.id === 'number' ? String(e.id) : null;
    const name = typeof e?.name === 'string' ? normName(e.name) : '';
    if (key === null || !name || idMap.has(key)) {
      skipped++;
      continue;
    }
    const same = exercises.find(x => sameName(x.name, name)); // same name twice: merge
    const id = same ? same.id : SAFE_ID.test(key) ? key : uid();
    idMap.set(key, id);
    if (!same) exercises.push({ id, name });
  }
  /** @type {Set<string>} */
  const setIds = new Set();
  /** @type {LoggedSet[]} */
  const sets = [];
  for (const s of d.sets) {
    const exId = s && idMap.get(String(s.exId));
    if (
      !exId ||
      !validDate(s.date) ||
      !Number.isInteger(s.reps) ||
      s.reps <= 0 ||
      !Number.isFinite(s.weight) ||
      s.weight < 0
    ) {
      skipped++;
      continue;
    }
    const id = typeof s.id === 'string' && SAFE_ID.test(s.id) && !setIds.has(s.id) ? s.id : uid();
    setIds.add(id);
    sets.push({
      id,
      exId,
      date: s.date,
      reps: s.reps,
      weight: s.weight,
      ts: Number.isFinite(s.ts) ? s.ts : Date.parse(s.date),
    });
  }
  /** @type {Db} */
  const data = { version: 1, exercises, sets, lastBackup: typeof d.lastBackup === 'string' ? d.lastBackup : null };
  return { data, skipped };
}

/** @returns {Db} */
function load() {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    try {
      const r = clean(JSON.parse(raw));
      if (r) return r.data;
    } catch {}
    // Never silently overwrite unreadable data: park a copy before starting fresh.
    try {
      localStorage.setItem(`${KEY}.unreadable-${Date.now()}`, raw);
    } catch {}
  }
  return empty();
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch {
    toast('Could not save. Storage full?');
    return false;
  }
}

let db = load();
let persistAsked = false;
// Ask the browser not to evict our data (matters most on iOS). Called on a user action.
function askPersist() {
  if (persistAsked) return;
  persistAsked = true;
  navigator.storage?.persist?.().catch(() => {});
}

/* ---------- Domain helpers ---------- */
/** @param {string} id */
const exById = id => db.exercises.find(e => e.id === id);
/** @param {string} id */
const setsOf = id => db.sets.filter(s => s.exId === id);
/** Sets grouped per day, oldest day first. @param {LoggedSet[]} sets @returns {Day[]} */
function byDay(sets) {
  /** @type {Record<string, LoggedSet[]>} */
  const m = {};
  for (const s of [...sets].sort((a, b) => a.ts - b.ts)) {
    m[s.date] ??= [];
    m[s.date].push(s);
  }
  return Object.keys(m)
    .sort()
    .map(date => ({ date, sets: m[date] }));
}
// An exercise is bodyweight when nothing has ever been logged with weight; then we chart reps.
/** @param {LoggedSet[]} sets */
const isBodyweight = sets => sets.length > 0 && sets.every(s => s.weight === 0);
/** @type {Metric[]} */
const WEIGHTED = [
  { k: 'top', label: 'Top set', unit: 'kg', fn: ss => Math.max(...ss.map(s => s.weight)) },
  { k: 'vol', label: 'Volume', unit: 'kg', fn: ss => ss.reduce((a, s) => a + s.reps * s.weight, 0) },
  {
    k: 'e1rm',
    label: 'Est. 1RM',
    unit: 'kg',
    fn: ss => Math.max(...ss.map(s => (s.reps === 1 ? s.weight : s.weight * (1 + s.reps / 30)))),
  },
];
/** @type {Metric[]} */
const BODYWEIGHT = [
  { k: 'top', label: 'Best set', unit: 'reps', fn: ss => Math.max(...ss.map(s => s.reps)) },
  { k: 'vol', label: 'Total reps', unit: 'reps', fn: ss => ss.reduce((a, s) => a + s.reps, 0) },
];
/** @param {LoggedSet[]} sets */
const metricsFor = sets => (isBodyweight(sets) ? BODYWEIGHT : WEIGHTED);
/** @param {LoggedSet} s */
const fmtSet = s => (s.weight > 0 ? `${s.reps} × ${fmtNum(s.weight)} kg` : `${s.reps} reps | bodyweight`);
/** @param {LoggedSet} s */
const fmtSetShort = s => `${s.reps}×${s.weight > 0 ? fmtNum(s.weight) : 'BW'}`;

/** @type {ReturnType<typeof setTimeout> | undefined} */
let toastTimer;
/** @param {string} msg */
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}

/* ---------- UI state + routing ---------- */
/** @type {{ q: string, edit: boolean, metric: string, form: Record<string, LogForm>, cur: string }} */
const ui = { q: '', edit: false, metric: 'top', form: {}, cur: '' }; // cur = id of the open exercise
function route() {
  const [, a, b] = (location.hash.slice(1) || '/').split('/');
  const ex = a === 'ex' ? exById(b) : undefined;
  if (ex) renderEx(ex);
  else if (a === 'data') renderData();
  else renderList();
}
function rerender() {
  const st = app.querySelector('main')?.scrollTop || 0;
  route();
  const m = app.querySelector('main');
  if (m) m.scrollTop = st;
}
// Opening a screen starts a fresh log form (today's date, prefilled from the last set).
addEventListener('hashchange', () => {
  ui.form = {};
  route();
});
// Coming back to the app on a new day: log on the new date.
let renderedDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && renderedDay !== today()) {
    renderedDay = today();
    ui.form = {};
    rerender();
  }
});

/* ---------- Screen: exercise list ---------- */
function backupBanner() {
  const stale = !db.lastBackup || Date.now() - Date.parse(db.lastBackup) > 7 * 864e5;
  return db.sets.length && stale
    ? `<a class="banner" href="#/data">⚠ Last backup: ${db.lastBackup ? ago(db.lastBackup) : 'never'}. Tap to back up</a>`
    : '';
}
// Settings gear (Lucide "settings", ISC license), drawn in the accent colour.
const GEAR = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>
  <circle cx="12" cy="12" r="3"/>
</svg>`;
function renderList() {
  app.innerHTML = `
    <header>
      <h1>Exercises</h1>
      ${db.exercises.length ? `<button class="icon" data-a="edit">${ui.edit ? 'Done' : 'Edit'}</button>` : ''}
      <a class="icon" href="#/data" aria-label="Data and backup">${GEAR}</a>
    </header>
    ${backupBanner()}
    <main>
      <form class="search" data-form="search">
        <input id="q" placeholder="Search or add exercise…" value="${esc(ui.q)}" autocomplete="off" enterkeyhint="go" maxlength="60">
      </form>
      <div id="results"></div>
    </main>`;
  updateList();
}
function updateList() {
  const q = normName(ui.q),
    ql = q.toLowerCase();
  const list = db.exercises.filter(e => e.name.toLowerCase().includes(ql)).sort((a, b) => a.name.localeCompare(b.name));
  const exact = db.exercises.some(e => sameName(e.name, q));
  const none = !db.exercises.length
    ? '<li class="empty">No exercises yet. Type a name above (e.g. “Bench Press”) and press Enter.</li>'
    : '<li class="empty">No exercises found</li>';
  $('results').innerHTML = `
    ${q && !exact ? `<button class="add-row" data-a="add">+ Add “${esc(q)}”</button>` : ''}
    ${list.length || !q ? `<ul class="list">${list.map(rowHtml).join('') || none}</ul>` : ''}`;
}
/** @param {Exercise} e */
function rowHtml(e) {
  const sets = setsOf(e.id),
    last = byDay(sets).at(-1);
  let meta = 'No sets yet';
  if (last) {
    const top = isBodyweight(sets)
      ? `${Math.max(...last.sets.map(s => s.reps))} reps best`
      : `${fmtNum(Math.max(...last.sets.map(s => s.weight)))} kg top`;
    meta = `${top} | ${last.sets.length} ${last.sets.length === 1 ? 'set' : 'sets'} | ${fmtDate(last.date)}`;
  }
  return `<li>
    <a href="#/ex/${esc(e.id)}"><div><span class="name">${esc(e.name)}</span><span class="meta">${meta}</span></div>
      ${ui.edit ? '' : '<span class="chev">›</span>'}</a>
    ${ui.edit ? `<button class="del" data-a="delEx" data-id="${esc(e.id)}">Delete</button>` : ''}
  </li>`;
}
function addExercise() {
  const name = normName(ui.q);
  if (!name || db.exercises.some(e => sameName(e.name, name))) return;
  const id = uid();
  db.exercises.push({ id, name });
  if (!save()) {
    db.exercises.pop();
    return;
  }
  ui.q = '';
  ui.edit = false;
  toast('Exercise added');
  location.hash = `#/ex/${id}`;
}

/* ---------- Screen: exercise detail ---------- */
/** @param {LoggedSet[]} sets @returns {LogForm} */
function defaultForm(sets) {
  const last = [...sets].sort((a, b) => b.ts - a.ts)[0];
  return { date: today(), reps: last ? last.reps : 8, weight: last ? last.weight : 0 };
}
/** @param {'reps' | 'weight'} f @param {string} label @param {number | string} val @param {number} d @param {string} mode */
function stepper(f, label, val, d, mode) {
  return `<div class="field"><span>${label}</span><div class="stepper">
    <button type="button" data-a="step" data-f="${f}" data-d="${-d}" aria-label="Decrease ${label}">−</button>
    <input id="f-${f}" data-f="${f}" type="text" inputmode="${mode}" autocomplete="off" value="${esc(val)}" aria-label="${label}" enterkeyhint="done">
    <button type="button" data-a="step" data-f="${f}" data-d="${d}" aria-label="Increase ${label}">+</button>
  </div></div>`;
}
/** @param {Exercise} ex */
function renderEx(ex) {
  const id = ex.id;
  ui.cur = id;
  const sets = setsOf(id);
  ui.form[id] ??= defaultForm(sets);
  const f = ui.form[id];
  const days = byDay(sets);
  const onDate = sets.filter(s => s.date === f.date).sort((a, b) => a.ts - b.ts);
  const metrics = metricsFor(sets);
  const metric = metrics.find(m => m.k === ui.metric) || metrics[0];
  app.innerHTML = `
    <header>
      <a class="icon back" href="#/" aria-label="Back">‹</a><h1>${esc(ex.name)}</h1>
      <button class="icon" data-a="rename">Rename</button>
    </header>
    <main>
      <section class="card">
        ${
          days.length
            ? `<div class="seg">${metrics
                .map(
                  m =>
                    `<button data-a="metric" data-m="${m.k}" class="${metric === m ? 'on' : ''}">${m.label}</button>`,
                )
                .join('')}</div>`
            : ''
        }
        ${chartHtml(days, metric)}
      </section>
      <form class="card" data-form="log">
        <div class="row"><h2>Log sets</h2><input type="date" id="f-date" value="${f.date}" max="${today()}" aria-label="Date"></div>
        <div class="grid2">
          ${stepper('reps', 'Reps', f.reps, 1, 'numeric')}
          ${stepper('weight', 'Weight (kg)', f.weight, 2.5, 'decimal')}
        </div>
        <button class="btn primary big" type="submit">Add set</button>
        <p class="muted small" style="margin:0 0 4px">Weight 0 = bodyweight.</p>
        ${
          onDate.length
            ? `<ol class="sets">${onDate
                .map(
                  (s, i) => `<li><span>Set ${i + 1}</span><b>${fmtSet(s)}</b>
              <button type="button" class="x" data-a="delSet" data-id="${esc(s.id)}" aria-label="Remove set ${i + 1}">✕</button></li>`,
                )
                .join('')}</ol>`
            : `<p class="muted small" style="margin:8px 0 0">No sets logged ${f.date === today() ? 'today' : `on ${fmtDate(f.date)}`} yet.</p>`
        }
      </form>
      <section class="card">
        <h2>History</h2>
        ${
          days.length
            ? `<ul class="history">${[...days]
                .reverse()
                .map(
                  d => `
          <li data-a="pickDate" data-date="${d.date}" tabindex="0" role="button" class="${d.date === f.date ? 'sel' : ''}">
            <span class="d">${fmtDate(d.date)}</span><span>${d.sets.map(fmtSetShort).join(' | ')}</span>
          </li>`,
                )
                .join('')}</ul>`
            : '<p class="muted small">Nothing logged yet.</p>'
        }
      </section>
    </main>`;
}
/** @param {Day[]} days @param {Metric} m */
function chartHtml(days, m) {
  if (!days.length) return '<p class="muted chart-empty">Log a few sets to see your progress.</p>';
  const u = m.unit;
  const pts = days.map(d => ({ date: d.date, v: Math.round(m.fn(d.sets) * 100) / 100 }));
  const first = pts[0],
    last = pts[pts.length - 1];
  const vals = pts.map(p => p.v),
    min = Math.min(...vals),
    max = Math.max(...vals);
  const delta = Math.round((last.v - first.v) * 100) / 100;
  const W = 340,
    H = 150,
    L = 44,
    R = 10,
    T = 10,
    B = 22;
  let lo = min,
    hi = max;
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const t0 = Date.parse(first.date),
    t1 = Date.parse(last.date);
  /** @param {{ date: string }} p */
  const x = p => (pts.length === 1 ? (L + W - R) / 2 : L + ((Date.parse(p.date) - t0) / (t1 - t0)) * (W - L - R));
  /** @param {number} v */
  const y = v => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(last).toFixed(1)},${H - B} L${x(first).toFixed(1)},${H - B} Z`;
  return `
    <div class="stat">
      <b>${fmtNum(last.v)} ${u}</b>
      ${pts.length > 1 ? `<span class="${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲ +' : '▼ '}${fmtNum(delta)} ${u} since ${fmtDate(first.date)}</span>` : ''}
    </div>
    <div class="muted small">${m.label} | best ${fmtNum(max)} ${u} | ${pts.length} ${pts.length === 1 ? 'session' : 'sessions'}</div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${m.label} progress chart">
      <line class="grid" x1="${L}" x2="${W - R}" y1="${y(max)}" y2="${y(max)}"/>
      <line class="grid" x1="${L}" x2="${W - R}" y1="${y(min)}" y2="${y(min)}"/>
      <text x="${L - 6}" y="${y(max) + 4}" text-anchor="end">${fmtNum(max)}</text>
      ${min !== max ? `<text x="${L - 6}" y="${y(min) + 4}" text-anchor="end">${fmtNum(min)}</text>` : ''}
      <path class="area" d="${area}"/>
      <path class="line" d="${line}"/>
      ${pts.map(p => `<circle cx="${x(p).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3.5"><title>${fmtDate(p.date)}: ${fmtNum(p.v)} ${u}</title></circle>`).join('')}
      <text x="${L}" y="${H - 4}">${fmtDate(first.date)}</text>
      ${pts.length > 1 ? `<text x="${W - R}" y="${H - 4}" text-anchor="end">${fmtDate(last.date)}</text>` : ''}
    </svg>`;
}
function addSet() {
  const f = ui.form[ui.cur];
  const reps = parseNum($input('f-reps').value);
  const weight = Math.round(parseNum($input('f-weight').value) * 100) / 100;
  if (!Number.isInteger(reps) || reps <= 0 || !(weight >= 0))
    return toast('Enter whole reps and a weight (0 = bodyweight)');
  Object.assign(f, { reps, weight });
  /** @type {LoggedSet} */
  const set = { id: uid(), exId: ui.cur, date: f.date, reps, weight, ts: Date.now() };
  db.sets.push(set);
  if (!save()) {
    db.sets.pop();
    return;
  }
  askPersist();
  rerender();
  toast(`Set added: ${fmtSet(set)}`);
}
function renameExercise() {
  const ex = exById(ui.cur);
  if (!ex) return;
  const name = normName(prompt('Rename exercise', ex.name) || '').slice(0, 60);
  if (!name || name === ex.name) return;
  if (db.exercises.some(e => e.id !== ex.id && sameName(e.name, name))) return toast(`“${name}” already exists`);
  const old = ex.name;
  ex.name = name;
  if (!save()) {
    ex.name = old;
    return;
  }
  rerender();
  toast('Renamed');
}

/* ---------- Screen: data & backup ---------- */
function renderData() {
  const kb = new Blob([localStorage.getItem(KEY) || '']).size / 1024;
  app.innerHTML = `
    <header><a class="icon back" href="#/" aria-label="Back">‹</a><h1>Data & backup</h1></header>
    <main>
      <section class="card">
        <h2>On this device</h2>
        <p>${plural(db.exercises.length, 'exercise')} | ${plural(db.sets.length, 'set')} | ${kb.toFixed(1)} KB</p>
        <p class="muted small">Everything is stored on this device and works without internet. Nothing leaves the phone unless you back up or export.</p>
        <p class="muted small" id="persist"></p>
      </section>
      <section class="card">
        <h2>Cloud backup</h2>
        <p>Last backup: <b>${db.lastBackup ? ago(db.lastBackup) : 'never'}</b></p>
        <button class="btn primary" data-a="backup">Back up now</button>
        <p class="muted small">Opens the share sheet. Choose Google Drive, iCloud Drive, Dropbox or “Save to Files”. If sharing isn't available, the file is downloaded.</p>
        <button class="btn" data-a="restore">Restore from backup…</button>
        <input type="file" id="restoreFile" accept=".json,.txt,application/json,text/plain" hidden>
      </section>
      <section class="card">
        <h2>Export</h2>
        <button class="btn" data-a="csv">Export CSV (spreadsheet)</button>
        <p class="muted small">One row per set: date, exercise, set, reps, weight_kg.</p>
      </section>
      <section class="card">
        <h2>About</h2>
        <p>Made by <b>Thomas Hinterberger</b></p>
        <a class="btn" href="https://github.com/thinterberger" target="_blank" rel="noopener">GitHub: @thinterberger ↗</a>
        <a class="btn" href="https://github.com/thinterberger/simple-fitness-tracker" target="_blank" rel="noopener">Source code ↗</a>
      </section>
    </main>`;
  navigator.storage
    ?.persisted?.()
    .then(p => {
      const el = document.getElementById('persist'); // may be gone if the user already navigated away
      if (el)
        el.textContent = p
          ? "✓ Storage is persistent. The browser won't clear it."
          : "Storage may be cleared by the browser if space runs low or (on iPhone) the app isn't opened for weeks. Back up regularly.";
    })
    .catch(() => {});
}

// Share sheet when possible (phones), otherwise a plain download. Must be called directly from a tap.
/** @param {string} name @param {string} text @param {string} type @returns {Promise<boolean>} false if the user cancelled */
async function shareOrDownload(name, text, type) {
  const candidates = [new File([text], name, { type })];
  // Android Chrome refuses to share .json files; .txt with the same content is accepted.
  if (!type.startsWith('text/'))
    candidates.push(new File([text], name.replace(/\.\w+$/, '.txt'), { type: 'text/plain' }));
  const file = candidates.find(f => navigator.canShare?.({ files: [f] }));
  if (file) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(candidates[0]);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}
async function backup() {
  const now = new Date().toISOString();
  const data = JSON.stringify({ ...db, lastBackup: now, app: 'simple-fitness-tracker', exportedAt: now });
  if (await shareOrDownload(`fitness-backup-${today()}.json`, data, 'application/json')) {
    db.lastBackup = now;
    save();
    askPersist();
    rerender();
    toast('Backup saved');
  }
}
function toCsv() {
  /** @param {string} v */
  const q = v => {
    if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`; // keep spreadsheets from treating names as formulas
    return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  /** @type {Record<string, string>} */
  const names = Object.fromEntries(db.exercises.map(e => [e.id, e.name]));
  /** @type {(string | number)[][]} */
  const rows = [['date', 'exercise', 'set', 'reps', 'weight_kg']];
  const sorted = [...db.sets].sort(
    (a, b) => a.date.localeCompare(b.date) || names[a.exId].localeCompare(names[b.exId]) || a.ts - b.ts,
  );
  /** @type {Record<string, number>} */
  const n = {};
  for (const s of sorted) {
    const k = `${s.date}|${s.exId}`;
    n[k] = (n[k] || 0) + 1;
    rows.push([s.date, q(names[s.exId]), n[k], s.reps, s.weight]);
  }
  return `\ufeff${rows.map(r => r.join(',')).join('\r\n')}\r\n`; // BOM: Excel reads UTF-8 names correctly
}
/** @param {File} file */
async function restore(file) {
  let r;
  try {
    r = clean(JSON.parse(await file.text()));
  } catch {}
  if (!r) return toast('Not a valid Simple Fitness Tracker backup');
  const d = r.data;
  const warn = r.skipped
    ? `\n\n${r.skipped} invalid ${r.skipped === 1 ? 'entry' : 'entries'} in the file will be skipped.`
    : '';
  if (
    !confirm(
      `Replace the data on this device (${plural(db.exercises.length, 'exercise')}, ${plural(db.sets.length, 'set')}) with the backup (${plural(d.exercises.length, 'exercise')}, ${plural(d.sets.length, 'set')})?${warn}`,
    )
  )
    return;
  const prev = db;
  db = d;
  if (!save()) {
    db = prev;
    return;
  }
  ui.form = {};
  rerender();
  toast('Backup restored');
}

/* ---------- Events ---------- */
/** Handlers for elements with data-a="<name>"; t is the clicked element. @type {Record<string, (t: HTMLElement) => void>} */
const actions = {
  edit() {
    ui.edit = !ui.edit;
    rerender();
  },
  add: addExercise,
  delEx(t) {
    const e = exById(t.dataset.id ?? '');
    if (!e) return;
    const n = setsOf(e.id).length;
    if (!confirm(`Delete “${e.name}”${n ? ` and its ${n} logged ${n === 1 ? 'set' : 'sets'}` : ''}?`)) return;
    const prev = { exercises: db.exercises, sets: db.sets };
    db.exercises = db.exercises.filter(x => x.id !== e.id);
    db.sets = db.sets.filter(s => s.exId !== e.id);
    if (!save()) {
      Object.assign(db, prev);
      return;
    }
    delete ui.form[e.id];
    if (!db.exercises.length) ui.edit = false;
    rerender();
    toast('Exercise deleted');
  },
  metric(t) {
    ui.metric = t.dataset.m ?? 'top';
    rerender();
  },
  step(t) {
    const key = /** @type {'reps' | 'weight'} */ (t.dataset.f);
    const inp = $input(`f-${key}`);
    const v = Math.max(0, Math.round(((parseNum(inp.value) || 0) + Number(t.dataset.d)) * 100) / 100);
    inp.value = String(v);
    ui.form[ui.cur][key] = v;
  },
  delSet(t) {
    const prev = db.sets;
    db.sets = db.sets.filter(s => s.id !== t.dataset.id);
    if (!save()) {
      db.sets = prev;
      return;
    }
    rerender();
    toast('Set removed');
  },
  pickDate(t) {
    ui.form[ui.cur].date = t.dataset.date ?? today();
    rerender();
    const m = app.querySelector('main');
    if (m) m.scrollTop = 0;
  },
  rename: renameExercise,
  backup,
  restore() {
    $('restoreFile').click();
  },
  csv() {
    shareOrDownload(`fitness-export-${today()}.csv`, toCsv(), 'text/csv').then(ok => ok && toast('CSV exported'));
  },
};
app.addEventListener('click', e => {
  const t = /** @type {HTMLElement} */ (e.target).closest('[data-a]');
  if (t instanceof HTMLElement) actions[t.dataset.a ?? '']?.(t);
});
// History rows are list items; let Enter/Space activate them like buttons.
app.addEventListener('keydown', e => {
  const t = /** @type {HTMLElement} */ (e.target);
  if ((e.key === 'Enter' || e.key === ' ') && t.matches('li[data-a]')) {
    e.preventDefault();
    t.click();
  }
});
app.addEventListener('input', e => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  const key = /** @type {'reps' | 'weight' | undefined} */ (t.dataset.f);
  if (t.id === 'q') {
    ui.q = t.value;
    updateList();
  } else if (key && ui.cur) ui.form[ui.cur][key] = t.value;
});
app.addEventListener('change', e => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  if (t.id === 'f-date' && t.value) {
    ui.form[ui.cur].date = t.value;
    rerender();
  }
  const file = t.id === 'restoreFile' ? t.files?.[0] : undefined;
  if (file) {
    restore(file);
    t.value = '';
  }
});
app.addEventListener('submit', e => {
  e.preventDefault();
  if (/** @type {HTMLElement} */ (e.target).dataset.form === 'log') return addSet();
  // Enter does what the screen shows: open the exact match, otherwise "+ Add".
  const exact = db.exercises.find(x => sameName(x.name, ui.q));
  if (exact) {
    ui.q = '';
    location.hash = `#/ex/${exact.id}`;
  } else addExercise();
});
// Another tab/window changed the data: reload it so we never overwrite newer data.
addEventListener('storage', e => {
  if (e.key === KEY) {
    db = load();
    rerender();
  }
});

route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
