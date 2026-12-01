import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeftRight, Check, ChevronDown, Flame, History, Info, MoreHorizontal, Plus, Repeat2, RotateCcw, SkipForward, Target, Timer, Trash2, TrendingUp, Undo2 } from 'lucide-react';
import { formatDateShort, formatKg, formatRest, formatSet, roundToStep } from '../../lib/format';
import { muscleGroup, muscleLabel } from '../../lib/muscles';
import { displayReps, rirText, toSessionPerf, topSet, type Performance } from '../../lib/program';
import { allWorkingDone, appendIndex, buildRows, warmupIndex, type SetRowModel } from '../../lib/sessionRows';
import { addRow, deleteRow, fillRows, saveRow, setDone, setSkipped, setWarmup, type RowTarget, type RowValues } from '../../lib/sessionOps';
import { copyLast, suggestNext, targetFor } from '../../lib/suggestion';
import { restTimer } from '../../lib/timer';
import { undoStore } from '../../lib/repo';
import type { Exercise, Session, SetLog, Slot } from '../../lib/types';
import { ActionSheet, type SheetAction } from '../../components/Sheet';
import { Button, Card, Chip, cx, IconButton, IconTile } from '../../components/ui';
import { toast } from '../../components/Toast';
import { SetRow } from './SetRow';

export interface ExerciseCardProps {
  session: Session;
  /** null = sets logged in this session for an exercise that is not in the day's program. */
  slot: Slot | null;
  exercise: Exercise | undefined;
  exerciseKey: string;
  logs: SetLog[];
  /** The past sessions of this exercise (any day of the program), newest first: the first one is "l'ultima volta". */
  history: Performance[];
  /** Working sets of the exercise: fixed, the same every session. */
  planned: number;
  /** Rest started when a set is checked (0 = none). */
  restSeconds: number;
  skipped: boolean;
  /** Display name of the slot when the exercise is replaced for today. */
  substitutedFrom: string | null;
  prs: Set<string>;
  loadStep: number;
  /** The next exercise to do: highlighted. */
  isCurrent: boolean;
  media?: ReactNode;
  onChecked?: (slotId: string) => void;
  onDetails: () => void;
  onSubstitute: () => void;
  onClearSubstitution: () => void;
}

