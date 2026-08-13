import { describe, it, expect } from 'vitest';
import { initialState, reduce } from '../../src/core/reduce';
import type { GameState, ReduceCtx, Team, TeamId } from '../../src/core/types';

const NOW = 5_000_000;
const DECK = Array.from({ length: 16 }, (_, i) => `w${i}`);
const BASE_CONFIG = { boardSize: 45, stealingSpaces: [12, 24, 36], firstWordNum: 1, timerSec: 60 };

function team(id: TeamId, pos = 0): Team {
  return {
    id,
    name: id,
    color: 'orange',
    icon: 'star',
    pawnPos: pos,
    present: true,
    nextTurnStealing: false,
  };
}

function ct(deck: string[] = DECK, now = NOW): ReduceCtx {
  return { now, deck };
}

function joinAll(s: GameState, ids: TeamId[], c: ReduceCtx): GameState {
  let r = s;
  for (const id of ids) r = reduce(r, { type: 'joinTeam', team: team(id) }, c);
  return r;
}

function start(s: GameState, c: ReduceCtx, seed = 1): GameState {
  return reduce(s, { type: 'startGame', deckSeed: seed }, c);
}

function setup(config: Partial<GameState['config']> = {}): GameState {
  const c = ct();
  let s = initialState({ ...BASE_CONFIG, ...config });
  s = joinAll(s, ['a', 'b'], c);
  s = start(s, c);
  return s;
}

/** A playable state forced into a stealing turn for team `a`. */
function stealSetup(): GameState {
  const c = ct();
  let s = initialState({ ...BASE_CONFIG, stealingSpaces: [] });
  s = joinAll(s, ['a', 'b'], c);
  s = start(s, c);
  return { ...s, turn: { ...s.turn!, type: 'stealing' as const } };
}

describe('lobby', () => {
  it('initial state is lobby with no teams', () => {
    const s = initialState();
    expect(s.phase).toBe('lobby');
    expect(s.teams).toEqual({});
    expect(s.order).toEqual([]);
    expect(s.turn).toBeNull();
    expect(s.config.timerSec).toBe(60);
    expect(s.config.boardSize).toBe(45);
    expect(s.config.firstWordNum).toBe(1);
    expect(s.config.maxTeams).toBe(4);
  });

  it('joinTeam adds team to teams and order', () => {
    const c = ct();
    let s = initialState();
    s = reduce(s, { type: 'joinTeam', team: team('a') }, c);
    expect(s.teams.a.name).toBe('a');
    expect(s.order).toEqual(['a']);
  });

  it('duplicate join is a no-op', () => {
    const c = ct();
    let s = initialState();
    s = reduce(s, { type: 'joinTeam', team: team('a') }, c);
    const r = reduce(s, { type: 'joinTeam', team: team('a') }, c);
    expect(r).toBe(s);
  });

  it('respects maxTeams', () => {
    const c = ct();
    let s = initialState();
    s = reduce(s, { type: 'setConfig', config: { maxTeams: 2 } }, c);
    s = reduce(s, { type: 'joinTeam', team: team('a') }, c);
    s = reduce(s, { type: 'joinTeam', team: team('b') }, c);
    const r = reduce(s, { type: 'joinTeam', team: team('c') }, c);
    expect(r).toBe(s);
    expect(s.order).toEqual(['a', 'b']);
  });

  it('leaveTeam removes the team', () => {
    const c = ct();
    let s = initialState();
    s = reduce(s, { type: 'joinTeam', team: team('a') }, c);
    s = reduce(s, { type: 'joinTeam', team: team('b') }, c);
    s = reduce(s, { type: 'leaveTeam', teamId: 'a' }, c);
    expect(s.teams.a).toBeUndefined();
    expect(s.order).toEqual(['b']);
  });

  it('setConfig validates invalid fields and applies valid ones', () => {
    const c = ct();
    const s = initialState();
    expect(reduce(s, { type: 'setConfig', config: { boardSize: 0 } }, c)).toBe(s);
    expect(reduce(s, { type: 'setConfig', config: { firstWordNum: 9 } }, c)).toBe(s);
    expect(reduce(s, { type: 'setConfig', config: { timerSec: -1 } }, c)).toBe(s);
    expect(reduce(s, { type: 'setConfig', config: { maxTeams: 1 } }, c)).toBe(s);
    expect(reduce(s, { type: 'setConfig', config: { maxTeams: 9 } }, c)).toBe(s);
    const r = reduce(s, { type: 'setConfig', config: { firstWordNum: 4, timerSec: 90 } }, c);
    expect(r.config.firstWordNum).toBe(4);
    expect(r.config.timerSec).toBe(90);
  });

  it('startGame with fewer than 2 teams is a no-op', () => {
    const c = ct();
    let s = initialState();
    s = reduce(s, { type: 'joinTeam', team: team('a') }, c);
    const r = reduce(s, { type: 'startGame', deckSeed: 1 }, c);
    expect(r).toBe(s);
    expect(s.phase).toBe('lobby');
  });

  it('startGame with fewer than 8 words is a no-op (unscoreable deck)', () => {
    const c = ct([]);
    let s = initialState({ ...BASE_CONFIG });
    s = joinAll(s, ['a', 'b'], c);
    // Empty deck -> rejected.
    expect(reduce(s, { type: 'startGame', deckSeed: 1 }, c)).toBe(s);
    // Undersized (7 words) -> rejected too.
    const c7 = ct(Array.from({ length: 7 }, (_, i) => `w${i}`));
    expect(reduce(s, { type: 'startGame', deckSeed: 1 }, c7)).toBe(s);
  });

  it('startGame initializes the first turn', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG, timerSec: 90, firstWordNum: 4 });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    expect(s.phase).toBe('explain');
    expect(s.deckSeed).toBe(1);
    expect(s.turn!.teamId).toBe('a');
    expect(s.turn!.type).toBe('normal');
    expect(s.turn!.spaceNumber).toBe(4); // pos 0 -> firstWordNum
    expect(s.turn!.cardIndex).toBe(0);
    expect(s.turn!.correct).toBe(0);
    expect(s.turn!.currentWord).toBe(DECK[3]); // wordAt(deck, 0, 4)
    expect(s.turn!.endsAt).toBe(NOW + 90 * 1000);
    expect(s.turn!.awards).toEqual({});
  });
});

