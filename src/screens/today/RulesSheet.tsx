import { PROGRAM_RULES } from '../../lib/program';
import { Sheet } from '../../components/Sheet';

/** The rules of the program, translated. They are the same every session: nothing depends on a week. */
export function RulesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Regole del programma">
      <ul className="flex flex-col gap-2 pb-2">
        {PROGRAM_RULES.map((r) => (
          <li key={r.title} className="rounded-[20px] border border-line bg-raised px-4 py-3">
            <p className="text-[15px] font-bold">{r.title}</p>
            <p className="mt-1 text-[14px] leading-relaxed text-muted">{r.text}</p>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
