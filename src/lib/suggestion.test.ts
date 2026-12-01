import { describe, expect, it } from 'vitest';
import {
  copyLast,
  LOWER_AFTER_SESSIONS,
  progressed,
  STALL_SESSIONS,
  stallStreak,
  stallWarningText,
  suggestNext,
  targetFor,
  topLoad,
  totalReps,
  type SessionPerf,
} from './suggestion';

const RANGE = { min: 8, max: 12 };

/** A session of one exercise: `[kg, reps]` per working set. */
const sess = (...sets: [number | null, number | null][]): SessionPerf => ({ sets: sets.map(([weightKg, reps]) => ({ weightKg, reps })) });
/** Same load on every set. */
const at = (kg: number, ...reps: number[]): SessionPerf => sess(...reps.map((r) => [kg, r] as [number, number]));

const suggest = (history: SessionPerf[], range = RANGE, loadStepKg = 2.5) => suggestNext({ history, range, loadStepKg });

describe('first time', () => {
  it('has no suggestion, only the range', () => {
    const s = suggest([]);
    expect(s.kind).toBe('first');
    expect(s.targets).toBeNull();
    expect(s.detail).toBeNull();
    expect(s.headline).toContain('8-12');
    expect(s.stallStreak).toBe(0);
    expect(s.stallWarning).toBeNull();
  });

  it('a session without working sets counts as no history', () => {
    expect(suggest([{ sets: [] }]).kind).toBe('first');
  });

  it('a one-number range reads as a single number', () => {
    expect(suggest([], { min: 5, max: 5 }).headline).toContain('5 ripetizioni');
  });
});

describe('(a) every set at the top of the range, same load: raise the load', () => {
  it('says "Sali a X kg" with the default step and restarts from the bottom of the range', () => {
    const s = suggest([at(70, 12, 12, 12)]);
    expect(s.kind).toBe('load-up');
    expect(s.headline).toBe('Sali a 72,5 kg');
    expect(s.detail).toBe('+2,5 kg · riparti da 8 ripetizioni');
    expect(s.targets).toEqual([
      { weightKg: 72.5, reps: 8 },
      { weightKg: 72.5, reps: 8 },
      { weightKg: 72.5, reps: 8 },
    ]);
  });

  it("uses the exercise's own step", () => {
    expect(suggest([at(70, 12, 12, 12)], RANGE, 5).headline).toBe('Sali a 75 kg');
    expect(suggest([at(22.5, 12, 12)], RANGE, 1).headline).toBe('Sali a 23,5 kg');
  });

  it('a step of zero or less falls back to 2.5 kg', () => {
    expect(suggest([at(70, 12, 12, 12)], RANGE, 0).headline).toBe('Sali a 72,5 kg');
  });

  it('is exact on the range maximum, not above it', () => {
    expect(suggest([at(70, 10, 10, 10)], { min: 6, max: 10 }).kind).toBe('load-up');
    expect(suggest([at(70, 13, 12, 12)]).kind).toBe('load-up');
  });

  it('works on a single set (a week-1 summary entry)', () => {
    const s = suggest([at(20, 10)], { min: 6, max: 10 });
    expect(s.headline).toBe('Sali a 22,5 kg');
    expect(s.targets).toEqual([{ weightKg: 22.5, reps: 6 }]);
  });

  it('a bodyweight exercise at the top cannot get a number: it asks for a bit of load', () => {
    const s = suggest([sess([null, 12], [null, 12])]);
    expect(s.kind).toBe('load-up');
    expect(s.headline).toContain('aggiungi un po’ di carico');
    expect(s.targets?.[0]).toEqual({ weightKg: null, reps: 8 });
  });
});

