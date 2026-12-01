/**
 * "Doppia progressione": what to try next on an exercise, as pure functions
 * (no database, no React). Tested in suggestion.test.ts.
 *
 * The idea: keep the load and add repetitions until every working set reaches the top of
 * the rep range, then raise the load by the smallest step and start again from the bottom
 * of the range. Nothing is forced and nothing is ever replaced by itself: this only says
 * what to aim for.
 *
 * Callers pass WORKING sets only (warm-ups never count) and sessions newest first.
 */
import { formatKg, roundHalf } from './format';
import type { Range } from './program';

/** One working set as it was done. null = left empty. */
export interface SetPerf {
  weightKg: number | null;
  reps: number | null;
}

/** One session of an exercise: its working sets, in order. */
export interface SessionPerf {
  sets: readonly SetPerf[];
}

/** What to put in the fields of a planned set. */
export interface SetTarget {
  weightKg: number | null;
  reps: number | null;
}

export type SuggestionKind =
  /** No history yet: only the range. */
  | 'first'
  /** Every set reached the top of the range at the same load: raise the load. */
  | 'load-up'
  /** Same load, one more rep per set. */
  | 'reps-up'
  /** The first set was under the range twice in a row at the same load: one load step down. */
  | 'load-down'
  /** Every set reached the top, but not all at the same load: bring them all to the heaviest. */
  | 'even-load';

export interface Suggestion {
  kind: SuggestionKind;
  /** The line to show under the exercise. */
  headline: string;
  /** The numbers behind it ("60 kg × 11 · 10 · 9"). null when there is nothing to add. */
  detail: string | null;
  /** The target of each working set (index 0 = first set). null on the first time. */
  targets: SetTarget[] | null;
  /** Sessions in the current plateau: 1 = the last session moved forward, 0 = no history. */
  stallStreak: number;
  /** Shown next to the suggestion when the exercise has not moved for {@link STALL_SESSIONS}+ sessions. */
  stallWarning: string | null;
}

/** An exercise that has not moved for this many sessions in a row gets the warning. */
export const STALL_SESSIONS = 4;
/** First set under the range minimum for this many sessions in a row (same load): go down a step. */
export const LOWER_AFTER_SESSIONS = 2;
export const DEFAULT_STEP_KG = 2.5;

/* ------------------------------------------------------------------ small helpers */

/** The heaviest load of a session, null if no set has a weight. */
export function topLoad(sets: readonly SetPerf[]): number | null {
  let best: number | null = null;
  for (const s of sets) if (s.weightKg !== null && (best === null || s.weightKg > best)) best = s.weightKg;
  return best;
}

/** Sum of the repetitions of the working sets. */
export function totalReps(sets: readonly SetPerf[]): number {
  return sets.reduce((n, s) => n + (s.reps ?? 0), 0);
}

/** Did `now` move forward compared with `before`? More load, or more total repetitions. */
export function progressed(before: SessionPerf, now: SessionPerf): boolean {
  const lb = topLoad(before.sets);
  const ln = topLoad(now.sets);
  if (ln !== null && (lb === null || ln > lb)) return true;
  return totalReps(now.sets) > totalReps(before.sets);
}

/**
 * How many sessions, counting back from the last one, did not move forward from the one
 * before. The first session of the plateau is its starting point and counts too:
 * four identical sessions in a row give 4. `history` is newest first.
 */
export function stallStreak(history: readonly SessionPerf[]): number {
  const sessions = history.filter((h) => h.sets.length > 0);
  if (sessions.length === 0) return 0;
  let streak = 1;
  for (let i = 0; i + 1 < sessions.length; i++) {
    if (progressed(sessions[i + 1], sessions[i])) break;
    streak += 1;
  }
  return streak;
}

export function stallWarningText(streak: number): string {
  return `Fermo da ${streak} sedute: controlla sonno, cibo e tecnica prima di cambiare esercizio`;
}

/** Target for working set `index` (0-based); sets past the end of the list copy the last one. */
export function targetFor(targets: readonly SetTarget[] | null, index: number): SetTarget | null {
  if (!targets || targets.length === 0) return null;
  return targets[Math.min(Math.max(0, index), targets.length - 1)];
}

/** "Come l'ultima volta": the sets of the last session, as they were. */
export function copyLast(last: SessionPerf | null): SetTarget[] | null {
  if (!last || last.sets.length === 0) return null;
  return last.sets.map((s) => ({ weightKg: s.weightKg, reps: s.reps }));
}

