import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useLocation } from 'wouter';
import { ArrowUp, ChevronRight, History, Plus } from 'lucide-react';
import { useToday } from '../../lib/hooks';
import { loadHistoryGrid, loadSessionList, type GridDay, type GridRow } from '../../lib/historyQueries';
import { compareSets, displayReps, mondayOf } from '../../lib/program';
import { createPastSession } from '../../lib/sessionOps';
import { capitalize, formatDateLong, formatDateShort, formatKg, formatVolume } from '../../lib/format';
import type { Day, Session } from '../../lib/types';
import { accentStyle, Button, Card, cx, EmptyState, IconTile, inputClass, ScreenHeader, Segmented, Skeleton } from '../../components/ui';
import { Sheet } from '../../components/Sheet';
import { SyncDot } from '../../components/SyncDot';
import { CellEditorSheet, type CellTarget } from './CellEditorSheet';
import { ExerciseList } from './ExerciseList';
import { MusclesTab } from './MusclesTab';

type Tab = 'grid' | 'exercises' | 'muscles' | 'sessions';
const TABS: Tab[] = ['grid', 'exercises', 'muscles', 'sessions'];
const TAB_KEY = 'scheda:history-tab';

export default function HistoryScreen() {
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY) as Tab | null;
      return saved && TABS.includes(saved) ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      /* ignore */
    }
  }, [tab]);

  return (
    <div>
      <ScreenHeader
        title="Storico"
        subtitle="I tuoi progressi"
        icon={
          <IconTile tone="pink" size={48} round>
            <History size={24} />
          </IconTile>
        }
        right={<SyncDot className="p-2" />}
      />
      <div className="px-4">
        <Segmented
          label="Vista dello storico"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'grid', label: 'Griglia' },
            { value: 'exercises', label: 'Esercizi' },
            { value: 'muscles', label: 'Muscoli' },
            { value: 'sessions', label: 'Sessioni' },
          ]}
        />
      </div>
      <div className="mt-4">
        {tab === 'grid' && <GridView />}
        {tab === 'exercises' && <ExerciseList />}
        {tab === 'muscles' && <MusclesTab />}
        {tab === 'sessions' && <SessionsView />}
      </div>
    </div>
  );
}

