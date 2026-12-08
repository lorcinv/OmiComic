import type { AppSettings } from '../types';
import { normalizeAutoRead, type AutoReadOptions } from '../../electron/shared/readerPreferences';

let pending: AutoReadOptions | null = null;
let writing: Promise<AppSettings> | null = null;

async function writeLatest(): Promise<AppSettings> {
  let settings: AppSettings | undefined;
  try {
    while (pending) {
      const value = pending;
      pending = null;
      try {
        const result = await window.omicomic.updateSettings({ readerAutoRead: value });
        if (!result.ok) throw new Error(result.error.message);
        settings = result.data;
      } catch (error) {
        pending ??= value;
        throw error;
      }
    }
    return settings!;
  } finally {
    writing = null;
  }
}

export function saveReaderAutoRead(value: AutoReadOptions): Promise<AppSettings> {
  pending = normalizeAutoRead(value);
  writing ??= Promise.resolve().then(writeLatest);
  return writing;
}

export async function flushReaderAutoRead(): Promise<AppSettings | undefined> {
  let settings: AppSettings | undefined;
  if (!writing && pending) saveReaderAutoRead(pending);
  while (writing) settings = await writing;
  return settings;
}