const rangeText = (r: Range) => (r.min === r.max ? String(r.min) : `${r.min}-${r.max}`);

function allSameLoad(sets: readonly SetPerf[]): boolean {
  return sets.every((s) => s.weightKg === sets[0].weightKg);
}

/* ------------------------------------------------------------------ the suggestion */

export interface SuggestInput {
  /** Past sessions of this exercise, newest first. Working sets only. */
  history: readonly SessionPerf[];
  range: Range;
  /** The smallest load jump for this exercise, in kg (its own step, or the default one). */
  loadStepKg: number;
}

export function suggestNext({ history, range, loadStepKg }: SuggestInput): Suggestion {
  const sessions = history.filter((h) => h.sets.length > 0);
  if (sessions.length === 0) {
    return {
      kind: 'first',
      headline: `Prima volta: scegli un carico con cui fai ${rangeText(range)} ripetizioni`,
      detail: null,
      targets: null,
      stallStreak: 0,
      stallWarning: null,
    };
  }

  const step = loadStepKg > 0 ? loadStepKg : DEFAULT_STEP_KG;
  const streak = stallStreak(sessions);
  const stallWarning = streak >= STALL_SESSIONS ? stallWarningText(streak) : null;
  const last = sessions[0];
  const count = last.sets.length;
  const base = { stallStreak: streak, stallWarning };

  // (c) The first set was under the bottom of the range on the last two sessions, at the same load:
  //     the load is too high. One step down, start again from the bottom of the range.
  const firstLoad = last.sets[0].weightKg;
  if (firstLoad !== null && sessions.length >= LOWER_AFTER_SESSIONS) {
    const recent = sessions.slice(0, LOWER_AFTER_SESSIONS);
    const stuckBelow = recent.every((s) => (s.sets[0].reps ?? 0) < range.min && s.sets[0].weightKg === firstLoad);
    if (stuckBelow) {
      const lower = Math.max(0, roundHalf(firstLoad - step));
      return {
        kind: 'load-down',
        headline: 'Scendi di un passo di carico',
        detail: `${formatKg(lower)} kg (−${formatKg(step)}) · riparti da ${range.min} ripetizioni`,
        targets: Array.from({ length: count }, () => ({ weightKg: lower, reps: range.min })),
        ...base,
      };
    }
  }

  const allAtTop = last.sets.every((s) => (s.reps ?? 0) >= range.max);
  const load = topLoad(last.sets);

  // (a) Every working set reached the top of the range at the same load: raise the load.
  if (allAtTop && allSameLoad(last.sets)) {
    if (load === null) {
      return {
        kind: 'load-up',
        headline: 'Sei al massimo del range: aggiungi un po’ di carico',
        detail: `Poi riparti da ${range.min} ripetizioni`,
        targets: Array.from({ length: count }, () => ({ weightKg: null, reps: range.min })),
        ...base,
      };
    }
    const next = roundHalf(load + step);
    return {
      kind: 'load-up',
      headline: `Sali a ${formatKg(next)} kg`,
      detail: `+${formatKg(step)} kg · riparti da ${range.min} ripetizioni`,
      targets: Array.from({ length: count }, () => ({ weightKg: next, reps: range.min })),
      ...base,
    };
  }

  // Every set at the top, but not all at the same load: bring them all to the heaviest one.
  if (allAtTop && load !== null) {
    return {
      kind: 'even-load',
      headline: `Stesso carico su tutte le serie: ${formatKg(load)} kg`,
      detail: `${formatKg(load)} kg × ${range.max}`,
      targets: Array.from({ length: count }, () => ({ weightKg: load, reps: range.max })),
      ...base,
    };
  }

  // (b) At least one set under the top: same load, one more rep per set (never above the top).
  const targets: SetTarget[] = last.sets.map((s) => ({
    weightKg: s.weightKg,
    reps: Math.min(range.max, (s.reps ?? range.min - 1) + 1),
  }));
  const uniform = allSameLoad(last.sets);
  const detail = uniform
    ? `${load === null ? '' : `${formatKg(load)} kg × `}${targets.map((t) => t.reps).join(' · ')}`
    : targets.map((t) => `${t.weightKg === null ? '—' : formatKg(t.weightKg)} × ${t.reps}`).join(' · ');
  return {
    kind: 'reps-up',
    headline: 'Stesso carico, prova a fare 1 rep in più per serie',
    detail,
    targets,
    ...base,
  };
}
