// @ts-check
'use strict';

/**
 * @typedef {'weights' | 'cardio'} ExerciseType
 * @typedef {{ id: string, name: string, type: ExerciseType }} Exercise
 * @typedef {{ id: string, exId: string, date: string, ts: number }} Entry
 *   date is a local calendar day 'YYYY-MM-DD'; ts orders entries within a day.
 * @typedef {Entry & { reps: number, weight: number }} LoggedSet weight is kg (0 = bodyweight).
 * @typedef {Entry & { km: number, secs: number }} Session One logged cardio session.
 * @typedef {{ version: 1, exercises: Exercise[], sets: LoggedSet[], sessions: Session[], lastBackup: string | null }} Db
 * @typedef {{ date: string } & Record<string, number | string>} LogForm
 *   The other fields hold whatever is typed until an entry is added.
 */
/**
 * @template T
 * @typedef {{ date: string, items: T[] }} Day
 */
/**
 * @template T
 * @typedef {{ k: string, label: string, unit: string, fn: (items: T[]) => number, fmt?: (v: number) => string, lowerIsBetter?: boolean }} Metric
 */

const KEY = 'fitness.v1';

/** @param {string} id */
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
/** @param {unknown} s */
const esc = s => String(s).replace(/[&<>"']/g, c => ENTITIES[c]);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/** @param {Date | number | string} when */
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
/** @param {number} total seconds */
const fmtTime = total => {
  const secs = Math.round(total);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = String(secs % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};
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
/** @param {unknown} v */
const parseNum = v => {
  const t = String(v).trim().replace(',', '.');
  return /^\d+(\.\d+)?$|^\.\d+$/.test(t) ? +t : NaN;
};

/** @returns {Db} */
const empty = () => ({ version: 1, exercises: [], sets: [], sessions: [], lastBackup: null });
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** @param {unknown} v @returns {v is string} */
const validDate = v =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00Z`)) &&
  new Date(`${v}T00:00Z`).toISOString().slice(0, 10) === v;

/** @param {any} d @returns {{ data: Db, skipped: number } | null} */
function clean(d) {
  if (!d || !Array.isArray(d.exercises) || !Array.isArray(d.sets)) return null;
  let skipped = 0;
  /** @type {Map<string, Exercise>} */
  const byOldId = new Map();
  /** @type {Exercise[]} */
  const exercises = [];
  for (const e of d.exercises) {
    const key = typeof e?.id === 'string' || typeof e?.id === 'number' ? String(e.id) : null;
    const name = typeof e?.name === 'string' ? normName(e.name) : '';
    if (key === null || !name || byOldId.has(key)) {
      skipped++;
      continue;
    }
    let ex = exercises.find(x => sameName(x.name, name));
    if (!ex) {
      ex = { id: SAFE_ID.test(key) ? key : uid(), name, type: e.type === 'cardio' ? 'cardio' : 'weights' };
      exercises.push(ex);
    }
    byOldId.set(key, ex);
  }
  /** @type {Set<string>} */
  const ids = new Set();
  /** @param {any} s @param {ExerciseType} type @returns {Entry | null} */
  const cleanEntry = (s, type) => {
    const ex = s && byOldId.get(String(s.exId));
    if (ex?.type !== type || !validDate(s.date)) return null;
    const id = typeof s.id === 'string' && SAFE_ID.test(s.id) && !ids.has(s.id) ? s.id : uid();
    ids.add(id);
    return { id, exId: ex.id, date: s.date, ts: Number.isFinite(s.ts) ? s.ts : Date.parse(s.date) };
  };
  /** @type {LoggedSet[]} */
  const sets = [];
  for (const s of d.sets) {
    const entry = cleanEntry(s, 'weights');
    if (entry && Number.isInteger(s.reps) && s.reps > 0 && Number.isFinite(s.weight) && s.weight >= 0)
      sets.push({ ...entry, reps: s.reps, weight: s.weight });
    else skipped++;
  }
  /** @type {Session[]} */
  const sessions = [];
  for (const s of Array.isArray(d.sessions) ? d.sessions : []) {
    const entry = cleanEntry(s, 'cardio');
    if (entry && Number.isFinite(s.km) && s.km > 0 && Number.isInteger(s.secs) && s.secs > 0)
      sessions.push({ ...entry, km: s.km, secs: s.secs });
    else skipped++;
  }
  const lastBackup = typeof d.lastBackup === 'string' ? d.lastBackup : null;
  return { data: { version: 1, exercises, sets, sessions, lastBackup }, skipped };
}

/** @returns {Db} */
function load() {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    try {
      const r = clean(JSON.parse(raw));
      if (r) return r.data;
    } catch {}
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
function askPersist() {
  if (persistAsked) return;
  persistAsked = true;
  navigator.storage?.persist?.().catch(() => {});
}

/** @param {string} id */
const exById = id => db.exercises.find(e => e.id === id);
/** @param {string} id */
const setsOf = id => db.sets.filter(s => s.exId === id);
/** @param {string} id */
const sessionsOf = id => db.sessions.filter(s => s.exId === id);
/** @template {Entry} T @param {T[]} entries @returns {Day<T>[]} */
function byDay(entries) {
  /** @type {Record<string, T[]>} */
  const m = {};
  for (const e of [...entries].sort((a, b) => a.ts - b.ts)) {
    m[e.date] ??= [];
    m[e.date].push(e);
  }
  return Object.keys(m)
    .sort()
    .map(date => ({ date, items: m[date] }));
}
/** @param {LoggedSet[]} sets */
const isBodyweight = sets => sets.length > 0 && sets.every(s => s.weight === 0);
/** @type {Metric<LoggedSet>[]} */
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
/** @type {Metric<LoggedSet>[]} */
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

/** @param {Session[]} sessions */
const totalKm = sessions => sessions.reduce((a, s) => a + s.km, 0);
/** @param {Session[]} sessions */
const paceOf = sessions => sessions.reduce((a, s) => a + s.secs, 0) / totalKm(sessions);
/** @type {Metric<Session>[]} */
const CARDIO = [
  { k: 'pace', label: 'Pace', unit: '/km', fn: paceOf, fmt: fmtTime, lowerIsBetter: true },
  { k: 'distance', label: 'Distance', unit: 'km', fn: ss => Math.max(...ss.map(s => s.km)) },
];
/** @param {Session} s */
const fmtPace = s => `${fmtTime(paceOf([s]))} /km`;
/** @param {string} iso @returns {string} the Monday of that week */
const weekStart = iso => {
  const d = new Date(`${iso}T00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
/** @param {Session[]} sessions @param {string} monday */
const weekKm = (sessions, monday) => totalKm(sessions.filter(s => weekStart(s.date) === monday));
/** @type {Record<ExerciseType, string>} */
const ENTRY_NAME = { weights: 'Set', cardio: 'Session' };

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
addEventListener('hashchange', () => {
  ui.form = {};
  route();
});
let renderedDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && renderedDay !== today()) {
    renderedDay = today();
    ui.form = {};
    rerender();
  }
});

