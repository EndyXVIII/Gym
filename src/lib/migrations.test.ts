import { beforeEach, describe, expect, it } from 'vitest';
import { db, SchedaDB, useDatabase } from './db';
import { ensureSeeded } from './bootstrap';
import { buildExport, importBackup } from './exportImport';
import { adaptLegacySlot, appliedMigrations, FIXED_SETS, MIGRATIONS, migrateFixedProgram, migrateNoSupersets, runMigrations, stripWeekClauses } from './migrations';
import { buildSeed, SEED_TIME, slotSeedId, type SeedData } from './seed';
import { deleteSlot } from './programOps';
import { setDone, startSession } from './sessionOps';
import oldSeedJson from '../test/fixtures/seed-before-fixed-program.json';
import type { Session, SetLog, Settings, Slot } from './types';

let n = 0;
beforeEach(async () => {
  useDatabase(new SchedaDB(`mig-${++n}`));
  await ensureSeeded();
});

/** What an old device has: the pair 6a/6b of Upper A with superset fields. */
async function makeOldPair(): Promise<{ a: Slot; b: Slot }> {
  const a = (await db.slots.get(slotSeedId('upper-a', '6a')))!;
  const b = (await db.slots.get(slotSeedId('upper-a', '6b')))!;
  const oldA = { ...a, label: '6a', superset: { group: 'upper-a:6', role: 'a' as const }, restSeconds: 0, restText: 'go straight to 6b' };
  const oldB = { ...b, label: '6b', superset: { group: 'upper-a:6', role: 'b' as const }, restSeconds: 60 };
  await db.slots.bulkPut([oldA, oldB]);
  return { a: oldA, b: oldB };
}

describe('001: no more supersets', () => {
  it('a fresh seed needs no migration', async () => {
    expect(await migrateNoSupersets()).toBe(0);
  });

  it('old pairs become separate, numbered exercises with a rest of their own', async () => {
    await makeOldPair();
    expect(await migrateNoSupersets()).toBe(2);
    const a = (await db.slots.get(slotSeedId('upper-a', '6a')))!;
    const b = (await db.slots.get(slotSeedId('upper-a', '6b')))!;
    expect([a.label, a.superset, a.restSeconds, a.restText]).toEqual(['6', null, 90, '90 s']);
    expect([b.label, b.superset, b.restSeconds]).toEqual(['8', null, 60]);
    // same exercises, same order, history untouched
    expect([a.exerciseKey, b.exerciseKey]).toEqual(['overhead-cable-triceps-extension', 'bayesian-cable-curl']);
    expect(await db.setLogs.count()).toBe(25);
    // the fix is a normal edit: newer than the seed and marked for sync
    expect(a.updatedAt > SEED_TIME).toBe(true);
    expect(a._dirty).toBe(1);
  });

  it('is idempotent', async () => {
    await makeOldPair();
    await migrateNoSupersets();
    expect(await migrateNoSupersets()).toBe(0);
  });

  it('does not touch exercises I set up with no rest on purpose', async () => {
    const id = slotSeedId('upper-b', '6');
    await db.slots.put({ ...(await db.slots.get(id))!, restSeconds: 0 });
    expect(await migrateNoSupersets()).toBe(0);
    expect((await db.slots.get(id))!.restSeconds).toBe(0);
  });

  it('an old backup with supersets is cleaned on import', async () => {
    const file = await buildExport();
    const slots = file.slots as unknown as Slot[];
    const a = slots.find((s) => s.id === slotSeedId('upper-a', '6a'))!;
    Object.assign(a, { label: '6a', superset: { group: 'x', role: 'a' }, restSeconds: 0, updatedAt: '2026-11-17T00:00:00.000Z' });
    useDatabase(new SchedaDB(`mig-import-${n}`));
    await importBackup(JSON.stringify(file));
    const saved = (await db.slots.get(slotSeedId('upper-a', '6a')))!;
    expect([saved.superset, saved.restSeconds, saved.label]).toEqual([null, 90, '6']);
  });
});

/* ------------------------------------------------------------------ 002 */