describe('(b) at least one set below the top: same load, one more rep', () => {
  it('adds 1 rep to every set', () => {
    const s = suggest([at(60, 10, 9, 8)]);
    expect(s.kind).toBe('reps-up');
    expect(s.headline).toBe('Stesso carico, prova a fare 1 rep in più per serie');
    expect(s.detail).toBe('60 kg × 11 · 10 · 9');
    expect(s.targets).toEqual([
      { weightKg: 60, reps: 11 },
      { weightKg: 60, reps: 10 },
      { weightKg: 60, reps: 9 },
    ]);
  });

  it('never goes above the top of the range', () => {
    const s = suggest([at(60, 12, 12, 9)]);
    expect(s.kind).toBe('reps-up');
    expect(s.targets?.map((t) => t.reps)).toEqual([12, 12, 10]);
    expect(s.targets?.every((t) => (t.reps ?? 0) <= RANGE.max)).toBe(true);
  });

  it('one set below the top is enough to stay on this rule', () => {
    expect(suggest([at(60, 12, 12, 11)]).kind).toBe('reps-up');
  });

  it('a set under the bottom of the range still just asks for one more', () => {
    const s = suggest([at(60, 7, 6, 6)]);
    expect(s.kind).toBe('reps-up');
    expect(s.targets?.map((t) => t.reps)).toEqual([8, 7, 7]);
  });

  it('keeps the load of each set when the loads differ', () => {
    const s = suggest([sess([60, 10], [60, 9], [57.5, 9])]);
    expect(s.kind).toBe('reps-up');
    expect(s.targets).toEqual([
      { weightKg: 60, reps: 11 },
      { weightKg: 60, reps: 10 },
      { weightKg: 57.5, reps: 10 },
    ]);
    expect(s.detail).toBe('60 × 11 · 60 × 10 · 57,5 × 10');
  });

  it('a set left without reps starts at the bottom of the range', () => {
    expect(suggest([sess([60, null], [60, 9])]).targets?.map((t) => t.reps)).toEqual([8, 10]);
  });

  it('a bodyweight exercise asks for more reps with no load', () => {
    const s = suggest([sess([null, 9], [null, 8])]);
    expect(s.kind).toBe('reps-up');
    expect(s.detail).toBe('10 · 9');
    expect(s.targets).toEqual([
      { weightKg: null, reps: 10 },
      { weightKg: null, reps: 9 },
    ]);
  });

  it('reads only the last session, not the older ones', () => {
    const s = suggest([at(60, 9, 9, 9), at(55, 12, 12, 12)]);
    expect(s.kind).toBe('reps-up');
    expect(s.targets?.[0].weightKg).toBe(60);
  });
});

describe('every set at the top but not at the same load', () => {
  it('asks to bring them all to the heaviest load instead of raising it', () => {
    const s = suggest([sess([60, 12], [60, 12], [57.5, 12])]);
    expect(s.kind).toBe('even-load');
    expect(s.headline).toBe('Stesso carico su tutte le serie: 60 kg');
    expect(s.targets?.every((t) => t.weightKg === 60 && t.reps === 12)).toBe(true);
  });
});

describe('(c) the first set under the range twice in a row: one load step down', () => {
  it('goes down by the load step and restarts from the bottom of the range', () => {
    const s = suggest([at(60, 7, 6, 6), at(60, 6, 6, 5)]);
    expect(s.kind).toBe('load-down');
    expect(s.headline).toBe('Scendi di un passo di carico');
    expect(s.detail).toBe('57,5 kg (−2,5) · riparti da 8 ripetizioni');
    expect(s.targets).toEqual([
      { weightKg: 57.5, reps: 8 },
      { weightKg: 57.5, reps: 8 },
      { weightKg: 57.5, reps: 8 },
    ]);
  });

  it("uses the exercise's own step", () => {
    expect(suggest([at(60, 7), at(60, 7)], RANGE, 5).targets?.[0].weightKg).toBe(55);
  });

  it('does not trigger after a single session', () => {
    expect(suggest([at(60, 6, 6, 6)]).kind).toBe('reps-up');
  });

  it('does not trigger if the first set of one of the two sessions reached the range', () => {
    expect(suggest([at(60, 7, 6, 6), at(60, 8, 6, 6)]).kind).toBe('reps-up');
    expect(suggest([at(60, 8, 6, 6), at(60, 6, 6, 6)]).kind).toBe('reps-up');
  });

  it('looks at the first set only: a low later set is not enough', () => {
    expect(suggest([at(60, 9, 6, 5), at(60, 9, 6, 5)]).kind).toBe('reps-up');
  });

  it('needs the same load on the two sessions: a fresh load gets another try', () => {
    expect(suggest([at(57.5, 7, 6), at(60, 7, 6)]).kind).toBe('reps-up');
  });

  it('only the last two sessions count', () => {
    const s = suggest([at(60, 8, 8, 8), at(60, 6, 6, 6), at(60, 6, 6, 6)]);
    expect(s.kind).toBe('reps-up');
  });

  it('never goes below zero', () => {
    expect(suggest([at(2, 3), at(2, 3)], { min: 8, max: 12 }, 2.5).targets?.[0].weightKg).toBe(0);
  });

  it('is skipped for an exercise without a load', () => {
    expect(suggest([sess([null, 5]), sess([null, 5])]).kind).toBe('reps-up');
  });

  it('is two sessions', () => {
    expect(LOWER_AFTER_SESSIONS).toBe(2);
  });
});

