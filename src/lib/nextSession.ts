/**
 * Which workout comes next, as pure functions (no database, no React).
 * Tested in nextSession.test.ts.
 *
 * The program is a fixed list of days, each tied to a weekday (Upper A on Monday...).
 * "Oggi" shows the next one by weekday; the person can pick any other by hand.
 */
import { addDays, isoWeekday, mondayOf, sessionSortKey } from './program';
import type { Day, ISODate, Session } from './types';

export type NextKind =
  /** A workout was started and not finished: resume it. */
  | 'in-progress'
  /** The day scheduled for today, not done yet. */
  | 'today'
  /** The next scheduled day after today. */
  | 'upcoming';

export interface NextSession {
  day: Day;
  kind: NextKind;
  /** The date of that workout (today, or the next date of its weekday). null when no day has a weekday. */
  date: ISODate | null;
  /** The unfinished session, for 'in-progress'. */
  session: Session | null;
}

const isLive = (s: Session) => !s.deletedAt;
const isOpen = (s: Session) => isLive(s) && !!s.startedAt && !s.finishedAt;
const isFinished = (s: Session) => isLive(s) && !!s.finishedAt;

/**
 * 1. A workout in progress comes first.
 * 2. Otherwise the day of today's weekday, unless it is already done today.
 * 3. Otherwise the next scheduled day (Saturday and Sunday lead to Monday).
 * 4. If no day has a weekday: the day after the last one done, in the program's order.
 */
export function pickNextSession(days: readonly Day[], sessions: readonly Session[], today: ISODate): NextSession | null {
  const ordered = days.filter((d) => !d.deletedAt).sort((a, b) => a.position - b.position);
  if (ordered.length === 0) return null;

  const open = sessions.filter(isOpen).sort((a, b) => sessionSortKey(b).localeCompare(sessionSortKey(a)));
  for (const s of open) {
    const day = ordered.find((d) => d.key === s.dayKey);
    if (day) return { day, kind: 'in-progress', date: s.date, session: s };
  }

  const doneToday = new Set(sessions.filter((s) => isFinished(s) && s.date === today).map((s) => s.dayKey));
  const scheduled = ordered.filter((d) => d.weekday !== null);
  if (scheduled.length > 0) {
    for (let offset = 0; offset <= 7; offset++) {
      const date = addDays(today, offset);
      const wd = isoWeekday(date);
      const day = scheduled.find((d) => d.weekday === wd && (offset > 0 || !doneToday.has(d.key)));
      if (day) return { day, kind: offset === 0 ? 'today' : 'upcoming', date, session: null };
    }
  }

  // Days without a weekday: go round the list.
  const lastDone = sessions.filter(isFinished).sort((a, b) => sessionSortKey(b).localeCompare(sessionSortKey(a)))[0];
  const i = lastDone ? ordered.findIndex((d) => d.key === lastDone.dayKey) : -1;
  return { day: ordered[(i + 1) % ordered.length], kind: 'upcoming', date: null, session: null };
}

/** Days with a finished workout in the calendar week (Monday to Sunday) of `today`. */
export function daysDoneThisWeek(sessions: readonly Session[], today: ISODate): Set<string> {
  const from = mondayOf(today);
  const to = addDays(from, 6);
  return new Set(sessions.filter((s) => isFinished(s) && s.date >= from && s.date <= to).map((s) => s.dayKey));
}
