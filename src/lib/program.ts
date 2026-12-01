/**
 * Program and history logic, as pure functions (no database, no React).
 * Tested in program.test.ts. The progression rule itself is in suggestion.ts.
 *
 * There are no weeks or blocks: the program is a fixed list of days, every exercise has a
 * fixed number of sets, and the app only looks at what was really done and when.
 */
import type { ISODate, Session, SetLog, Slot } from './types';
import type { SessionPerf } from './suggestion';

export const DEFAULT_LOAD_STEP = 2.5;

/* ------------------------------------------------------------------ dates */

function parts(iso: ISODate): [number, number, number] {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m, d];
}

/** Days from `a` to `b` (b - a), ignoring time zones and DST. */
export function daysBetween(a: ISODate, b: ISODate): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export function addDays(iso: ISODate, n: number): ISODate {
  const [y, m, d] = parts(iso);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** Local calendar date of a Date (the phone's time zone). */
export function toISODate(date: Date): ISODate {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayISO(now = new Date()): ISODate {
  return toISODate(now);
}

/** 1 = Monday ... 7 = Sunday. */
export function isoWeekday(iso: ISODate): number {
  const [y, m, d] = parts(iso);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** The Monday of the calendar week (Monday to Sunday) that contains `iso`. */
export function mondayOf(iso: ISODate): ISODate {
  return addDays(iso, 1 - isoWeekday(iso));
}

export const WEEKDAY_NAMES_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** "Monday" -> 1. */
export function weekdayFromName(name: string | null | undefined): number | null {
  if (!name) return null;
  const i = WEEKDAY_NAMES_EN.findIndex((n) => n.toLowerCase() === name.toLowerCase());
  return i >= 0 ? i + 1 : null;
}

/* ------------------------------------------------------------------ ranges and RIR */

export interface Range {
  min: number;
  max: number;
}

/** "6-10" -> {6, 10}; "1" -> {1, 1}; "0–1" (en dash) works too. */
export function parseRange(text: string | null | undefined): Range | null {
  if (!text) return null;
  const m = text.trim().match(/^(\d+)\s*(?:[-–—]\s*(\d+))?$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] === undefined ? a : Number(m[2]);
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

export function formatRange(r: Range): string {
  return r.min === r.max ? String(r.min) : `${r.min}-${r.max}`;
}

/**
 * The RIR of a slot, as written on it and the same every session: "1-2" -> "1-2 ripetizioni dal
 * cedimento". It never changes with a week or a block.
 */
export function rirText(rir: string): string {
  const r = parseRange(rir);
  if (!r) return rir;
  return `${formatRange(r)} ${r.min === 1 && r.max === 1 ? 'ripetizione' : 'ripetizioni'} dal cedimento`;
}

/** The rules of the program, translated, for the "Regole" sheet. */
export const PROGRAM_RULES: { title: string; text: string }[] = [
  {
    title: 'Intensità',
    text: 'RIR = ripetizioni in riserva: quante ne avresti ancora fatte. È scritto su ogni esercizio e non cambia mai. 0 = non potevi farne un’altra. I multiarticolari si fermano a 1-2 RIR, gli isolamenti arrivano a 0. L’ultima ripetizione deve essere sempre una vera fatica.',
  },
  {
    title: 'Doppia progressione',
    text: 'Tieni lo stesso carico e aggiungi ripetizioni, serie dopo serie. Quando tutte le serie di lavoro arrivano in cima al range con lo stesso carico, sali del salto più piccolo e riparti dal fondo del range. Sotto ogni esercizio trovi cosa fare oggi.',
  },
  {
    title: 'Se non sali',
    text: 'Se la prima serie resta sotto il fondo del range per due sedute di fila con lo stesso carico, scendi di un passo. Se per 4 sedute non salgono né il carico né le ripetizioni, l’app ti avvisa: controlla sonno, cibo e tecnica prima di cambiare esercizio. Non sostituisce mai un esercizio da sola.',
  },
  {
    title: 'Recupero',
    text: 'Recupero completo sui multiarticolari. Per gli altri esercizi usa il recupero indicato: ogni esercizio ha il suo timer.',
  },
  {
    title: 'Riscaldamento',
    text: '2-3 serie più leggere prima del primo esercizio di ogni gruppo muscolare. Non contano come serie e non entrano nei suggerimenti.',
  },
  {
    title: 'Range di ripetizioni',
    text: 'Multiarticolari 6-10, isolamenti 8-12, alzate laterali e deltoidi posteriori 10-15.',
  },
];

/* ------------------------------------------------------------------ order and labels */

export function isSingleArmRest(restText: string | null | undefined): boolean {
  return !!restText && /between arms/i.test(restText);
}

/** Labels follow the order: "1", "2", "3"... (every exercise is done on its own, no supersets). */
export function relabel<T extends Pick<Slot, 'id' | 'position' | 'label'>>(slots: readonly T[]): T[] {
  return [...slots].sort((a, b) => a.position - b.position).map((s, i) => ({ ...s, label: String(i + 1) }));
}

/** After a reorder: positions 1..n in the given order, labels to match. */
export function normalizeOrder<T extends Pick<Slot, 'id' | 'position' | 'label'>>(ordered: readonly T[]): T[] {
  return relabel(ordered.map((s, i) => ({ ...s, position: i + 1 })));
}

/* ------------------------------------------------------------------ history */

export function isWorkingDone(log: SetLog): boolean {
  return !log.deletedAt && !log.isWarmup && log.doneAt !== null;
}

/** Sort key of a session in time: date, then start time. */
export function sessionSortKey(s: Pick<Session, 'date' | 'startedAt' | 'finishedAt'>): string {
  return `${s.date}|${s.startedAt ?? s.finishedAt ?? ''}`;
}

export interface Performance {
  session: Session;
  /** Working sets, in set order. */
  sets: SetLog[];
}

export interface PerformanceOptions {
  excludeSessionId?: string;
  /** Only sessions earlier than this one count (used when reopening a past session). */
  before?: Pick<Session, 'date' | 'startedAt' | 'finishedAt'>;
  /** At most this many, newest first. */
  limit?: number;
}

/**
 * The sessions (any day of the program) in which this exercise was done, newest first.
 * Only working sets that were checked count: warm-ups and unchecked rows are ignored.
 */
export function recentPerformances(
  exerciseKey: string,
  logs: readonly SetLog[],
  sessions: ReadonlyMap<string, Session> | Record<string, Session>,
  opts: PerformanceOptions = {},
): Performance[] {
  const get = (id: string): Session | undefined =>
    sessions instanceof Map ? sessions.get(id) : (sessions as Record<string, Session>)[id];
  const bySession = new Map<string, SetLog[]>();
  for (const l of logs) {
    if (l.exerciseKey !== exerciseKey || !isWorkingDone(l)) continue;
    if (opts.excludeSessionId && l.sessionId === opts.excludeSessionId) continue;
    const arr = bySession.get(l.sessionId);
    if (arr) arr.push(l);
    else bySession.set(l.sessionId, [l]);
  }
  const limit = opts.before ? sessionSortKey(opts.before) : null;
  const found: { performance: Performance; key: string }[] = [];
  for (const [sid, sets] of bySession) {
    const s = get(sid);
    if (!s || s.deletedAt) continue;
    const key = sessionSortKey(s);
    if (limit !== null && key >= limit) continue;
    found.push({
      key,
      performance: { session: s, sets: [...sets].sort((a, b) => a.setIndex - b.setIndex || (a.doneAt ?? '').localeCompare(b.doneAt ?? '')) },
    });
  }
  found.sort((a, b) => b.key.localeCompare(a.key));
  const all = found.map((f) => f.performance);
  return opts.limit === undefined ? all : all.slice(0, opts.limit);
}

/** "Ultima volta": the most recent session (any day) with working sets of this exercise. */
export function lastPerformance(
  exerciseKey: string,
  logs: readonly SetLog[],
  sessions: ReadonlyMap<string, Session> | Record<string, Session>,
  opts: Omit<PerformanceOptions, 'limit'> = {},
): Performance | null {
  return recentPerformances(exerciseKey, logs, sessions, { ...opts, limit: 1 })[0] ?? null;
}

/** The numbers of a performance, for the progression logic. */
export function toSessionPerf(p: Performance): SessionPerf {
  return { sets: p.sets.map((s) => ({ weightKg: s.weightKg, reps: s.reps })) };
}

/** Text of the "Ultima volta" line: the top set ("70 kg × 6"), raw reps for week 1 entries. */
export function performanceLabel(p: Performance): { weightKg: number | null; reps: string } {
  const top = topSet(p.sets);
  if (!top) return { weightKg: null, reps: '' };
  return { weightKg: top.weightKg, reps: displayReps(top) };
}

/** Reps as shown in history: raw "6/7" for imported summaries, the number otherwise. */
export function displayReps(log: Pick<SetLog, 'reps' | 'rawText' | 'isSummary'>): string {
  if (log.isSummary && log.rawText) {
    const m = log.rawText.match(/x\s*(.+)$/i);
    if (m) return m[1].trim();
  }
  return log.reps === null ? '—' : String(log.reps);
}

/** Heaviest set; ties go to more reps. */
export function topSet<T extends Pick<SetLog, 'weightKg' | 'reps'>>(sets: readonly T[]): T | null {
  let best: T | null = null;
  for (const s of sets) {
    if (!best || compareSets(s, best) > 0) best = s;
  }
  return best;
}

/** >0 if a beats b: more weight, or more reps at the same weight. */
export function compareSets(a: Pick<SetLog, 'weightKg' | 'reps'>, b: Pick<SetLog, 'weightKg' | 'reps'>): number {
  const aw = a.weightKg ?? 0;
  const bw = b.weightKg ?? 0;
  if (aw !== bw) return aw - bw;
  return (a.reps ?? 0) - (b.reps ?? 0);
}

/**
 * Ids of working sets that beat every earlier working set of the same exercise
 * (more weight, or more reps at the same weight). The very first set is not a PR.
 */
export function personalRecords(
  logs: readonly SetLog[],
  sessions: ReadonlyMap<string, Session> | Record<string, Session>,
): Set<string> {
  const get = (id: string): Session | undefined =>
    sessions instanceof Map ? sessions.get(id) : (sessions as Record<string, Session>)[id];
  const rows = logs
    .filter((l) => isWorkingDone(l) && l.weightKg !== null)
    .map((l) => ({ l, s: get(l.sessionId) }))
    .filter((x): x is { l: SetLog; s: Session } => !!x.s && !x.s.deletedAt)
    .sort(
      (a, b) =>
        sessionSortKey(a.s).localeCompare(sessionSortKey(b.s)) ||
        (a.l.doneAt ?? '').localeCompare(b.l.doneAt ?? '') ||
        a.l.setIndex - b.l.setIndex,
    );
  const best = new Map<string, SetLog>();
  const prs = new Set<string>();
  for (const { l } of rows) {
    const prev = best.get(l.exerciseKey);
    if (!prev) {
      best.set(l.exerciseKey, l);
      continue;
    }
    if (compareSets(l, prev) > 0) {
      prs.add(l.id);
      best.set(l.exerciseKey, l);
    }
  }
  return prs;
}

/** Sum of weight × reps over working sets (warm-ups never count). */
export function volumeKg(logs: readonly SetLog[]): number {
  let v = 0;
  for (const l of logs) if (isWorkingDone(l) && l.weightKg !== null && l.reps !== null) v += l.weightKg * l.reps;
  return v;
}

export function workingSetCount(logs: readonly SetLog[]): number {
  return logs.filter(isWorkingDone).length;
}

/* ------------------------------------------------------------------ day summary */

export interface DayPlanSummary {
  exercises: number;
  sets: number;
}

/** Exercises and working sets of a day, from its slots. */
export function dayPlanSummary(slots: readonly Pick<Slot, 'sets' | 'deletedAt'>[]): DayPlanSummary {
  let exercises = 0;
  let sets = 0;
  for (const s of slots) {
    if (s.deletedAt) continue;
    if (s.sets > 0) {
      exercises += 1;
      sets += s.sets;
    }
  }
  return { exercises, sets };
}