function backupBanner() {
  const stale = !db.lastBackup || Date.now() - Date.parse(db.lastBackup) > 7 * 864e5;
  return (db.sets.length || db.sessions.length) && stale
    ? `<a class="banner" href="#/data">⚠ Last backup: ${db.lastBackup ? ago(db.lastBackup) : 'never'}. Tap to back up</a>`
    : '';
}
// Lucide "settings" icon, ISC license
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
    ${
      q && !exact
        ? `<button class="add-row" data-a="add" data-type="weights"><span>+ Add “${esc(q)}” as weights</span><small>reps × kg</small></button>
      <button class="add-row" data-a="add" data-type="cardio"><span>+ Add “${esc(q)}” as cardio</span><small>km + time</small></button>`
        : ''
    }
    ${list.length || !q ? `<ul class="list">${list.map(rowHtml).join('') || none}</ul>` : ''}`;
}
/** @param {Exercise} e */
function setsMeta(e) {
  const sets = setsOf(e.id),
    last = byDay(sets).at(-1);
  if (!last) return 'No sets yet';
  const top = isBodyweight(sets)
    ? `${Math.max(...last.items.map(s => s.reps))} reps best`
    : `${fmtNum(Math.max(...last.items.map(s => s.weight)))} kg top`;
  return `${top} | ${plural(last.items.length, 'set')} | ${fmtDate(last.date)}`;
}
/** @param {Exercise} e */
function sessionsMeta(e) {
  const sessions = sessionsOf(e.id),
    last = byDay(sessions).at(-1);
  if (!last) return 'No sessions yet';
  const week = weekKm(sessions, weekStart(today()));
  return `${week ? `${fmtNum(week)} km this week | ` : ''}last ${fmtNum(totalKm(last.items))} km | ${fmtDate(last.date)}`;
}
/** @param {Exercise} e */
function rowHtml(e) {
  return `<li>
    <a href="#/ex/${esc(e.id)}"><div><span class="name">${esc(e.name)}</span><span class="meta">${e.type === 'cardio' ? sessionsMeta(e) : setsMeta(e)}</span></div>
      ${ui.edit ? '' : '<span class="chev">›</span>'}</a>
    ${ui.edit ? `<button class="del" data-a="delEx" data-id="${esc(e.id)}">Delete</button>` : ''}
  </li>`;
}
/** @param {ExerciseType} type */
function addExercise(type) {
  const name = normName(ui.q);
  if (!name || db.exercises.some(e => sameName(e.name, name))) return;
  const id = uid();
  db.exercises.push({ id, name, type });
  if (!save()) {
    db.exercises.pop();
    return;
  }
  ui.q = '';
  ui.edit = false;
  toast('Exercise added');
  location.hash = `#/ex/${id}`;
}