describe('normal turn word flow', () => {
  it('wordCorrect increments correct and advances to the next card', () => {
    const c = ct();
    let s = setup();
    expect(s.turn!.currentWord).toBe(DECK[0]);
    s = reduce(s, { type: 'wordCorrect' }, c);
    expect(s.turn!.correct).toBe(1);
    expect(s.turn!.cardIndex).toBe(1);
    expect(s.turn!.currentWord).toBe(DECK[8]); // wordAt(deck, 1, 1)
    expect(s.turn!.spaceNumber).toBe(1); // stays fixed
    expect(s.turn!.currentResolved).toBe(false);
  });

  it('wordSkip increments skips and advances the word', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'wordSkip' }, c);
    expect(s.turn!.skips).toBe(1);
    expect(s.turn!.cardIndex).toBe(1);
    expect(s.turn!.currentWord).toBe(DECK[8]);
    expect(s.turn!.correct).toBe(0);
  });

  it('spaceNumber stays fixed across the whole turn', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'wordCorrect' }, c);
    s = reduce(s, { type: 'wordCorrect' }, c);
    s = reduce(s, { type: 'wordSkip' }, c);
    expect(s.turn!.spaceNumber).toBe(1);
    expect(s.turn!.correct).toBe(2);
    expect(s.turn!.skips).toBe(1);
    expect(s.turn!.cardIndex).toBe(3);
    expect(s.turn!.currentWord).toBe(DECK[8]); // card 3 wraps to card 1 -> index 8
  });

  it('endTurnEarly aliases resolve', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'endTurnEarly' }, c);
    expect(s.phase).toBe('result');
  });
});

