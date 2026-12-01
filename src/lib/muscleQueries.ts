import { db } from './db';
import { loadDays, loadExerciseMap } from './queries';
import { creditsFor, sumCredits, type MuscleCredits } from './muscleStats';
import { addDays, isWorkingDone, mondayOf, sessionSortKey } from './program';
import type { Day, ISODate, Session, SetLog } from './types';

const alive = <T extends { deletedAt: string | null }>(rows: T[]) => rows.filter((r) => !r.deletedAt);

export interface WeekSessionMuscles {
  session: Session;
  day: Day | undefined;
  credits: MuscleCredits;
  /** Working sets done in the session. */
  sets: number;
}

export interface WeekMuscles {
  /** Monday of the calendar week (Monday to Sunday). */
  from: ISODate;
  /** Sunday of the same week. */
  to: ISODate;
  sessions: WeekSessionMuscles[];
  credits: MuscleCredits;
  sets: number;
  /** The calendar week before, null if it had no workouts. */
  prev: MuscleCredits | null;
  /** Mondays of the weeks that have working sets, newest first; the current week is always there. */
  weeks: ISODate[];
}

/**
 * The muscles hit in one calendar week (Monday to Sunday), in total and per session.
 * `from` is any date of the week (or null for the week of `today`).
 */
export async function loadWeekMuscles(from: ISODate | null, today: ISODate): Promise<WeekMuscles> {
  const monday = mondayOf(from ?? today);
  const sunday = addDays(monday, 6);
  const [days, sessionsAll, logsAll, exercises] = await Promise.all([loadDays(), db.sessions.toArray(), db.setLogs.toArray(), loadExerciseMap()]);
  const sessions = alive(sessionsAll);
  const dayByKey = new Map((await db.days.toArray()).map((d) => [d.key, d]));
  for (const d of days) dayByKey.set(d.key, d);

  const logsBySession = new Map<string, SetLog[]>();
  for (const l of alive(logsAll)) {
    if (!isWorkingDone(l)) continue;
    logsBySession.set(l.sessionId, [...(logsBySession.get(l.sessionId) ?? []), l]);
  }

  const perSession = (s: Session): WeekSessionMuscles => {
    const logs = logsBySession.get(s.id) ?? [];
    return { session: s, day: dayByKey.get(s.dayKey), credits: creditsFor(logs, exercises), sets: logs.length };
  };
  const inWeek = (a: ISODate, b: ISODate) => sessions.filter((s) => s.date >= a && s.date <= b).map(perSession).filter((x) => x.sets > 0);

  const current = inWeek(monday, sunday).sort((a, b) => sessionSortKey(a.session).localeCompare(sessionSortKey(b.session)));
  const previous = inWeek(addDays(monday, -7), addDays(monday, -1));
  const weeks = [...new Set([mondayOf(today), ...sessions.filter((s) => (logsBySession.get(s.id)?.length ?? 0) > 0).map((s) => mondayOf(s.date))])].sort().reverse();

  return {
    from: monday,
    to: sunday,
    sessions: current,
    credits: sumCredits(current.map((x) => x.credits)),
    sets: current.reduce((n, x) => n + x.sets, 0),
    prev: previous.length > 0 ? sumCredits(previous.map((x) => x.credits)) : null,
    weeks,
  };
}
