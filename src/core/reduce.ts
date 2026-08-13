import type { Action, Config, GameState, ReduceCtx, Team, TeamId, TurnState } from './types';
import { movePawn, spaceNumberAt } from './board';
import { wordAt } from './deck';

const DEFAULT_CONFIG: Config = {
  timerSec: 60,
  exactFinish: false,
  skipPenalty: true,
  firstWordNum: 1,
  boardSize: 45,
  stealingSpaces: [12, 24, 36],
  maxTeams: 4,
};

export function initialState(partialConfig?: Partial<Config>): GameState {
  return {
    phase: 'lobby',
    config: { ...DEFAULT_CONFIG, ...partialConfig },
    teams: {},
    order: [],
    deckSeed: 0,
    turn: null,
    timeoutWord: null,
    lastResult: null,
    winner: null,
  };
}

function isValidConfigField(key: keyof Config, value: unknown): boolean {
  switch (key) {
    case 'firstWordNum':
      return typeof value === 'number' && value >= 1 && value <= 8 && Number.isInteger(value);
    case 'timerSec':
      return typeof value === 'number' && value > 0 && value <= 3600;
    case 'boardSize':
      return typeof value === 'number' && value > 0 && value <= 200 && Number.isInteger(value);
    case 'maxTeams':
      return typeof value === 'number' && value >= 2 && value <= 8 && Number.isInteger(value);
    case 'stealingSpaces':
      return Array.isArray(value) && value.every((v) => typeof v === 'number');
    case 'exactFinish':
    case 'skipPenalty':
      return typeof value === 'boolean';
    default:
      return true;
  }
}

/** Advance to the next 8-word card derived from the current turn's spaceNumber. */
function advanceTurnWord(
  turn: TurnState,
  deck: string[],
): { cardIndex: number; currentWord: string | null } {
  const cardIndex = turn.cardIndex + 1;
  return { cardIndex, currentWord: wordAt(deck, cardIndex, turn.spaceNumber) };
}

/**
 * Resolve the current turn: compute movement, apply it to the board, run the
 * win check, and either declare a winner or advance to the next team's turn
 * (phase -> 'result').
 */
function doResolve(state: GameState, ctx: ReduceCtx): GameState {
  const turn = state.turn;
  if (!turn) return state;
  const config = state.config;
  const order = state.order;
  const moved: Record<TeamId, number> = {};
  const crossed: Record<TeamId, boolean> = {};
  const teams: Record<TeamId, Team> = { ...state.teams };

  const apply = (teamId: TeamId, delta: number): void => {
    const t = teams[teamId];
    if (!t) return;
    const r = movePawn(t.pawnPos, delta, config);
    teams[teamId] = { ...t, pawnPos: r.to };
    moved[teamId] = (moved[teamId] ?? 0) + (r.to - t.pawnPos);
    if (r.crossedStealing) crossed[teamId] = true;
  };

  if (turn.type === 'normal') {
    const net = turn.correct - turn.mistakes - (config.skipPenalty ? turn.skips : 0);
    apply(turn.teamId, net);
    // Timeout-steal awards are tracked in turn.awards even on normal turns.
    for (const [tid, amt] of Object.entries(turn.awards)) {
      if (amt > 0) apply(tid, amt);
    }
  } else {
    for (const tid of order) {
      apply(tid, turn.awards[tid] ?? 0);
    }
  }

  for (const tid of order) {
    const t = teams[tid];
    if (t && crossed[tid]) teams[tid] = { ...t, nextTurnStealing: true };
  }

  const winCond = (p: number): boolean =>
    config.exactFinish ? p === config.boardSize : p >= config.boardSize;
  let winner: TeamId | null = null;
  for (const tid of order) {
    if (winCond(teams[tid].pawnPos)) {
      winner = tid;
      break;
    }
  }

  if (winner !== null) {
    return {
      ...state,
      teams,
      turn: null,
      phase: 'gameOver',
      winner,
      lastResult: { moved },
      timeoutWord: null,
    };
  }

  const curIdx = order.indexOf(turn.teamId);
  const next = order[(curIdx + 1) % order.length];
  const nextTeam = teams[next];
  const newTurn: TurnState = {
    type: nextTeam.nextTurnStealing ? 'stealing' : 'normal',
    teamId: next,
    spaceNumber: spaceNumberAt(nextTeam.pawnPos, config.firstWordNum),
    cardIndex: turn.cardIndex, // carried over (monotonic)
    correct: 0,
    mistakes: 0,
    skips: 0,
    awards: {},
    currentWord: null,
    currentResolved: false,
    endsAt: ctx.now + state.config.timerSec * 1000, // stealing turns need a real deadline too
  };
  teams[next] = { ...nextTeam, nextTurnStealing: false };

  return {
    ...state,
    teams,
    turn: newTurn,
    phase: 'result',
    lastResult: { moved },
    timeoutWord: null,
  };
}

