// Acceptance checks, run in Chromium at 390 x 844 against the production build, with a fake
// Supabase (auth, REST and storage) in memory. No weeks, no blocks: the next workout by weekday,
// the double-progression suggestion under every exercise, fast logging, the versioned migration,
// the JSON backup, and "a weight logged on the phone shows up on the computer".
//
//   VITE_SUPABASE_URL=https://test.supabase.co VITE_SUPABASE_ANON_KEY=test npm run build
//   npx vite preview --port 4173 &
//   node e2e/acceptance.mjs            (needs Playwright: npm i -D playwright && npx playwright install chromium)
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is missing: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const BASE = process.env.BASE_URL ?? 'http://localhost:4173';
const SUPABASE = 'https://test.supabase.co';
const UID = '11111111-1111-4111-8111-111111111111';
const EMAIL = 'me@example.com';
const results = [];
const errors = [];

function ok(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

/* ------------------------------------------------------------------ fake Supabase */
const server = { tables: new Map(), files: new Map(), clock: Date.parse('2026-11-23T08:00:00Z'), online: true, otpSent: 0 };
const tableOf = (n) => server.tables.get(n) ?? server.tables.set(n, new Map()).get(n);

function jwt() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, email: EMAIL, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 * 24 * 365 })}.sig`;
}

async function fakeSupabase(route) {
  const req = route.request();
  const url = new URL(req.url());
  const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (!server.online) return route.abort('internetdisconnected');
  if (url.pathname === '/auth/v1/otp') {
    server.otpSent += 1;
    return json(200, {});
  }
  if (url.pathname === '/auth/v1/verify') {
    const body = req.postDataJSON();
    if (body.token !== '123456') return json(403, { code: 'otp_expired', msg: 'Token has expired or is invalid' });
    const now = Math.floor(Date.now() / 1000);
    return json(200, {
      access_token: jwt(),
      token_type: 'bearer',
      expires_in: 3600 * 24 * 365,
      expires_at: now + 3600 * 24 * 365,
      refresh_token: 'refresh',
      user: { id: UID, aud: 'authenticated', role: 'authenticated', email: EMAIL, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
    });
  }
  if (url.pathname === '/auth/v1/user') return json(200, { id: UID, aud: 'authenticated', role: 'authenticated', email: EMAIL, app_metadata: {}, user_metadata: {} });
  if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204 });
  const rest = url.pathname.match(/^\/rest\/v1\/(\w+)$/);
  if (rest) {
    const t = tableOf(rest[1]);
    if (req.method() === 'POST') {
      for (const r of req.postDataJSON()) {
        const old = t.get(r.id);
        if (old && Date.parse(r.updated_at) < Date.parse(old.updated_at)) continue; // last write wins
        server.clock += 1;
        t.set(r.id, { ...r, server_updated_at: new Date(server.clock).toISOString() });
      }
      return route.fulfill({ status: 201, body: '' });
    }
    if (req.method() === 'GET') {
      const gt = url.searchParams.get('server_updated_at')?.replace(/^gt\./, '');
      const limit = Number(url.searchParams.get('limit') ?? 1000);
      const rows = [...t.values()]
        .filter((r) => !gt || Date.parse(r.server_updated_at) > Date.parse(gt))
        .sort((a, b) => a.server_updated_at.localeCompare(b.server_updated_at))
        .slice(0, limit);
      return json(200, rows);
    }
  }
  if (url.pathname.startsWith('/storage/v1/object/')) {
    const path = url.pathname.replace(/^\/storage\/v1\/object\/(authenticated\/)?media\//, '');
    if (req.method() === 'POST' || req.method() === 'PUT') {
      server.files.set(path, req.postDataBuffer());
      return json(200, { Key: `media/${path}` });
    }
    if (req.method() === 'GET') return server.files.has(path) ? route.fulfill({ status: 200, body: server.files.get(path) }) : json(404, { error: 'not found' });
    if (req.method() === 'DELETE') return json(200, []);
  }
  return json(404, { message: `not mocked: ${req.method()} ${url.pathname}` });
}

/* ------------------------------------------------------------------ helpers */
const browser = await chromium.launch();

async function newPage(date, { serviceWorkers = 'block', signedIn = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    colorScheme: 'dark',
    serviceWorkers,
  });
  await context.route(`${SUPABASE}/**`, fakeSupabase);
  await context.addInitScript(() => {
    window.__openScheda = () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('scheda');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${date}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${date}: ${e.message}`));
  await page.clock.install({ time: new Date(date) });
  if (!signedIn) await context.addInitScript(() => localStorage.setItem('scheda:auth-skip', '1'));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  return { context, page };
}

async function startDay(page, title) {
  const hero = page.getByRole('region', { name: `Prossima seduta: ${title}` });
  if (await hero.count()) await hero.getByRole('button', { name: `Inizia ${title}` }).click();
  else {
    await page.getByRole('button', { name: new RegExp(`^${title}`) }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: `Inizia ${title}` }).click();
  }
  await page.waitForURL(/\/sessione\//);
  await page.waitForTimeout(400);
}

const norm = (t) => (t ?? '').replace(/\s+/g, ' ').trim();

/** What the card of an exercise shows under its title: last time, suggestion, warning, set rows. */
async function card(page, name) {
  const c = page.getByRole('article', { name: new RegExp(`^${name}`) });
  await c.scrollIntoViewIfNeeded();
  const opt = async (id) => ((await c.getByTestId(id).count()) ? norm(await c.getByTestId(id).innerText()) : null);
  return {
    c,
    last: await opt('last-time'),
    suggestion: await opt('suggestion'),
    warning: await opt('stall-warning'),
    text: norm(await c.innerText()),
  };
}

