/*
 * Translation hook: `t(locale, key, params)`.
 *
 *   t('en', 'game.team-explaining', { team: 'Blue' })   // 'Blue is explaining'
 *   t('he', 'result.moved', { n: 3 })                   // 'זז 3 משבצות'
 *
 * Simple, typed, no i18next dependency. Dictionary values that need per-locale
 * pluralization/gender are `Message` functions (see en.ts / he.ts); everything
 * else is a plain template string interpolated for `{name}` placeholders.
 */
import { en } from './en';
import { he } from './he';
import type { Key } from './en';
import { pluralRules, plural } from './plural';
import type { PluralCat } from './plural';
import type { Locale, Message, Params } from './types';

const dicts: Record<Locale, Record<Key, Message>> = { en, he };

export type { Locale, Params, Message };
export type { Key };
export { plural, pluralRules };
export type { PluralCat };

/** Translate `key` in `locale`, interpolating `{param}` placeholders. */
export function t(locale: Locale, key: Key, params: Params = {}): string {
  const message = dicts[locale][key];
  const template = typeof message === 'function' ? message({ locale, params }) : message;
  return interpolate(template, params);
}

function interpolate(template: string, params: Params): string {
  return template.replace(/\{(\w+)\}/g, (_whole, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? '' : String(value);
  });
}