/*
 * Pluralization helper built on Intl.PluralRules.
 *
 * English only distinguishes `one` vs `other`; Hebrew additionally has `two`,
 * so a caller supplies the forms it needs and we pick the active category.
 * Component code can also call `plural()` directly, or wrap it inside a
 * `Message` function so it flows through `t()`.
 *
 *   plural('en', 1, { one: '1 space', other: '{n} spaces' })   // '1 space'
 *   plural('he', 2, { one: '…', two: 'שתי משבצות', other: '{n} משבצות' })
 */
import type { Locale } from './types';

const cache = new Map<Locale, Intl.PluralRules>();

/** Get (and cache) a locale's PluralRules instance. */
export function pluralRules(locale: Locale): Intl.PluralRules {
  let rules = cache.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    cache.set(locale, rules);
  }
  return rules;
}

export type PluralCat = Intl.LDMLPluralRule;

/**
 * Select the plural form for `n` in `locale` and return it.
 * Falls back to the `other` form, then to the bare number as a last resort.
 */
export function plural(
  locale: Locale,
  n: number,
  forms: Partial<Record<PluralCat, string>>,
): string {
  const cat = pluralRules(locale).select(n);
  return (cat in forms ? forms[cat] : forms.other) ?? String(n);
}