const rowValues = async (c) => {
  const w = await c.getByRole('textbox', { name: /^Peso \(kg\)/ }).evaluateAll((els) => els.map((e) => e.value));
  const r = await c.getByRole('textbox', { name: /^Ripetizioni/ }).evaluateAll((els) => els.map((e) => e.value));
  return w.map((x, i) => `${x || '-'}x${r[i] || '-'}`);
};

/** Writes finished sessions straight into IndexedDB (for histories that would take months to log). Reload after. */
async function inject(page, items) {
  await page.evaluate(
    (items) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('scheda');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['sessions', 'setLogs'], 'readwrite');
          items.forEach((it, n) => {
            const sid = `e2e-${it.dayKey}-${it.date}-${n}`;
            const at = `${it.date}T18:00:00.000Z`;
            tx.objectStore('sessions').put({ id: sid, dayKey: it.dayKey, date: it.date, startedAt: `${it.date}T17:00:00.000Z`, finishedAt: at, note: '', skipped: [], substitutions: {}, updatedAt: at, deletedAt: null, _dirty: 1 });
            it.sets.forEach(([kg, reps], i) =>
              tx.objectStore('setLogs').put({ id: `${sid}-${i}`, sessionId: sid, slotId: null, exerciseKey: it.exerciseKey, setIndex: i, weightKg: kg, reps, isWarmup: false, isSummary: false, rawText: null, note: null, doneAt: `${it.date}T17:${10 + i}:00.000Z`, updatedAt: at, deletedAt: null, _dirty: 1 }),
            );
          });
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        };
      }),
    items,
  );
}

/** Runs `fn(arg)` in the page; it can open the Scheda database with `await window.__openScheda()` (installed at page creation). */
const inPage = (page, fn, arg) => page.evaluate(fn, arg);

/* ------------------------------------------------------------------ 1. Oggi: the next workout, no weeks */
{
  // Monday 30 November: the week-1 numbers are in, today is Upper A.
  const { context, page } = await newPage('2026-11-30T08:30:00+01:00');
  const hero = page.getByRole('region', { name: 'Prossima seduta: Upper A' });
  const h = norm(await hero.innerText());
  ok('1a. Monday: Oggi offers Upper A, "Oggi · parte alta"', /oggi · parte alta/i.test(h) && /Upper A/.test(h), h.slice(0, 60));
  ok('1b. Upper A: 8 exercises, 29 serie, ~75 min', /8 esercizi/.test(h) && /29 serie/.test(h) && /~75 min/.test(h), h);
  const body = (await page.locator('body').innerText()).toLowerCase();
  ok('1c. No "settimana N di 6", no block, no "serie extra" anywhere on Oggi', !/settimana \d/.test(body) && !body.includes('blocco') && !body.includes('serie extra') && !body.includes('scarico'));
  const list = norm(await page.locator('#pick-day').locator('xpath=ancestor::section').innerText());
  ok('1d. Every day is one tap away, with its sets: Upper B 8/30, Lower A 9/29, Lower B 9/28', /Upper B.*8 esercizi · 30 serie/.test(list) && /Lower A.*9 esercizi · 29 serie/.test(list) && /Lower B.*9 esercizi · 28 serie/.test(list), list.slice(0, 160));
  ok('1e. A day I never did says so, one I did says when ("ultima 16 nov")', /Upper A.*ultima 16 nov/.test(list), list.slice(0, 100));
  await context.close();
}
{
  const { context, page } = await newPage('2026-12-02T10:00:00+01:00'); // Wednesday: rest day
  const hero = page.getByRole('region', { name: 'Prossima seduta: Upper B' });
  const h = norm(await hero.innerText());
  ok('1f. Wednesday: next is Upper B on Thursday 3 December', /prossima seduta · giovedì 3 dicembre/i.test(h) && /oggi riposo/i.test(h), h.slice(0, 90));
  // Pick another one by hand.
  await startDay(page, 'Lower B');
  ok('1g. I can pick Lower B by hand and start it', (await page.getByRole('heading', { name: 'Lower B' }).count()) === 1);
  ok('1h. The workout starts without any week or block', !/settimana \d/i.test(await page.locator('header').innerText()));
  await context.close();
}
{
  const { context, page } = await newPage('2026-12-05T10:00:00+01:00'); // Saturday
  ok('1i. Saturday: next is Upper A on Monday 7 December', /prossima seduta · lunedì 7 dicembre/i.test(norm(await page.getByRole('region', { name: 'Prossima seduta: Upper A' }).innerText())));
  await context.close();
}