describe('stealing turn flow', () => {
  it('stealWordCorrect awards +1 to the named team and advances the word', () => {
    const c = ct();
    const s0 = stealSetup();
    expect(s0.turn!.currentWord).toBe(DECK[0]);
    const s = reduce(s0, { type: 'stealWordCorrect', winnerId: 'b' }, c);
    expect(s.turn!.awards.b).toBe(1);
    expect(s.turn!.cardIndex).toBe(1);
    expect(s.turn!.currentWord).toBe(DECK[8]); // wordAt(deck, 1, 1)
  });

  it('stealWordNone awards nobody but advances the word', () => {
    const c = ct();
    const s0 = stealSetup();
    const s = reduce(s0, { type: 'stealWordNone' }, c);
    expect(s.turn!.awards).toEqual({});
    expect(s.turn!.cardIndex).toBe(1);
  });

  it('stealWordCorrect with an unknown winnerId is a no-op', () => {
    const c = ct();
    const s0 = stealSetup();
    const s = reduce(s0, { type: 'stealWordCorrect', winnerId: 'nope' }, c);
    expect(s).toBe(s0);
  });

  it('a stealing turn resolve moves each team by its awards (no skip penalty)', () => {
    const c = ct();
    let s = stealSetup();
    s = reduce(s, { type: 'stealWordCorrect', winnerId: 'b' }, c);
    s = reduce(s, { type: 'stealWordCorrect', winnerId: 'a' }, c);
    s = reduce(s, { type: 'stealWordCorrect', winnerId: 'b' }, c);
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.teams.b.pawnPos).toBe(2);
    expect(s.teams.a.pawnPos).toBe(1);
    expect(s.phase).toBe('result');
  });

  it('a stealing turn gets a real deadline so it can expire (C2)', () => {
    const c = ct();
    // Reach a genuine stealing turn through the full state machine.
    let s = initialState({ ...BASE_CONFIG, stealingSpaces: [1] });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, turn: { ...s.turn!, correct: 2 } };
    s = reduce(s, { type: 'resolve' }, c); // a crosses -> flagged; next is b, phase result
    s = reduce(s, { type: 'advanceTurn' }, c); // b explains
    s = reduce(s, { type: 'resolve' }, c); // b moves 0 -> next is a (stealing), phase result
    s = reduce(s, { type: 'advanceTurn' }, c); // a stealing, explain

    expect(s.turn!.type).toBe('stealing');
    // It must carry an absolute deadline, like a normal turn.
    expect(s.turn!.endsAt).not.toBeNull();
    // And it must expire into a resolved result rather than soft-lock forever.
    const s2 = reduce(s, { type: 'timerExpired' }, ct(DECK, s.turn!.endsAt! + 1));
    expect(s2.phase).toBe('result');
  });
});

describe('timer', () => {
  it('timerExpired before the deadline is a no-op', () => {
    const s0 = setup();
    const s = reduce(s0, { type: 'timerExpired' }, ct(DECK, NOW - 1000));
    expect(s).toBe(s0);
  });

  it('timerExpired with now below endsAt is a no-op even if a word is open', () => {
    const s0 = setup();
    const s = reduce(s0, { type: 'timerExpired' }, ct(DECK, NOW + 50 * 1000)); // < NOW+60000
    expect(s).toBe(s0);
  });

  it('timerExpired mid-word -> timeoutSteal with the open word', () => {
    const s0 = setup(); // currentWord DECK[0], endsAt NOW+60000
    const s = reduce(s0, { type: 'timerExpired' }, ct(DECK, NOW + 100_000));
    expect(s.phase).toBe('timeoutSteal');
    expect(s.timeoutWord).toBe(DECK[0]);
    expect(s.turn!.currentWord).toBeNull();
  });

  it('timerExpired with no open word resolves', () => {
    let s = setup();
    s = { ...s, turn: { ...s.turn!, currentWord: null } }; // no open word mid-turn
    const s2 = reduce(s, { type: 'timerExpired' }, ct(DECK, NOW + 100_000));
    expect(s2.phase).toBe('result');
  });

  it('timerExpired on a stealing turn resolves regardless of now', () => {
    const c = ct();
    const s0 = stealSetup();
    const s = reduce(s0, { type: 'timerExpired' }, c);
    expect(s.phase).toBe('result');
  });
});

describe('timeoutAward', () => {
  it('awards +1 to the winner and resolves', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'timerExpired' }, ct(DECK, NOW + 100_000)); // timeoutSteal
    const s2 = reduce(s, { type: 'timeoutAward', winnerId: 'b' }, c);
    expect(s2.phase).toBe('result');
    expect(s2.teams.b.pawnPos).toBe(1);
    expect(s2.timeoutWord).toBeNull();
    expect(s2.teams.a.pawnPos).toBe(0);
  });

  it('null winner resolves without awarding anyone', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'timerExpired' }, ct(DECK, NOW + 100_000));
    const s2 = reduce(s, { type: 'timeoutAward', winnerId: null }, c);
    expect(s2.phase).toBe('result');
    expect(s2.teams.b.pawnPos).toBe(0);
    expect(s2.teams.a.pawnPos).toBe(0);
  });

  it('is a no-op outside timeoutSteal', () => {
    const c = ct();
    const s0 = setup();
    expect(reduce(s0, { type: 'timeoutAward', winnerId: 'b' }, c)).toBe(s0);
  });

  it('with an unknown winner is a no-op', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'timerExpired' }, ct(DECK, NOW + 100_000));
    expect(reduce(s, { type: 'timeoutAward', winnerId: 'ghost' }, c)).toBe(s);
  });
});