/** The program as the request lists it: Upper A 29, Upper B 30, Lower A 29, Lower B 28 sets. */
const LISTED: Record<string, [string, number][]> = {
  'upper-a': [['1', 3], ['2', 4], ['3', 4], ['4', 3], ['5', 5], ['6a', 4], ['6c', 2], ['6b', 4]],
  'upper-b': [['1', 3], ['2', 4], ['3', 4], ['4a', 5], ['4b', 3], ['5a', 5], ['5b', 4], ['6', 2]],
  'lower-a': [['1', 3], ['2', 4], ['3a', 3], ['3b', 3], ['4a', 4], ['4b', 3], ['5a', 3], ['5b', 3], ['6', 3]],
  'lower-b': [['1', 3], ['2', 3], ['3', 3], ['4a', 4], ['4b', 3], ['5a', 3], ['5b', 3], ['6', 3], ['7', 3]],
};

/**
 * A device from before this change: the program exactly as the old seed made it (sets as a pair,
 * 7 exercises on Upper A, notes about week 4, 65/65/60/60 minutes), the old block settings,
 * and two more weeks of workouts written down since.
 */
async function makeOldDevice(): Promise<{ sessions: Session[]; logs: SetLog[] }> {
  useDatabase(new SchedaDB(`mig-old-${++n}`));
  const old = buildSeed(oldSeedJson as unknown as SeedData);
  const settings: Settings = { ...old.settings, blockStartDate: '2026-11-16', weekOverride: null, extraSets: true };
  await db.settings.put(settings);
  await db.exercises.bulkPut(old.exercises);
  await db.days.bulkPut(old.days);
  await db.slots.bulkPut(old.slots);
  await db.sessions.bulkPut(old.sessions);
  await db.setLogs.bulkPut(old.setLogs);
  // Weeks 2 and 3, written by the old app: sessions carry week and blockStart, weights are real.
  const weeks: Session[] = [
    { id: 'w2-upper-a', dayKey: 'upper-a', week: 2, blockStart: '2026-11-16', date: '2026-11-23', startedAt: '2026-11-23T17:00:00.000Z', finishedAt: '2026-11-23T18:20:00.000Z', note: 'bene', skipped: [], substitutions: {}, updatedAt: '2026-11-23T18:20:00.000Z', deletedAt: null, _dirty: 0 },
    { id: 'w3-upper-a', dayKey: 'upper-a', week: 3, blockStart: '2026-11-16', date: '2026-11-30', startedAt: '2026-11-30T17:00:00.000Z', finishedAt: '2026-11-30T18:20:00.000Z', note: '', skipped: [], substitutions: {}, updatedAt: '2026-11-30T18:20:00.000Z', deletedAt: null, _dirty: 0 },
  ];
  const mk = (id: string, sessionId: string, exerciseKey: string, slot: string, setIndex: number, weightKg: number, reps: number, date: string): SetLog => ({
    id, sessionId, slotId: slotSeedId('upper-a', slot), exerciseKey, setIndex, weightKg, reps, isWarmup: false, isSummary: false, rawText: null, note: null,
    doneAt: `${date}T17:${10 + setIndex}:00.000Z`, updatedAt: `${date}T17:${10 + setIndex}:00.000Z`, deletedAt: null, _dirty: 0,
  });
  const logs: SetLog[] = [
    mk('w2-b0', 'w2-upper-a', 'bench-press', '1', 0, 22.5, 10, '2026-11-23'),
    mk('w2-b1', 'w2-upper-a', 'bench-press', '1', 1, 22.5, 9, '2026-11-23'),
    mk('w2-oh', 'w2-upper-a', 'overhead-cable-triceps-extension', '6a', 0, 25, 10, '2026-11-23'),
    mk('w3-b0', 'w3-upper-a', 'bench-press', '1', 0, 22.5, 10, '2026-11-30'),
    mk('w3-b1', 'w3-upper-a', 'bench-press', '1', 1, 22.5, 10, '2026-11-30'),
    mk('w3-oh', 'w3-upper-a', 'overhead-cable-triceps-extension', '6a', 0, 27.5, 9, '2026-11-30'),
  ];
  await db.sessions.bulkPut(weeks);
  await db.setLogs.bulkPut(logs);
  await db.meta.put({ key: 'seedVersion', value: 1 });
  await db.meta.put({ key: 'migrations', value: ['more-upper-sets-v1'] });
  return { sessions: [...old.sessions, ...weeks], logs: [...old.setLogs, ...logs] };
}

const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));