/* ------------------------------------------------------------------ 2. the suggestion under every exercise */
{
  const { context, page } = await newPage('2026-11-30T08:30:00+01:00');
  await inject(page, [
    // 4 sessions in a row with the same numbers: the "fermo" warning
    ...['2026-11-02', '2026-11-09', '2026-11-23', '2026-11-26'].map((date) => ({ date, dayKey: 'upper-a', exerciseKey: 'bayesian-cable-curl', sets: [[30, 10], [30, 9], [30, 9]] })),
    // pec deck: the seed has 35 x 7 (range 8-12); one more session at the same load under the range
    { date: '2026-11-23', dayKey: 'upper-a', exerciseKey: 'pec-deck', sets: [[35, 7], [35, 7], [35, 6]] },
  ]);
  await page.reload({ waitUntil: 'networkidle' });
  await startDay(page, 'Upper A');

  const bench = await card(page, 'Bench press');
  ok('2a. Bench press: last time shown (20 × 10, from the first week)', bench.last?.includes('20 × 10'), bench.last ?? 'none');
  ok('2b. All sets at the top of the range at the same load: "Sali a 22,5 kg"', bench.suggestion?.includes('Sali a 22,5 kg') && bench.suggestion.includes('+2,5 kg'), bench.suggestion ?? 'none');
  ok('2c. The sets are already filled with the new load and the bottom of the range', (await rowValues(bench.c)).join(' ') === '22,5x6 22,5x6 22,5x6', (await rowValues(bench.c)).join(' '));

  const lat = await card(page, 'Lat pulldown');
  ok('2d. Lat pulldown 70 × 6 (range 6-10): "Stesso carico, prova a fare 1 rep in più per serie"', lat.suggestion?.includes('Stesso carico, prova a fare 1 rep in più per serie') && lat.suggestion.includes('70 kg × 7'), lat.suggestion ?? 'none');

  const pec = await card(page, 'Pec deck');
  ok('2e. First set under the range twice at the same load: "Scendi di un passo di carico"', pec.suggestion?.includes('Scendi di un passo di carico') && pec.suggestion.includes('32,5 kg'), pec.suggestion ?? 'none');
  ok('2f. The sets are filled with the lower load, from the bottom of the range', (await rowValues(pec.c)).join(' ') === '32,5x8 32,5x8 32,5x8', (await rowValues(pec.c)).join(' '));

  const curl = await card(page, 'Bayesian cable curl');
  ok('2g. Four sessions with the same numbers: the warning, word for word', curl.warning === 'Fermo da 4 sedute: controlla sonno, cibo e tecnica prima di cambiare esercizio', curl.warning ?? 'none');
  ok('2h. The warning comes with the normal suggestion and never replaces the exercise', curl.suggestion?.includes('Stesso carico') && !/sostitu|cambia esercizio con/i.test(curl.text.replace(curl.warning ?? '', '')), curl.suggestion ?? 'none');

  const oh = await card(page, 'Overhead cable triceps');
  ok('2i. First time: no suggestion, only the range', !!oh.last?.includes('prima volta') && !!oh.suggestion?.includes('Prima volta: scegli un carico con cui fai 8-12 ripetizioni') && oh.suggestion?.length < 80 && !oh.suggestion.includes('Sali'), oh.suggestion ?? 'none');

  const push = await card(page, 'Cable pushdown');
  ok('2j. The new Cable pushdown (2 × 8-12, right after the overhead one) shows last time from Thursday: 25 × 6', push.text.includes('2 × 8-12') && !!push.last?.includes('25 × 6'), `${push.last}`);
  const order = await page.getByRole('article').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')?.replace(/\(.*$/, '').trim()));
  ok('2k. Upper A order: 8 exercises, the pushdown after the overhead extension', order.length === 8 && order[5].startsWith('Overhead cable triceps') && order[6].startsWith('Cable pushdown') && order[7].startsWith('Bayesian'), order.join(' | '));

  // Fixed RIR, as written on the exercise.
  ok('2l. RIR is the one on the exercise: bench 1-2, lateral raise 0, whatever the date', bench.text.includes('RIR 1-2') && (await card(page, 'Cable lateral raise')).text.includes('RIR 0'));

  // "Come l'ultima volta" and the +/- keys.
  await bench.c.getByTestId('copy-last').click();
  await page.waitForTimeout(250);
  ok('2m. "Come l\'ultima volta" puts 20 kg × 10 on the sets that are not done', (await rowValues(bench.c)).join(' ') === '20x10 20x10 20x10', (await rowValues(bench.c)).join(' '));
  await bench.c.getByRole('button', { name: 'Aggiungi 2,5 kg, serie 1' }).click();
  await bench.c.getByRole('button', { name: 'Una ripetizione in meno, serie 1' }).click();
  await page.waitForTimeout(250);
  ok('2n. The + key adds one load step, the - key takes a rep off', (await rowValues(bench.c))[0] === '22,5x9', (await rowValues(bench.c)).join(' '));
  await bench.c.getByTestId('suggestion').click();
  await page.waitForTimeout(250);
  ok('2o. Tapping the suggestion puts it back on the sets', (await rowValues(bench.c)).join(' ') === '22,5x6 22,5x6 22,5x6', (await rowValues(bench.c)).join(' '));

  // Phone ergonomics: inputs of at least 16 px (no iPhone zoom), keys of at least 48 px.
  const fonts = await page.locator('input:visible, textarea:visible, select:visible').evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
  ok('2p. Every input is 16 px or more (no zoom on iPhone)', fonts.length > 10 && Math.min(...fonts) >= 16, `${fonts.length} inputs, min ${Math.min(...fonts)}px`);
  const boxes = await page.locator('button[aria-label^="Aggiungi 2,5 kg"], button[aria-label^="Togli 2,5 kg"], button[aria-label^="Una ripetizione"], button[aria-label^="Segna serie"]').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }));
  const smallest = Math.min(...boxes.flat());
  ok('2q. Every key to log a set (check, weight and reps +/-) is at least 48 x 48 px', boxes.length > 100 && smallest >= 48, `${boxes.length} keys, smallest side ${smallest}px`);

  // Logging the whole workout takes one tap per set.
  const checks = page.getByRole('button', { name: /^Segna serie \d+ come fatta/ });
  let taps = 0;
  while ((await checks.count()) > 0) {
    try {
      // A finished exercise folds up while I keep tapping: the next button can move under me. Try again.
      const b = checks.first();
      await b.scrollIntoViewIfNeeded({ timeout: 4000 });
      await b.click({ timeout: 4000 });
      taps += 1;
    } catch {
      await page.waitForTimeout(150);
      continue;
    }
    await page.waitForTimeout(60);
  }
  ok('2r. All 29 sets of Upper A are logged with one tap each', taps === 29, `${taps} taps`);
  const timer = await page.getByRole('timer').getAttribute('aria-label').catch(() => null);
  ok('2s. The rest timer is running after the last set', !!timer && timer.startsWith('Recupero'), timer ?? 'none');
  await page.getByRole('button', { name: 'Termina allenamento' }).click();
  const dlg = page.getByRole('dialog', { name: 'Termina allenamento' });
  const summary = norm(await dlg.innerText());
  ok('2t. The summary counts 29 sets', /Serie fatte\s*29/.test(summary), summary.slice(0, 120));
  const mapLabel = await dlg.getByRole('img', { name: /^Mappa muscolare/ }).first().getAttribute('aria-label');
  ok('2u. The summary has the muscle map with the trained muscles', !!mapLabel && /petto/.test(mapLabel) && /dorsali/.test(mapLabel) && /bicipiti/.test(mapLabel) && !/quadricipiti/.test(mapLabel), mapLabel?.slice(0, 80));
  await dlg.getByRole('radio', { name: 'Settimana' }).click();
  await page.waitForTimeout(400);
  const weekText = norm(await dlg.innerText());
  ok('2v. The summary can switch to the calendar week (Monday to Sunday)', /Settimana dal 30 nov al 6 dic: 1 allenamento, 29 serie/.test(weekText), weekText.match(/Settimana dal [^·]*/)?.[0]);
  await dlg.getByRole('radio', { name: 'Questo allenamento' }).click();
  await page.getByRole('button', { name: 'Salva allenamento' }).click();
  await page.waitForURL(BASE + '/');
  await page.waitForTimeout(500);
  const badge = norm(await page.getByLabel(/sedute fatte questa settimana/).innerText());
  ok('2w. Back on Oggi: 1/4 done this week, and the next workout is Lower A tomorrow', badge === '1/4' && (await page.getByRole('region', { name: 'Prossima seduta: Lower A' }).count()) === 1, badge);
  ok('2x. "Ultime sedute" lists the workout I just did', /ultime sedute.*upper a.*lunedì 30 novembre · 29 serie/i.test(norm(await page.locator('main').innerText())));

  // Next Monday: the suggestion follows what I did (bench 22,5 × 6 on every set -> one more rep per set).
  await page.clock.setSystemTime(new Date('2026-12-07T08:30:00+01:00'));
  await page.reload({ waitUntil: 'networkidle' });
  await startDay(page, 'Upper A');
  const bench2 = await card(page, 'Bench press');
  ok('2y. A week later: last time is 22,5 × 6 (set by set) and the target is one more rep per set', !!bench2.last?.includes('22,5 × 6') && !!bench2.suggestion?.includes('Stesso carico, prova a fare 1 rep in più per serie') && bench2.suggestion.includes('22,5 kg × 7 · 7 · 7'), `${bench2.last} || ${bench2.suggestion}`);
  ok('2z. The sets are filled with 22,5 × 7', (await rowValues(bench2.c)).join(' ') === '22,5x7 22,5x7 22,5x7', (await rowValues(bench2.c)).join(' '));
  await context.close();
}

