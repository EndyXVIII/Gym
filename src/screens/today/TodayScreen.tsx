import { useMemo, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useLocation } from 'wouter';
import { BookOpen, Check, ChevronRight, Clock3, Layers, Moon, Play, RotateCcw, Timer, Zap } from 'lucide-react';
import { useSettings } from '../../app/SettingsContext';
import { useNow, useToday } from '../../lib/hooks';
import { dayPlanSummary } from '../../lib/program';
import { daysDoneThisWeek, pickNextSession, type NextSession } from '../../lib/nextSession';
import { loadExerciseMap, loadToday } from '../../lib/queries';
import { loadSessionList } from '../../lib/historyQueries';
import { loadWeekMuscles } from '../../lib/muscleQueries';
import { FULL_AT_WEEK, totalSerie } from '../../lib/muscleStats';
import { startSession } from '../../lib/sessionOps';
import { restTimer } from '../../lib/timer';
import { capitalize, formatDateLong, formatDateShort, formatSeconds, greeting, plural, weekdayName, WEEKDAYS_SHORT_IT } from '../../lib/format';
import type { Day, Exercise, Session, Slot } from '../../lib/types';
import { accentStyle, Button, Card, cx, IconTile, ScreenSkeleton, SectionTitle } from '../../components/ui';
import { SyncDot } from '../../components/SyncDot';
import { ExerciseThumb } from '../../components/ExerciseThumb';
import { MuscleMini } from '../../components/MuscleReport';
import { RulesSheet } from './RulesSheet';
import { DaySheet } from './DaySheet';

/**
 * Oggi: the next workout (by weekday), the others one tap away, the last workouts and the muscles of
 * the week. There are no weeks or blocks to track: the program is just a list of days.
 */