describe('(d) no progress for 4 sessions: a warning, never a replacement', () => {
  const same = at(60, 10, 9, 9);

  it('warns after 4 identical sessions, with the exact words', () => {
    const s = suggest([same, same, same, same]);
    expect(s.stallStreak).toBe(4);
    expect(s.stallWarning).toBe('Fermo da 4 sedute: controlla sonno, cibo e tecnica prima di cambiare esercizio');
    expect(stallWarningText(4)).toBe(s.stallWarning);
  });

  it('the warning comes with the normal suggestion, it does not replace it', () => {
    const s = suggest([same, same, same, same]);
    expect(s.kind).toBe('reps-up');
    expect(s.targets).not.toBeNull();
  });

  it('three sessions in a row are not enough', () => {
    const s = suggest([same, same, same]);
    expect(s.stallStreak).toBe(3);
    expect(s.stallWarning).toBeNull();
    expect(STALL_SESSIONS).toBe(4);
  });

  it('counts longer plateaus', () => {
    const s = suggest([same, same, same, same, same]);
    expect(s.stallStreak).toBe(5);
    expect(s.stallWarning).toBe('Fermo da 5 sedute: controlla sonno, cibo e tecnica prima di cambiare esercizio');
  });

  it('more reps in total in the last session resets it', () => {
    const s = suggest([at(60, 10, 9, 10), same, same, same]);
    expect(s.stallStreak).toBe(1);
    expect(s.stallWarning).toBeNull();
  });

  it('a heavier load resets it, even with fewer reps', () => {
    const s = suggest([at(62.5, 8, 8, 8), same, same, same]);
    expect(s.stallStreak).toBe(1);
    expect(s.stallWarning).toBeNull();
  });

  it('a rise earlier in the run only cuts the plateau there', () => {
    // newest first: the last three are identical, the one before them was lower
    const s = suggest([same, same, same, at(60, 8, 8, 8)]);
    expect(s.stallStreak).toBe(3);
    expect(s.stallWarning).toBeNull();
  });

  it('less reps or a lighter load is not progress', () => {
    expect(progressed(at(60, 10, 10, 10), at(60, 9, 9, 9))).toBe(false);
    expect(progressed(at(60, 10, 10, 10), at(57.5, 10, 10, 10))).toBe(false);
    expect(progressed(at(60, 10, 10, 10), at(60, 10, 10, 10))).toBe(false);
    expect(progressed(at(60, 10, 10, 10), at(60, 10, 10, 11))).toBe(true);
    expect(progressed(at(60, 10, 10, 10), at(62.5, 6, 6, 6))).toBe(true);
  });

  it('does not depend on the suggestion: it also shows with a load rise suggested', () => {
    const top = at(60, 12, 12, 12);
    const s = suggest([top, top, top, top]);
    expect(s.kind).toBe('load-up');
    expect(s.stallWarning).toContain('Fermo da 4 sedute');
  });

  it('never proposes to replace the exercise', () => {
    const s = suggest([same, same, same, same, same, same]);
    expect(['first', 'load-up', 'reps-up', 'load-down', 'even-load']).toContain(s.kind);
    expect(JSON.stringify(s).toLowerCase()).not.toMatch(/sostitu|rimpiazz|cambia esercizio/);
  });
});

describe('helpers', () => {
  it('stallStreak counts the sessions of the current plateau', () => {
    expect(stallStreak([])).toBe(0);
    expect(stallStreak([at(60, 10)])).toBe(1);
    expect(stallStreak([at(60, 10), at(60, 10)])).toBe(2);
    expect(stallStreak([at(60, 11), at(60, 10)])).toBe(1);
  });

  it('topLoad and totalReps', () => {
    expect(topLoad(at(60, 8).sets)).toBe(60);
    expect(topLoad(sess([null, 8]).sets)).toBeNull();
    expect(topLoad(sess([50, 8], [60, 6]).sets)).toBe(60);
    expect(totalReps(sess([60, 8], [60, null], [60, 6]).sets)).toBe(14);
  });

  it('targetFor: set n takes the target of set n, extra sets copy the last one', () => {
    const t = [
      { weightKg: 60, reps: 11 },
      { weightKg: 60, reps: 10 },
    ];
    expect(targetFor(t, 0)).toEqual({ weightKg: 60, reps: 11 });
    expect(targetFor(t, 1)).toEqual({ weightKg: 60, reps: 10 });
    expect(targetFor(t, 4)).toEqual({ weightKg: 60, reps: 10 });
    expect(targetFor(null, 0)).toBeNull();
    expect(targetFor([], 0)).toBeNull();
  });

  it('copyLast gives the sets of the last session as they were', () => {
    expect(copyLast(null)).toBeNull();
    expect(copyLast({ sets: [] })).toBeNull();
    expect(copyLast(sess([60, 10], [57.5, 9]))).toEqual([
      { weightKg: 60, reps: 10 },
      { weightKg: 57.5, reps: 9 },
    ]);
  });
});