/* ------------------------------------------------------------------ 3. history, muscles, program, settings without weeks */
{
  const { context, page } = await newPage('2026-11-24T09:00:00+01:00');
  await page.goto(`${BASE}/storico`, { waitUntil: 'networkidle' });
  await page.getByRole('radio', { name: 'Griglia' }).click();
  const headers = (await page.locator('table').first().locator('thead th').allInnerTexts()).map((t) => norm(t));
  ok('3a. The grid has one column per workout, by date (no "Sett. N")', headers.length === 2 && /16 nov/.test(headers[1]) && !headers.join(' ').includes('Sett.'), headers.join(' | '));
  const all = norm((await page.locator('table').allInnerTexts()).join(' '));
  const expected = ['20×10', '70×6', '45×6', '35×7', '30×10', '85×8', '60×8', '90×8', '70×8', '40×10', '50×8', '30×15', '25×6', '24×8', '60×6', '45×6/7', '50×10', '85×10', 'saltato'];
  const missing = expected.filter((x) => !all.includes(x));
  ok('3b. The grid shows every number from the first week', missing.length === 0, missing.length ? `missing ${missing.join(', ')}` : '19 values');
  await page.getByRole('button', { name: /^Lat pulldown.*lunedì 16 novembre/ }).click();
  const w = page.getByRole('textbox', { name: 'Peso serie 1 (kg)' });
  await w.fill('72,5');
  await w.blur();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.goto(`${BASE}/storico/esercizio/lat-pulldown`, { waitUntil: 'networkidle' });
  ok('3c. Editing a cell updates the exercise history', (await page.locator('main').innerText()).includes('72,5 × 6'));
  ok('3d. The exercise history groups by calendar week, not by block', /settimana dal 16 nov/i.test(await page.locator('main').innerText()) && !/settimana 1\b/i.test(await page.locator('main').innerText()));

  // A workout I forgot to write down.
  await page.goto(`${BASE}/storico`, { waitUntil: 'networkidle' });
  await page.getByRole('radio', { name: 'Griglia' }).click();
  await page.getByRole('button', { name: 'Aggiungi una seduta passata' }).nth(1).click(); // Lower A
  await page.getByLabel('Quando l’hai fatta?').fill('2026-11-23');
  await page.getByRole('button', { name: 'Crea e inserisci le serie' }).click();
  await page.waitForURL(/\/sessione\//);
  await page.getByRole('heading', { name: 'Lower A' }).waitFor();
  const past = await page.evaluate(() => document.querySelector('header')?.innerText);
  ok('3e. A past workout can be added on a date, and opens ready to fill in', /Lower A/.test(past ?? '') && /23 novembre/.test(past ?? ''), norm(past));
  const sessionId = page.url().split('/').pop();
  await page.goto(`${BASE}/storico`, { waitUntil: 'networkidle' });
  await page.getByRole('radio', { name: 'Griglia' }).click();
  await page.getByRole('button', { name: 'Aggiungi una seduta passata' }).nth(1).click();
  await page.getByLabel('Quando l’hai fatta?').fill('2026-11-23');
  await page.getByRole('button', { name: 'Crea e inserisci le serie' }).click();
  await page.waitForURL(/\/sessione\//);
  ok('3f. Adding it again on the same date reuses it: no doubles', page.url().split('/').pop() === sessionId);

  // Muscles: calendar weeks.
  await page.goto(`${BASE}/storico`, { waitUntil: 'networkidle' });
  await page.getByRole('radio', { name: 'Muscoli' }).click();
  await page.getByRole('radiogroup', { name: 'Settimana' }).waitFor();
  const chips = await page.getByRole('radiogroup', { name: 'Settimana' }).getByRole('radio').allInnerTexts();
  ok('3g. The muscle tab lists calendar weeks that have workouts (this one and the first one), not "Settimana 1-6"', chips.length === 2 && /Questa/.test(chips[0]) && /16 nov/.test(chips[1]), chips.map(norm).join(' | '));
  await page.getByRole('radio', { name: /^Settimana dal lunedì 16 novembre/ }).click();
  await page.waitForTimeout(500);
  const wk1 = norm(await page.locator('main').innerText());
  ok('3h. The first week (16-22 nov) shows quadricipiti 4 and petto 4 from the numbers I wrote down', /16 nov – 22 nov/.test(wk1) && /quadricipiti 4/.test(wk1) && /petto 4/.test(wk1), wk1.match(/16 nov.{0,60}/)?.[0]);

  // Program editor: one fixed number of sets.
  await page.goto(`${BASE}/programma/upper-a`, { waitUntil: 'networkidle' });
  const rows = (await page.locator('ol li').allInnerTexts()).map(norm);
  ok('3i. Programma: Upper A has 8 exercises, "29 serie", fixed sets on each line', rows.length === 8 && /29 serie/.test(norm(await page.locator('main').innerText())) && /^1 .*Bench press.*3 × 6-10/.test(rows[0]) && /^7 .*Cable pushdown.*2 × 8-12/.test(rows[6]), `${rows[0]?.slice(0, 50)} | ${rows[6]?.slice(0, 50)}`);
  await page.getByRole('button', { name: /^1 Bench press/ }).click();
  const sheet = norm(await page.getByRole('dialog').innerText());
  ok('3j. The exercise editor has one "Serie di lavoro" stepper, nothing "dalla settimana 4"', (await page.getByRole('dialog').getByRole('group', { name: 'Serie di lavoro' }).count()) === 1 && !/settiman/i.test(sheet), sheet.slice(0, 120));
  await page.keyboard.press('Escape');

  // Settings.
  await page.goto(`${BASE}/impostazioni`, { waitUntil: 'networkidle' });
  const settings = (await page.locator('main').innerText()).toLowerCase();
  ok('3k. Settings: no block, no current week, no extra sets', !settings.includes('blocco') && !settings.includes('settimana corrente') && !settings.includes('serie extra') && (await page.getByLabel('Settimana corrente').count()) === 0);
  ok('3l. Settings: the buttons "Esporta JSON" and "Esporta CSV" are there', (await page.getByRole('button', { name: 'Esporta JSON' }).count()) === 1 && (await page.getByRole('button', { name: 'Esporta CSV' }).count()) === 1);
  await context.close();
}

/* ------------------------------------------------------------------ 4. the JSON backup and a repeatable import */
{
  const { context, page } = await newPage('2026-12-01T09:00:00+01:00');
  await page.goto(`${BASE}/impostazioni`, { waitUntil: 'networkidle' });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Esporta JSON' }).click()]);
  const path = await download.path();
  const { readFileSync } = await import('node:fs');
  const file = JSON.parse(readFileSync(path, 'utf8'));
  ok('4a. The file is named scheda-YYYY-MM-DD.json', /^scheda-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()), download.suggestedFilename());
  const tables = ['settings', 'exercises', 'days', 'slots', 'sessions', 'setLogs', 'media'];
  ok('4b. It has the app, the format and all 7 tables with the same keys as the database', file.app === 'scheda' && file.format === 2 && tables.every((t) => Array.isArray(file[t])), `format ${file.format}, ${tables.map((t) => `${t} ${file[t]?.length}`).join(', ')}`);
  ok('4c. Every record has its id and deletedAt; slots have one number of sets; the first-week sessions keep week and blockStart', tables.every((t) => file[t].every((r) => typeof r.id === 'string' && 'deletedAt' in r)) && file.slots.every((s) => typeof s.sets === 'number') && file.sessions.every((s) => s.week === 1 && s.blockStart === '2026-11-16'), `${file.slots.length} slots`);
  ok('4d. No "_dirty" or other local-only field leaks into the file', !JSON.stringify(file).includes('_dirty'));
  const counts = () =>
    inPage(page, async () => {
      const db = await window.__openScheda();
      const n = (t) => new Promise((res) => (db.transaction(t).objectStore(t).count().onsuccess = (e) => res(e.target.result)));
      return { slots: await n('slots'), sessions: await n('sessions'), setLogs: await n('setLogs'), exercises: await n('exercises') };
    });
  const before = await counts();
  const input = page.getByLabel('File di backup da importare');
  await input.setInputFiles(path);
  await page.waitForTimeout(500);
  const first = norm(await page.locator('[role="status"], [role="alert"], .toast').allInnerTexts().then((a) => a.join(' ')));
  await input.setInputFiles(path);
  await page.waitForTimeout(500);
  const after = await counts();
  ok('4e. Importing the same backup twice changes nothing and creates no doubles', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
  ok('4f. The import says there was nothing new', /Niente di nuovo/.test(norm(await page.locator('body').innerText())) || /Niente di nuovo/.test(first), first.slice(0, 80));
  await context.close();
}

/* ------------------------------------------------------------------ 5. a device that has the old program is migrated at start, nothing is lost */
{
  const { context, page } = await newPage('2026-12-01T09:00:00+01:00');
  // Make this device look like an old one: sets as a pair, no new pushdown, old minutes, notes about week 4, week-based settings.
  const before = await inPage(page, async () => {
    const db = await window.__openScheda();
    const all = (t) => new Promise((res) => (db.transaction(t).objectStore(t).getAll().onsuccess = (e) => res(e.target.result)));
    // Read everything first: a transaction that is waiting for a promise ends before the writes.
    const [slots, days, settings, sessions, logs] = [await all('slots'), await all('days'), await all('settings'), await all('sessions'), await all('setLogs')];
    const tx = db.transaction(['slots', 'days', 'settings', 'meta'], 'readwrite');
    const fixed = { 'upper-a:5': [3, 5], 'upper-a:6': [4, 6], 'lower-a:6': [0, 3] };
    for (const s of slots) {
      if (s.exerciseKey === 'cable-pushdown' && s.dayKey === 'upper-a') {
        tx.objectStore('slots').delete(s.id);
        continue;
      }
      const n = s.exerciseKey === 'overhead-cable-triceps-extension' || s.exerciseKey === 'wrist-extension' ? 6 : s.exerciseKey === 'cable-lateral-raise' && s.dayKey === 'upper-a' ? 5 : '';
      const key = `${s.dayKey}:${n}`;
      tx.objectStore('slots').put({
        ...s,
        sets: fixed[key] ?? [s.sets, s.sets],
        label: s.exerciseKey === 'bayesian-cable-curl' ? '7' : s.label,
        position: s.exerciseKey === 'bayesian-cable-curl' ? 7 : s.position,
        note: key === 'upper-a:5' ? `${s.note}; 4th and 5th set from Wk 4` : s.note,
      });
    }
    for (const d of days) tx.objectStore('days').put({ ...d, estimatedMinutes: d.key === 'upper-b' || d.key === 'lower-b' ? 60 : 65 });
    for (const s of settings) tx.objectStore('settings').put({ ...s, blockStartDate: '2026-11-16', weekOverride: null, extraSets: true });
    tx.objectStore('meta').delete('migrations');
    await new Promise((res, rej) => {
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    return { sessions, logs };
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const after = await inPage(page, async () => {
    const db = await window.__openScheda();
    const all = (t) => new Promise((res) => (db.transaction(t).objectStore(t).getAll().onsuccess = (e) => res(e.target.result)));
    return { slots: await all('slots'), days: await all('days'), settings: await all('settings'), sessions: await all('sessions'), logs: await all('setLogs'), meta: await all('meta') };
  });
  const sum = (day) => after.slots.filter((s) => s.dayKey === day && !s.deletedAt).reduce((n, s) => n + s.sets, 0);
  ok('5a. The old device is updated at start: slots are numeric and the days total 29, 30, 29, 28', after.slots.every((s) => typeof s.sets === 'number') && [sum('upper-a'), sum('upper-b'), sum('lower-a'), sum('lower-b')].join(',') === '29,30,29,28', [sum('upper-a'), sum('upper-b'), sum('lower-a'), sum('lower-b')].join(','));
  ok('5b. The new pushdown is added once, after the overhead extension', after.slots.filter((s) => s.dayKey === 'upper-a' && s.exerciseKey === 'cable-pushdown').length === 1 && after.slots.filter((s) => s.dayKey === 'upper-a' && !s.deletedAt).sort((a, b) => a.position - b.position).map((s) => s.label).join('') === '12345678');
  ok('5c. Sessions, set logs and weights are exactly as they were (same ids, same slots, week and blockStart kept)', JSON.stringify(before.sessions) === JSON.stringify(after.sessions) && JSON.stringify(before.logs) === JSON.stringify(after.logs) && after.sessions.every((s) => s.week === 1 && s.blockStart === '2026-11-16'), `${after.sessions.length} sessions, ${after.logs.length} sets`);
  ok('5d. Realistic day lengths, notes without "Wk 4", old settings fields left in place', after.days.find((d) => d.key === 'upper-a').estimatedMinutes === 75 && after.days.find((d) => d.key === 'upper-b').estimatedMinutes === 70 && after.slots.every((s) => !/Wk \d/.test(s.note)) && after.settings[0].blockStartDate === '2026-11-16');
  ok('5e. The migrations are recorded', JSON.stringify(after.meta.find((m) => m.key === 'migrations')?.value) === JSON.stringify(['001-no-supersets', '002-fixed-program']), JSON.stringify(after.meta.find((m) => m.key === 'migrations')?.value));
  const list = norm(await page.locator('#pick-day').locator('xpath=ancestor::section').innerText());
  ok('5f. Oggi shows the updated program (Upper A: 8 exercises, 29 serie; Upper B: 30)', /Upper A.*8 esercizi · 29 serie/.test(list) && /Upper B.*8 esercizi · 30 serie/.test(list), list.slice(0, 140));
  await context.close();
}

/* ------------------------------------------------------------------ 6. swap keeps history */
{
  const { context, page } = await newPage('2026-11-24T09:00:00+01:00');
  await page.goto(`${BASE}/programma/upper-a`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /^1 Bench press/ }).click();
  await page.getByRole('button', { name: 'Sostituisci', exact: true }).click();
  await page.getByRole('searchbox').fill('Smith machine press');
  await page.getByRole('button', { name: /Nuovo esercizio: «Smith machine press»/ }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  ok('6a. Slot 1 now uses the new exercise', (await page.locator('ol li').first().innerText()).includes('Smith machine press'));
  await page.goto(`${BASE}/storico/esercizio/bench-press`, { waitUntil: 'networkidle' });
  ok('6b. Bench press history is still there', (await page.locator('main').innerText()).includes('20 × 10'));
  await context.close();
}

/* ------------------------------------------------------------------ 7. sign in, offline, sync */
async function signIn(page) {
  await page.waitForURL(/\/accedi/);
  await page.getByRole('textbox', { name: 'Email' }).fill(EMAIL);
  await page.getByRole('button', { name: 'Invia il codice' }).click();
  await page.getByRole('textbox', { name: 'Codice' }).fill('123456');
  await page.waitForURL(BASE + '/');
}
{
  const { context, page } = await newPage('2026-11-30T09:00:00+01:00', { serviceWorkers: 'allow', signedIn: true });
  await signIn(page);
  ok('7a. Signed in with the 6-digit code (no link)', server.otpSent === 1);
  await page.waitForTimeout(1500);
  ok('7b. First sync pushed the program: 34 slots, same ids', (server.tables.get('slots')?.size ?? 0) === 34, `${server.tables.get('slots')?.size ?? 0} slots on the server`);
  const row = [...(server.tables.get('slots')?.values() ?? [])].find((r) => r.data.exerciseKey === 'overhead-cable-triceps-extension');
  ok('7c. A slot on the server keeps the record as it is: id, number of sets, deletedAt null', row && row.id === row.data.id && row.data.sets === 4 && row.deleted_at === null && row.data.deletedAt === null, JSON.stringify({ id: row?.id, sets: row?.data.sets }));
  ok('7d. The first-week sessions keep week and blockStart on the server', [...(server.tables.get('sessions')?.values() ?? [])].every((r) => r.data.week === 1 && r.data.blockStart === '2026-11-16'));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload({ waitUntil: 'networkidle' });
  await context.setOffline(true);
  server.online = false;
  await startDay(page, 'Upper A');
  await page.getByRole('button', { name: /^Segna serie 1 come fatta/ }).first().click();
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(800);
  const done = await page.getByRole('button', { name: /fatta: tocca per riaprirla/ }).count();
  ok('7e. Offline: the set is still there after a reload', done === 1, `${done} done set(s)`);
  ok('7f. Offline: the dot says offline', ((await page.getByRole('status', { name: /Sincronizzazione/ }).first().getAttribute('aria-label')) ?? '').includes('Offline'));
  await context.setOffline(false);
  server.online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(2500);
  const remote = [...(server.tables.get('set_logs')?.values() ?? [])].filter((r) => r.data.doneAt && !r.data.isSummary);
  ok('7g. Back online: the set reached the server (22,5 kg: the suggestion)', remote.length === 1 && remote[0].data.weightKg === 22.5, `${remote.length} new set(s) on the server`);
  await context.close();
}
{
  // A weight entered on the phone is found on the computer.
  server.tables.clear();
  server.otpSent = 0;
  const phone = await newPage('2026-11-30T18:00:00+01:00', { signedIn: true });
  await signIn(phone.page);
  await phone.page.waitForTimeout(1200);
  await startDay(phone.page, 'Upper A');
  const bench = phone.page.getByRole('article', { name: /^Bench press/ });
  await bench.getByRole('textbox', { name: /^Peso \(kg\), serie 1/ }).fill('27,5');
  await bench.getByRole('textbox', { name: /^Peso \(kg\), serie 1/ }).blur();
  await bench.getByRole('button', { name: /^Segna serie 1 come fatta/ }).click();
  await phone.page.waitForTimeout(2500);
  ok('8a. Phone: the weight (27,5 kg) reached the server', [...(server.tables.get('set_logs')?.values() ?? [])].some((r) => r.data.weightKg === 27.5 && r.data.exerciseKey === 'bench-press' && r.data.doneAt));
  const computer = await newPage('2026-11-30T20:00:00+01:00', { signedIn: true });
  await signIn(computer.page);
  await computer.page.waitForTimeout(2500);
  await computer.page.goto(`${BASE}/storico/esercizio/bench-press`, { waitUntil: 'networkidle' });
  await computer.page.waitForTimeout(500);
  ok('8b. Computer: the same weight is in the history of the bench press', (await computer.page.locator('main').innerText()).includes('27,5 × '), norm(await computer.page.locator('main').innerText()).slice(0, 120));
  await phone.context.close();
  await computer.context.close();
}

/* ------------------------------------------------------------------ 9. no supersets, old data is migrated */
{
  const { context, page } = await newPage('2026-11-23T09:00:00+01:00');
  // Make this device look like an old one: pairs with a/b labels and no rest on the "a".
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('scheda');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('slots', 'readwrite');
          const store = tx.objectStore('slots');
          store.getAll().onsuccess = (e) => {
            for (const s of e.target.result) {
              if (s.dayKey !== 'upper-a') continue;
              if (s.exerciseKey === 'overhead-cable-triceps-extension') store.put({ ...s, label: '6a', superset: { group: 'upper-a:6', role: 'a' }, restSeconds: 0 });
              if (s.exerciseKey === 'bayesian-cable-curl') store.put({ ...s, label: '6b', superset: { group: 'upper-a:6', role: 'b' } });
            }
          };
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.goto(`${BASE}/programma/upper-a`, { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const rows = (await page.locator('ol li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  ok('9a. Old a/b labels become 6 and 8 after the update', rows.length === 8 && /^6 .*Overhead cable triceps/.test(rows[5]) && /^8 .*Bayesian/.test(rows[7]), `${rows[5]?.slice(0, 40)} | ${rows[7]?.slice(0, 40)}`);
  ok('9b. The old "a" exercise now has a rest (1:30), not "subito la b"', /1:30/.test(rows[5]) && !/subito/.test(rows[5]), rows[5]?.slice(-40));
  const bodyProgram = (await page.locator('body').innerText()).toLowerCase();
  ok('9c. Programma never says "superserie"', !bodyProgram.includes('superserie') && !bodyProgram.includes('poi subito'));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await startDay(page, 'Upper A');
  const bodySession = (await page.locator('body').innerText()).toLowerCase();
  ok('9d. The session never says "superserie" or "poi subito la b"', !bodySession.includes('superserie') && !bodySession.includes('poi subito'));
  const oh = page.getByRole('article', { name: /^Overhead cable triceps/ });
  await oh.scrollIntoViewIfNeeded();
  await oh.getByRole('button', { name: /^Segna serie 1 come fatta/ }).click();
  await page.waitForTimeout(300);
  const timer = await page.getByRole('timer').getAttribute('aria-label');
  ok('9e. The former "a" exercise starts a 1:30 rest by itself', timer === 'Recupero: 1:30', timer ?? 'no timer');
  await context.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(errors.length ? `Console errors:\n${errors.join('\n')}` : 'No console errors');
process.exit(failed.length || errors.length ? 1 : 0);
