/**
 * Versioned data migrations: they bring records that already exist (on this device, in an
 * old backup, or coming from an older device through sync) to the current program.
 *
 * Rules every migration follows:
 *  - it only UPDATES program records (slots, days) or adds a missing one. It never deletes
 *    anything and never touches sessions, set logs or weights;
 *  - it is idempotent and decides from the data (is this record still in the old shape?),
 *    not from a flag alone, so running it again, or on a second device, changes nothing;
 *  - its edits are normal writes (updatedAt + dirty), so they sync like any other change;
 *  - a value the person changed by hand is left alone.
 *
 * To change the program from now on: add a migration at the end of MIGRATIONS (and change
 * seed.json for fresh installs). Do not edit a migration that has already shipped.
 */
import { db, getMeta, setMeta } from './db';
import { normalizeOrder, relabel } from './program';
import { write } from './repo';
import { buildSeed, FORMER_SUPERSET_REST_SECONDS, slotSeedId } from './seed';
import type { Day, Slot } from './types';

export interface Migration {
  /** Never changes once shipped: "001-no-supersets". */
  id: string;
  title: string;
  /** Returns how many records it changed. */
  run(): Promise<number>;
}

export interface MigrationResult {
  id: string;
  changed: number;
}

const LEDGER = 'migrations';

/* ------------------------------------------------------------------ 001: no supersets */

/**
 * Supersets are gone (a busy gym makes them impractical): every exercise is its own,
 * numbered 1..n in order. An exercise that was the "a" of a pair had no rest ("go
 * straight to b"), so it gets a normal one. Exercises, history and order are untouched.
 */
export async function migrateNoSupersets(): Promise<number> {
  const live = (await db.slots.toArray()).filter((s) => !s.deletedAt);
  const byDay = new Map<string, Slot[]>();
  for (const s of live) byDay.set(s.dayKey, [...(byDay.get(s.dayKey) ?? []), s]);

  const fixes: Slot[] = [];
  for (const slots of byDay.values()) {
    const numbered = relabel(slots);
    const byId = new Map(numbered.map((s) => [s.id, s]));
    for (const s of slots) {
      const label = byId.get(s.id)!.label;
      const wasPaired = !!s.superset;
      if (!wasPaired && s.label === label) continue;
      const noRest = wasPaired && s.restSeconds === 0;
      fixes.push({
        ...s,
        label,
        superset: null,
        restSeconds: noRest ? FORMER_SUPERSET_REST_SECONDS : s.restSeconds,
        restText: noRest ? `${FORMER_SUPERSET_REST_SECONDS} s` : s.restText,
      });
    }
  }
  if (fixes.length === 0) return 0;
  await write(async (w) => {
    for (const s of fixes) await w.put('slots', s);
  });
  return fixes.length;
}

/* ------------------------------------------------------------------ 002: fixed program */

/**
 * The program has no weeks and no blocks any more: every exercise has one fixed number of
 * sets. These are the numbers, by the day and the label of the slot in the original sheet
 * (the id of a slot comes from them, so they never change).
 *
 *   Upper A  29: 3 + 4 + 4 + 3 + 5 + 4 + 2 (new) + 4
 *   Upper B  30: 3 + 4 + 4 + 5 + 3 + 5 + 4 + 2
 *   Lower A  29: 3 + 4 + 3 + 3 + 4 + 3 + 3 + 3 + 3
 *   Lower B  28: 3 + 3 + 3 + 4 + 3 + 3 + 3 + 3 + 3
 */
export const FIXED_SETS: Record<string, Record<string, number>> = {
  'upper-a': { '1': 3, '2': 4, '3': 4, '4': 3, '5': 5, '6a': 4, '6c': 2, '6b': 4 },
  'upper-b': { '1': 3, '2': 4, '3': 4, '4a': 5, '4b': 3, '5a': 5, '5b': 4, '6': 2 },
  'lower-a': { '1': 3, '2': 4, '3a': 3, '3b': 3, '4a': 4, '4b': 3, '5a': 3, '5b': 3, '6': 3 },
  'lower-b': { '1': 3, '2': 3, '3': 3, '4a': 4, '4b': 3, '5a': 3, '5b': 3, '6': 3, '7': 3 },
};

/** The new "Cable pushdown" of Upper A: seed label 6c, right after the overhead extension (6a). */
export const NEW_PUSHDOWN = { dayKey: 'upper-a', seedLabel: '6c', after: '6a' } as const;

/** Realistic length of each day with the fixed sets, replacing the old estimate if it was never edited. */
export const MINUTES_002: Record<string, { from: number; to: number }> = {
  'upper-a': { from: 65, to: 75 },
  'upper-b': { from: 60, to: 70 },
  'lower-a': { from: 65, to: 65 },
  'lower-b': { from: 60, to: 65 },
};

const FIXED_SETS_BY_ID: Map<string, number> = new Map(
  Object.entries(FIXED_SETS).flatMap(([dayKey, labels]) => Object.entries(labels).map(([label, n]) => [slotSeedId(dayKey, label), n] as const)),
);

