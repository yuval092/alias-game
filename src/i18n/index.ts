/*
 * Barrel — convenient import surface for the i18n layer.
 *
 *   import { t, getLocale, setLocale, subscribe, initLocale } from '@/i18n';
 */
export { t, plural, pluralRules } from './t';
export type { Key } from './en';
export type { Locale, Params, Message, PluralCat } from './t';
export { getLocale, setLocale, subscribe, initLocale } from './locale';