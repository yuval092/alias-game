/**
 * Parses a user-pasted custom word list into a clean, de-duplicated array.
 *
 * Supports newline-separated and/or comma-separated input, trims surrounding
 * whitespace, drops empty entries, and removes duplicate words (first
 * occurrence wins). Returns a fresh array — safe to feed into a custom deck.
 */
export function parseCustomWordList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  // Split on newlines or commas; trim each token and drop empties.
  const tokens = text.split(/[\n,]/);
  for (const raw of tokens) {
    const word = raw.trim();
    if (word.length === 0) continue;
    if (seen.has(word)) continue;
    seen.add(word);
    out.push(word);
  }

  return out;
}