describe('resolve movement', () => {
  it('normal net = correct - skips - mistakes', () => {
    const c = ct();
    let s = setup();
    s = { ...s, turn: { ...s.turn!, correct: 4, skips: 1, mistakes: 1 } };
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.teams.a.pawnPos).toBe(2);
    expect(s.lastResult!.moved.a).toBe(2);
  });

  it('skipPenalty=false ignores skips', () => {
    const c = ct();
    let s = setup({ skipPenalty: false });
    s = { ...s, turn: { ...s.turn!, correct: 4, skips: 3 } };
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.teams.a.pawnPos).toBe(4);
  });

  it('movement clamps at 0 (cannot go below start)', () => {
    const c = ct();
    let s = setup();
    s = { ...s, turn: { ...s.turn!, correct: 0, skips: 5 } };
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.teams.a.pawnPos).toBe(0);
    expect(s.lastResult!.moved.a).toBe(0);
  });

  it('crossing a stealing space sets nextTurnStealing', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG, stealingSpaces: [1] });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, turn: { ...s.turn!, correct: 2 } };
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.teams.a.pawnPos).toBe(2);
    expect(s.teams.a.nextTurnStealing).toBe(true);
  });

  it('a stealing-space crossing makes the next appearance a stealing turn', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG, stealingSpaces: [1] });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, turn: { ...s.turn!, correct: 2 } };
    s = reduce(s, { type: 'resolve' }, c); // a crossed -> flagged, next is b (normal)
    expect(s.turn!.teamId).toBe('b');
    expect(s.turn!.type).toBe('normal');
    s = reduce(s, { type: 'advanceTurn' }, c);
    s = reduce(s, { type: 'resolve' }, c); // b plays (no movement), next is a (stealing)
    expect(s.turn!.teamId).toBe('a');
    expect(s.turn!.type).toBe('stealing');
    expect(s.teams.a.nextTurnStealing).toBe(false); // flag consumed
  });

  it('win detection sets winner and gameOver', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG, boardSize: 5 });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, teams: { ...s.teams, a: { ...s.teams.a, pawnPos: 4 } } };
    s = { ...s, turn: { ...s.turn!, correct: 1 } };
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.phase).toBe('gameOver');
    expect(s.winner).toBe('a');
    expect(s.turn).toBeNull();
    expect(s.lastResult!.moved.a).toBe(1);
  });

  it('exactFinish reflects overshoot instead of landing past finish', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG, boardSize: 10, exactFinish: true });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, teams: { ...s.teams, a: { ...s.teams.a, pawnPos: 9 } } };
    s = { ...s, turn: { ...s.turn!, correct: 3 } };
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.teams.a.pawnPos).toBe(8); // 9+3=12 -> reflect 20-12=8
    expect(s.phase).toBe('result'); // not a win
  });
});

describe('advanceTurn', () => {
  it('result -> explain, sets endsAt and materializes the next team word', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'wordCorrect' }, c); // cardIndex 1
    s = reduce(s, { type: 'resolve' }, c); // phase result, turn for b, cardIndex carried 1
    expect(s.phase).toBe('result');
    const s2 = reduce(s, { type: 'advanceTurn' }, c);
    expect(s2.phase).toBe('explain');
    expect(s2.turn!.teamId).toBe('b');
    expect(s2.turn!.endsAt).toBe(NOW + 60 * 1000);
    expect(s2.turn!.currentWord).toBe(DECK[8]); // wordAt(deck, 1, 1)
    expect(s2.lastResult).toBeNull();
  });
});