describe('002: the fixed program reaches a device that already has data', () => {
  it('the old device really is in the old shape', async () => {
    await makeOldDevice();
    const slot = (await db.slots.get(slotSeedId('upper-a', '5')))!;
    expect(slot.sets).toEqual([3, 5]);
    expect(await db.slots.where('dayKey').equals('upper-a').count()).toBe(7);
    expect((await db.days.where('key').equals('upper-a').first())!.estimatedMinutes).toBe(65);
  });

  it('every exercise gets its fixed number of sets, as listed', async () => {
    await makeOldDevice();
    await runMigrations();
    for (const [dayKey, rows] of Object.entries(LISTED)) {
      for (const [label, sets] of rows) {
        const slot = (await db.slots.get(slotSeedId(dayKey, label)))!;
        expect([dayKey, label, slot.sets]).toEqual([dayKey, label, sets]);
      }
      const total = (await db.slots.where('dayKey').equals(dayKey).toArray()).filter((s) => !s.deletedAt).reduce((t, s) => t + s.sets, 0);
      expect(total).toBe({ 'upper-a': 29, 'upper-b': 30, 'lower-a': 29, 'lower-b': 28 }[dayKey]);
    }
    expect(await db.slots.toArray().then((all) => all.every((s) => typeof s.sets === 'number'))).toBe(true);
    // the exported table is the same as the one in the list above
    for (const [dayKey, rows] of Object.entries(LISTED)) expect(FIXED_SETS[dayKey]).toEqual(Object.fromEntries(rows));
  });

  it('never touches sessions, set logs or weights: they stay exactly as they were, same ids and slots', async () => {
    const { sessions, logs } = await makeOldDevice();
    const before = { sessions: byId(await db.sessions.toArray()), logs: byId(await db.setLogs.toArray()) };
    expect(before.sessions).toHaveLength(sessions.length);
    await runMigrations();
    expect(byId(await db.sessions.toArray())).toEqual(before.sessions); // incl. updatedAt, _dirty, week, blockStart
    expect(byId(await db.setLogs.toArray())).toEqual(before.logs);
    expect(await db.setLogs.count()).toBe(logs.length);
    // the weights themselves, still tied to the same slots
    const bench = (await db.setLogs.where('exerciseKey').equals('bench-press').toArray()).filter((l) => l.slotId === slotSeedId('upper-a', '1')).map((l) => [l.weightKg, l.reps]).sort();
    expect(bench).toEqual([[20, 10], [22.5, 10], [22.5, 10], [22.5, 10], [22.5, 9]]);
    const overhead = (await db.setLogs.where('exerciseKey').equals('overhead-cable-triceps-extension').toArray()).map((l) => [l.slotId, l.weightKg]);
    expect(overhead).toEqual(expect.arrayContaining([[slotSeedId('upper-a', '6a'), 25], [slotSeedId('upper-a', '6a'), 27.5]]));
  });

  it('keeps the week and blockStart written in the saved sessions and the old settings fields', async () => {
    await makeOldDevice();
    await runMigrations();
    const w2 = (await db.sessions.get('w2-upper-a'))!;
    expect([w2.week, w2.blockStart]).toEqual([2, '2026-11-16']);
    const s = (await db.settings.toArray())[0];
    expect([s.blockStartDate, s.weekOverride, s.extraSets]).toEqual(['2026-11-16', null, true]);
  });

  it('removes nothing: every slot, day and exercise it had is still there', async () => {
    await makeOldDevice();
    const before = {
      slots: (await db.slots.toArray()).map((s) => s.id),
      days: (await db.days.toArray()).map((d) => d.id),
      exercises: (await db.exercises.toArray()).map((e) => e.id),
    };
    await runMigrations();
    const after = (await db.slots.toArray()).filter((s) => !s.deletedAt).map((s) => s.id);
    for (const id of before.slots) expect(after).toContain(id);
    expect((await db.days.toArray()).map((d) => d.id).sort()).toEqual([...before.days].sort());
    expect((await db.exercises.toArray()).map((e) => e.id).sort()).toEqual([...before.exercises].sort());
    expect(after.length).toBe(before.slots.length + 1); // only the new pushdown
  });

  it('adds the new Cable pushdown to Upper A once, right after the overhead extension', async () => {
    await makeOldDevice();
    await runMigrations();
    const slots = (await db.slots.where('dayKey').equals('upper-a').toArray()).filter((s) => !s.deletedAt).sort((a, b) => a.position - b.position);
    expect(slots.map((s) => `${s.label}:${s.exerciseKey}`)).toEqual([
      '1:bench-press', '2:lat-pulldown', '3:chest-supported-row', '4:pec-deck', '5:cable-lateral-raise',
      '6:overhead-cable-triceps-extension', '7:cable-pushdown', '8:bayesian-cable-curl',
    ]);
    expect(slots.map((s) => s.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const mine = slots[6];
    const thursday = (await db.slots.get(slotSeedId('upper-b', '6')))!;
    expect(mine.id).toBe(slotSeedId('upper-a', '6c'));
    expect([mine.sets, mine.reps, mine.repsMin, mine.repsMax, mine.rir, mine.restSeconds, mine.kind]).toEqual([2, thursday.reps, thursday.repsMin, thursday.repsMax, thursday.rir, thursday.restSeconds, thursday.kind]);
    expect(mine._dirty).toBe(1); // a normal edit: it syncs
    await runMigrations();
    await runMigrations();
    expect((await db.slots.where('exerciseKey').equals('cable-pushdown').toArray()).filter((s) => s.dayKey === 'upper-a')).toHaveLength(1);
  });

  it('a pushdown I delete is not brought back', async () => {
    await makeOldDevice();
    await runMigrations();
    await deleteSlot(slotSeedId('upper-a', '6c'));
    await runMigrations();
    expect((await db.slots.get(slotSeedId('upper-a', '6c')))!.deletedAt).not.toBeNull();
    const live = (await db.slots.where('dayKey').equals('upper-a').toArray()).filter((s) => !s.deletedAt);
    expect(live.map((s) => s.label).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  });

  it('if I had moved things around, the pushdown still goes after the overhead extension', async () => {
    await makeOldDevice();
    // the Bayesian curl first, the rest after
    const slots = (await db.slots.where('dayKey').equals('upper-a').toArray()).sort((a, b) => a.position - b.position);
    const reordered = [slots[6], ...slots.slice(0, 6)].map((s, i) => ({ ...s, position: i + 1, label: String(i + 1) }));
    await db.slots.bulkPut(reordered);
    await runMigrations();
    const live = (await db.slots.where('dayKey').equals('upper-a').toArray()).filter((s) => !s.deletedAt).sort((a, b) => a.position - b.position);
    expect(live.map((s) => s.exerciseKey)).toEqual(['bayesian-cable-curl', 'bench-press', 'lat-pulldown', 'chest-supported-row', 'pec-deck', 'cable-lateral-raise', 'overhead-cable-triceps-extension', 'cable-pushdown']);
  });

  it('realistic day lengths, unless I had set my own', async () => {
    await makeOldDevice();
    const upperB = (await db.days.where('key').equals('upper-b').first())!;
    await db.days.put({ ...upperB, estimatedMinutes: 80 }); // mine
    await runMigrations();
    const minutes = Object.fromEntries((await db.days.toArray()).map((d) => [d.key, d.estimatedMinutes]));
    expect(minutes).toEqual({ 'upper-a': 75, 'lower-a': 65, 'upper-b': 80, 'lower-b': 65 });
  });

  it('notes lose their "from week 4" clauses, a note I wrote stays', async () => {
    await makeOldDevice();
    await db.slots.put({ ...(await db.slots.get(slotSeedId('upper-b', '2')))!, note: 'il mio appunto' });
    await runMigrations();
    expect((await db.slots.get(slotSeedId('upper-a', '2')))!.note).toBe('Full overhead stretch for lats; easier to load precisely than pull-ups at your body weight');
    expect((await db.slots.get(slotSeedId('upper-a', '5')))!.note).toBe('Keeps tension at the bottom where dumbbells have none');
    expect((await db.slots.get(slotSeedId('lower-b', '7')))!.note).toBe('Second weekly session for the forearm extensors; same setup as Tuesday');
    expect((await db.slots.get(slotSeedId('upper-b', '2')))!.note).toBe('il mio appunto');
    for (const s of await db.slots.toArray()) expect(s.note).not.toMatch(/\bWk\s*\d/);
  });

  it('a value I set by hand (a number) is left alone', async () => {
    await makeOldDevice();
    await db.slots.put({ ...(await db.slots.get(slotSeedId('upper-a', '1')))!, sets: 5 });
    await runMigrations();
    expect((await db.slots.get(slotSeedId('upper-a', '1')))!.sets).toBe(5);
  });

  it('is idempotent: a second run, here or on another device, changes nothing', async () => {
    await makeOldDevice();
    const first = await runMigrations();
    expect(first.find((r) => r.id === '002-fixed-program')!.changed).toBeGreaterThan(0);
    const snapshot = { slots: byId(await db.slots.toArray()), days: byId(await db.days.toArray()), settings: byId(await db.settings.toArray()) };
    const second = await runMigrations();
    expect(second.map((r) => r.changed)).toEqual([0, 0]);
    expect(byId(await db.slots.toArray())).toEqual(snapshot.slots);
    expect(byId(await db.days.toArray())).toEqual(snapshot.days);
    expect(byId(await db.settings.toArray())).toEqual(snapshot.settings);
  });

  it('a slot in the old shape that shows up later (an old device syncing) is fixed on the next run', async () => {
    await makeOldDevice();
    await runMigrations();
    const slot = (await db.slots.get(slotSeedId('upper-a', '5')))!;
    await db.slots.put({ ...slot, sets: [3, 5] as unknown as number });
    expect(await migrateFixedProgram()).toBe(1);
    expect((await db.slots.get(slotSeedId('upper-a', '5')))!.sets).toBe(5);
  });

  it('a migrated device and a new install end up with the same program', async () => {
    await makeOldDevice();
    await runMigrations();
    const fresh = buildSeed();
    const strip = (s: Slot) => ({ ...s, updatedAt: '', _dirty: 0 });
    for (const f of fresh.slots) expect(strip((await db.slots.get(f.id))!)).toEqual(strip(f));
    for (const d of fresh.days) expect({ ...(await db.days.get(d.id))!, updatedAt: '', _dirty: 0 }).toEqual({ ...d, updatedAt: '', _dirty: 0 });
  });

  it('a new install needs nothing from it', async () => {
    const results = await runMigrations();
    expect(results.map((r) => r.changed)).toEqual([0, 0]);
  });

  it('is versioned: the ledger lists every migration and keeps the old flag', async () => {
    await makeOldDevice();
    await runMigrations();
    expect(await appliedMigrations()).toEqual(['more-upper-sets-v1', ...MIGRATIONS.map((m) => m.id)]);
    expect(MIGRATIONS.map((m) => m.id)).toEqual(['001-no-supersets', '002-fixed-program']);
  });

  it('works through the offline path too: a set logged afterwards lands on the same slot', async () => {
    await makeOldDevice();
    await runMigrations();
    const sid = await startSession('upper-a', '2026-12-07');
    await setDone({ sessionId: sid, slotId: slotSeedId('upper-a', '1'), exerciseKey: 'bench-press', setIndex: 0, logId: null }, { weightKg: 25, reps: 8 }, true);
    const session = (await db.sessions.get(sid))!;
    expect(session.week).toBeUndefined();
    expect(session.blockStart).toBeUndefined();
    const logs = await db.setLogs.where('sessionId').equals(sid).toArray();
    expect(logs.map((l) => [l.slotId, l.weightKg, l.reps])).toEqual([[slotSeedId('upper-a', '1'), 25, 8]]);
  });
});

describe('the old slot shape', () => {
  it('stripWeekClauses removes only the week phrases', () => {
    expect(stripWeekClauses('Full overhead stretch; 4th set from Wk 4')).toBe('Full overhead stretch');
    expect(stripWeekClauses('Keeps tension; 4th and 5th set from Wk 4')).toBe('Keeps tension');
    expect(stripWeekClauses('Biceps loaded; 4th set from Wk 4 (extra arm volume)')).toBe('Biceps loaded');
    expect(stripWeekClauses('Anatomy-based. Starts Wk 4')).toBe('Anatomy-based');
    expect(stripWeekClauses('Second weekly overhead exposure')).toBe('Second weekly overhead exposure');
    expect(stripWeekClauses('')).toBe('');
  });

  it('adaptLegacySlot: the fixed number for a program slot, the second number for my own, 3 if nothing is usable', () => {
    const seedSlot = { id: slotSeedId('upper-a', '6a'), sets: [4, 6], note: '' };
    expect(adaptLegacySlot(seedSlot).sets).toBe(4);
    expect(adaptLegacySlot({ id: 'mine', sets: [3, 4], note: '' }).sets).toBe(4);
    expect(adaptLegacySlot({ id: 'mine', sets: [0, 3], note: '' }).sets).toBe(3);
    expect(adaptLegacySlot({ id: 'mine', sets: [2, 0], note: '' }).sets).toBe(2);
    expect(adaptLegacySlot({ id: 'mine', sets: ['x', null], note: '' }).sets).toBe(3);
  });

  it('adaptLegacySlot returns the same object when there is nothing to fix', () => {
    const ok = { id: 'a', sets: 3, note: 'fine' };
    expect(adaptLegacySlot(ok)).toBe(ok);
  });
});