export const ExerciseCard = memo(function ExerciseCard(p: ExerciseCardProps) {
  const { session, slot, exercise, exerciseKey, logs, history, planned, restSeconds, skipped, substitutedFrom, prs, loadStep, isCurrent } = p;
  const [menuOpen, setMenuOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<SetRowModel | null>(null);

  const repsMin = slot?.repsMin ?? 8;
  const repsMax = slot?.repsMax ?? 12;
  const last = history[0] ?? null;
  // The double progression: what to aim for today, from the sessions before this one.
  const suggestion = useMemo(
    () => suggestNext({ history: history.map(toSessionPerf), range: { min: repsMin, max: repsMax }, loadStepKg: loadStep }),
    [history, repsMin, repsMax, loadStep],
  );
  const rows = useMemo(() => buildRows(logs, skipped ? 0 : planned, suggestion.targets, repsMin), [logs, skipped, planned, suggestion.targets, repsMin]);
  const name = substitutedFrom ? (exercise?.name ?? exerciseKey) : (slot?.name ?? exercise?.name ?? exerciseKey);
  const complete = allWorkingDone(rows);
  const slotId = slot?.id ?? null;

  // A finished exercise folds up to one line (after a moment, so the last tick is seen); tap to open it again.
  const [open, setOpen] = useState(false);
  const [settled, setSettled] = useState(complete);
  useEffect(() => {
    if (!complete) {
      setSettled(false);
      setOpen(false);
      return;
    }
    const t = window.setTimeout(() => setSettled(true), 700);
    return () => window.clearTimeout(t);
  }, [complete]);
  const collapsed = settled && !open;

  const target = useCallback(
    (row: Pick<SetRowModel, 'setIndex' | 'log' | 'isWarmup'>): RowTarget => ({
      sessionId: session.id,
      slotId,
      exerciseKey,
      setIndex: row.setIndex,
      logId: row.log?.id ?? null,
      isWarmup: row.isWarmup,
    }),
    [session.id, slotId, exerciseKey],
  );

  const onSave = useCallback((row: SetRowModel, v: RowValues) => void saveRow(target(row), v), [target]);

  const onToggle = useCallback(
    (row: SetRowModel, v: RowValues) => {
      const done = !row.done;
      let started = false;
      if (done && restSeconds > 0 && !session.finishedAt) {
        restTimer.start(restSeconds, session.id, name);
        started = true;
      }
      void setDone(target(row), v, done, () => {
        if (started) restTimer.stop();
      }).then(() => {
        if (done && slotId) p.onChecked?.(slotId);
      });
    },
    [restSeconds, session.id, session.finishedAt, name, target, slotId, p],
  );

  const unchecked = rows.filter((r) => !r.done && !r.isWarmup);
  const doneRows = rows.filter((r) => r.done && !r.isWarmup);
  const best = topSet(doneRows.map((r) => ({ weightKg: r.weightKg, reps: r.reps })));

  /** The sets that are not checked yet take the target of the suggestion. */
  const applyTargets = () => {
    if (!suggestion.targets) return;
    void fillRows(
      unchecked.map((r) => ({ target: target(r), values: targetFor(suggestion.targets, (r.workingNumber ?? 1) - 1) ?? { weightKg: null, reps: repsMin } })),
      'Suggerimento applicato',
    );
  };

  /** "Come l'ultima volta": set n takes what set n was last time (the extra sets copy the last one). */
  const applyLast = () => {
    const sets = copyLast(last ? toSessionPerf(last) : null);
    if (!sets) return;
    void fillRows(
      unchecked.map((r) => ({ target: target(r), values: targetFor(sets, (r.workingNumber ?? 1) - 1)! })),
      'Come l’ultima volta',
    );
    toast.show('Come l’ultima volta', { actionLabel: 'Annulla', onAction: undoLast });
  };

  const addSet = () => {
    const prev = rows.filter((r) => !r.isWarmup).at(-1);
    void addRow(
      { sessionId: session.id, slotId, exerciseKey, setIndex: appendIndex(rows), logId: null },
      { weightKg: prev?.weightKg ?? null, reps: prev?.reps ?? repsMin },
    );
  };

  const addWarmup = () => {
    const first = rows.find((r) => !r.isWarmup);
    const w = first?.weightKg ? roundToStep(first.weightKg * 0.5, loadStep) : null;
    void addRow(
      { sessionId: session.id, slotId, exerciseKey, setIndex: warmupIndex(rows), logId: null, isWarmup: true },
      { weightKg: w, reps: 10 },
      'Riscaldamento aggiunto',
    );
  };

  const skip = (value: boolean) => {
    if (!slotId) return;
    void setSkipped(session.id, slotId, value);
    if (value) toast.show(`${name}: saltato`, { actionLabel: 'Annulla', onAction: undoLast });
  };

  if (skipped && slot) {
    return (
      <Card className="flex items-center gap-3 p-3">
        <NumberTile label={slot.label} state="skipped" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-muted line-through">{name}</p>
          <p className="text-[13px] text-muted">Saltato oggi</p>
        </div>
        <Button variant="secondary" size="sm" icon={<RotateCcw size={16} aria-hidden />} onClick={() => skip(false)}>
          Ripristina
        </Button>
      </Card>
    );
  }

  const menu: SheetAction[] = [
    { label: 'Aggiungi riscaldamento', icon: <Flame size={20} />, onSelect: addWarmup, description: 'Non conta nelle serie e nei totali' },
    ...(slot
      ? [
          substitutedFrom
            ? { label: 'Annulla sostituzione', icon: <Undo2 size={20} />, onSelect: p.onClearSubstitution, description: `Torna a ${slot.name}` }
            : { label: 'Sostituisci per oggi', icon: <ArrowLeftRight size={20} />, onSelect: p.onSubstitute, description: 'Il programma resta com’è' },
          { label: 'Salta', icon: <SkipForward size={20} />, onSelect: () => skip(true), description: 'Salta questo esercizio oggi' },
        ]
      : []),
    { label: 'Dettagli esercizio', icon: <Info size={20} />, onSelect: p.onDetails },
  ];

  const rowActions: SheetAction[] = rowMenu
    ? [
        {
          label: rowMenu.isWarmup ? 'Segna come serie di lavoro' : 'Segna come riscaldamento',
          icon: <Flame size={20} />,
          description: 'I riscaldamenti non contano nei totali',
          onSelect: () => void setWarmup(target(rowMenu), { weightKg: rowMenu.weightKg, reps: rowMenu.reps }, !rowMenu.isWarmup),
        },
        {
          label: 'Elimina serie',
          icon: <Trash2 size={20} />,
          tone: 'danger',
          disabled: !rowMenu.log,
          description: rowMenu.log ? undefined : 'Una serie prevista non fatta non viene salvata',
          onSelect: () => {
            if (!rowMenu.log) return;
            void deleteRow(rowMenu.log.id);
            toast.show('Serie eliminata', { actionLabel: 'Annulla', onAction: undoLast });
          },
        },
      ]
    : [];

  const toggleLabel = `${collapsed ? 'Mostra' : 'Nascondi'} le serie: ${name}`;

  return (
    <Card
      as="article"
      aria-label={name}
      aria-current={isCurrent ? 'step' : undefined}
      className={cx(
        'scroll-mt-32 overflow-hidden transition-all duration-300',
        isCurrent && !complete && 'border-[color-mix(in_srgb,var(--accent)_70%,var(--border))] shadow-[0_0_0_1px_color-mix(in_srgb,var(--accent)_45%,transparent),0_18px_40px_-20px_var(--accent)]',
        complete && 'border-[color-mix(in_srgb,var(--success)_40%,var(--border))]',
      )}
    >
      <div className="flex items-start gap-3 p-3">
        <NumberTile label={slot?.label ?? '+'} state={complete ? 'done' : slot ? (isCurrent ? 'current' : 'todo') : 'extra'} />
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="text-[17px] leading-snug font-bold">
            {complete ? (
              <button type="button" aria-expanded={!collapsed} onClick={() => setOpen((o) => !o)} className="pressable w-full text-left" aria-label={toggleLabel}>
                {name}
              </button>
            ) : (
              name
            )}
          </h2>
          {collapsed && best ? (
            <p className="mt-0.5 text-[13px] font-semibold text-success-ink tnum">
              {doneRows.length} serie · {best.weightKg === null ? `${best.reps ?? '—'} rip.` : formatSet(best.weightKg, best.reps)}
            </p>
          ) : (
            <>
              {substitutedFrom && <p className="mt-0.5 text-[13px] text-muted">Sostituisce per oggi: {substitutedFrom}</p>}
              {!slot && <p className="mt-0.5 text-[13px] text-muted">Fuori programma</p>}
              {isCurrent && !complete && !substitutedFrom && slot && <p className="eyebrow mt-0.5 text-accent-ink">Ora tocca a te</p>}
            </>
          )}
        </div>
        {collapsed ? (
          <IconButton label={toggleLabel} size={48} className="-mr-1 shrink-0 text-muted" onClick={() => setOpen(true)}>
            <ChevronDown size={22} aria-hidden />
          </IconButton>
        ) : (
          <>
            <IconButton label={`Dettagli: ${name}`} size={48} className="-mr-1 shrink-0 text-muted" onClick={p.onDetails}>
              <Info size={21} aria-hidden />
            </IconButton>
            <IconButton label={`Altre azioni: ${name}`} size={48} className="-mr-2 shrink-0 text-muted" onClick={() => setMenuOpen(true)}>
              <MoreHorizontal size={22} aria-hidden />
            </IconButton>
          </>
        )}
      </div>

      <div className="grid transition-[grid-template-rows] duration-300 ease-out" style={{ gridTemplateRows: collapsed ? '0fr' : '1fr' }} inert={collapsed}>
        <div className="min-h-0 overflow-hidden">
          {p.media && <div className="px-3">{p.media}</div>}

          {slot && (
            <div className="mt-3 flex flex-wrap gap-1.5 px-3">
              <Chip icon={<Repeat2 size={14} aria-hidden />}>
                {planned} × {slot.reps}
              </Chip>
              <Chip icon={<Target size={14} aria-hidden />}>
                <span title={rirText(slot.rir)}>RIR {slot.rir}</span>
                <span className="sr-only"> ({rirText(slot.rir)})</span>
              </Chip>
              {slot.restSeconds > 0 && <Chip icon={<Timer size={14} aria-hidden />}>Recupero {formatRest(slot.restSeconds)}</Chip>}
              {slot.singleArm && <Chip tone="warning">un braccio alla volta</Chip>}
            </div>
          )}

          {exercise && (exercise.primary.length > 0 || exercise.secondary.length > 0) && (
            <ul className="mt-2 flex flex-wrap gap-1.5 px-3" aria-label="Muscoli">
              {exercise.primary.map((m) => (
                <li key={m}>
                  <Chip tone={muscleGroup(m)}>{muscleLabel(m)}</Chip>
                </li>
              ))}
              {exercise.secondary.map((m) => (
                <li key={m}>
                  <Chip tone="muted">{muscleLabel(m)}</Chip>
                </li>
              ))}
            </ul>
          )}

          <div role="group" className="mt-3 flex flex-col gap-2 px-3" aria-label={`Ultima volta e suggerimento: ${name}`}>
            {last ? (
              <div data-testid="last-time" className="rounded-[20px] bg-raised p-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <p className="flex items-center gap-2 text-[13px] font-bold tracking-wide text-muted uppercase">
                    <History size={16} aria-hidden /> Ultima volta
                  </p>
                  {!complete && (
                    <Button variant="secondary" size="md" className="px-3.5 text-[14px]" onClick={applyLast} data-testid="copy-last">
                      Come l’ultima volta
                    </Button>
                  )}
                </div>
                <ul className="mt-2 flex flex-wrap items-center gap-1.5" aria-label={`Serie dell’ultima volta, ${formatDateShort(last.session.date)}`}>
                  {last.sets.map((l, i) => (
                    <li key={l.id} className="rounded-xl bg-[color-mix(in_srgb,var(--text)_8%,transparent)] px-2.5 py-1 text-[15px] font-extrabold tnum">
                      <span className="sr-only">Serie {i + 1}: </span>
                      {l.weightKg === null ? '—' : formatKg(l.weightKg)}
                      <span className="font-normal text-muted"> × </span>
                      {displayReps(l)}
                    </li>
                  ))}
                  <li className="ml-1 text-[13px] font-semibold text-muted tnum">{formatDateShort(last.session.date)}</li>
                </ul>
              </div>
            ) : (
              <p data-testid="last-time" className="flex min-h-10 items-center gap-2.5 px-1 text-[14px] text-muted">
                <History size={18} aria-hidden /> Nessuno storico: prima volta.
              </p>
            )}

            {suggestion.kind === 'first' ? (
              <p data-testid="suggestion" className="px-1 text-[14px] text-muted">
                {suggestion.headline}
              </p>
            ) : (
              <button
                type="button"
                data-testid="suggestion"
                data-kind={suggestion.kind}
                onClick={applyTargets}
                disabled={complete}
                className="pressable grad-accent-soft flex min-h-14 w-full items-center gap-3 rounded-[18px] px-3 py-2 text-left disabled:opacity-70"
                aria-label={`Suggerimento: ${suggestion.headline}${suggestion.detail ? `, ${suggestion.detail}` : ''}. Tocca per applicarlo alle serie non fatte`}
              >
                <TrendingUp size={20} className="shrink-0 text-accent-ink" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] leading-snug font-bold text-accent-ink">{suggestion.headline}</span>
                  {suggestion.detail && <span className="block text-[14px] leading-snug font-semibold text-ink tnum">{suggestion.detail}</span>}
                </span>
              </button>
            )}

            {suggestion.stallWarning && (
              <p
                data-testid="stall-warning"
                role="note"
                className="flex items-start gap-2.5 rounded-[18px] bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] px-3 py-2.5 text-[14px] leading-snug font-semibold text-warning-ink"
              >
                <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
                {suggestion.stallWarning}
              </p>
            )}
          </div>

          <div className="mt-3 px-1.5 pb-1">
            <div className="flex flex-col gap-1.5">
              {rows.map((r) => (
                <SetRow key={r.key} row={r} step={loadStep} isPr={!!r.log && prs.has(r.log.id)} onSave={onSave} onToggle={onToggle} onMenu={setRowMenu} exerciseName={name} />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 px-3 pt-1 pb-3">
            <Button variant="ghost" size="md" icon={<Plus size={18} aria-hidden />} onClick={addSet} className="text-accent-ink">
              Aggiungi serie
            </Button>
          </div>
        </div>
      </div>

      <ActionSheet open={menuOpen} onClose={() => setMenuOpen(false)} title={name} actions={menu} />
      <ActionSheet
        open={!!rowMenu}
        onClose={() => setRowMenu(null)}
        title={rowMenu ? (rowMenu.isWarmup ? 'Riscaldamento' : `Serie ${rowMenu.workingNumber}`) : ''}
        actions={rowActions}
      />
    </Card>
  );
});

function NumberTile({ label, state }: { label: string; state: 'done' | 'current' | 'todo' | 'extra' | 'skipped' }) {
  if (state === 'done') {
    return (
      <IconTile tone="green" size={40}>
        <Check size={22} strokeWidth={3.4} />
        <span className="sr-only">Esercizio completato</span>
      </IconTile>
    );
  }
  if (state === 'current') {
    return (
      <span className="grad-accent glow-accent flex h-10 min-w-10 shrink-0 items-center justify-center rounded-[14px] px-1 text-[17px] font-extrabold text-on-accent tnum" aria-hidden>
        {label}
      </span>
    );
  }
  return (
    <span
      className={cx(
        'flex h-10 min-w-10 shrink-0 items-center justify-center rounded-[14px] px-1 text-[17px] font-extrabold tnum',
        state === 'todo' ? 'bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] text-accent-ink' : 'bg-raised text-muted',
      )}
      aria-hidden
    >
      {label}
    </span>
  );
}

function undoLast() {
  void undoStore.undoLast();
}
