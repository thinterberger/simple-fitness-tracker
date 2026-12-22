// @ts-check

import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const DIR = process.argv[2] || new URL('..', import.meta.url).pathname,
  PORT = 8765,
  BASE = `http://localhost:${PORT}/`;
const startServer = () =>
  spawn('python3', ['-m', 'http.server', String(PORT), '-b', '127.0.0.1', '-d', DIR], { stdio: 'ignore' });
const server = startServer();
await new Promise(r => setTimeout(r, 800));

/** @type {boolean[]} */
const results = [];
/** @param {string} name @param {boolean} ok @param {string} [extra] */
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`);
};
/** @param {number} ms */
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({
  browser: 'firefox',
  executablePath: process.env.FIREFOX || '/usr/bin/firefox',
  headless: true,
});
const page = await browser.newPage();
await page.setViewport({ width: 400, height: 850 });
/** @type {string[]} */
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
/** @type {string | undefined} */
let dialogAnswer;
let lastDialog = '';
page.on('dialog', d => {
  lastDialog = d.message();
  return d.type() === 'prompt' ? d.accept(dialogAnswer) : d.accept();
});
/** @param {string} sel */
const text = sel => page.$eval(sel, el => el.textContent ?? '');
/** @returns {Promise<Db>} */
const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('fitness.v1') || 'null'));
/** @param {string} n */
const shot = n => page.screenshot({ path: `/tmp/fitness-${n}.png` });

try {
  await page.goto(BASE);
  check('empty state shown', (await text('#results')).includes('No exercises yet'));

  await page.type('#q', 'Bench Press');
  await page.keyboard.press('Enter');
  await sleep(300);
  check(
    'Enter adds exercise and opens it',
    (await page.evaluate(() => location.hash)).startsWith('#/ex/') && (await text('h1')) === 'Bench Press',
  );

  const past = await page.evaluate(() => isoDay(Date.now() - 7 * 864e5));
  await page.$eval(
    'input#f-date',
    (el, v) => {
      el.value = v;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    past,
  );
  await page.$eval('input#f-reps', el => (el.value = ''));
  await page.type('#f-reps', '5');
  await page.$eval('input#f-weight', el => (el.value = ''));
  await page.type('#f-weight', '60');
  await page.click('button[type=submit]');
  await sleep(200);
  await page.$eval(
    'input#f-date',
    (el, v) => {
      el.value = v;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    await page.evaluate(() => today()),
  );
  await page.click('button[type=submit]');
  await page.click('[data-a=step][data-f=weight][data-d="2.5"]');
  await page.focus('#f-weight');
  await page.keyboard.press('Enter');
  await sleep(200);
  let d = await stored();
  const bench = d.sets.map(s => `${s.reps}x${s.weight}`);
  check('sets saved locally with values', bench.includes('5x60') && bench.includes('5x62.5'), bench.join(' '));
  check('steppers prefilled from last set', (await page.$eval('input#f-reps', el => el.value)) === '5');
  check('chart rendered', !!(await page.$('svg.chart path.line')));
  check(
    'chart stat shows kg delta',
    (await text('.stat')).includes('▲ +2.5 kg'),
    (await text('.stat')).trim().replace(/\s+/g, ' '),
  );
  await shot('bench');

  await page.click('[data-a=metric][data-m=vol]');
  check(
    'volume metric',
    (await text('.stat b'))
      .replace(/\s/g, ' ')
      .trim()
      .startsWith(String(5 * 60 + 5 * 62.5).replace(/\B(?=(\d{3})+(?!\d))/g, ',')),
    await text('.stat b'),
  );

  const before = d.sets.length;
  await page.click('[data-a=delEntry]');
  await sleep(100);
  check('delete set', (await stored()).sets.length === before - 1);

  dialogAnswer = 'Flat Bench';
  await page.click('[data-a=rename]');
  await sleep(200);
  check('rename', (await text('h1')) === 'Flat Bench' && (await stored()).exercises[0].name === 'Flat Bench');

  await page.click('a.back');
  await sleep(200);
  await page.type('#q', 'Pull-up');
  await page.keyboard.press('Enter');
  await sleep(300);
  check('new exercise weight defaults to 0', (await page.$eval('input#f-weight', el => el.value)) === '0');
  await page.$eval('input#f-reps', el => (el.value = ''));
  await page.type('#f-reps', '10');
  await page.click('button[type=submit]');
  await sleep(200);
  const segs = await page.$$eval('.seg button', bs => bs.map(b => b.textContent));
  check('bodyweight metrics', segs.join() === 'Best set,Total reps', segs.join());
  check('bodyweight stat in reps', (await text('.stat b')).includes('10 reps'));
  check('bodyweight set label', (await text('.sets')).includes('10 reps | bodyweight'));
  await shot('pullup');

  await page.click('a.back');
  await sleep(200);
  check(
    'list meta',
    (await text('.list')).includes('reps best') && (await text('.list')).includes('kg top'),
    (await text('.list')).replace(/\s+/g, ' '),
  );
  check('backup banner shown', !!(await page.$('.banner')));
  await page.type('#q', 'pull');
  const names = await page.$$eval('.list .name', ns => ns.map(n => n.textContent));
  check('search filters', names.join() === 'Pull-up', names.join());
  await page.$eval('input#q', el => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await shot('list');

  const csv = await page.evaluate(() => toCsv());
  check(
    'csv',
    csv.startsWith('\ufeffdate,exercise,set,reps,weight_kg,distance_km,time_s\r\n') &&
      csv.includes(',Flat Bench,1,5,') &&
      csv.includes(',Pull-up,1,10,0'),
    JSON.stringify(csv),
  );
  check(
    'csv escapes formulas',
    await page.evaluate(() => {
      db.exercises.push({ id: 'evil', name: '=HYPERLINK("x")', type: 'weights' });
      db.sets.push({ id: 'e1', exId: 'evil', date: '2026-01-01', reps: 1, weight: 1, ts: 1 });
      const out = toCsv().includes(`"'=HYPERLINK(""x"")"`);
      db = load();
      return out;
    }),
  );

  const snapshot = await page.evaluate(() => JSON.stringify(db));
  await page.evaluate(() => restore(new File(['{"nope":1}'], 'x.json')));
  await sleep(100);
  check(
    'invalid backup rejected',
    (await text('#toast')).includes('Not a valid') && (await stored()).sets.length === JSON.parse(snapshot).sets.length,
  );
  await page.evaluate(() =>
    restore(
      new File(
        [
          '{"exercises":[{"id":"a","name":"Squat"}],"sets":[{"id":"s","exId":"a","date":"2026-12-01","reps":5,"weight":100,"ts":1},{"exId":"ghost","date":"x","reps":-1,"weight":1}]}',
        ],
        'b.json',
      ),
    ),
  );
  await sleep(200);
  d = await stored();
  check(
    'restore replaces + drops bad rows',
    d.exercises.length === 1 && d.exercises[0].name === 'Squat' && d.sets.length === 1,
  );
  await page.evaluate(s => restore(new File([s], 'b.json')), snapshot);
  await sleep(200);
  check('restore original', (await stored()).exercises.length === 2);

  /** @param {unknown} obj */
  const restoreJson = obj => page.evaluate(s => restore(new File([s], 'r.json')), JSON.stringify(obj));
  const evilId = 'x" onmouseover="window.__pwn=1" data-z="';
  await restoreJson({
    exercises: [
      { id: evilId, name: 'Evil' },
      { id: 'dup', name: 'Squat' },
      { id: 'dup', name: 'Dup' },
      { id: 'sp ace/1', name: 'Spaced' },
    ],
    sets: [
      { id: 'q" onclick="window.__pwn=1', exId: evilId, date: '2026-12-01', reps: 5, weight: 10, ts: 1 },
      { id: 'b1', exId: 'dup', date: '2026-13-45', reps: 5, weight: 10, ts: 2 },
      { id: 'b2', exId: 'dup', date: '2026-02-30', reps: 5, weight: 10, ts: 3 },
      { id: 'ok', exId: 'sp ace/1', date: '2026-12-02', reps: 3, weight: 20 },
    ],
  });
  await sleep(200);
  d = await stored();
  const safeId = /^[A-Za-z0-9_-]+$/;
  check(
    'restore: unsafe ids replaced',
    d.exercises.every(e => safeId.test(e.id)) &&
      d.sets.every(s => safeId.test(s.id)) &&
      !(await page.$('[onmouseover],[onclick]')),
    d.exercises.map(e => e.id).join(' , '),
  );
  check(
    'restore: duplicate ids dropped',
    d.exercises.filter(e => e.name === 'Squat' || e.name === 'Dup').length === 1,
    d.exercises.map(e => e.name).join(),
  );
  check('restore: impossible dates dropped', d.sets.length === 2, d.sets.map(s => s.date).join());
  check('restore: skipped entries reported', /skip/i.test(lastDialog), lastDialog);
  const spaced = d.exercises.find(e => e.name === 'Spaced');
  if (spaced) {
    await page.evaluate(id => {
      location.hash = `#/ex/${id}`;
    }, spaced.id);
    await sleep(200);
  }
  check('restored exercise with odd id opens', (await text('h1')) === 'Spaced');

  await restoreJson(JSON.parse(snapshot));
  await sleep(200);
  await page.evaluate(() => {
    location.hash = '#/';
  });
  await sleep(200);
  await page.type('#q', 'Flat  Bench');
  check('whitespace-only duplicate not offered', !(await page.$('.add-row')));
  await page.$eval('input#q', el => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.type('#q', 'Bench');
  await page.keyboard.press('Enter');
  await sleep(300);
  check('Enter adds the typed name, not a partial match', (await text('h1')) === 'Bench', await text('h1'));

  const flatId = (await stored()).exercises.find(e => e.name === 'Flat Bench')?.id ?? '';
  const todayIso = await page.evaluate(() => today());
  await page.evaluate(id => {
    location.hash = `#/ex/${id}`;
  }, flatId);
  await sleep(200);
  await page.click('.history li:last-child');
  await sleep(100);
  const picked = await page.$eval('input#f-date', el => el.value);
  await page.evaluate(() => {
    location.hash = '#/';
  });
  await sleep(200);
  await page.evaluate(id => {
    location.hash = `#/ex/${id}`;
  }, flatId);
  await sleep(200);
  check(
    'log date resets to today on reopen',
    picked !== todayIso && (await page.$eval('input#f-date', el => el.value)) === todayIso,
    picked,
  );
  check('history rows keyboard-focusable', await page.$eval('.history li', el => el.tabIndex === 0));

  await page.click('[data-a=metric][data-m=top]');
  await page.$eval('input#f-weight', el => (el.value = ''));
  await page.type('#f-weight', '100,25');
  await page.click('button[type=submit]');
  await sleep(200);
  check(
    'comma decimal weight accepted',
    (await stored()).sets.some(s => s.weight === 100.25),
  );
  check('chart keeps 2 decimals', (await text('.stat b')).includes('100.25 kg'), await text('.stat b'));

  const backupText = await page.evaluate(async () => {
    let t = '';
    /** @type {any} */ (window).shareOrDownload = async (/** @type {string} */ _n, /** @type {string} */ s) => {
      t = s;
      return true;
    };
    await backup();
    return t;
  });
  check('backup file includes its own backup time', !!JSON.parse(backupText).lastBackup);

  check(
    'exercises without a type load as weights',
    await page.evaluate(
      () => clean({ exercises: [{ id: 'a', name: 'Old' }], sets: [] })?.data.exercises[0].type === 'weights',
    ),
  );
  await page.evaluate(() => {
    location.hash = '#/';
  });
  await sleep(200);
  await page.type('#q', 'Running');
  await page.click('[data-a=add][data-type=cardio]');
  await sleep(300);
  check(
    'cardio exercise opens empty',
    (await text('h1')) === 'Running' && (await text('main')).includes('Log a few sessions'),
  );
  await page.click('button[type=submit]');
  check('session without time rejected', (await stored()).sessions.length === 0);
  await page.type('#f-min', '27');
  await page.type('#f-sec', '30');
  check('pace shown while typing', (await text('#pace')) === '5:30 /km | 10.9 km/h', await text('#pace'));
  await page.click('[data-a=step][data-f=km][data-d="0.5"]');
  check('pace follows the stepper', (await text('#pace')) === '5:00 /km | 12 km/h', await text('#pace'));
  await page.click('button[type=submit]');
  await sleep(200);
  d = await stored();
  check('session saved', d.sessions.length === 1 && d.sessions[0].km === 5.5 && d.sessions[0].secs === 1650);
  check(
    'weekly km shown first',
    (await text('.stat b')) === '5.5 km' && (await page.$$('svg.chart .bar')).length === 8,
  );

  const slower = await page.evaluate(() => isoDay(Date.now() - 14 * 864e5));
  await page.evaluate(date => {
    db.sessions.push({ id: 'slow', exId: ui.cur, date, km: 5, secs: 1800, ts: 1 });
    save();
    rerender();
  }, slower);
  await page.click('[data-a=metric][data-m=pace]');
  check(
    'pace chart: lower is better',
    (await text('.stat')).includes('▲ 1:00 faster') && (await text('main')).includes('best 5:00 /km'),
    (await text('.stat')).trim().replace(/\s+/g, ' '),
  );
  await shot('cardio');
  await page.click('[data-a=metric][data-m=distance]');
  check('distance chart', (await text('.stat')).includes('▲ +0.5 km'));
  const cardioCsv = await page.evaluate(() => toCsv());
  check('csv has cardio columns', cardioCsv.includes(',Running,1,,,5.5,1650'), JSON.stringify(cardioCsv));

  const withCardio = await stored();
  await restoreJson({
    ...withCardio,
    sessions: [...withCardio.sessions, { ...withCardio.sessions[0], id: 'bad', km: 0 }],
  });
  await sleep(200);
  d = await stored();
  check(
    'cardio survives backup and restore, bad session dropped',
    d.sessions.length === 2 && d.exercises.some(e => e.name === 'Running' && e.type === 'cardio'),
    lastDialog,
  );
  await page.click('.history li:last-child');
  await page.click('[data-a=delEntry]');
  await sleep(100);
  check('delete session', (await stored()).sessions.map(s => s.km).join() === '5.5');
  await page.click('a.back');
  await sleep(200);
  check('list shows weekly km', (await text('.list')).includes('5.5 km this week | last 5.5 km'));
  await page.click('[data-a=edit]');
  const runningId = d.exercises.find(e => e.name === 'Running')?.id;
  await page.click(`[data-a=delEx][data-id="${runningId}"]`);
  await sleep(200);
  check(
    'delete cardio exercise + its sessions',
    (await stored()).sessions.length === 0 && lastDialog.includes('1 logged session'),
  );
  await page.click('[data-a=edit]');

  await restoreJson(JSON.parse(snapshot));
  await sleep(200);
  await page.evaluate(() => {
    location.hash = '#/';
  });
  await sleep(200);

  await page.reload();
  await sleep(300);
  check('data persists across reload', (await page.$$('.list li')).length === 2);

  await page.click('[data-a=edit]');
  await page.click('[data-a=delEx]');
  await sleep(200);
  d = await stored();
  check('delete exercise + its sets', d.exercises.length === 1 && d.sets.every(s => s.exId === d.exercises[0].id));

  await page.goto(`${BASE}#/data`);
  await sleep(300);
  check('data screen', (await text('main')).includes('1 exercise |'));
  const about = await page.$$eval('main a[target=_blank]', as => as.map(a => `${a.href} ${a.rel}`));
  check(
    'about card links',
    (await text('main')).includes('Made by Thomas Hinterberger') &&
      about.join() ===
        'https://github.com/thinterberger noopener,https://github.com/thinterberger/simple-fitness-tracker noopener',
    about.join(),
  );
  await shot('data');

  await page.goto(BASE);
  const swReady = await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await sleep(500);
  server.kill();
  await sleep(500);
  await page.reload();
  await sleep(500);
  check('service worker active', swReady);
  check(
    'works offline after first visit',
    (await text('h1')) === 'Exercises' && (await page.$$('.list li')).length === 1,
  );

  const kept = await page.evaluate(() => {
    localStorage.setItem('fitness.v1', '{broken');
    const d = load();
    return d.sets.length === 0 && Object.keys(localStorage).some(k => k.startsWith('fitness.v1.unreadable-'));
  });
  check('corrupt data parked, not lost', kept);

  check('no page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('test run', false, e instanceof Error ? String(e.stack) : String(e));
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