/** @param {LoggedSet[]} sets @returns {LogForm} */
function defaultForm(sets) {
  const last = [...sets].sort((a, b) => b.ts - a.ts)[0];
  return { date: today(), reps: last ? last.reps : 8, weight: last ? last.weight : 0 };
}
/** @param {string} f @param {string} label @param {number | string} val @param {number} d @param {string} mode */
function stepper(f, label, val, d, mode) {
  return `<div class="field"><span>${label}</span><div class="stepper">
    <button type="button" data-a="step" data-f="${f}" data-d="${-d}" aria-label="Decrease ${label}">−</button>
    <input id="f-${f}" data-f="${f}" type="text" inputmode="${mode}" autocomplete="off" value="${esc(val)}" aria-label="${label}" enterkeyhint="done">
    <button type="button" data-a="step" data-f="${f}" data-d="${d}" aria-label="Increase ${label}">+</button>
  </div></div>`;
}
/** @param {Exercise} ex */
function renderEx(ex) {
  ui.cur = ex.id;
  if (ex.type === 'cardio') renderCardio(ex);
  else renderWeights(ex);
}
/** @param {Exercise} ex */
function renderWeights(ex) {
  const sets = setsOf(ex.id);
  ui.form[ex.id] ??= defaultForm(sets);
  const f = ui.form[ex.id];
  const days = byDay(sets);
  const metrics = metricsFor(sets);
  const metric = metrics.find(m => m.k === ui.metric) || metrics[0];
  renderExercise(ex, {
    tabs: metrics,
    tab: metric.k,
    chart: days.length ? chartHtml(days, metric) : '',
    fields: `<div class="grid2">
        ${stepper('reps', 'Reps', f.reps, 1, 'numeric')}
        ${stepper('weight', 'Weight (kg)', f.weight, 2.5, 'decimal')}
      </div>`,
    hint: '<p class="muted small" style="margin:0 0 4px">Weight 0 = bodyweight.</p>',
    logged: (days.find(d => d.date === f.date)?.items ?? []).map(s => ({ id: s.id, text: fmtSet(s) })),
    history: days.map(d => ({ date: d.date, html: `<span>${d.items.map(fmtSetShort).join(' | ')}</span>` })),
  });
}
/** @param {Exercise} ex */
function renderCardio(ex) {
  const days = byDay(sessionsOf(ex.id));
  ui.form[ex.id] ??= { date: today(), km: days.at(-1)?.items.at(-1)?.km ?? 5, min: '', sec: '' };
  const f = ui.form[ex.id];
  const metric = CARDIO.find(m => m.k === ui.metric);
  renderExercise(ex, {
    tabs: [{ k: 'week', label: 'Weekly km' }, ...CARDIO],
    tab: metric?.k ?? 'week',
    chart: !days.length ? '' : metric ? chartHtml(days, metric) : weeklyHtml(sessionsOf(ex.id)),
    fields: `<div class="grid2">
        ${stepper('km', 'Distance (km)', f.km, 0.5, 'decimal')}
        <div class="field"><span>Time</span><div class="time">
          <input id="f-min" data-f="min" type="text" inputmode="numeric" autocomplete="off" placeholder="min" value="${esc(f.min)}" aria-label="Minutes">
          <b>:</b>
          <input id="f-sec" data-f="sec" type="text" inputmode="numeric" autocomplete="off" placeholder="sec" value="${esc(f.sec)}" aria-label="Seconds" maxlength="2">
        </div></div>
      </div>
      <div class="pace"><span class="muted small">Pace</span><output id="pace"></output></div>`,
    hint: '',
    logged: (days.find(d => d.date === f.date)?.items ?? []).map(s => ({
      id: s.id,
      text: `${fmtNum(s.km)} km in ${fmtTime(s.secs)}`,
    })),
    history: days.flatMap(d =>
      d.items.map(s => ({
        date: d.date,
        html: `<span class="km">${fmtNum(s.km)} km</span><span class="t">${fmtTime(s.secs)}</span><span class="t">${fmtPace(s)}</span>`,
      })),
    ),
  });
  updatePace();
}
/**
 * @param {Exercise} ex
 * @param {{
 *   tabs: { k: string, label: string }[], tab: string, chart: string, fields: string, hint: string,
 *   logged: { id: string, text: string }[], history: { date: string, html: string }[],
 * }} view logged = entries on the selected date; history is oldest first.
 */
