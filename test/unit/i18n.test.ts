import { describe, it, expect, beforeEach } from 'vitest';
import { en } from '../../src/i18n/en';
import { he } from '../../src/i18n/he';
import { t, plural } from '../../src/i18n/t';
import { getLocale, setLocale, initLocale, subscribe } from '../../src/i18n/locale';
import type { Locale } from '../../src/i18n';

describe('dictionary parity', () => {
  it('he covers every key in the English master', () => {
    Object.keys(en).forEach((key) => {
      expect(key in he, `missing Hebrew key: "${key}"`).toBe(true);
    });
  });

  it('Hebrew is a real translation, not a verbatim copy of English', () => {
    // A blind copy would leave almost every value identical; a real translation
    // is nearly all distinct. Allow a handful of intentionally shared literals.
    const keys = Object.keys(en) as (keyof typeof en)[];
    const verbatim = keys.filter((k) => en[k] === he[k]).length;
    expect(verbatim).toBeLessThan(keys.length / 4);
  });

  it('t translates a plain string for both locales', () => {
    expect(t('en', 'home.create-room')).toBe('Create a room');
    expect(t('he', 'home.create-room')).toBe('צור חדר');
  });
});

describe('t() interpolation and pluralization', () => {
  it('interpolates {param} placeholders', () => {
    expect(t('en', 'game.team-explaining', { team: 'Blue' })).toBe(
      'Blue is explaining',
    );
    expect(t('he', 'game.team-explaining', { team: 'כחול' })).toBe(
      'כחול מסבירים',
    );
  });

  it('pluralizes "space" per locale via Intl.PluralRules', () => {
    // English: one vs other
    expect(t('en', 'result.moved', { n: 1 })).toBe('moved 1 space');
    expect(t('en', 'result.moved', { n: 3 })).toBe('moved 3 spaces');
    // Hebrew: one / two / other
    expect(t('he', 'result.moved', { n: 1 })).toBe('זז 1 משבצת');
    expect(t('he', 'result.moved', { n: 2 })).toBe('זז 2 משבצות');
    expect(t('he', 'result.moved', { n: 5 })).toBe('זז 5 משבצות');
  });

  it('exposes the standalone plural() helper to pick a form', () => {
    // plural() selects the form; t() performs the {n} interpolation.
    expect(plural('en', 1, { one: '1 space', other: '{n} spaces' })).toBe('1 space');
    expect(plural('en', 4, { one: '1 space', other: '{n} spaces' })).toBe('{n} spaces');
    expect(plural('he', 2, { one: '…', two: 'שתי משבצות', other: '{n} משבצות' })).toBe(
      'שתי משבצות',
    );
  });
});

describe('locale manager (RTL wiring)', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('dir');
    document.documentElement.removeAttribute('lang');
  });

  it('defaults to en / ltr', () => {
    initLocale();
    expect(getLocale()).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
  });

  it('setLocale toggles dir and lang', () => {
    setLocale('he');
    expect(getLocale()).toBe('he');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('he');
    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('notifies subscribers and persists the choice', () => {
    const seen: Locale[] = [];
    const unsubscribe = subscribe((l) => seen.push(l));
    setLocale('he');
    expect(seen).toEqual(['he']);
    expect(localStorage.getItem('alias.locale')).toBe('he');

    unsubscribe();
    setLocale('en');
    // unmounted subscriber is no longer notified
    expect(seen).toEqual(['he']);
  });
});