function GridView() {
  const today = useToday();
  const grid = useLiveQuery(loadHistoryGrid, []);
  const [, navigate] = useLocation();
  const [cell, setCell] = useState<CellTarget | null>(null);
  const [addFor, setAddFor] = useState<Day | null>(null);

  if (!grid) {
    return (
      <div className="flex flex-col gap-4 px-4">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (grid.days.length === 0) return <div className="px-4"><EmptyState title="Nessun giorno nel programma" text="Aggiungi un giorno in Programma." /></div>;

  const thisWeek = mondayOf(today);

  return (
    <div className="flex flex-col gap-5">
      {grid.days.map((d) => (
        <DayTable key={d.day.id} data={d} thisWeek={thisWeek} onCell={(row, session) => setCell({ day: d.day, row, session })} onAdd={() => setAddFor(d.day)} />
      ))}
      <p className="px-6 text-center text-[13px] text-muted">Una colonna per ogni seduta, la più recente a destra. Ogni casella mostra la serie migliore. La freccia verde indica un miglioramento. Toccala per correggere le serie.</p>
      <CellEditorSheet target={cell} onClose={() => setCell(null)} />
      <PastSessionSheet
        day={addFor}
        today={today}
        onClose={() => setAddFor(null)}
        onCreated={(id) => {
          setAddFor(null);
          navigate(`/sessione/${id}`);
        }}
      />
    </div>
  );
}

/** The newest session is the last column: start scrolled to it. */
function scrollToNewest(el: HTMLDivElement | null): void {
  if (el) el.scrollLeft = el.scrollWidth;
}

function DayTable({ data, thisWeek, onCell, onAdd }: { data: GridDay; thisWeek: string; onCell: (row: GridRow, session: Session) => void; onAdd: () => void }) {
  const { day, rows, sessions, total } = data;
  return (
    <section style={accentStyle(day.type)} aria-labelledby={`grid-${day.id}`}>
      <h2 id={`grid-${day.id}`} className="mb-2.5 flex items-center gap-3 px-4 text-[20px] font-extrabold">
        <IconTile tone={day.type === 'lower' ? 'green' : 'blue'} size={34}>
          <span className="text-[14px] font-extrabold">{day.title.trim().charAt(0).toUpperCase()}</span>
        </IconTile>
        {day.title}
        <span className="text-[13px] font-medium text-muted">{total === 0 ? 'nessuna seduta' : total === 1 ? '1 seduta' : `${total} sedute`}</span>
      </h2>
      <div className="card-surface mx-4 overflow-hidden rounded-[22px]">
        {sessions.length === 0 ? (
          <p className="px-4 py-6 text-center text-[14px] text-muted">Quando fai {day.title}, i numeri compaiono qui, una colonna per seduta.</p>
        ) : (
          <div className="overflow-x-auto overscroll-x-contain" ref={scrollToNewest}>
            <table className="w-max min-w-full border-separate border-spacing-0 text-[14px]">
              <caption className="sr-only">{day.title}: serie migliore per esercizio e seduta</caption>
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 z-10 w-[132px] min-w-[132px] border-b border-line bg-surface px-3 py-2.5 text-left text-[12px] font-bold text-muted uppercase">
                    Esercizio
                  </th>
                  {sessions.map((s) => (
                    <th
                      key={s.id}
                      scope="col"
                      className={cx(
                        'w-[66px] min-w-[66px] border-b border-l border-line px-1 py-2.5 text-center text-[12px] font-bold tnum',
                        s.date >= thisWeek ? 'bg-[color-mix(in_srgb,var(--accent)_20%,var(--surface))] text-accent-ink' : 'text-muted',
                      )}
                    >
                      <span className="sr-only">{formatDateLong(s.date)}</span>
                      <span aria-hidden>{formatDateShort(s.date)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.exerciseKey}:${row.slotId ?? 'x'}`}>
                    <th scope="row" className="sticky left-0 z-10 border-b border-line bg-surface px-3 py-1.5 text-left font-normal">
                      <span className="flex items-start gap-1.5">
                        <span className={cx('mt-px min-w-6 text-[12px] font-extrabold tnum', row.extra ? 'text-muted' : 'text-accent-ink')}>{row.label || '·'}</span>
                        <span className={cx('line-clamp-2 text-[13px] leading-tight font-medium', row.extra && 'text-muted italic')}>{shortName(row.name)}</span>
                      </span>
                    </th>
                    {row.cells.map((c, i) => {
                      // Better than the last time with a number (more weight, or more reps at the same weight)?
                      const before = row.cells.slice(0, i).reverse().find((x) => x.top);
                      const up = !!c.top && !!before?.top && compareSets(c.top, before.top) > 0;
                      return (
                        <td
                          key={c.session.id}
                          className={cx(
                            'border-b border-l border-line p-0',
                            up ? 'bg-[color-mix(in_srgb,var(--success)_14%,transparent)]' : c.session.date >= thisWeek && 'bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onCell(row, c.session)}
                            className="pressable flex h-[56px] w-full flex-col items-center justify-center px-0.5 text-center"
                            aria-label={`${row.name}, ${formatDateLong(c.session.date)}: ${c.top ? `${formatKg(c.top.weightKg)} kg per ${displayReps(c.top)}${up ? ', migliorato' : ''}` : c.skipped ? 'saltato' : 'vuoto'}. Modifica`}
                          >
                            {c.top ? (
                              <>
                                <span className="flex items-center gap-0.5 text-[14px] leading-tight font-extrabold tnum">
                                  {up && <ArrowUp size={11} strokeWidth={3.2} className="text-success-ink" aria-hidden />}
                                  <span>
                                    {c.top.weightKg === null ? '—' : formatKg(c.top.weightKg)}
                                    <span className="font-normal text-muted">×</span>
                                    {displayReps(c.top)}
                                  </span>
                                </span>
                                {(c.pr || c.count > 1) && (
                                  <span className="mt-0.5 text-[10px] leading-none font-extrabold tnum">
                                    {c.pr && <span className="rounded bg-[linear-gradient(135deg,var(--warm),var(--warm-2))] px-0.5 text-[#1b1305]">PR</span>}
                                    {c.count > 1 && <span className="ml-0.5 text-muted">{c.count}s</span>}
                                  </span>
                                )}
                              </>
                            ) : c.skipped ? (
                              <span className="text-[12px] text-muted italic">saltato</span>
                            ) : (
                              <span className="text-muted/60" aria-hidden>
                                ·
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-t border-line px-2 py-1">
          {total > sessions.length ? <span className="px-2 text-[12px] text-muted">Ultime {sessions.length} di {total}</span> : <span />}
          <Button variant="ghost" size="md" icon={<Plus size={18} aria-hidden />} onClick={onAdd} className="text-accent-ink">
            Aggiungi una seduta passata
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Pick the date of a workout I forgot to write down: it opens, ready to fill in. */
function PastSessionSheet({ day, today, onClose, onCreated }: { day: Day | null; today: string; onClose: () => void; onCreated: (sessionId: string) => void }) {
  const [date, setDate] = useState(today);
  useEffect(() => {
    if (day) setDate(today);
  }, [day, today]);
  if (!day) return null;
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today;
  return (
    <Sheet
      open={!!day}
      onClose={onClose}
      title={`Aggiungi una seduta di ${day.title}`}
      footer={
        <Button variant="primary" size="lg" block disabled={!valid} onClick={() => void createPastSession(day.key, date).then(onCreated)}>
          Crea e inserisci le serie
        </Button>
      }
    >
      <label className="block">
        <span className="mb-1.5 block px-1 text-[13px] font-semibold text-muted">Quando l’hai fatta?</span>
        <input type="date" className={inputClass} value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </label>
      <p className="mt-3 px-1 text-[13px] text-muted">Se in quella data c’è già una seduta di {day.title}, si apre quella: niente doppioni.</p>
    </Sheet>
  );
}

/** "Bench press (barbell, flat)" -> "Bench press" for the narrow first column. */
function shortName(name: string): string {
  return name.replace(/\s*\(.*\)\s*$/, '').replace(/,.*$/, '');
}

function SessionsView() {
  const list = useLiveQuery(loadSessionList, []);
  const [, navigate] = useLocation();
  if (!list) return <div className="flex flex-col gap-2 px-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>;
  if (list.length === 0) return <div className="px-4"><EmptyState title="Nessuna sessione" text="Le sessioni che fai compaiono qui." /></div>;
  return (
    <ul className="flex flex-col gap-2 px-4">
      {list.map(({ session, day, sets, volume }) => (
        <li key={session.id} style={accentStyle(day?.type)}>
          <Card className="overflow-hidden">
            <button type="button" onClick={() => navigate(`/sessione/${session.id}`)} className="pressable flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-left">
              <span className="tile flex w-12 shrink-0 flex-col items-center rounded-[14px] py-1.5" style={{ '--t1': 'var(--accent)', '--t2': 'var(--accent-2)' } as React.CSSProperties} aria-hidden>
                <span className="text-[18px] leading-tight font-extrabold tnum">{session.date.slice(8)}</span>
                <span className="text-[11px] font-bold uppercase">{formatDateShort(session.date).split(' ')[1]}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-bold">
                  {day?.title ?? 'Giorno eliminato'}
                  {!session.finishedAt && <span className="ml-2 text-[12px] font-bold text-warning-ink uppercase">in corso</span>}
                </span>
                <span className="block truncate text-[13px] text-muted tnum">
                  {capitalize(formatDateLong(session.date))} · {sets} serie{volume > 0 ? ` · ${formatVolume(volume)} kg` : ''}
                </span>
              </span>
              <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
            </button>
          </Card>
        </li>
      ))}
    </ul>
  );
}
