/*
 * Core i18n types. Imported along the acyclic dependency chain:
 *   types <- plural <- en/he <- t      (locale uses only `Locale`)
 * Keeping these here lets plural.ts and en.ts/he.ts avoid any import cycle
 * with t.ts (which is the one that finally wires the dictionaries together).
 */

/** The two supported UI locales. Word-deck language is a separate concern. */
export type Locale = 'en' | 'he';

/** Interpolation params passed to `t()`; values may be strings or numbers. */
export type Params = Record<string, string | number>;

/**
 * A dictionary entry is either a plain template string (`` `{team} is
 * explaining` ``) or a function that receives the locale + params so it can
 * do proper per-locale pluralization/gender before returning a template.
 */
export type Message =
  | string
  | ((ctx: { locale: Locale; params: Params }) => string);