/** Remove "4th set from Wk 4", "Starts Wk 4"... from a note: there are no weeks any more. */
export function stripWeekClauses(note: string): string {
  return note
    .replace(/;\s*\d(?:st|nd|rd|th)(?: and \d(?:st|nd|rd|th))? sets? from Wk \d+(?:\s*\([^)]*\))?/gi, '')
    .replace(/\.?\s*Starts Wk \d+/gi, '')
    .trim();
}

/** The old `sets: [weeks 1-3, from week 4]` as one number: the seed's fixed value, else the second number. */
function legacySetsToNumber(id: string, sets: readonly unknown[]): number {
  const fixed = FIXED_SETS_BY_ID.get(id);
  if (fixed !== undefined) return fixed;
  const [first, later] = sets.map((n) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n) : 0));
  return later > 0 ? later : first > 0 ? first : 3;
}

/**
 * A slot in the shape before migration 002 (`sets` was a pair, notes spoke of weeks), in the
 * current shape. Same object back if there is nothing to fix. Used by the migration, by the
 * backup import and by sync (an older device may still push the old shape).
 */
export function adaptLegacySlot<T extends { id: string; sets: unknown; note?: string }>(slot: T): T {
  let next = slot;
  if (Array.isArray(slot.sets)) next = { ...next, sets: legacySetsToNumber(slot.id, slot.sets) };
  if (typeof next.note === 'string') {
    const note = stripWeekClauses(next.note);
    if (note !== next.note) next = { ...next, note };
  }
  return next;
}

/**
 * Fixed sets, the new Upper A pushdown, realistic day lengths, notes without weeks.
 * Weights, sessions and set logs stay exactly as they are and keep their slots and ids.
 */
export async function migrateFixedProgram(): Promise<number> {
  let changed = 0;

  // 1. Slots still in the old shape (or with a note about weeks): the same records, new numbers.
  const slotFixes: Slot[] = [];
  for (const s of await db.slots.toArray()) {
    const next = adaptLegacySlot(s);
    if (next !== s) slotFixes.push(next);
  }
  if (slotFixes.length) {
    await write(async (w) => {
      for (const s of slotFixes) await w.put('slots', s);
    });
    changed += slotFixes.length;
  }

  // 2. The new pushdown, once, right after the overhead extension. Never again if I deleted it.
  const day = (await db.days.where('key').equals(NEW_PUSHDOWN.dayKey).toArray()).find((d) => !d.deletedAt);
  const newId = slotSeedId(NEW_PUSHDOWN.dayKey, NEW_PUSHDOWN.seedLabel);
  if (day && !(await db.slots.get(newId))) {
    const record = buildSeed().slots.find((s) => s.id === newId);
    if (record) {
      const live = (await db.slots.where('dayKey').equals(day.key).toArray()).filter((s) => !s.deletedAt).sort((a, b) => a.position - b.position);
      const afterIndex = live.findIndex((s) => s.id === slotSeedId(NEW_PUSHDOWN.dayKey, NEW_PUSHDOWN.after));
      const ordered = [...live];
      ordered.splice(afterIndex >= 0 ? afterIndex + 1 : ordered.length, 0, { ...record, position: 0 });
      await write(async (w) => {
        for (const s of normalizeOrder(ordered)) {
          const before = s.id === newId ? undefined : live.find((x) => x.id === s.id);
          if (!before || before.position !== s.position || before.label !== s.label) await w.put('slots', s);
        }
      });
      changed += 1;
    }
  }

  // 3. The estimate of each day, only if it still is the old one.
  const dayFixes: Day[] = [];
  for (const d of await db.days.toArray()) {
    const m = MINUTES_002[d.key];
    if (m && !d.deletedAt && d.estimatedMinutes === m.from && m.from !== m.to) dayFixes.push({ ...d, estimatedMinutes: m.to });
  }
  if (dayFixes.length) {
    await write(async (w) => {
      for (const d of dayFixes) await w.put('days', d);
    });
    changed += dayFixes.length;
  }
  return changed;
}

/* ------------------------------------------------------------------ the list */

export const MIGRATIONS: Migration[] = [
  { id: '001-no-supersets', title: 'Esercizi separati, senza superserie', run: migrateNoSupersets },
  { id: '002-fixed-program', title: 'Programma fisso: niente settimane né blocchi', run: migrateFixedProgram },
];

/** The ids of the migrations that ran on this device (the old flag "more-upper-sets-v1" stays in the list, harmless). */
export async function appliedMigrations(): Promise<string[]> {
  return (await getMeta<string[]>(LEDGER)) ?? [];
}

/** Runs every migration in order. Safe to call at every start, after an import and after a sync. */
export async function runMigrations(): Promise<MigrationResult[]> {
  const results: MigrationResult[] = [];
  for (const m of MIGRATIONS) results.push({ id: m.id, changed: await m.run() });
  const done = new Set(await appliedMigrations());
  const before = done.size;
  for (const m of MIGRATIONS) done.add(m.id);
  if (done.size !== before) await setMeta(LEDGER, [...done]);
  return results;
}