describe('invalid transitions return the same reference', () => {
  it('wordCorrect / advanceTurn / timeoutAward in lobby are no-ops', () => {
    const c = ct();
    const s0 = initialState();
    expect(reduce(s0, { type: 'wordCorrect' }, c)).toBe(s0);
    expect(reduce(s0, { type: 'advanceTurn' }, c)).toBe(s0);
    expect(reduce(s0, { type: 'timeoutAward', winnerId: null }, c)).toBe(s0);
  });

  it('wordCorrect with a null current word is a no-op', () => {
    const c0 = ct([]);
    let s = initialState({ ...BASE_CONFIG });
    s = joinAll(s, ['a', 'b'], c0);
    s = start(s, c0); // empty deck -> currentWord null
    expect(reduce(s, { type: 'wordCorrect' }, c0)).toBe(s);
    expect(reduce(s, { type: 'wordSkip' }, c0)).toBe(s);
  });

  it('double resolve is a no-op on the second call', () => {
    const c = ct();
    const s = setup();
    const r1 = reduce(s, { type: 'resolve' }, c);
    expect(r1.phase).toBe('result');
    expect(reduce(r1, { type: 'resolve' }, c)).toBe(r1);
  });

  it('joinTeam and setConfig are no-ops once the game has started', () => {
    const c = ct();
    const s = setup();
    expect(reduce(s, { type: 'joinTeam', team: team('c') }, c)).toBe(s);
    expect(reduce(s, { type: 'setConfig', config: { timerSec: 1 } }, c)).toBe(s);
  });
});

describe('endGame declares the leading team as winner', () => {
  it('gameOver with the leader set when the game is in progress', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, teams: { ...s.teams, a: { ...s.teams.a, pawnPos: 7 }, b: { ...s.teams.b, pawnPos: 4 } } };
    const end = reduce(s, { type: 'endGame' }, c);
    expect(end.phase).toBe('gameOver');
    expect(end.winner).toBe('a');
    expect(end.turn).toBeNull();
    expect(end.lastResult).toBeNull();
  });

  it('a tie is broken by turn order (first in order wins)', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, teams: { ...s.teams, a: { ...s.teams.a, pawnPos: 5 }, b: { ...s.teams.b, pawnPos: 5 } } };
    expect(reduce(s, { type: 'endGame' }, c).winner).toBe('a');
  });

  it('endGame in the lobby is a no-op', () => {
    const c = ct();
    const s0 = initialState();
    expect(reduce(s0, { type: 'endGame' }, c)).toBe(s0);
  });

  it('endGame from gameOver is a no-op (winner stays)', () => {
    const c = ct();
    let s = initialState({ ...BASE_CONFIG, boardSize: 5 });
    s = joinAll(s, ['a', 'b'], c);
    s = start(s, c);
    s = { ...s, teams: { ...s.teams, a: { ...s.teams.a, pawnPos: 5 } } };
    s = reduce(s, { type: 'resolve' }, c);
    expect(s.winner).toBe('a');
    expect(reduce(s, { type: 'endGame' }, c)).toBe(s);
  });
});

describe('hostResolve (host escape for stalled result/timeoutSteal)', () => {
  it('advances from `result`, skipping the next team whose device may be gone', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'resolve' }, c); // a resolves -> phase result, turn for b
    expect(s.phase).toBe('result');
    expect(s.turn!.teamId).toBe('b');
    const s2 = reduce(s, { type: 'hostResolve' }, c);
    expect(s2.phase).toBe('result');
    expect(s2.turn!.teamId).toBe('a'); // b's pending turn resolved (0 moved) -> next is a
    expect(s2.teams.a.pawnPos).toBe(0);
    expect(s2.teams.b.pawnPos).toBe(0);
  });

  it('resolves a stalled `timeoutSteal` (award to no one)', () => {
    const c = ct();
    let s = setup();
    s = reduce(s, { type: 'timerExpired' }, ct(DECK, NOW + 100_000)); // timeoutSteal
    expect(s.phase).toBe('timeoutSteal');
    const s2 = reduce(s, { type: 'hostResolve' }, c);
    expect(s2.phase).toBe('result');
    expect(s2.teams.a.pawnPos).toBe(0);
    expect(s2.teams.b.pawnPos).toBe(0);
  });

  it('is a no-op in explain and lobby', () => {
    const c = ct();
    const s0 = initialState();
    expect(reduce(s0, { type: 'hostResolve' }, c)).toBe(s0);
    const s = setup(); // explain phase
    expect(reduce(s, { type: 'hostResolve' }, c)).toBe(s);
  });
});
