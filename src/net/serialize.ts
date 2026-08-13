/**
 * Serialization layer between the PURE core `GameState` and the canonical RTDB
 * shape under `rooms/{code}/…`.
 *
 * `toRTDB` produces a flat map of dotted Firebase paths (e.g. `meta/state`,
 * `teams/{id}/pawnPos`) suitable for a single `update()` multi-location write.
 * `fromRTDB` is defensive: it coerces any partial / malformed snapshot back to
 * a valid `GameState`, using `initialState` from the core as the base.
 *
 * Round-trip `fromRTDB(toRTDB(state))` is an identity for any valid `state`.
 * Note: `joinedAt` (and the meta `lang`/`deckSource`/`hostUid`/`createdAt` and
 * the custom `deck/words`) live only in RTDB — they are set at create/join and
 * preserved across dispatches because `toRTDB` never rewrites them. They are
 * surfaced through {@link roomMeta} for the store's deck derivation.
 */
import type { GameState, Team, TurnState, Phase, TeamColor } from '../core';
import { initialState } from '../core';
import type { DeckLang } from '../data/decks';

export type DeckSource = 'bundled:he' | 'bundled:en' | 'custom';

export interface RoomMeta {
  lang: DeckLang;
  deckSource: DeckSource;
  deckWords: string[];
  createdAt: number;
  /** uid of the room creator (host). Optional so pre-existing shapes / tests
   * that don't supply it stay type-clean; the store defaults it to ''. */
  hostUid?: string;
}

const PHASES: readonly Phase[] = ['lobby', 'explain', 'timeoutSteal', 'result', 'gameOver'];
const COLORS: readonly TeamColor[] = ['orange', 'blue', 'teal', 'violet'];

function isRec(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function numOr(v: unknown, dflt: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : dflt;
}
function strOr(v: unknown, dflt: string): string {
  return typeof v === 'string' ? v : dflt;
}
function boolOr(v: unknown, dflt: boolean): boolean {
  return typeof v === 'boolean' ? v : dflt;
}

/** Coarse room state mirrored into `meta.state`. */
export function coarseState(phase: Phase): 'lobby' | 'playing' | 'ended' {
  if (phase === 'lobby') return 'lobby';
  if (phase === 'gameOver') return 'ended';
  return 'playing';
}

function coarseToPhase(coarse: unknown): Phase {
  if (coarse === 'lobby') return 'lobby';
  if (coarse === 'ended') return 'gameOver';
  if (coarse === 'playing') return 'explain';
  return 'lobby';
}

/**
 * Serializes a valid `GameState` into a flat dotted-path update payload.
 * Teams are written field-by-field (never as a whole node) so the RTDB-only
 * `joinedAt` on each team node is preserved across dispatches, and a vanished
 * team is expressed as `teams/{id}: null` (deletion) by the caller.
 */
export function toRTDB(state: GameState): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    'meta/state': coarseState(state.phase),
    'meta/order': state.order,
    'meta/deckSeed': state.deckSeed,
    config: state.config,
    'game/phase': state.phase,
    'game/winner': state.winner,
    'game/timeoutWord': state.timeoutWord,
    'game/lastResult': state.lastResult,
  };

  for (const tid of Object.keys(state.teams)) {
    const t = state.teams[tid];
    payload[`teams/${tid}/name`] = t.name;
    payload[`teams/${tid}/color`] = t.color;
    payload[`teams/${tid}/icon`] = t.icon;
    payload[`teams/${tid}/pawnPos`] = t.pawnPos;
    payload[`teams/${tid}/present`] = t.present;
    payload[`teams/${tid}/nextTurnStealing`] = t.nextTurnStealing;
  }

  if (state.turn === null) {
    payload.turn = null;
  } else {
    const turn = state.turn;
    payload.turn = {
      teamId: turn.teamId,
      type: turn.type,
      spaceNumber: turn.spaceNumber,
      cardIndex: turn.cardIndex,
      correct: turn.correct,
      mistakes: turn.mistakes,
      skips: turn.skips,
      awards: turn.awards,
      currentWord: turn.currentWord,
      currentResolved: turn.currentResolved,
      endsAt: turn.endsAt,
    };
  }

  return payload;
}

/** Team ids present in a `GameState` (used to compute deletions on write). */
export function teamIds(state: GameState): string[] {
  return Object.keys(state.teams);
}

function teamFromNode(id: string, raw: Record<string, unknown>): Team {
  const color = COLORS.includes(raw.color as TeamColor)
    ? (raw.color as TeamColor)
    : 'orange';
  return {
    id,
    name: strOr(raw.name, ''),
    color,
    icon: strOr(raw.icon, ''),
    pawnPos: Math.max(0, Math.floor(numOr(raw.pawnPos, 0))),
    present: boolOr(raw.present, false),
    nextTurnStealing: boolOr(raw.nextTurnStealing, false),
  };
}

function normAwards(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isRec(v)) {
    for (const [id, n] of Object.entries(v)) {
      if (typeof n === 'number' && n > 0) out[id] = Math.floor(n);
    }
  }
  return out;
}

