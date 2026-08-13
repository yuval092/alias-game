import type { TeamColor } from '../core';

/** Map a TeamColor to its CSS custom-property token (colorblind-safe palette). */
export const TEAM_COLOR_VAR: Record<TeamColor, string> = {
  orange: 'var(--team-a)',
  blue: 'var(--team-b)',
  teal: 'var(--team-c)',
  violet: 'var(--team-d)',
};

/** Icon key -> emoji glyph shown on the pawn / avatar. */
export const ICON_EMOJI: Record<string, string> = {
  ship: '🚢',
  rocket: '🚀',
  crown: '👑',
  bolt: '⚡',
  star: '⭐',
};

export const ICON_KEYS = Object.keys(ICON_EMOJI);
export const TEAM_COLORS: TeamColor[] = ['orange', 'blue', 'teal', 'violet'];

/** 4–6 char, unguessable room code from a reduced alphabet (no I/O/0/1). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function randomRoomCode(len = 5): string {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

/** Vibration API wrapper — no-op where unsupported (e.g. iOS Safari). */
export function vibrate(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* ignore */
  }
}

/** Copy text to the clipboard with a legacy fallback. Resolves true on success. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return true;
  } catch {
    return false;
  }
}
