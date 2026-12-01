import { describe, expect, it } from 'vitest';
import { allWorkingDone, appendIndex, buildRows, warmupIndex } from './sessionRows';
import type { SetTarget } from './suggestion';
import type { SetLog } from './types';

function log(p: Partial<SetLog> & Pick<SetLog, 'id'>): SetLog {
  return {
    sessionId: 'now',
    slotId: 'slot',
    exerciseKey: 'bench-press',
    setIndex: 0,
    weightKg: 20,
    reps: 10,
    isWarmup: false,
    isSummary: false,
    rawText: null,
    note: null,
    doneAt: null,
    updatedAt: '2026-11-23T18:00:00.000Z',
    deletedAt: null,
    ...p,
  };
}

/** What the progression suggested: one target per working set. */
const targets: SetTarget[] = [{ weightKg: 20, reps: 10 }];

describe('set rows', () => {
  it('plans the sets of the exercise, prefilled with the target of the suggestion', () => {
    const rows = buildRows([], 3, targets, 6);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => [r.workingNumber, r.weightKg, r.reps, r.log])).toEqual([
      [1, 20, 10, null],
      [2, 20, 10, null],
      [3, 20, 10, null],
    ]);
  });

  it('without history: empty weight, reps at the bottom of the range', () => {
    const rows = buildRows([], 4, null, 8);
    expect(rows.every((r) => r.weightKg === null && r.reps === 8)).toBe(true);
  });

  it('takes set i from the target of set i, extra sets copy the last target', () => {
    const rows = buildRows([], 3, [{ weightKg: 70, reps: 8 }, { weightKg: 67.5, reps: 9 }], 6);
    expect(rows.map((r) => [r.weightKg, r.reps])).toEqual([[70, 8], [67.5, 9], [67.5, 9]]);
  });

  it('a target with no load (bodyweight) leaves the weight empty', () => {
    const rows = buildRows([], 2, [{ weightKg: null, reps: 9 }], 6);
    expect(rows.map((r) => [r.weightKg, r.reps])).toEqual([[null, 9], [null, 9]]);
  });

  it('stored rows keep their values, planned rows fill up to the planned count', () => {
    const rows = buildRows([log({ id: 'x', weightKg: 22.5, reps: 8, doneAt: '2026-11-23T18:01:00.000Z' })], 3, targets, 6);
    expect(rows.map((r) => [r.key, r.weightKg, r.reps, r.done])).toEqual([
      ['x', 22.5, 8, true],
      ['v:1', 20, 10, false],
      ['v:2', 20, 10, false],
    ]);
  });

  it('a warm-up does not take the place of a working set', () => {
    const rows = buildRows([log({ id: 'w', setIndex: -1, isWarmup: true, weightKg: 10, reps: 12 })], 3, targets, 6);
    expect(rows).toHaveLength(4);
    expect(rows[0].workingNumber).toBeNull();
    expect(rows.slice(1).map((r) => r.workingNumber)).toEqual([1, 2, 3]);
    expect(warmupIndex(rows)).toBe(-2);
    expect(appendIndex(rows)).toBe(3);
  });

  it('extra sets beyond the plan stay', () => {
    const logs = [0, 1, 2, 3].map((i) => log({ id: `l${i}`, setIndex: i, doneAt: '2026-11-23T18:00:00.000Z' }));
    const rows = buildRows(logs, 3, targets, 6);
    expect(rows).toHaveLength(4);
    expect(allWorkingDone(rows)).toBe(true);
  });

  it('ignores deleted logs', () => {
    const rows = buildRows([log({ id: 'd', deletedAt: '2026-11-23T18:00:00.000Z' })], 2, null, 6);
    expect(rows.every((r) => r.log === null)).toBe(true);
  });
});
