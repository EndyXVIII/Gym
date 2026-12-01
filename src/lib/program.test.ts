import { describe, expect, it } from 'vitest';
import { v5 as uuidv5 } from 'uuid';
import {
  dayPlanSummary,
  displayReps,
  lastPerformance,
  mondayOf,
  normalizeOrder,
  parseRange,
  performanceLabel,
  personalRecords,
  PROGRAM_RULES,
  recentPerformances,
  rirText,
  toSessionPerf,
  volumeKg,
} from './program';
import { formatKg, formatSet, parseReps, parseWeight, sanitizeWeightTyping } from './format';
import { buildSeed } from './seed';
import { SCHEDA_NAMESPACE, seedId } from './ids';
import { copyLast } from './suggestion';
import type { Session, SetLog } from './types';

const seed = buildSeed();
const sessionsById = new Map(seed.sessions.map((s) => [s.id, s]));

function log(partial: Partial<SetLog> & Pick<SetLog, 'id' | 'sessionId' | 'exerciseKey'>): SetLog {
  return {
    slotId: null,
    setIndex: 0,
    weightKg: 50,
    reps: 8,
    isWarmup: false,
    isSummary: false,
    rawText: null,
    note: null,
    doneAt: '2026-11-23T18:00:00.000Z',
    updatedAt: '2026-11-23T18:00:00.000Z',
    deletedAt: null,
    ...partial,
  };
}

function session(id: string, date: string, dayKey = 'upper-a', startedAt = `${date}T17:00:00.000Z`): Session {
  return {
    id,
    dayKey,
    date,
    startedAt,
    finishedAt: null,
    note: '',
    skipped: [],
    substitutions: {},
    updatedAt: startedAt,
    deletedAt: null,
  };
}

/** The program as the request lists it: fixed sets per exercise, no weeks, no blocks. */
const FIXED: Record<string, [string, string, number][]> = {
  'upper-a': [['1', 'bench-press', 3], ['2', 'lat-pulldown', 4], ['3', 'chest-supported-row', 4], ['4', 'pec-deck', 3], ['5', 'cable-lateral-raise', 5], ['6a', 'overhead-cable-triceps-extension', 4], ['6c', 'cable-pushdown', 2], ['6b', 'bayesian-cable-curl', 4]],
  'upper-b': [['1', 'machine-chest-press', 3], ['2', 'single-arm-lat-pulldown', 4], ['3', 'seated-cable-row', 4], ['4a', 'machine-or-dumbbell-lateral-raise', 5], ['4b', 'reverse-pec-deck', 3], ['5a', 'preacher-curl', 5], ['5b', 'overhead-triceps-extension', 4], ['6', 'cable-pushdown', 2]],
  'lower-a': [['1', 'hack-squat', 3], ['2', 'lying-leg-curl', 4], ['3a', 'leg-extension', 3], ['3b', 'hip-abduction-machine', 3], ['4a', 'standing-calf-raise', 4], ['4b', 'reverse-pec-deck', 3], ['5a', 'cable-crunch', 3], ['5b', 'wrist-curl', 3], ['6', 'wrist-extension', 3]],
  'lower-b': [['1', 'romanian-deadlift', 3], ['2', 'leg-press', 3], ['3', 'lying-leg-curl', 3], ['4a', 'standing-calf-raise', 4], ['4b', 'cable-lateral-raise', 3], ['5a', 'hanging-leg-raise', 3], ['5b', 'rope-hammer-curl', 3], ['6', 'wrist-curl', 3], ['7', 'wrist-extension', 3]],
};