function normMoved(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isRec(v)) {
    for (const [id, n] of Object.entries(v)) {
      if (typeof n === 'number' && n !== 0) out[id] = Math.floor(n);
    }
  }
  return out;
}

function turnFromNode(raw: Record<string, unknown>): TurnState {
  return {
    teamId: strOr(raw.teamId, ''),
    type: raw.type === 'stealing' ? 'stealing' : 'normal',
    spaceNumber: Math.min(8, Math.max(1, Math.floor(numOr(raw.spaceNumber, 1)))),
    cardIndex: Math.max(0, Math.floor(numOr(raw.cardIndex, 0))),
    correct: Math.max(0, Math.floor(numOr(raw.correct, 0))),
    mistakes: Math.max(0, Math.floor(numOr(raw.mistakes, 0))),
    skips: Math.max(0, Math.floor(numOr(raw.skips, 0))),
    awards: normAwards(raw.awards),
    currentWord: typeof raw.currentWord === 'string' ? raw.currentWord : null,
    currentResolved: boolOr(raw.currentResolved, false),
    endsAt: numOr(raw.endsAt, 0) > 0 ? (raw.endsAt as number) : null,
  };
}

/**
 * Defensively reconstructs a `GameState` from an RTDB snapshot value
 * (`snapshot.val()`). Missing or malformed nodes fall back to `initialState`
 * defaults. Never throws on unexpected shapes.
 */
export function fromRTDB(snapshot: unknown): GameState {
  const base = initialState();
  if (!isRec(snapshot)) return base;

  const meta = isRec(snapshot.meta) ? snapshot.meta : {};
  const game = isRec(snapshot.game) ? snapshot.game : {};
  const cfg = isRec(snapshot.config) ? snapshot.config : {};
  const teamsRaw = isRec(snapshot.teams) ? snapshot.teams : {};
  const turnRaw = isRec(snapshot.turn) ? snapshot.turn : null;

  const state: GameState = { ...base };

  // config — overlay only the known, valid fields.
  state.config = {
    ...base.config,
    timerSec: numOr(cfg.timerSec, base.config.timerSec),
    exactFinish: boolOr(cfg.exactFinish, base.config.exactFinish),
    skipPenalty: boolOr(cfg.skipPenalty, base.config.skipPenalty),
    firstWordNum: Math.min(8, Math.max(1, Math.floor(numOr(cfg.firstWordNum, base.config.firstWordNum)))),
    boardSize: Math.max(0, Math.floor(numOr(cfg.boardSize, base.config.boardSize))),
    stealingSpaces: Array.isArray(cfg.stealingSpaces)
      ? cfg.stealingSpaces.filter((n): n is number => typeof n === 'number')
      : base.config.stealingSpaces,
    maxTeams: Math.max(2, Math.floor(numOr(cfg.maxTeams, base.config.maxTeams))),
  };

  // phase — fine-grained wins; coarse `meta.state` is the fallback.
  const rawPhase = game.phase;
  state.phase = PHASES.includes(rawPhase as Phase) ? (rawPhase as Phase) : coarseToPhase(meta.state);

  // meta deps.
  state.deckSeed = numOr(meta.deckSeed, base.deckSeed);
  state.order = Array.isArray(meta.order) && meta.order.every((x) => typeof x === 'string')
    ? (meta.order as string[])
    : base.order;

  // teams — each node key is re-attached as the team's `id`.
  const teams: Record<string, Team> = {};
  for (const [id, raw] of Object.entries(teamsRaw)) {
    if (isRec(raw)) teams[id] = teamFromNode(id, raw);
  }
  state.teams = teams;

  // turn.
  state.turn = turnRaw ? turnFromNode(turnRaw) : null;

  // game.
  state.timeoutWord = typeof game.timeoutWord === 'string' ? game.timeoutWord : null;
  state.winner = typeof game.winner === 'string' ? game.winner : null;
  state.lastResult = isRec(game.lastResult) ? { moved: normMoved(game.lastResult.moved) } : null;

  return state;
}

/**
 * Extracts the RTDB-only metadata the store needs to derive the word deck:
 * the room language, deck source (bundled vs custom) and, for custom decks,
 * the raw word list. Created-at is surfaced for clock-offset computation.
 */
export function roomMeta(snapshot: unknown): RoomMeta {
  const s = isRec(snapshot) ? snapshot : {};
  const meta = isRec(s.meta) ? s.meta : {};
  const deckNode = isRec(s.deck) ? s.deck : {};

  const lang: DeckLang = meta.lang === 'he' || meta.lang === 'en' ? meta.lang : 'en';
  let deckSource: DeckSource;
  if (meta.deckSource === 'bundled:he' || meta.deckSource === 'bundled:en') {
    deckSource = meta.deckSource;
  } else if (meta.deckSource === 'custom') {
    deckSource = 'custom';
  } else {
    deckSource = `bundled:${lang}` as DeckSource;
  }

  const deckWords = Array.isArray(deckNode.words)
    ? deckNode.words.filter((w): w is string => typeof w === 'string')
    : [];

  return { lang, deckSource, deckWords, createdAt: numOr(meta.createdAt, 0), hostUid: strOr(meta.hostUid, '') };
}