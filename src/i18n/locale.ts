/*
 * Device UI-locale manager.
 *
 * - Detects the initial locale from `navigator.language` (Hebrew if the tag
 *   starts with "he", otherwise English).
 * - Persists the chosen locale to `localStorage`.
 * - Keeps `<html lang>` / `<html dir>` in sync (`rtl` for he, `ltr` for en),
 *   and notifies subscribers so the UI can re-render on change.
 *
 * Note: the *device UI* locale is separate from the per-room *word-deck*
 * language ("Hebrew"/"English" in the settings) — they are independent.
 */
import type { Locale } from './types';

const STORAGE_KEY = 'alias.locale';

function readStored(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage unavailable (private mode)
  }
}

function detectInitial(): Locale {
  const stored = readStored();
  if (stored === 'en' || stored === 'he') return stored;
  const lang =
    typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en';
  return /^he/i.test(lang) ? 'he' : 'en';
}

let current: Locale = detectInitial();
const subscribers = new Set<(locale: Locale) => void>();

function applyCurrent(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.lang = current === 'he' ? 'he' : 'en';
  root.dir = current === 'he' ? 'rtl' : 'ltr';
}

/** Read the active UI locale. */
export function getLocale(): Locale {
  return current;
}

/** Switch the UI locale, persist it, update <html lang dir>, and repaint. */
export function setLocale(locale: Locale): void {
  if (locale === current) return;
  current = locale;
  applyCurrent();
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    /* storage unavailable — locale still applies for this session */
  }
  subscribers.forEach((fn) => fn(current));
}

/** Subscribe to locale changes; returns an unsubscribe function. */
export function subscribe(fn: (locale: Locale) => void): () => void {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}

/**
 * Apply the detected locale to `<html lang dir>` immediately. Called in
 * main.tsx BEFORE the first render so RTL is correct from the first paint.
 * Idempotent. Also runs once at module load as a defensive fallback.
 */
export function initLocale(): void {
  applyCurrent();
}

// Apply the detected locale at import time so RTL is correct even before init.
applyCurrent();