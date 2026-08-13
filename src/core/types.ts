export type TeamId = string;
export type Phase = 'lobby' | 'explain' | 'timeoutSteal' | 'result' | 'gameOver';
export type TurnType = 'normal' | 'stealing';
export type TeamColor = 'orange' | 'blue' | 'teal' | 'violet';

export interface Team {
  id: TeamId;
  name: string;
  color: TeamColor;
  icon: string; // icon key (free string for now)
  pawnPos: number; // 0 = start, boardSize = finish
  present: boolean;
  nextTurnStealing: boolean;
}

export interface Config {
  timerSec: number; // default 60
  exactFinish: boolean; // default false
  skipPenalty: boolean; // default true
  firstWordNum: number; // 1..8, default 1 (used only when pawn is on Start, pos 0)
  boardSize: number; // finish position; default 45
  stealingSpaces: number[]; // positions (1-based) that trigger a stealing turn; default [12, 24, 36]
  maxTeams: number; // default 4
}

export interface TurnState {
  type: TurnType;
  teamId: TeamId;
  spaceNumber: number; // 1..8
  cardIndex: number; // monotonic card counter over the shuffled deck
  correct: number;
  mistakes: number;
  skips: number;
  awards: Record<TeamId, number>; // stealing turns only (and timeout-steal awards on normal turns)
  currentWord: string | null;
  currentResolved: boolean;
  endsAt: number | null; // absolute epoch ms (every turn has a deadline)
}

export interface GameState {
  phase: Phase;
  config: Config;
  teams: Record<TeamId, Team>;
  order: TeamId[]; // turn order (array of team ids)
  deckSeed: number;
  turn: TurnState | null;
  timeoutWord: string | null; // open word during 'timeoutSteal'
  lastResult: { moved: Record<TeamId, number> } | null;
  winner: TeamId | null;
}

export type Action =
  | { type: 'joinTeam'; team: Team }
  | { type: 'leaveTeam'; teamId: TeamId }
  | { type: 'setConfig'; config: Partial<Config> }
  | { type: 'startGame'; deckSeed: number }
  | { type: 'wordCorrect' }
  | { type: 'wordSkip' } // mistake or skip (both −1 on normal turns)
  | { type: 'stealWordCorrect'; winnerId: TeamId }
  | { type: 'stealWordNone' }
  | { type: 'timerExpired' }
  | { type: 'timeoutAward'; winnerId: TeamId | null }
  | { type: 'resolve' }
  | { type: 'advanceTurn' }
  | { type: 'endTurnEarly' }
  | { type: 'endGame' }
  // Host-only escape that resolves the current turn in `result` / `timeoutSteal`
  // — phases that otherwise only the next team (result) or the explainer
  // (timeoutSteal) can advance, so a dead device left them permanently stuck.
  | { type: 'hostResolve' };

export interface ReduceCtx {
  now: number; // epoch ms, injected for timer checks (required for timerExpired/advanceTurn)
  deck: string[]; // shuffled word deck (required for actions that advance the word)
}