export function TodayScreen() {
  const settings = useSettings();
  const today = useToday();
  const data = useLiveQuery(loadToday, []);
  const exercises = useLiveQuery(() => loadExerciseMap(), []);
  const recent = useLiveQuery(loadSessionList, []);
  const muscles = useLiveQuery(() => loadWeekMuscles(null, today), [today]);
  const [, navigate] = useLocation();
  const [rulesOpen, setRulesOpen] = useState(false);
  const [dayOpen, setDayOpen] = useState<Day | null>(null);

  const next = useMemo(() => (data ? pickNextSession(data.days, data.sessions, today) : null), [data, today]);
  const doneThisWeek = useMemo(() => (data ? daysDoneThisWeek(data.sessions, today) : new Set<string>()), [data, today]);

  if (!data) return <ScreenSkeleton />;

  const start = async (day: Day) => {
    const id = await startSession(day.key, today);
    navigate(`/sessione/${id}`);
  };

  const dayByKey = new Map(data.days.map((d) => [d.key, d]));
  const lastByDay = new Map<string, Session>();
  for (const s of data.sessions) if (s.finishedAt && !lastByDay.has(s.dayKey)) lastByDay.set(s.dayKey, s);
  const others = data.inProgress.filter((s) => s.id !== next?.session?.id);
  const lastSessions = (recent ?? []).filter((r) => r.session.finishedAt).slice(0, 3);
  const hour = new Date().getHours();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center justify-between gap-3 px-4 pt-safe">
        <div className="flex min-w-0 items-center gap-3 pt-4">
          <IconTile tone="blue" size={52} round>
            <span className="text-[22px] font-extrabold">{settings.name.trim().charAt(0).toUpperCase() || 'S'}</span>
          </IconTile>
          <div className="min-w-0">
            <p className="eyebrow text-muted">{capitalize(formatDateLong(today))}</p>
            <h1 className="truncate text-[28px] leading-tight font-extrabold tracking-tight">
              {greeting(hour)}, <span className="text-grad">{settings.name}</span>
            </h1>
          </div>
        </div>
        <SyncDot className="mt-4 p-2" />
      </header>

      <div className="flex flex-col gap-5 px-4">
        {/* Other workouts left open */}
        {others.map((s) => (
          <ResumeCard key={s.id} session={s} day={dayByKey.get(s.dayKey)} onOpen={() => navigate(`/sessione/${s.id}`)} />
        ))}

        {/* The next workout */}
        {next ? (
          <NextCard
            next={next}
            today={today}
            slots={data.slotsByDay.get(next.day.key) ?? []}
            exercises={exercises}
            onStart={() => void start(next.day)}
            onResume={(s) => navigate(`/sessione/${s.id}`)}
          />
        ) : (
          <Card className="p-5">
            <p className="text-[16px] font-bold">Nessun giorno nel programma</p>
            <p className="mt-1 text-[14px] text-muted">Aggiungi un giorno dalla scheda Programma.</p>
          </Card>
        )}

        {/* Pick another one by hand */}
        {data.days.length > 0 && (
          <section aria-labelledby="pick-day">
            <SectionTitle
              action={
                <span
                  className="flex h-7 min-w-7 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--success)_18%,transparent)] px-2 text-[13px] font-extrabold text-success-ink tnum"
                  aria-label={`${[...doneThisWeek].filter((k) => dayByKey.has(k)).length} sedute fatte questa settimana su ${data.days.length}`}
                >
                  {[...doneThisWeek].filter((k) => dayByKey.has(k)).length}/{data.days.length}
                </span>
              }
            >
              <span id="pick-day">Scegli un’altra seduta</span>
            </SectionTitle>
            <ul className="mt-2 flex flex-col gap-2.5">
              {data.days.map((d) => {
                const done = doneThisWeek.has(d.key);
                const isNext = next?.day.key === d.key;
                const summary = dayPlanSummary(data.slotsByDay.get(d.key) ?? []);
                const last = lastByDay.get(d.key);
                return (
                  <li key={d.id} style={accentStyle(d.type)}>
                    <button
                      type="button"
                      onClick={() => setDayOpen(d)}
                      className={cx(
                        'pressable card-surface flex min-h-[72px] w-full items-center gap-3.5 rounded-[22px] px-3 py-2.5 text-left',
                        isNext && 'border-[color-mix(in_srgb,var(--accent)_55%,var(--border))]',
                      )}
                    >
                      <span className="relative">
                        <IconTile tone={d.type === 'lower' ? 'green' : 'blue'} size={50}>
                          <span className="text-[13px] font-extrabold tracking-wide uppercase">{d.weekday ? WEEKDAYS_SHORT_IT[d.weekday - 1] : '—'}</span>
                        </IconTile>
                        {done && (
                          <span className="absolute -right-1.5 -bottom-1.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[var(--surface)] bg-success text-on-accent" aria-hidden>
                            <Check size={14} strokeWidth={3.4} />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[17px] font-bold">
                          {d.title}
                          {isNext && <span className="ml-2 text-[12px] font-bold tracking-wide text-accent-ink uppercase">prossima</span>}
                        </span>
                        <span className="block truncate text-[13px] text-muted">
                          {plural(summary.exercises, 'esercizio', 'esercizi')} · {summary.sets} serie
                          {last ? ` · ultima ${formatDateShort(last.date)}` : ' · mai fatta'}
                          {done ? ' · fatta questa settimana' : ''}
                        </span>
                      </span>
                      <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* The last workouts */}
        {lastSessions.length > 0 && (
          <section aria-labelledby="last-sessions">
            <SectionTitle>
              <span id="last-sessions">Ultime sedute</span>
            </SectionTitle>
            <ul className="mt-2 flex flex-col gap-2">
              {lastSessions.map(({ session, day, sets }) => (
                <li key={session.id} style={accentStyle(day?.type)}>
                  <button type="button" onClick={() => navigate(`/sessione/${session.id}`)} className="pressable card-surface flex min-h-[56px] w-full items-center gap-3 rounded-[18px] px-3.5 py-2 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold">{day?.title ?? 'Giorno eliminato'}</span>
                      <span className="block truncate text-[13px] text-muted tnum">
                        {capitalize(formatDateLong(session.date))} · {sets} serie
                      </span>
                    </span>
                    <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Muscles of the week */}
        <section aria-labelledby="week-muscles">
          <SectionTitle>
            <span id="week-muscles">Muscoli della settimana</span>
          </SectionTitle>
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.setItem('scheda:history-tab', 'muscles');
              } catch {
                /* ignore */
              }
              navigate('/storico');
            }}
            className="pressable card-surface mt-2 flex w-full items-center gap-2 rounded-[22px] p-3 text-left"
            aria-label="Muscoli della settimana: apri la mappa nello storico"
          >
            {muscles && totalSerie(muscles.credits) > 0 ? (
              <MuscleMini credits={muscles.credits} fullAt={FULL_AT_WEEK} />
            ) : (
              <div className="flex w-full items-center gap-3 px-1 py-2">
                <IconTile tone="amber" size={48}>
                  <Zap size={22} />
                </IconTile>
                <p className="min-w-0 flex-1 text-[14px] text-muted">Dopo il primo allenamento vedi qui quali muscoli hai colpito, sulla mappa.</p>
              </div>
            )}
            <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
          </button>
        </section>

        {/* The rules */}
        <button type="button" onClick={() => setRulesOpen(true)} className="pressable card-surface flex min-h-14 w-full items-center gap-3 rounded-[22px] px-3.5 py-2 text-left">
          <IconTile tone="amber" size={36}>
            <BookOpen size={18} />
          </IconTile>
          <span className="min-w-0 flex-1 text-[14px] leading-snug">
            <span className="font-bold">Regole del programma.</span> <span className="text-muted">RIR, doppia progressione, recuperi.</span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
        </button>
      </div>

      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} />
      <DaySheet
        day={dayOpen}
        onClose={() => setDayOpen(null)}
        slots={dayOpen ? (data.slotsByDay.get(dayOpen.key) ?? []) : []}
        exercises={exercises}
        last={dayOpen ? lastByDay.get(dayOpen.key) : undefined}
        inProgress={dayOpen ? data.inProgress.find((s) => s.dayKey === dayOpen.key) : undefined}
        onStart={(d) => {
          setDayOpen(null);
          void start(d);
        }}
        onOpenSession={(s) => {
          setDayOpen(null);
          navigate(`/sessione/${s.id}`);
        }}
      />
    </div>
  );
}

/** The first few exercises of the day as overlapping round pictures. */
function ThumbStack({ slots, exercises }: { slots: Slot[]; exercises: Map<string, Exercise> | undefined }) {
  const all = slots.filter((s) => s.sets > 0);
  const shown = all.slice(0, 5);
  const more = all.length - shown.length;
  if (!exercises || shown.length === 0) return null;
  return (
    <div className="flex items-center" aria-hidden>
      {shown.map((s) => (
        <ExerciseThumb key={s.id} exercise={exercises.get(s.exerciseKey)} size={44} className="-ml-2.5 rounded-full border-2 border-[var(--surface)] first:ml-0" />
      ))}
      {more > 0 && <span className="-ml-2.5 flex h-11 min-w-11 items-center justify-center rounded-full border-2 border-[var(--surface)] bg-raised px-1 text-[13px] font-bold tnum">+{more}</span>}
    </div>
  );
}

function NextCard({
  next,
  today,
  slots,
  exercises,
  onStart,
  onResume,
}: {
  next: NextSession;
  today: string;
  slots: Slot[];
  exercises: Map<string, Exercise> | undefined;
  onStart: () => void;
  onResume: (s: Session) => void;
}) {
  const { day } = next;
  const summary = dayPlanSummary(slots);
  const resting = next.kind === 'upcoming' && next.date !== today;
  const eyebrow =
    next.kind === 'in-progress'
      ? 'In corso'
      : next.kind === 'today'
        ? `Oggi · ${day.type === 'upper' ? 'parte alta' : 'parte bassa'}`
        : next.date
          ? `Prossima seduta · ${capitalize(formatDateLong(next.date))}`
          : 'Prossima seduta';
  return (
    <section style={accentStyle(day.type)} aria-label={`Prossima seduta: ${day.title}`} className="hero rounded-[28px] p-5">
      <p className="eyebrow text-accent-ink">{eyebrow}</p>
      <h2 className="mt-1 text-[44px] leading-none font-extrabold tracking-tight">{day.title}</h2>
      {resting && (
        <p className="mt-2 flex items-center gap-1.5 text-[14px] text-muted">
          <Moon size={15} aria-hidden /> Oggi riposo: i muscoli crescono mentre recuperi.
        </p>
      )}
      <ul className="mt-4 flex flex-wrap gap-1.5 text-[13.5px] font-semibold tnum">
        <li className="flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--text)_9%,transparent)] px-2.5 py-1.5">
          <Layers size={15} aria-hidden /> {plural(summary.exercises, 'esercizio', 'esercizi')}
        </li>
        <li className="flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--text)_9%,transparent)] px-2.5 py-1.5">
          <Zap size={15} aria-hidden /> {summary.sets} serie
        </li>
        <li className="flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--text)_9%,transparent)] px-2.5 py-1.5">
          <Clock3 size={15} aria-hidden /> ~{day.estimatedMinutes} min
        </li>
      </ul>
      <div className="mt-4">
        <ThumbStack slots={slots} exercises={exercises} />
      </div>
      <div className="mt-5">
        {next.kind === 'in-progress' && next.session ? (
          <Button variant="primary" size="lg" block className="sheen min-h-[60px] text-[19px]" icon={<RotateCcw size={22} aria-hidden />} onClick={() => onResume(next.session!)}>
            Riprendi
          </Button>
        ) : (
          <Button variant="primary" size="lg" block className="sheen min-h-[60px] text-[19px]" icon={<Play size={22} fill="currentColor" aria-hidden />} onClick={onStart}>
            Inizia {day.title}
          </Button>
        )}
      </div>
    </section>
  );
}

function ResumeCard({ session, day, onOpen }: { session: Session; day: Day | undefined; onOpen: () => void }) {
  const timer = useSyncExternalStore(restTimer.subscribe, restTimer.get, restTimer.get);
  const now = useNow(1000, !!timer && timer.sessionId === session.id);
  const resting = timer && timer.sessionId === session.id ? Math.ceil(restTimer.remainingMs(now) / 1000) : 0;
  const minutes = session.startedAt ? Math.max(0, Math.round((now - Date.parse(session.startedAt)) / 60000)) : 0;
  return (
    <Card className="hero flex items-center gap-3 rounded-[24px] p-3.5" style={accentStyle(day?.type)}>
      <IconTile tone={day?.type === 'lower' ? 'green' : 'blue'} size={52}>
        <Timer size={24} />
      </IconTile>
      <div className="min-w-0 flex-1">
        <p className="eyebrow text-accent-ink">In corso</p>
        <p className="truncate text-[18px] font-extrabold">{day?.title ?? 'Allenamento'}</p>
        <p className="text-[13px] text-muted tnum">
          {capitalize(weekdayName(day?.weekday ?? null))}
          {' · '}
          {resting > 0 ? `Recupero ${formatSeconds(resting)}` : `Iniziato ${minutes} min fa`}
        </p>
      </div>
      <Button variant="primary" onClick={onOpen} icon={<RotateCcw size={18} aria-hidden />}>
        Riprendi
      </Button>
    </Card>
  );
}
