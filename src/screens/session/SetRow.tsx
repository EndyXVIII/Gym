import { memo, useEffect, useRef, useState } from 'react';
import { Check, Flame, Minus, Plus } from 'lucide-react';
import { formatKg, parseReps, parseWeight, roundHalf, sanitizeRepsTyping, sanitizeWeightTyping } from '../../lib/format';
import type { SetRowModel } from '../../lib/sessionRows';
import type { RowValues } from '../../lib/sessionOps';
import { cx } from '../../components/ui';

/** Inputs are 24-26 px (never under 16 px, so iPhone does not zoom) and every key is at least 48 px. */
const FIELD =
  'h-12 w-full min-w-0 rounded-[16px] border border-transparent bg-[color-mix(in_srgb,var(--bg)_60%,var(--raised))] text-center font-extrabold tnum outline-none placeholder:text-[16px] placeholder:font-normal placeholder:text-muted focus:border-[var(--focus)]';
const KEY = 'pressable flex h-12 w-12 items-center justify-center rounded-[16px] bg-raised text-ink disabled:opacity-40';
const LINE = 'grid grid-cols-[48px_minmax(0,1fr)_48px_30px] items-center gap-1';

/**
 * One set on two lines: the weight (− value +) and the reps (− value +), with a tall check on the
 * right. A planned row comes already filled with what to aim for; one tap on the check logs it.
 * Edits autosave on blur and after a short pause; checking saves at once.
 */
