import { beforeEach, describe, expect, it } from 'vitest';
import { db, SchedaDB, useDatabase } from './db';
import { ensureSeeded } from './bootstrap';
import { buildCsv, buildExport, ImportError, importBackup } from './exportImport';
import { updateSlot } from './programOps';
import { slotSeedId } from './seed';

let n = 0;
beforeEach(async () => {
  useDatabase(new SchedaDB(`exp-${++n}`));
  await ensureSeeded();
});

describe('export and import', () => {
  it('round-trips into an empty device', async () => {
    const file = await buildExport(new Date('2026-11-30T10:00:00Z'));
    expect(file.setLogs).toHaveLength(25);
    expect(file.slots.every((s) => !('_dirty' in s))).toBe(true);
    useDatabase(new SchedaDB(`exp-empty-${n}`));
    const r = await importBackup(JSON.stringify(file));
    expect(r.added).toBe(28 + 4 + 34 + 4 + 25 + 1);
    expect(await db.setLogs.count()).toBe(25);
  });

  it('last write wins: an older backup does not undo newer edits', async () => {
    const old = await buildExport();
    const id = slotSeedId('upper-a', '1');
    await updateSlot(id, { sets: 4 });
    const r = await importBackup(JSON.stringify(old));
    expect(r.updated).toBe(0);
    expect((await db.slots.get(id))!.sets).toBe(4);
  });

  it('a newer backup updates and marks the records for sync', async () => {
    const id = slotSeedId('upper-a', '1');
    const file = await buildExport();
    const slot = file.slots.find((s) => s.id === id) as unknown as { sets: number; updatedAt: string };
    slot.sets = 5;
    slot.updatedAt = '2027-01-01T00:00:00.000Z';
    const r = await importBackup(JSON.stringify(file));
    expect(r.updated).toBe(1);
    const saved = (await db.slots.get(id))!;
    expect(saved.sets).toBe(5);
    expect(saved._dirty).toBe(1);
  });

  it('an old backup (sets as a pair) comes in with the fixed numbers, nothing else changes', async () => {
    const file = await buildExport();
    file.format = 1;
    const patch = (id: string, sets: number[], note?: string) => {
      const slot = file.slots.find((s) => s.id === id) as unknown as { sets: number[]; note: string; updatedAt: string };
      slot.sets = sets;
      if (note !== undefined) slot.note = note;
      slot.updatedAt = '2027-01-01T00:00:00.000Z';
    };
    patch(slotSeedId('upper-a', '5'), [3, 5], 'Keeps tension at the bottom where dumbbells have none; 4th and 5th set from Wk 4');
    patch(slotSeedId('upper-a', '6a'), [4, 6]);
    patch(slotSeedId('lower-a', '6'), [0, 3]);
    const custom = { ...(file.slots.find((s) => s.id === slotSeedId('upper-a', '1')) as object), id: 'my-own-slot', updatedAt: '2027-01-01T00:00:00.000Z', sets: [3, 4] };
    (file.slots as unknown[]).push(custom);
    await importBackup(JSON.stringify(file));
    const sets = async (id: string) => (await db.slots.get(id))!.sets;
    expect(await sets(slotSeedId('upper-a', '5'))).toBe(5);
    expect((await db.slots.get(slotSeedId('upper-a', '5')))!.note).toBe('Keeps tension at the bottom where dumbbells have none');
    expect(await sets(slotSeedId('upper-a', '6a'))).toBe(4); // the fixed number, not "from week 4"
    expect(await sets(slotSeedId('lower-a', '6'))).toBe(3); // no longer hidden
    expect(await sets('my-own-slot')).toBe(4); // a slot of mine: the second number
  });

  it('importing the same file again changes nothing and creates no doubles', async () => {
    const file = JSON.stringify(await buildExport());
    const counts = async () => [await db.exercises.count(), await db.days.count(), await db.slots.count(), await db.sessions.count(), await db.setLogs.count()];
    const before = await counts();
    const first = await importBackup(file);
    expect(first).toEqual({ added: 0, updated: 0, unchanged: before.reduce((a, b) => a + b, 0) + 1 + (await db.media.count()) });
    const second = await importBackup(file);
    expect(second.added + second.updated).toBe(0);
    expect(await counts()).toEqual(before);
  });

  it('into an empty database, twice: everything arrives once, ids and deletes intact', async () => {
    const source = await buildExport();
    const gone = source.slots[0].id;
    (source.slots[0] as { deletedAt: string | null; updatedAt: string }).deletedAt = '2027-01-02T00:00:00.000Z';
    (source.slots[0] as { updatedAt: string }).updatedAt = '2027-01-02T00:00:00.000Z';
    const text = JSON.stringify(source);
    const fresh = new SchedaDB(`import-twice-${Math.random()}`);
    useDatabase(fresh);
    const a = await importBackup(text);
    const b = await importBackup(text);
    expect(a.added).toBeGreaterThan(0);
    expect([b.added, b.updated]).toEqual([0, 0]);
    expect(await db.slots.count()).toBe(source.slots.length);
    expect((await db.slots.get(gone))!.deletedAt).toBe('2027-01-02T00:00:00.000Z');
    expect(await db.setLogs.count()).toBe(source.setLogs.length);
    expect(await db.sessions.count()).toBe(source.sessions.length);
  });

  it('rejects files that are not Scheda backups', async () => {
    await expect(importBackup('nope')).rejects.toBeInstanceOf(ImportError);
    await expect(importBackup(JSON.stringify({ app: 'other' }))).rejects.toBeInstanceOf(ImportError);
    await expect(importBackup(JSON.stringify({ app: 'scheda', format: 1, slots: [{ foo: 1 }] }))).rejects.toBeInstanceOf(ImportError);
  });

  it('CSV has one row per set with Italian decimals and the raw week 1 text', async () => {
    const csv = await buildCsv();
    const lines = csv.trim().split('\r\n');
    expect(lines[0].replace('﻿', '')).toBe('data;blocco;settimana;giorno;etichetta;esercizio;serie;riscaldamento;peso_kg;ripetizioni;scritto;nota');
    expect(lines).toHaveLength(26);
    expect(lines.find((l) => l.includes('Lying leg curl'))).toContain(';45;6/7;45x6/7;');
  });
});
