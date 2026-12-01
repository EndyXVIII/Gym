import { describe, expect, it } from 'vitest';
import { describeSyncError, RemoteError, toRemoteError } from './syncErrors';

describe('what a sync error tells me', () => {
  it('an email that is not on the allowed list (Row Level Security) says where to add it', () => {
    const text = describeSyncError(toRemoteError({ code: '42501', message: 'new row violates row-level security policy "slots: only the allowed email" for table "slots"' }));
    expect(text).toContain('la tua email non è nella lista');
    expect(text).toContain('SQL Editor');
    expect(text).toContain('restano al sicuro sul telefono');
  });

  it('a database that was never set up says to run schema.sql', () => {
    expect(describeSyncError({ code: 'PGRST205', message: "Could not find the table 'public.slots' in the schema cache" })).toContain('schema.sql');
    expect(describeSyncError({ code: '42P01', message: 'relation "public.slots" does not exist' })).toContain('schema.sql');
  });

  it('an expired login says to sign in again', () => {
    expect(describeSyncError({ status: 401, message: 'JWT expired' })).toContain('accedi di nuovo');
    expect(describeSyncError({ code: 'PGRST301', message: 'x' })).toContain('accedi di nuovo');
  });

  it('anything else keeps its own message', () => {
    expect(describeSyncError(new Error('boom'))).toBe('boom');
    expect(describeSyncError(undefined)).toContain('Errore di sincronizzazione');
  });

  it('the codes of a Supabase error object survive', () => {
    const e = toRemoteError({ code: '42501', status: 403, message: 'denied' }) as RemoteError;
    expect(e).toBeInstanceOf(RemoteError);
    expect([e.code, e.status, e.message]).toEqual(['42501', 403, 'denied']);
    const same = new Error('keep me');
    expect(toRemoteError(same)).toBe(same);
  });

  it('never repeats a secret: no email in any message', () => {
    const all = [{ code: '42501', message: 'x' }, { code: 'PGRST205', message: 'y' }, { status: 401, message: 'z' }, new Error('w')].map(describeSyncError).join(' ');
    expect(all).not.toMatch(/@/);
  });
});