export const SetRow = memo(function SetRow({
  row,
  step,
  isPr,
  onSave,
  onToggle,
  onMenu,
  exerciseName,
}: {
  row: SetRowModel;
  step: number;
  isPr: boolean;
  onSave: (row: SetRowModel, v: RowValues) => void;
  onToggle: (row: SetRowModel, v: RowValues) => void;
  onMenu: (row: SetRowModel) => void;
  exerciseName: string;
}) {
  const [w, setW] = useState(formatKg(row.weightKg));
  const [r, setR] = useState(row.reps === null ? '' : String(row.reps));
  const focused = useRef<'w' | 'r' | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const repsInput = useRef<HTMLInputElement>(null);
  const [shake, setShake] = useState(false);
  const [popKey, setPopKey] = useState(0);

  // Follow the database when I'm not typing in the field.
  useEffect(() => {
    if (focused.current !== 'w') setW(formatKg(row.weightKg));
  }, [row.weightKg]);
  useEffect(() => {
    if (focused.current !== 'r') setR(row.reps === null ? '' : String(row.reps));
  }, [row.reps]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const values = (wText = w, rText = r): RowValues => ({ weightKg: parseWeight(wText), reps: parseReps(rText) });

  const commit = (wText = w, rText = r) => {
    window.clearTimeout(timer.current);
    const v = values(wText, rText);
    // A planned row stays virtual until I actually change it.
    if (v.weightKg !== row.weightKg || v.reps !== row.reps) onSave(row, v);
  };

  const scheduleCommit = (wText: string, rText: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => commit(wText, rText), 1200);
  };

  const onFocus = (e: React.FocusEvent<HTMLInputElement>, which: 'w' | 'r') => {
    focused.current = which;
    const el = e.currentTarget;
    requestAnimationFrame(() => el.setSelectionRange(0, el.value.length));
    // After the keyboard is up, keep the field visible above the rest timer.
    window.setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 320);
  };

  const onBlur = (which: 'w' | 'r') => {
    if (focused.current === which) focused.current = null;
    if (which === 'w') {
      const parsed = parseWeight(w);
      if (w.trim() !== '' && parsed === null) {
        setW(formatKg(row.weightKg)); // not a number: put the old value back
        return;
      }
      setW(formatKg(parsed));
    }
    commit();
  };

  const bumpWeight = (dir: 1 | -1) => {
    const base = parseWeight(w) ?? row.weightKg ?? 0;
    const text = formatKg(Math.max(0, roundHalf(base + dir * step)));
    setW(text);
    commit(text, r);
  };

  const bumpReps = (dir: 1 | -1) => {
    const base = parseReps(r) ?? row.reps ?? 0;
    const text = String(Math.min(999, Math.max(0, base + dir)));
    setR(text);
    commit(w, text);
  };

  const toggle = () => {
    const v = values();
    if (!row.done && v.reps === null) {
      setShake(true);
      window.setTimeout(() => setShake(false), 400);
      repsInput.current?.focus();
      return;
    }
    if (!row.done) setPopKey((k) => k + 1);
    window.clearTimeout(timer.current);
    onToggle(row, v);
  };

  const number = row.isWarmup ? 'R' : String(row.workingNumber ?? '');
  const setName = row.isWarmup ? 'riscaldamento' : `serie ${row.workingNumber}`;
  // Long values ("102,5") get a little smaller and tighter to fit the field.
  const big = w.length >= 5 ? 'text-[23px] tracking-[-0.06em]' : 'text-[26px]';

  return (
    <div
      className={cx(
        'grid grid-cols-[36px_minmax(0,1fr)_60px] gap-x-2 gap-y-1.5 rounded-[22px] px-2 py-2 transition-colors duration-200',
        row.done ? 'bg-[linear-gradient(90deg,color-mix(in_srgb,var(--success)_20%,transparent),color-mix(in_srgb,var(--lower-2)_8%,transparent))]' : 'bg-[color-mix(in_srgb,var(--raised)_55%,transparent)]',
        row.isWarmup && !row.done && 'bg-[color-mix(in_srgb,var(--warning)_9%,transparent)]',
      )}
    >
      <button
        type="button"
        onClick={() => onMenu(row)}
        aria-label={`${setName[0].toUpperCase()}${setName.slice(1)}: opzioni (riscaldamento, elimina)`}
        className={cx(
          'pressable relative col-start-1 row-span-2 row-start-1 mt-1.5 flex h-9 w-9 items-center justify-center self-start rounded-full text-[16px] font-extrabold tnum before:absolute before:-inset-2',
          row.isWarmup ? 'bg-[color-mix(in_srgb,var(--warning)_22%,transparent)] text-warning-ink' : row.done ? 'bg-[color-mix(in_srgb,var(--success)_28%,transparent)] text-success-ink' : 'bg-raised text-muted',
        )}
      >
        {row.isWarmup ? <Flame size={17} aria-hidden /> : number}
        {row.isWarmup && <span className="sr-only">R</span>}
      </button>

      {/* Weight */}
      <div className={cx(LINE, 'col-start-2 row-start-1')} role="group" aria-label={`Peso, ${setName}`}>
        <button type="button" onClick={() => bumpWeight(-1)} aria-label={`Togli ${formatKg(step)} kg, ${setName}`} className={KEY}>
          <Minus size={20} aria-hidden />
        </button>
        <input
          type="text"
          inputMode="decimal"
          enterKeyHint="next"
          autoComplete="off"
          aria-label={`Peso (kg), ${setName}, ${exerciseName}`}
          placeholder="kg"
          value={w}
          onFocus={(e) => onFocus(e, 'w')}
          onBlur={() => onBlur('w')}
          onChange={(e) => {
            const t = sanitizeWeightTyping(e.target.value);
            setW(t);
            scheduleCommit(t, r);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') repsInput.current?.focus();
          }}
          className={cx(FIELD, big)}
        />
        <button type="button" onClick={() => bumpWeight(1)} aria-label={`Aggiungi ${formatKg(step)} kg, ${setName}`} className={KEY}>
          <Plus size={20} aria-hidden />
        </button>
        <span className="text-[13px] font-semibold text-muted" aria-hidden>
          kg
        </span>
      </div>

      {/* Reps */}
      <div className={cx(LINE, 'col-start-2 row-start-2')} role="group" aria-label={`Ripetizioni, ${setName}`}>
        <button type="button" onClick={() => bumpReps(-1)} aria-label={`Una ripetizione in meno, ${setName}`} className={KEY}>
          <Minus size={20} aria-hidden />
        </button>
        <input
          ref={repsInput}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          enterKeyHint="done"
          autoComplete="off"
          aria-label={`Ripetizioni, ${setName}, ${exerciseName}`}
          placeholder="rip"
          value={r}
          onFocus={(e) => onFocus(e, 'r')}
          onBlur={() => onBlur('r')}
          onChange={(e) => {
            const t = sanitizeRepsTyping(e.target.value);
            setR(t);
            scheduleCommit(w, t);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
          }}
          className={cx(FIELD, 'text-[26px]', shake && 'border-danger')}
          style={shake ? { animation: 'pop 300ms ease-out' } : undefined}
        />
        <button type="button" onClick={() => bumpReps(1)} aria-label={`Una ripetizione in più, ${setName}`} className={KEY}>
          <Plus size={20} aria-hidden />
        </button>
        <span className="text-[13px] font-semibold text-muted" aria-hidden>
          rip
        </span>
      </div>

      <button
        type="button"
        onClick={toggle}
        aria-pressed={row.done}
        aria-label={row.done ? `${setName} fatta: tocca per riaprirla` : `Segna ${setName} come fatta`}
        className={cx(
          'pressable relative col-start-3 row-span-2 row-start-1 flex min-h-[102px] w-full items-center justify-center self-stretch rounded-[20px] border-2',
          row.done ? 'border-transparent bg-[linear-gradient(135deg,var(--lower),var(--lower-2))] text-on-accent shadow-[0_10px_24px_-10px_var(--lower)]' : 'border-[color-mix(in_srgb,var(--text)_18%,transparent)] bg-transparent text-muted',
        )}
      >
        <span key={popKey} className={cx('flex', popKey > 0 && row.done && 'anim-pop rounded-full')}>
          <Check size={30} strokeWidth={row.done ? 3.4 : 2.4} aria-hidden />
        </span>
        {isPr && (
          <span className="absolute -top-2 -right-1 rounded-md bg-[linear-gradient(135deg,var(--warm),var(--warm-2))] px-1 text-[10px] leading-4 font-extrabold text-[#1b1305]" aria-label="record personale">
            PR
          </span>
        )}
      </button>
    </div>
  );
});
