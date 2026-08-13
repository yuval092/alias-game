import { useEffect, useState } from 'react';
import { getLocale, subscribe } from '../i18n';
import type { Locale } from '../i18n';

/**
 * React hook returning the active UI locale, re-rendering the consumer whenever
 * it changes (so RTL direction + strings update live).
 */
export function useLocale(): Locale {
  const [locale, setLocale] = useState<Locale>(() => getLocale());
  useEffect(() => subscribe(setLocale), []);
  return locale;
}
