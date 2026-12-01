import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useLocation } from 'wouter';
import { Dumbbell } from 'lucide-react';
import { useToday } from '../../lib/hooks';
import { loadWeekMuscles } from '../../lib/muscleQueries';
import { FULL_AT_SESSION, FULL_AT_WEEK } from '../../lib/muscleStats';
import { addDays, isoWeekday, mondayOf } from '../../lib/program';
import { capitalize, formatDateLong, formatDateShort, WEEKDAYS_SHORT_IT } from '../../lib/format';
import { accentStyle, Button, Card, cx, EmptyState, Skeleton } from '../../components/ui';
import { MuscleReport } from '../../components/MuscleReport';

/**
 * Which muscles each calendar week (Monday to Sunday) hit, on the body map: pick a week and, if you
 * like, one workout of it. There is no block: the weeks are the ones on the calendar.
 */
export function MusclesTab() {
  const today = useToday();
  const [, navigate] = useLocation();
  const thisWeek = mondayOf(today);
  const [from, setFrom] = useState<string | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const data = useLiveQuery(() => loadWeekMuscles(from, today), [from, today]);

  if (!data) {
    return (
      <div className="flex flex-col gap-3 px-4">
        <Skeleton className="h-14" />
        <Skeleton className="h-72" />
      </div>
    );
  }

  const isCurrent = data.from === thisWeek;
  const picked = only ? data.sessions.find((s) => s.session.id === only) : undefined;
  const credits = picked ? picked.credits : data.credits;
  const sets = picked ? picked.sets : data.sets;
  const range = `${formatDateShort(data.from)} – ${formatDateShort(data.to)}`;

  return (
    <div className="flex flex-col gap-4 px-4">
      <div className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="Settimana">
        {data.weeks.map((monday) => {
          const on = monday === data.from;
          const now = monday === thisWeek;
          return (
            <button
              key={monday}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`Settimana dal ${formatDateLong(monday)} al ${formatDateLong(addDays(monday, 6))}${now ? ', questa settimana' : ''}`}
              onClick={() => {
                setFrom(now ? null : monday);
                setOnly(null);
              }}
              className={cx(
                'pressable flex min-h-14 shrink-0 flex-col items-center justify-center rounded-2xl border px-4 text-[15px] font-extrabold whitespace-nowrap tnum',
                on ? 'border-transparent bg-[linear-gradient(135deg,var(--pink),var(--pink-2))] text-on-accent shadow-[0_10px_22px_-10px_var(--pink)]' : now ? 'card-surface border-[color-mix(in_srgb,var(--pink)_60%,var(--border))]' : 'card-surface',
              )}
            >
              {now ? 'Questa' : formatDateShort(monday)}
              <span className={cx('text-[11px] font-semibold', on ? 'text-on-accent' : 'text-muted')}>{now ? formatDateShort(monday) : 'settimana'}</span>
            </button>
          );
        })}
      </div>

      <div>
        <h2 className="text-[22px] font-extrabold tnum">{isCurrent ? 'Questa settimana' : `Settimana dal ${formatDateShort(data.from)}`}</h2>
        <p className="text-[14px] text-muted tnum">
          {range} · {data.sessions.length === 1 ? '1 allenamento' : `${data.sessions.length} allenamenti`} · {data.sets} serie
        </p>
      </div>

      {data.sessions.length === 0 ? (
        <EmptyState
          tone="pink"
          icon={<Dumbbell size={26} />}
          title="Nessun allenamento in questa settimana"
          text="Quando ti alleni, qui vedi i muscoli colpiti sulla mappa."
          action={
            isCurrent ? (
              <Button variant="primary" onClick={() => navigate('/')}>
                Vai a Oggi
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {data.sessions.length > 1 && (
            <div className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="Quale allenamento">
              <FilterPill on={!only} onClick={() => setOnly(null)}>
                Tutta la settimana
              </FilterPill>
              {data.sessions.map(({ session, day }) => (
                <span key={session.id} style={accentStyle(day?.type)} className="contents">
                  <FilterPill on={only === session.id} onClick={() => setOnly(session.id)}>
                    {capitalize(WEEKDAYS_SHORT_IT[isoWeekday(session.date) - 1])} · {day?.title ?? 'Allenamento'}
                  </FilterPill>
                </span>
              ))}
            </div>
          )}
          <Card className="p-4">
            <MuscleReport
              key={`${data.from}:${only ?? 'all'}`}
              credits={credits}
              prev={picked ? undefined : data.prev}
              fullAt={picked ? FULL_AT_SESSION : FULL_AT_WEEK}
              emptyText="Nessuna serie."
            />
            {!picked && data.prev && <p className="mt-3 text-[12px] text-muted">Le frecce confrontano con la settimana dal {formatDateShort(addDays(data.from, -7))}.</p>}
            <p className="mt-1 text-[12px] text-muted tnum">{sets} serie in totale.</p>
          </Card>
        </>
      )}
    </div>
  );
}

function FilterPill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cx('pressable min-h-12 shrink-0 rounded-full border px-4 text-[14px] font-bold whitespace-nowrap', on ? 'grad-accent border-transparent text-on-accent' : 'card-surface text-muted')}
    >
      {children}
    </button>
  );
}
