import { describe, it, expect } from 'vitest';
import enWords from '../../src/data/words.en.json';
import heWords from '../../src/data/words.he.json';
import { getDeckWords, getDeckLang } from '../../src/data/decks';
import { parseCustomWordList } from '../../src/data/parseCustomWordList';

const MIN_WORDS = 300;
const MAX_WORDS = 450;

function assertCleanList(words: string[], label: string) {
  expect(words, `${label} should be a non-empty array`).toEqual(
    expect.any(Array)
  );
  expect(words.length).toBeGreaterThan(0);

  for (const w of words) {
    expect(typeof w, `${label} entries must be strings`).toBe('string');
    expect(w.trim(), `${label} entries must be trimmed`).toBe(w);
    expect(w.length, `${label} entries must not be empty`).toBeGreaterThan(0);
  }

  const unique = new Set(words);
  expect(
    unique.size,
    `${label} must not contain duplicates`
  ).toBe(words.length);
}

describe('bundled word decks', () => {
  it('english deck is a clean list of 300–450 unique words', () => {
    assertCleanList(enWords, 'english');
    expect(enWords.length).toBeGreaterThanOrEqual(MIN_WORDS);
    expect(enWords.length).toBeLessThanOrEqual(MAX_WORDS);
  });

  it('hebrew deck is a clean list of 300–450 unique words', () => {
    assertCleanList(heWords, 'hebrew');
    expect(heWords.length).toBeGreaterThanOrEqual(MIN_WORDS);
    expect(heWords.length).toBeLessThanOrEqual(MAX_WORDS);
  });

  it('decks module resolves both languages to the curated lists', () => {
    expect(getDeckWords('en')).toBe(enWords);
    expect(getDeckWords('he')).toBe(heWords);
    expect(getDeckLang('he')).toBe('he');
    expect(getDeckLang('en')).toBe('en');
    expect(getDeckLang(undefined)).toBe('en');
  });
});

describe('parseCustomWordList', () => {
  it('splits on newlines and commas, trims, and drops empties', () => {
    const result = parseCustomWordList('  apple\nbanana,  cherry \n\n  date ,');
    expect(result).toEqual(['apple', 'banana', 'cherry', 'date']);
  });

  it('removes duplicates keeping the first occurrence', () => {
    expect(parseCustomWordList('dog\ndog, cat\ncat')).toEqual([
      'dog',
      'cat',
    ]);
  });

  it('returns an empty array for empty or whitespace-only input', () => {
    expect(parseCustomWordList('')).toEqual([]);
    expect(parseCustomWordList('   \n , ,  ')).toEqual([]);
  });

  it('handles a mix of spacing and separators', () => {
    expect(
      parseCustomWordList(' \n one,two\n\n three , four,one ')
    ).toEqual(['one', 'two', 'three', 'four']);
  });
});