function renderExercise(ex, view) {
  const { date } = ui.form[ex.id];
  const name = ENTRY_NAME[ex.type],
    names = `${name.toLowerCase()}s`;
  app.innerHTML = `
    <header>
      <a class="icon back" href="#/" aria-label="Back">‹</a><h1>${esc(ex.name)}</h1>
      <button class="icon" data-a="rename">Rename</button>
    </header>
    <main>
      <section class="card">
        ${
          view.chart
            ? `<div class="seg">${view.tabs
                .map(
                  t =>
                    `<button data-a="metric" data-m="${t.k}" class="${t.k === view.tab ? 'on' : ''}">${t.label}</button>`,
                )
                .join('')}</div>${view.chart}`
            : `<p class="muted chart-empty">Log a few ${names} to see your progress.</p>`
        }
      </section>
      <form class="card" data-form="log">
        <div class="row"><h2>Log ${names}</h2><input type="date" id="f-date" value="${date}" max="${today()}" aria-label="Date"></div>
        ${view.fields}
        <button class="btn primary big" type="submit">Add ${name.toLowerCase()}</button>
        ${view.hint}
        ${
          view.logged.length
            ? `<ol class="sets">${view.logged
                .map(
                  (e, i) => `<li><span>${name} ${i + 1}</span><b>${e.text}</b>
              <button type="button" class="x" data-a="delEntry" data-id="${esc(e.id)}" aria-label="Remove ${name.toLowerCase()} ${i + 1}">✕</button></li>`,
                )
                .join('')}</ol>`
            : `<p class="muted small" style="margin:8px 0 0">No ${names} logged ${date === today() ? 'today' : `on ${fmtDate(date)}`} yet.</p>`
        }
      </form>
      <section class="card">
        <h2>History</h2>
        ${
          view.history.length
            ? `<ul class="history">${[...view.history]
                .reverse()
                .map(
                  h => `
          <li data-a="pickDate" data-date="${h.date}" tabindex="0" role="button" class="${h.date === date ? 'sel' : ''}">
            <span class="d">${fmtDate(h.date)}</span>${h.html}
          </li>`,
                )
                .join('')}</ul>`
            : '<p class="muted small">Nothing logged yet.</p>'
        }
      </section>
    </main>`;
}
/** @param {Session[]} sessions */
function weeklyHtml(sessions) {
  const thisMonday = Date.parse(weekStart(today()));
  const weeks = [7, 6, 5, 4, 3, 2, 1, 0].map(ago => {
    const monday = new Date(thisMonday - ago * 7 * 864e5).toISOString().slice(0, 10);
    return { monday, km: Math.round(weekKm(sessions, monday) * 10) / 10 };
  });
  const average = weeks.slice(3, 7).reduce((a, w) => a + w.km, 0) / 4;
  const max = Math.max(...weeks.map(w => w.km), 1);
  const W = 340,
    H = 150,
    T = 16,
    B = 22,
    slot = W / weeks.length;
  const bars = weeks.map((w, i) => {
    const h = (w.km / max) * (H - T - B),
      x = (i + 0.5) * slot,
      y = H - B - h;
    return `<rect class="bar" x="${x - 14}" y="${y.toFixed(1)}" width="28" height="${h.toFixed(1)}" rx="4"/>
      ${w.km ? `<text x="${x}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${fmtNum(w.km)}</text>` : ''}
      <text x="${x}" y="${H - 4}" text-anchor="middle">${fmtDate(w.monday)}</text>`;
  });
  return `
    <div class="stat"><b>${fmtNum(weeks[7].km)} km</b><span class="muted small">this week</span></div>
    <div class="muted small">Previous 4 weeks: ${fmtNum(Math.round(average * 10) / 10)} km on average</div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Distance per week">${bars.join('')}</svg>`;
}
/** @template T @param {Day<T>[]} days @param {Metric<T>} m */
function chartHtml(days, m) {
  const u = m.unit,
    fmt = m.fmt ?? fmtNum;
  const pts = days.map(d => ({ date: d.date, v: Math.round(m.fn(d.items) * 100) / 100 }));
  const first = pts[0],
    last = pts[pts.length - 1];
  const vals = pts.map(p => p.v),
    min = Math.min(...vals),
    max = Math.max(...vals);
  const delta = Math.round((last.v - first.v) * 100) / 100;
  const best = m.lowerIsBetter ? min : max,
    improved = m.lowerIsBetter ? delta <= 0 : delta >= 0;
  const change = m.lowerIsBetter
    ? `${improved ? '▲' : '▼'} ${fmt(Math.abs(delta))} ${improved ? 'faster' : 'slower'}`
    : `${improved ? '▲ +' : '▼ '}${fmt(delta)} ${u}`;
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
  const y = v => T + ((m.lowerIsBetter ? v - lo : hi - v) / (hi - lo)) * (H - T - B);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(last).toFixed(1)},${H - B} L${x(first).toFixed(1)},${H - B} Z`;
  return `
    <div class="stat">
      <b>${fmt(last.v)} ${u}</b>
      ${pts.length > 1 ? `<span class="${improved ? 'up' : 'down'}">${change} since ${fmtDate(first.date)}</span>` : ''}
    </div>
    <div class="muted small">${m.label} | best ${fmt(best)} ${u} | ${m.lowerIsBetter ? 'higher is faster' : plural(pts.length, 'session')}</div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${m.label} progress chart">
      <line class="grid" x1="${L}" x2="${W - R}" y1="${y(max)}" y2="${y(max)}"/>
      <line class="grid" x1="${L}" x2="${W - R}" y1="${y(min)}" y2="${y(min)}"/>
      <text x="${L - 6}" y="${y(max) + 4}" text-anchor="end">${fmt(max)}</text>
      ${min !== max ? `<text x="${L - 6}" y="${y(min) + 4}" text-anchor="end">${fmt(min)}</text>` : ''}
      <path class="area" d="${area}"/>
      <path class="line" d="${line}"/>
      ${pts.map(p => `<circle cx="${x(p).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3.5"><title>${fmtDate(p.date)}: ${fmt(p.v)} ${u}</title></circle>`).join('')}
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
/** @returns {{ km: number, secs: number } | null} null while the form is incomplete or invalid */
function readSession() {
  const km = Math.round(parseNum($input('f-km').value) * 100) / 100;
  const min = parseNum($input('f-min').value || '0');
  const sec = parseNum($input('f-sec').value || '0');
  const secs = min * 60 + sec;
  return km > 0 && Number.isInteger(min) && Number.isInteger(sec) && sec < 60 && secs > 0 ? { km, secs } : null;
}
function updatePace() {
  const el = document.getElementById('pace');
  if (!el) return;
  const s = readSession();
  el.textContent = s ? `${fmtTime(s.secs / s.km)} /km | ${fmtNum(Math.round((s.km / s.secs) * 36000) / 10)} km/h` : '–';
}
function addSession() {
  const f = ui.form[ui.cur];
  const typed = readSession();
  if (!typed) return toast('Enter a distance and a time');
  /** @type {Session} */
  const session = { id: uid(), exId: ui.cur, date: f.date, ...typed, ts: Date.now() };
  db.sessions.push(session);
  if (!save()) {
    db.sessions.pop();
    return;
  }
  Object.assign(f, { km: typed.km, min: '', sec: '' });
  askPersist();
  rerender();
  toast(`Session added: ${fmtNum(session.km)} km, ${fmtPace(session)}`);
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

/** @param {Db} d */
const counts = d => [
  plural(d.exercises.length, 'exercise'),
  plural(d.sets.length, 'set'),
  plural(d.sessions.length, 'cardio session'),
];
function renderData() {
  const kb = new Blob([localStorage.getItem(KEY) || '']).size / 1024;
  app.innerHTML = `
    <header><a class="icon back" href="#/" aria-label="Back">‹</a><h1>Data & backup</h1></header>
    <main>
      <section class="card">
        <h2>On this device</h2>
        <p>${counts(db).join(' | ')} | ${kb.toFixed(1)} KB</p>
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
        <p class="muted small">One row per set or cardio session: date, exercise, set, reps, weight_kg, distance_km, time_s.</p>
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
      const el = document.getElementById('persist');
      if (el)
        el.textContent = p
          ? "✓ Storage is persistent. The browser won't clear it."
          : "Storage may be cleared by the browser if space runs low or (on iPhone) the app isn't opened for weeks. Back up regularly.";
    })
    .catch(() => {});
}

/** @param {string} name @param {string} text @param {string} type @returns {Promise<boolean>} false if the user cancelled */
async function shareOrDownload(name, text, type) {
  const candidates = [new File([text], name, { type })];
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
    if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
    return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  /** @type {Record<string, string>} */
  const names = Object.fromEntries(db.exercises.map(e => [e.id, e.name]));
  /** @type {(string | number)[][]} */
  const rows = [['date', 'exercise', 'set', 'reps', 'weight_kg', 'distance_km', 'time_s']];
  const sorted = [...db.sets, ...db.sessions].sort(
    (a, b) => a.date.localeCompare(b.date) || names[a.exId].localeCompare(names[b.exId]) || a.ts - b.ts,
  );
  /** @type {Record<string, number>} */
  const n = {};
  for (const s of sorted) {
    const k = `${s.date}|${s.exId}`;
    n[k] = (n[k] || 0) + 1;
    const values = 'reps' in s ? [s.reps, s.weight, '', ''] : ['', '', s.km, s.secs];
    rows.push([s.date, q(names[s.exId]), n[k], ...values]);
  }
  return `\ufeff${rows.map(r => r.join(',')).join('\r\n')}\r\n`;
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
      `Replace the data on this device (${counts(db).join(', ')}) with the backup (${counts(d).join(', ')})?${warn}`,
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

/** @type {Record<string, (t: HTMLElement) => void>} */
const actions = {
  edit() {
    ui.edit = !ui.edit;
    rerender();
  },
  add(t) {
    addExercise(t.dataset.type === 'cardio' ? 'cardio' : 'weights');
  },
  delEx(t) {
    const e = exById(t.dataset.id ?? '');
    if (!e) return;
    const n = setsOf(e.id).length + sessionsOf(e.id).length;
    const logged = plural(n, `logged ${ENTRY_NAME[e.type].toLowerCase()}`);
    if (!confirm(`Delete “${e.name}”${n ? ` and its ${logged}` : ''}?`)) return;
    const prev = { exercises: db.exercises, sets: db.sets, sessions: db.sessions };
    db.exercises = db.exercises.filter(x => x.id !== e.id);
    db.sets = db.sets.filter(s => s.exId !== e.id);
    db.sessions = db.sessions.filter(s => s.exId !== e.id);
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
    const key = t.dataset.f ?? '';
    const inp = $input(`f-${key}`);
    const v = Math.max(0, Math.round(((parseNum(inp.value) || 0) + Number(t.dataset.d)) * 100) / 100);
    inp.value = String(v);
    ui.form[ui.cur][key] = v;
    updatePace();
  },
  delEntry(t) {
    const ex = exById(ui.cur);
    if (!ex) return;
    const prev = { sets: db.sets, sessions: db.sessions };
    db.sets = db.sets.filter(s => s.id !== t.dataset.id);
    db.sessions = db.sessions.filter(s => s.id !== t.dataset.id);
    if (!save()) {
      Object.assign(db, prev);
      return;
    }
    rerender();
    toast(`${ENTRY_NAME[ex.type]} removed`);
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
app.addEventListener('keydown', e => {
  const t = /** @type {HTMLElement} */ (e.target);
  if ((e.key === 'Enter' || e.key === ' ') && t.matches('li[data-a]')) {
    e.preventDefault();
    t.click();
  }
});
app.addEventListener('input', e => {
  const t = /** @type {HTMLInputElement} */ (e.target);
  const key = t.dataset.f;
  if (t.id === 'q') {
    ui.q = t.value;
    updateList();
  } else if (key && ui.cur) {
    ui.form[ui.cur][key] = t.value;
    updatePace();
  }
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
  if (/** @type {HTMLElement} */ (e.target).dataset.form === 'log')
    return exById(ui.cur)?.type === 'cardio' ? addSession() : addSet();
  const exact = db.exercises.find(x => sameName(x.name, ui.q));
  if (exact) {
    ui.q = '';
    location.hash = `#/ex/${exact.id}`;
  } else addExercise('weights');
});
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