/**
 * The reducer is TOTAL: any action that is invalid in the current state is a
 * no-op that returns the SAME state object reference unchanged.
 */
export function reduce(state: GameState, action: Action, ctx: ReduceCtx): GameState {
  switch (action.type) {
    case 'joinTeam': {
      if (state.phase !== 'lobby') return state;
      const team = action.team;
      if (state.teams[team.id]) return state;
      if (state.order.length >= state.config.maxTeams) return state;
      return {
        ...state,
        teams: { ...state.teams, [team.id]: team },
        order: [...state.order, team.id],
      };
    }
    case 'leaveTeam': {
      if (state.phase !== 'lobby') return state;
      const teamId = action.teamId;
      if (!state.teams[teamId]) return state;
      const teams = { ...state.teams };
      delete teams[teamId];
      return { ...state, teams, order: state.order.filter((id) => id !== teamId) };
    }
    case 'setConfig': {
      if (state.phase !== 'lobby') return state;
      for (const [k, v] of Object.entries(action.config)) {
        if (!isValidConfigField(k as keyof Config, v)) return state;
      }
      return { ...state, config: { ...state.config, ...action.config } };
    }
    case 'startGame': {
      if (state.phase !== 'lobby') return state;
      if (state.order.length < 2) return state;
      if (ctx.deck.length < 8) return state; // a playable deck needs at least one 8-word card
      const first = state.order[0];
      const spaceNumber = spaceNumberAt(0, state.config.firstWordNum);
      const turn: TurnState = {
        type: 'normal',
        teamId: first,
        spaceNumber,
        cardIndex: 0,
        correct: 0,
        mistakes: 0,
        skips: 0,
        awards: {},
        currentWord: wordAt(ctx.deck, 0, spaceNumber),
        currentResolved: false,
        endsAt: ctx.now + state.config.timerSec * 1000,
      };
      return {
        ...state,
        deckSeed: action.deckSeed,
        turn,
        phase: 'explain',
        lastResult: null,
        timeoutWord: null,
        winner: null,
      };
    }
    case 'wordCorrect': {
      if (state.phase !== 'explain') return state;
      const turn = state.turn;
      if (!turn || turn.type !== 'normal') return state;
      if (turn.currentWord === null) return state;
      if (turn.currentResolved) return state; // current word already resolved — no double-award
      const { cardIndex, currentWord } = advanceTurnWord(turn, ctx.deck);
      return {
        ...state,
        turn: { ...turn, correct: turn.correct + 1, cardIndex, currentWord, currentResolved: false },
      };
    }
    case 'wordSkip': {
      if (state.phase !== 'explain') return state;
      const turn = state.turn;
      if (!turn || turn.type !== 'normal') return state;
      if (turn.currentWord === null) return state;
      if (turn.currentResolved) return state; // current word already resolved — no double-award
      const { cardIndex, currentWord } = advanceTurnWord(turn, ctx.deck);
      return {
        ...state,
        turn: { ...turn, skips: turn.skips + 1, cardIndex, currentWord, currentResolved: false },
      };
    }
    case 'stealWordCorrect': {
      if (state.phase !== 'explain') return state;
      const turn = state.turn;
      if (!turn || turn.type !== 'stealing') return state;
      if (!state.teams[action.winnerId]) return state;
      if (turn.currentWord === null) return state;
      if (turn.currentResolved) return state; // current word already resolved — no double-award
      const { cardIndex, currentWord } = advanceTurnWord(turn, ctx.deck);
      return {
        ...state,
        turn: {
          ...turn,
          awards: { ...turn.awards, [action.winnerId]: (turn.awards[action.winnerId] ?? 0) + 1 },
          cardIndex,
          currentWord,
          currentResolved: false,
        },
      };
    }
    case 'stealWordNone': {
      if (state.phase !== 'explain') return state;
      const turn = state.turn;
      if (!turn || turn.type !== 'stealing') return state;
      if (turn.currentWord === null) return state;
      if (turn.currentResolved) return state; // current word already resolved — no double-award
      const { cardIndex, currentWord } = advanceTurnWord(turn, ctx.deck);
      return {
        ...state,
        turn: { ...turn, cardIndex, currentWord, currentResolved: false },
      };
    }
    case 'timerExpired': {
      if (state.phase !== 'explain') return state;
      const turn = state.turn;
      if (!turn) return state;
      if (turn.type === 'normal') {
        if (turn.endsAt === null || ctx.now < turn.endsAt) return state;
        if (turn.currentWord !== null && !turn.currentResolved) {
          return {
            ...state,
            phase: 'timeoutSteal',
            timeoutWord: turn.currentWord,
            turn: { ...turn, currentWord: null, currentResolved: true },
          };
        }
        return doResolve(state, ctx);
      }
      // stealing turn: expiry simply resolves (an open word is unawarded).
      return doResolve(state, ctx);
    }
    case 'timeoutAward': {
      if (state.phase !== 'timeoutSteal') return state;
      const winnerId = action.winnerId;
      let turn = state.turn;
      if (winnerId !== null) {
        if (!state.teams[winnerId]) return state;
        if (turn) {
          turn = { ...turn, awards: { ...turn.awards, [winnerId]: (turn.awards[winnerId] ?? 0) + 1 } };
        }
      }
      return doResolve({ ...state, turn, timeoutWord: null }, ctx);
    }
    case 'resolve':
    case 'endTurnEarly': {
      if (state.phase !== 'explain') return state;
      if (!state.turn) return state;
      return doResolve(state, ctx);
    }
    // Host escape hatch for the stall family: `result` can otherwise only be
    // advanced by the next team and `timeoutSteal` only resolved by the
    // explainer, so a dead/departed device leaves those phases stuck forever.
    // `hostResolve` lets the host resolve the pending turn in either phase.
    case 'hostResolve': {
      if (state.phase !== 'result' && state.phase !== 'timeoutSteal') return state;
      if (!state.turn) return state;
      return doResolve(state, ctx);
    }
    case 'advanceTurn': {
      if (state.phase !== 'result') return state;
      const turn = state.turn;
      if (!turn) return state;
      const endsAt = ctx.now + state.config.timerSec * 1000; // both turn types get a fresh deadline
      return {
        ...state,
        turn: {
          ...turn,
          endsAt,
          currentWord: wordAt(ctx.deck, turn.cardIndex, turn.spaceNumber),
          currentResolved: false,
        },
        phase: 'explain',
        lastResult: null,
      };
    }
    case 'endGame': {
      if (state.phase === 'lobby' || state.phase === 'gameOver') return state;
      const leader =
        state.order
          .filter((id) => state.teams[id] != null)
          .sort((a, b) => state.teams[b].pawnPos - state.teams[a].pawnPos)[0] ?? null;
      return { ...state, phase: 'gameOver', winner: leader, turn: null, lastResult: null, timeoutWord: null };
    }
    default:
      return state;
  }
}
