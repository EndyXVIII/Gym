import { db } from './db';
import { SETTINGS_ID } from './ids';
import { write } from './repo';
import { defaultSettings } from './seed';
import type { Settings } from './types';

export async function updateSettings(changes: Partial<Omit<Settings, 'id'>>): Promise<void> {
  await write(async (w) => {
    const current = (await db.settings.get(SETTINGS_ID)) ?? defaultSettings();
    await w.put('settings', { ...current, ...changes, id: SETTINGS_ID });
  });
}
