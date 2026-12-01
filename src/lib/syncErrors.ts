/** Errors of the server (not of the network) and what to tell me about them, in plain Italian. */

/** An answer of the server with its codes (Postgres, PostgREST, Supabase). Network failures are NetworkError instead. */
export class RemoteError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'RemoteError';
  }
}

/** Turns whatever the Supabase client threw into a RemoteError (an Error is kept as it is). */
export function toRemoteError(e: unknown): Error {
  if (e instanceof Error) return e;
  const o = (e ?? {}) as { message?: unknown; code?: unknown; status?: unknown; statusCode?: unknown };
  const status = Number(o.status ?? o.statusCode);
  return new RemoteError(String(o.message ?? e), typeof o.code === 'string' ? o.code : undefined, Number.isFinite(status) && status > 0 ? status : undefined);
}

/**
 * The line shown next to the status dot when the sync fails. The data is never lost: it stays on the phone.
 * The most useful ones: my email is not on the allowed list yet, the database is not set up yet, the login expired.
 */
export function describeSyncError(e: unknown): string {
  const err = (e ?? {}) as { message?: string; code?: string; status?: number };
  const msg = (err.message ?? '').toLowerCase();
  if (err.code === '42501' || msg.includes('row-level security') || msg.includes('row level security') || msg.includes('permission denied')) {
    return 'Accesso al database non consentito: la tua email non è nella lista. Aggiungila da SQL Editor (README, passo 7). I dati restano al sicuro sul telefono.';
  }
  if (err.code === '42P01' || err.code === 'PGRST205' || msg.includes('schema cache') || msg.includes('does not exist')) {
    return 'Il database non è pronto: esegui supabase/schema.sql in SQL Editor (README, passo 2). I dati restano sul telefono.';
  }
  if (err.status === 401 || err.code === 'PGRST301' || err.code === 'PGRST303' || msg.includes('jwt')) {
    return 'Sessione scaduta: esci e accedi di nuovo con il codice. I dati restano sul telefono.';
  }
  return err.message?.trim() || 'Errore di sincronizzazione. I dati restano sul telefono.';
}
