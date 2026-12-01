// Counts the DIRECT sets per muscle (the exercise's primary muscles) in the program, and the sets per
// day and per week. Every exercise has one fixed number of sets, the same every session.
//
//   node scripts/count-direct-sets.mjs                       the program in src/data/seed.json
//   node scripts/count-direct-sets.mjs --before old.json     with a "before" column and the difference
//   git show HEAD~1:src/data/seed.json > /tmp/before.json    (a way to get the "before" file)
//   node scripts/count-direct-sets.mjs --json                machine-readable
//
// "Direct" = sets of exercises that list the muscle as PRIMARY. An exercise with two primary muscles
// (the rows: upper back + lats) counts for both. An old file where `sets` is a pair [weeks 1-3, from week 4]
// is read with its second number (what the program was in the end).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const afterPath = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--before') ?? path.join(root, 'src/data/seed.json');
const beforePath = value('--before');

const MUSCLE_IT = {
  chest: 'petto', lats: 'dorsali', 'upper-back': 'alto schiena', 'lower-back': 'lombari', 'front-delts': 'deltoidi anteriori',
  'side-delts': 'deltoidi laterali', 'rear-delts': 'deltoidi posteriori', biceps: 'bicipiti', triceps: 'tricipiti', forearms: 'avambracci',
  'forearm-flexors': 'flessori avambraccio', 'forearm-extensors': 'estensori avambraccio', quads: 'quadricipiti', hamstrings: 'femorali',
  glutes: 'glutei', 'glute-medius': 'gluteo medio', calves: 'polpacci', abs: 'addominali',
};

const setsOf = (s) => (Array.isArray(s) ? s[1] : s);

export function analyse(seed) {
  const primary = Object.fromEntries(seed.library.map((e) => [e.key, e.primary]));
  const muscles = {};
  const days = {};
  for (const d of seed.days) {
    days[d.key] = { title: d.title, type: d.type, exercises: 0, sets: 0 };
    for (const s of d.exercises) {
      const n = setsOf(s.sets);
      if (n <= 0) continue;
      days[d.key].exercises += 1;
      days[d.key].sets += n;
      for (const m of primary[s.exerciseKey] ?? []) {
        muscles[m] ??= { sets: 0, byDay: {} };
        muscles[m].sets += n;
        muscles[m].byDay[d.key] = (muscles[m].byDay[d.key] ?? 0) + n;
      }
    }
  }
  return { muscles, days, total: Object.values(days).reduce((n, d) => n + d.sets, 0) };
}

const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i === 0 ? '---' : '---:')).join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '0');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const after = analyse(JSON.parse(fs.readFileSync(afterPath, 'utf8')));
  const before = beforePath ? analyse(JSON.parse(fs.readFileSync(beforePath, 'utf8'))) : null;
  if (args.includes('--json')) {
    console.log(JSON.stringify({ after, before }, null, 1));
    process.exit(0);
  }
  const keys = Object.keys({ ...(before?.muscles ?? {}), ...after.muscles }).sort((x, y) => (after.muscles[y]?.sets ?? 0) - (after.muscles[x]?.sets ?? 0) || x.localeCompare(y));
  console.log('Serie dirette per muscolo, a settimana (i 4 giorni insieme)\n');
  console.log(
    table(
      before ? ['Muscolo', 'Prima', 'Dopo', 'Differenza'] : ['Muscolo', 'Serie'],
      keys.map((m) => {
        const a = after.muscles[m]?.sets ?? 0;
        return before ? [MUSCLE_IT[m], before.muscles[m]?.sets ?? 0, `**${a}**`, sign(a - (before.muscles[m]?.sets ?? 0))] : [MUSCLE_IT[m], a];
      }),
    ),
  );
  console.log('\nSerie per giorno\n');
  console.log(
    table(
      before ? ['Giorno', 'Esercizi', 'Serie', 'Serie prima', 'Differenza'] : ['Giorno', 'Esercizi', 'Serie'],
      Object.entries(after.days).map(([k, d]) => (before ? [d.title, d.exercises, `**${d.sets}**`, before.days[k]?.sets ?? 0, sign(d.sets - (before.days[k]?.sets ?? 0))] : [d.title, d.exercises, `**${d.sets}**`])),
    ),
  );
  console.log(`\nSerie in una settimana (tutti e 4 i giorni): ${after.total}${before ? ` (prima ${before.total}, ${sign(after.total - before.total)})` : ''}`);
}
