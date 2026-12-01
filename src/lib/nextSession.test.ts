import { describe, expect, it } from 'vitest';
import { daysDoneThisWeek, pickNextSession } from './nextSession';
import type { Day, Session } from './types';

const day = (key: string, title: string, weekday: number | null, position: number, deletedAt: string | null = null): Day => ({
  id: key, key, title, weekday, type: key.startsWith('upper') ? 'upper' : 'lower', estimatedMinutes: 60, position, updatedAt: '2026-11-16T00:00:00.000Z', deletedAt,
});
// Monday Upper A, Tuesday Lower A, Thursday Upper B, Friday Lower B
const DAYS = [day('upper-a', 'Upper A', 1, 1), day('lower-a', 'Lower A', 2, 2), day('upper-b', 'Upper B', 4, 3), day('lower-b', 'Lower B', 5, 4)];

const session = (id: string, dayKey: string, date: string, finished: boolean, deletedAt: string | null = null): Session => ({
  id, dayKey, date, startedAt: `${date}T17:00:00.000Z`, finishedAt: finished ? `${date}T18:00:00.000Z` : null, note: '', skipped: [], substitutions: {}, updatedAt: `${date}T18:00:00.000Z`, deletedAt,
});

const pick = (today: string, sessions: Session[] = [], days: Day[] = DAYS) => {
  const n = pickNextSession(days, sessions, today);
  return n && { day: n.day.key, kind: n.kind, date: n.date };
};

describe('which workout is next', () => {
  it('on a training day, that day', () => {
    expect(pick('2026-11-30')).toEqual({ day: 'upper-a', kind: 'today', date: '2026-11-30' }); // Monday
    expect(pick('2026-12-01')).toEqual({ day: 'lower-a', kind: 'today', date: '2026-12-01' }); // Tuesday
    expect(pick('2026-12-03')).toEqual({ day: 'upper-b', kind: 'today', date: '2026-12-03' }); // Thursday
    expect(pick('2026-12-04')).toEqual({ day: 'lower-b', kind: 'today', date: '2026-12-04' }); // Friday
  });

  it('on a rest day, the next training day by weekday', () => {
    expect(pick('2026-12-02')).toEqual({ day: 'upper-b', kind: 'upcoming', date: '2026-12-03' }); // Wednesday -> Thursday
  });

  it('on the weekend, Monday', () => {
    expect(pick('2026-12-05')).toEqual({ day: 'upper-a', kind: 'upcoming', date: '2026-12-07' }); // Saturday
    expect(pick('2026-12-06')).toEqual({ day: 'upper-a', kind: 'upcoming', date: '2026-12-07' }); // Sunday
  });

  it('a day already done today gives way to the next one', () => {
    const done = [session('a', 'upper-a', '2026-11-30', true)];
    expect(pick('2026-11-30', done)).toEqual({ day: 'lower-a', kind: 'upcoming', date: '2026-12-01' });
  });

  it('a day done on another date does not count as done today', () => {
    const done = [session('a', 'upper-a', '2026-11-23', true)];
    expect(pick('2026-11-30', done)).toEqual({ day: 'upper-a', kind: 'today', date: '2026-11-30' });
  });

  it('a workout in progress comes first, whatever the weekday', () => {
    const open = [session('o', 'lower-b', '2026-11-29', false)];
    const n = pickNextSession(DAYS, open, '2026-12-02')!;
    expect([n.day.key, n.kind, n.session?.id]).toEqual(['lower-b', 'in-progress', 'o']);
  });

  it('the newest workout in progress wins when there are two', () => {
    const open = [session('old', 'upper-a', '2026-11-16', false), session('new', 'upper-b', '2026-11-26', false)];
    expect(pickNextSession(DAYS, open, '2026-12-02')!.session?.id).toBe('new');
  });

  it('deleted sessions and deleted days are ignored', () => {
    const open = [session('o', 'upper-a', '2026-11-30', false, '2026-11-30T19:00:00.000Z')];
    expect(pick('2026-11-30', open)?.kind).toBe('today');
    const days = [...DAYS.slice(0, 2), day('upper-b', 'Upper B', 4, 3, '2026-11-01T00:00:00.000Z'), DAYS[3]];
    expect(pick('2026-12-02', [], days)).toEqual({ day: 'lower-b', kind: 'upcoming', date: '2026-12-04' });
  });

  it('with one day a week, that day comes back every week', () => {
    const only = [day('full', 'Full body', 3, 1)];
    expect(pick('2026-12-02', [], only)).toEqual({ day: 'full', kind: 'today', date: '2026-12-02' });
    expect(pick('2026-12-02', [session('f', 'full', '2026-12-02', true)], only)).toEqual({ day: 'full', kind: 'upcoming', date: '2026-12-09' });
  });

  it('days with no weekday go round in the order of the program', () => {
    const free = [day('a', 'A', null, 1), day('b', 'B', null, 2), day('c', 'C', null, 3)];
    expect(pick('2026-12-02', [], free)).toEqual({ day: 'a', kind: 'upcoming', date: null });
    expect(pick('2026-12-02', [session('x', 'a', '2026-11-25', true)], free)).toEqual({ day: 'b', kind: 'upcoming', date: null });
    expect(pick('2026-12-02', [session('x', 'c', '2026-11-25', true)], free)).toEqual({ day: 'a', kind: 'upcoming', date: null });
  });

  it('no days, no next workout', () => {
    expect(pickNextSession([], [], '2026-12-02')).toBeNull();
  });

  it('there are no weeks or blocks in the answer', () => {
    expect(Object.keys(pickNextSession(DAYS, [], '2026-12-02')!).sort()).toEqual(['date', 'day', 'kind', 'session']);
  });
});

describe('days done this calendar week', () => {
  it('counts finished workouts from Monday to Sunday', () => {
    const sessions = [
      session('1', 'upper-a', '2026-11-30', true),
      session('2', 'lower-a', '2026-12-01', false), // not finished
      session('3', 'upper-b', '2026-11-26', true), // last week
      session('4', 'lower-b', '2026-12-06', true), // Sunday of this week
      session('5', 'lower-b', '2026-12-04', true, '2026-12-05T10:00:00.000Z'), // deleted
    ];
    expect([...daysDoneThisWeek(sessions, '2026-12-02')].sort()).toEqual(['lower-b', 'upper-a']);
  });
});