describe('the fixed program (no weeks, no blocks)', () => {
  it('every exercise has one number of sets, as listed', () => {
    for (const [dayKey, rows] of Object.entries(FIXED)) {
      for (const [label, exerciseKey, sets] of rows) {
        const slot = seed.slots.find((x) => x.id === seedId('slot', dayKey, label));
        expect([dayKey, label, slot?.exerciseKey, slot?.sets]).toEqual([dayKey, label, exerciseKey, sets]);
        expect(typeof slot?.sets).toBe('number');
      }
    }
  });

  it('counts exercises and sets of every day: 29, 30, 29, 28', () => {
    const day = (key: string) => seed.slots.filter((x) => x.dayKey === key);
    expect(dayPlanSummary(day('upper-a'))).toEqual({ exercises: 8, sets: 29 });
    expect(dayPlanSummary(day('upper-b'))).toEqual({ exercises: 8, sets: 30 });
    expect(dayPlanSummary(day('lower-a'))).toEqual({ exercises: 9, sets: 29 });
    expect(dayPlanSummary(day('lower-b'))).toEqual({ exercises: 9, sets: 28 });
  });

  it('a deleted slot or a slot with no sets is not counted', () => {
    expect(dayPlanSummary([{ sets: 3, deletedAt: null }, { sets: 4, deletedAt: '2026-12-01T10:00:00.000Z' }, { sets: 0, deletedAt: null }])).toEqual({ exercises: 1, sets: 3 });
  });

  it('wrist extension is there from the start: nothing waits for a week', () => {
    for (const day of ['lower-a', 'lower-b']) {
      const slot = seed.slots.find((x) => x.dayKey === day && x.exerciseKey === 'wrist-extension')!;
      expect(slot.sets).toBe(3);
    }
  });

  it('the new Cable pushdown of Upper A: after the overhead extension, like Thursday\'s one', () => {
    const upperA = seed.slots.filter((x) => x.dayKey === 'upper-a').sort((x, y) => x.position - y.position);
    expect(upperA.map((x) => x.exerciseKey)).toEqual(['bench-press', 'lat-pulldown', 'chest-supported-row', 'pec-deck', 'cable-lateral-raise', 'overhead-cable-triceps-extension', 'cable-pushdown', 'bayesian-cable-curl']);
    expect(upperA.map((x) => x.label)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    const mine = upperA.find((x) => x.exerciseKey === 'cable-pushdown')!;
    const thursday = seed.slots.find((x) => x.id === seedId('slot', 'upper-b', '6'))!;
    expect(mine.id).toBe(seedId('slot', 'upper-a', '6c'));
    expect(mine.sets).toBe(2);
    expect([mine.reps, mine.rir, mine.restSeconds, mine.restText, mine.kind]).toEqual([thursday.reps, thursday.rir, thursday.restSeconds, thursday.restText, thursday.kind]);
    expect([mine.repsMin, mine.repsMax]).toEqual([8, 12]);
  });

  it('has realistic lengths: about 30 sets take more than an hour', () => {
    const minutes = Object.fromEntries(seed.days.map((d) => [d.key, d.estimatedMinutes]));
    expect(minutes).toEqual({ 'upper-a': 75, 'lower-a': 65, 'upper-b': 70, 'lower-b': 65 });
  });

  it('no week, no block, no serie extra anywhere in the data or in the text of the rules', () => {
    expect(seed.settings.blockStartDate).toBeUndefined();
    expect(seed.settings.weekOverride).toBeUndefined();
    expect(seed.settings.extraSets).toBeUndefined();
    for (const slot of seed.slots) expect(slot.note).not.toMatch(/\bWk\s*\d|from week|starts wk/i);
    expect(JSON.stringify(PROGRAM_RULES).toLowerCase()).not.toMatch(/settiman|blocco|scarico|deload|serie extra/);
    expect(PROGRAM_RULES.map((r) => r.title)).toEqual(['Intensità', 'Doppia progressione', 'Se non sali', 'Recupero', 'Riscaldamento', 'Range di ripetizioni']);
  });
});

describe('RIR is the one written on the slot, always', () => {
  it('reads like "0-2 ripetizioni dal cedimento"', () => {
    expect(rirText('0-2')).toBe('0-2 ripetizioni dal cedimento');
    expect(rirText('1-2')).toBe('1-2 ripetizioni dal cedimento');
    expect(rirText('0')).toBe('0 ripetizioni dal cedimento');
    expect(rirText('1')).toBe('1 ripetizione dal cedimento');
    expect(rirText('2')).toBe('2 ripetizioni dal cedimento');
    expect(rirText('boh')).toBe('boh');
  });

  it('the seed keeps the RIR of the sheet, nothing is added or removed by week', () => {
    expect(seed.slots.find((x) => x.id === seedId('slot', 'upper-a', '1'))!.rir).toBe('1-2');
    expect(seed.slots.find((x) => x.id === seedId('slot', 'lower-a', '3a'))!.rir).toBe('0');
    expect(seed.slots.find((x) => x.id === seedId('slot', 'lower-b', '1'))!.rir).toBe('2');
  });
});

describe('dates', () => {
  it('the calendar week runs Monday to Sunday', () => {
    expect(mondayOf('2026-12-01')).toBe('2026-11-30'); // Tuesday
    expect(mondayOf('2026-11-30')).toBe('2026-11-30');
    expect(mondayOf('2026-12-06')).toBe('2026-11-30'); // Sunday
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
  });

  it('parses rep ranges', () => {
    expect(parseRange('6-10')).toEqual({ min: 6, max: 10 });
    expect(parseRange('6–10')).toEqual({ min: 6, max: 10 });
    expect(parseRange('8')).toEqual({ min: 8, max: 8 });
    expect(parseRange('abc')).toBeNull();
  });
});

describe('the sessions of an exercise, newest first', () => {
  const sessions = new Map<string, Session>([
    ['a', session('a', '2026-11-16')],
    ['b', session('b', '2026-11-23')],
    ['c', session('c', '2026-11-30')],
  ]);
  const logs = [
    log({ id: 'a1', sessionId: 'a', exerciseKey: 'x', weightKg: 50, reps: 8 }),
    log({ id: 'b1', sessionId: 'b', exerciseKey: 'x', weightKg: 52.5, reps: 8 }),
    log({ id: 'b0', sessionId: 'b', exerciseKey: 'x', setIndex: 0, weightKg: 30, reps: 12, isWarmup: true }),
    log({ id: 'c1', sessionId: 'c', exerciseKey: 'x', weightKg: 52.5, reps: 9 }),
    log({ id: 'c2', sessionId: 'c', exerciseKey: 'x', setIndex: 1, weightKg: 52.5, reps: 8 }),
    log({ id: 'z1', sessionId: 'c', exerciseKey: 'other', weightKg: 99, reps: 1 }),
  ];

  it('lists them from the last one back, whatever the day', () => {
    expect(recentPerformances('x', logs, sessions).map((p) => p.session.id)).toEqual(['c', 'b', 'a']);
    expect(recentPerformances('x', logs, sessions, { limit: 2 }).map((p) => p.session.id)).toEqual(['c', 'b']);
    expect(recentPerformances('nope', logs, sessions)).toEqual([]);
  });

  it('warm-ups never count, so the progression never sees them', () => {
    const b = recentPerformances('x', logs, sessions).find((p) => p.session.id === 'b')!;
    expect(b.sets.map((l) => l.id)).toEqual(['b1']);
    expect(toSessionPerf(b)).toEqual({ sets: [{ weightKg: 52.5, reps: 8 }] });
  });

  it('only the sessions before a given one, and never the one excluded', () => {
    expect(recentPerformances('x', logs, sessions, { before: sessions.get('c')! }).map((p) => p.session.id)).toEqual(['b', 'a']);
    expect(recentPerformances('x', logs, sessions, { excludeSessionId: 'c' }).map((p) => p.session.id)).toEqual(['b', 'a']);
  });

  it('a deleted session is ignored', () => {
    const gone = new Map(sessions);
    gone.set('c', { ...session('c', '2026-11-30'), deletedAt: '2026-12-01T09:00:00.000Z' });
    expect(recentPerformances('x', logs, gone).map((p) => p.session.id)).toEqual(['b', 'a']);
  });
});

describe('"Ultima volta" across days (week 1 seed)', () => {
  const label = (key: string) => {
    const p = lastPerformance(key, seed.setLogs, sessionsById);
    if (!p) return null;
    const l = performanceLabel(p);
    return formatSet(l.weightKg, l.reps);
  };

  it('Monday: bench press 20 x 10, lat pulldown 70 x 6', () => {
    expect(label('bench-press')).toBe('20 kg × 10');
    expect(label('lat-pulldown')).toBe('70 kg × 6');
  });

  it('Tuesday: hack squat 45 x 6, reverse pec deck 40 x 10 (Friday), leg extension 85 x 10 (Friday)', () => {
    expect(label('hack-squat')).toBe('45 kg × 6');
    const rpd = lastPerformance('reverse-pec-deck', seed.setLogs, sessionsById)!;
    expect(formatSet(rpd.sets[0].weightKg, rpd.sets[0].reps)).toBe('40 kg × 10');
    expect(rpd.session.dayKey).toBe('lower-b');
    const le = lastPerformance('leg-extension', seed.setLogs, sessionsById)!;
    expect(formatSet(le.sets[0].weightKg, le.sets[0].reps)).toBe('85 kg × 10');
    expect(le.session.date).toBe('2026-11-20');
  });

  it('Friday: cable lateral raise 30 x 10 (from Tuesday)', () => {
    const p = lastPerformance('cable-lateral-raise', seed.setLogs, sessionsById)!;
    expect(label('cable-lateral-raise')).toBe('30 kg × 10');
    expect(p.session.dayKey).toBe('lower-a');
  });

  it('"6/7" prefills 6 and keeps the raw text for the history', () => {
    const p = lastPerformance('lying-leg-curl', seed.setLogs, sessionsById)!;
    expect(copyLast(toSessionPerf(p))).toEqual([{ weightKg: 45, reps: 6 }]);
    expect(displayReps(p.sets[0])).toBe('6/7');
    expect(p.sets[0].note).toContain('Seated leg curl');
  });

  it('a skipped exercise ("x") leaves the earlier numbers as last time', () => {
    const p = lastPerformance('standing-calf-raise', seed.setLogs, sessionsById)!;
    expect(p.session.dayKey).toBe('lower-a');
    expect(formatSet(p.sets[0].weightKg, p.sets[0].reps)).toBe('60 kg × 8');
    const fri = seed.sessions.find((s) => s.dayKey === 'lower-b')!;
    expect(fri.skipped).toContain(seedId('slot', 'lower-b', '4a'));
  });

  it('ignores warm-ups, unchecked rows and deleted logs, and prefers the newest session', () => {
    const s2 = session('s2', '2026-11-23', 'upper-b');
    const all = [
      ...seed.setLogs,
      log({ id: 'w', sessionId: 's2', exerciseKey: 'bench-press', weightKg: 40, reps: 10, isWarmup: true }),
      log({ id: 'u', sessionId: 's2', exerciseKey: 'bench-press', setIndex: 1, weightKg: 99, reps: 9, doneAt: null }),
      log({ id: 'd', sessionId: 's2', exerciseKey: 'bench-press', setIndex: 2, weightKg: 99, reps: 9, deletedAt: '2026-11-23T19:00:00.000Z' }),
    ];
    const map = new Map(sessionsById);
    map.set('s2', s2);
    expect(lastPerformance('bench-press', all, map)!.session.dayKey).toBe('upper-a');
    all.push(log({ id: 'ok', sessionId: 's2', exerciseKey: 'bench-press', setIndex: 3, weightKg: 22.5, reps: 8 }));
    const p = lastPerformance('bench-press', all, map)!;
    expect(p.session.id).toBe('s2');
    expect(p.sets.map((s) => s.id)).toEqual(['ok']);
    expect(lastPerformance('bench-press', all, map, { excludeSessionId: 's2' })!.session.dayKey).toBe('upper-a');
    expect(lastPerformance('bench-press', all, map, { before: s2 })!.session.dayKey).toBe('upper-a');
  });
});

describe('records and totals', () => {
  it('marks a PR for more weight, or more reps at the same weight', () => {
    const a = session('a', '2026-11-23');
    const b = session('b', '2026-11-30');
    const logs = [
      log({ id: 'a1', sessionId: 'a', exerciseKey: 'x', weightKg: 70, reps: 6 }),
      log({ id: 'b1', sessionId: 'b', exerciseKey: 'x', weightKg: 70, reps: 7 }),
      log({ id: 'b2', sessionId: 'b', exerciseKey: 'x', setIndex: 1, weightKg: 72.5, reps: 5 }),
      log({ id: 'b3', sessionId: 'b', exerciseKey: 'x', setIndex: 2, weightKg: 70, reps: 9 }),
    ];
    const prs = personalRecords(logs, new Map([['a', a], ['b', b]]));
    expect([...prs].sort()).toEqual(['b1', 'b2']);
  });

  it('warm-ups never count in the volume', () => {
    const logs = [
      log({ id: '1', sessionId: 's', exerciseKey: 'x', weightKg: 50, reps: 10 }),
      log({ id: '2', sessionId: 's', exerciseKey: 'x', weightKg: 20, reps: 10, isWarmup: true }),
    ];
    expect(volumeKg(logs)).toBe(500);
  });
});

describe('labels (no supersets)', () => {
  it('numbers every exercise 1..n in order, with no a/b labels', () => {
    for (const day of seed.days) {
      const slots = seed.slots.filter((s) => s.dayKey === day.key).sort((x, y) => x.position - y.position);
      expect(slots.map((s) => s.label)).toEqual(slots.map((_, i) => String(i + 1)));
      expect(slots.every((s) => !s.superset)).toBe(true);
    }
    expect(seed.slots.filter((s) => s.dayKey === 'upper-a')).toHaveLength(8);
    expect(seed.slots.filter((s) => s.dayKey === 'lower-a')).toHaveLength(9);
  });

  it('keeps the same ids as before (they come from the sheet labels, e.g. 6a)', () => {
    const s6a = seed.slots.find((s) => s.id === seedId('slot', 'upper-a', '6a'))!;
    const s6b = seed.slots.find((s) => s.id === seedId('slot', 'upper-a', '6b'))!;
    expect([s6a.exerciseKey, s6a.label]).toEqual(['overhead-cable-triceps-extension', '6']);
    expect([s6b.exerciseKey, s6b.label]).toEqual(['bayesian-cable-curl', '8']);
  });

  it('exercises that were the "a" of a pair now have a rest of their own', () => {
    const rest = (day: string, label: string) => seed.slots.find((s) => s.id === seedId('slot', day, label))!.restSeconds;
    expect(rest('upper-a', '6a')).toBe(90);
    expect(rest('upper-a', '6b')).toBe(60);
    expect(rest('lower-a', '3a')).toBe(90);
    expect(rest('lower-a', '4a')).toBe(90);
    expect(rest('lower-b', '5a')).toBe(90);
    expect(seed.slots.every((s) => s.restSeconds > 0)).toBe(true);
  });

  it('numbering and reordering', () => {
    const moved = normalizeOrder([{ id: 'x', position: 9, label: '9' }, { id: 'y', position: 1, label: '1' }]);
    expect(moved.map((s) => [s.id, s.position, s.label])).toEqual([['x', 1, '1'], ['y', 2, '2']]);
  });

  it('marks single-arm exercises', () => {
    const sal = seed.slots.find((s) => s.exerciseKey === 'single-arm-lat-pulldown')!;
    expect(sal.singleArm).toBe(true);
    expect(seed.slots.filter((s) => s.singleArm)).toHaveLength(1);
  });
});

describe('numbers on an Italian keyboard', () => {
  it('accepts a comma or a dot and rounds to 0.5 kg', () => {
    expect(parseWeight('22,5')).toBe(22.5);
    expect(parseWeight('22.5')).toBe(22.5);
    expect(parseWeight('22,7')).toBe(22.5);
    expect(parseWeight('22,8')).toBe(23);
    expect(parseWeight('')).toBeNull();
    expect(parseWeight('abc')).toBeNull();
    expect(formatKg(22.5)).toBe('22,5');
    expect(formatKg(20)).toBe('20');
    expect(sanitizeWeightTyping('2a2,,5.')).toBe('22,5');
    expect(parseReps('6/7')).toBe(6);
  });
});

describe('seed ids', () => {
  it('are UUID v5 of readable keys, the same on every build', () => {
    expect(seedId('slot', 'upper-a', '6a')).toBe(uuidv5('slot:upper-a:6a', SCHEDA_NAMESPACE));
    const again = buildSeed();
    expect(again.slots.map((s) => s.id)).toEqual(seed.slots.map((s) => s.id));
    expect(again.setLogs).toEqual(seed.setLogs);
    const ids = [...seed.exercises, ...seed.days, ...seed.slots, ...seed.sessions, ...seed.setLogs].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('imports one summary entry per typed week 1 number plus the extra log', () => {
    // 22 typed numbers (one is "x") + 4 extra entries
    expect(seed.setLogs).toHaveLength(21 + 4);
    expect(seed.setLogs.every((l) => l.isSummary && !l.isWarmup)).toBe(true);
    expect(seed.setLogs.filter((l) => l.slotId === null)).toHaveLength(4);
    const dates = Object.fromEntries(seed.sessions.map((s) => [s.dayKey, s.date]));
    expect(dates).toEqual({ 'upper-a': '2026-11-16', 'lower-a': '2026-11-17', 'upper-b': '2026-11-19', 'lower-b': '2026-11-20' });
  });

  it('keeps incline-dumbbell in the library with history only', () => {
    expect(seed.exercises.find((e) => e.key === 'incline-dumbbell')).toBeTruthy();
    expect(seed.slots.some((s) => s.exerciseKey === 'incline-dumbbell')).toBe(false);
    expect(seed.setLogs.filter((l) => l.exerciseKey === 'incline-dumbbell')).toHaveLength(1);
  });
});
