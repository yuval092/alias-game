import { readFileSync } from 'node:fs';
import { describe, expect, beforeAll, beforeEach, afterAll, it } from 'vitest';
import { initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';

const emulatorAvailable = Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST);
const HOST = 'uid-host';
const TEAM_A = 'uid-a';
const TEAM_B = 'uid-b';
const CODE = 'AAA11';
const BOARD_SIZE = 20;

let testEnv: RulesTestEnvironment;
const results: string[] = [];

function acting(uid: string | null) {
  return uid ? testEnv.authenticatedContext(uid) : testEnv.unauthenticatedContext();
}

/** Seed a lobby room (turn-less, like createRoom leaves it) with given teams. */
async function seedLobby(teams: string[] = [HOST]) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const teamsNode: Record<string, unknown> = {};
    for (const uid of teams) {
      teamsNode[uid] = {
        name: uid === HOST ? 'Host' : 'Player',
        color: 'orange',
        icon: '🦊',
        pawnPos: 0,
        present: true,
        joinedAt: 1,
        nextTurnStealing: false,
      };
    }
    await ctx.database().ref(`rooms/${CODE}`).set({
      meta: { createdAt: 1, hostUid: HOST, state: 'lobby', lang: 'he', deckSource: 'bundled:he', deckSeed: 7, order: teams },
      config: { timerSec: 60, exactFinish: false, skipPenalty: true, firstWordNum: 3, boardSize: BOARD_SIZE, stealingSpaces: [5, 12], maxTeams: 4 },
      teams: teamsNode,
      game: { phase: 'lobby', winner: null, lastResult: null, timeoutWord: null },
    });
  });
}

/** Exact joinRoom update payload from src/net/client.ts joinRoom. */
function joinPayload(uid: string) {
  return {
    [`teams/${uid}/name`]: 'Player',
    [`teams/${uid}/color`]: 'violet',
    [`teams/${uid}/icon`]: '🐙',
    [`teams/${uid}/pawnPos`]: 0,
    [`teams/${uid}/present`]: true,
    [`teams/${uid}/joinedAt`]: 99,
    [`teams/${uid}/nextTurnStealing`]: false,
  };
}

async function expectAllowed(name: string, fn: () => Promise<unknown>) {
  await fn();
  results.push(`ALLOWED | ${name}`);
}

async function expectDenied(name: string, fn: () => Promise<unknown>) {
  await expect(fn()).rejects.toThrow(/permission/i);
  results.push(`DENIED  | ${name}`);
}

/**
 * Joiner lifecycle (matches the 11:07 production failure report: a third team
 * could not join an existing room). Regression-locks the client's exact
 * joinRoom payloads against the production rules.
 */
describe.skipIf(!emulatorAvailable)('join lifecycle flow', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-alias',
      database: { rules: readFileSync('firebase/database.rules.json', 'utf8') },
    });
  });
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref().set(null);
    });
  });
  afterAll(async () => {
    console.log('\n=== JOIN FLOW RESULT ===');
    for (const r of results) console.log(r);
    await testEnv.cleanup();
  });

  it('host creates a room, then a second and THIRD team join (exact client payloads)', async () => {
    // 1. host createRoom exact payload
    await expectAllowed('host createRoom', () =>
      acting(HOST).database().ref(`rooms/${CODE}`).update({
        'meta/createdAt': 1,
        'meta/hostUid': HOST,
        'meta/state': 'lobby',
        'meta/lang': 'he',
        'meta/deckSource': 'bundled:he' as const,
        'meta/deckSeed': 7,
        'meta/order': [HOST],
        config: { timerSec: 60, exactFinish: false, skipPenalty: true, firstWordNum: 1, boardSize: BOARD_SIZE, stealingSpaces: [], maxTeams: 4 },
        [`teams/${HOST}/name`]: 'Host', [`teams/${HOST}/color`]: 'orange', [`teams/${HOST}/icon`]: '🦊',
        [`teams/${HOST}/pawnPos`]: 0, [`teams/${HOST}/present`]: true, [`teams/${HOST}/joinedAt`]: 1, [`teams/${HOST}/nextTurnStealing`]: false,
      }),
    );

    // 2. second team joins
    const dbA = acting(TEAM_A).database();
    await expectAllowed('second team joins', () => dbA.ref(`rooms/${CODE}`).update(joinPayload(TEAM_A)));
    await expectAllowed('second team order-append transaction', async () => {
      const res = await dbA.ref(`rooms/${CODE}/meta/order`).transaction((cur: unknown) => {
        const arr = Array.isArray(cur) ? [...cur] : [];
        if (!arr.includes(TEAM_A)) arr.push(TEAM_A);
        return arr;
      });
      if (!res.committed) throw new Error('transaction not committed');
    });

    // 3. THIRD team joins (the reported failure)
    const dbB = acting(TEAM_B).database();
    await expectAllowed('third team joins', () => dbB.ref(`rooms/${CODE}`).update(joinPayload(TEAM_B)));
    await expectAllowed('third team order-append transaction', async () => {
      const res = await dbB.ref(`rooms/${CODE}/meta/order`).transaction((cur: unknown) => {
        const arr = Array.isArray(cur) ? [...cur] : [];
        if (!arr.includes(TEAM_B)) arr.push(TEAM_B);
        return arr;
      });
      if (!res.committed) throw new Error('transaction not committed');
    });

    const final = await acting(HOST).database().ref(`rooms/${CODE}/meta/order`).get();
    expect(final.val()).toEqual([HOST, TEAM_A, TEAM_B]);
  });
});

/**
 * Winning dispatch (C-1 ROUND-2 finding): a non-host team's game-ending write
 * was rejected because it flips meta/state 'ended' in the same update() that
 * lands its pawn on the last cell — and the rules evaluate each path against
 * PRE-write data, so sibling writes are invisible. RoomClient now splits the
 * win into two writes (client.ts dispatch); these tests lock the protocol and
 * the rules' meta/state 'ended' clause that closes the loop.
 */
describe.skipIf(!emulatorAvailable)('winning dispatch flow', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-alias',
      database: { rules: readFileSync('firebase/database.rules.json', 'utf8') },
    });
  });
  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref().set(null);
    });
    await seedLobby([HOST, TEAM_A]);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref(`rooms/${CODE}`).update({
        'meta/state': 'playing',
        turn: { teamId: TEAM_A, type: 'normal', spaceNumber: 3, cardIndex: 0, correct: 19, mistakes: 0, skips: 0, awards: {}, currentWord: 'w', currentResolved: false, endsAt: null },
        game: { phase: 'explain', winner: null, lastResult: null, timeoutWord: null },
      });
      await ctx.database().ref(`rooms/${CODE}/teams/${TEAM_A}/pawnPos`).set(BOARD_SIZE - 1);
    });
  });
  afterAll(async () => {
    console.log('\n=== WIN FLOW RESULT ===');
    for (const r of results) console.log(r);
    await testEnv.cleanup();
  });

  it('the one-shot win payload (incl. meta/state ended) is denied (sibling writes invisible)', async () => {
    // Documented constraint: this exact payload fails, which is why the client
    // splits the write. Keep the test so a rules future-read can't break the two-step
    // contract silently.
    await expectDenied('one-shot win payload', () =>
      acting(TEAM_A).database().ref(`rooms/${CODE}`).update({
        'meta/state': 'ended',
        'game/phase': 'gameOver',
        'game/winner': TEAM_A,
        'game/lastResult': { moved: { [TEAM_A]: 1 } },
        [`teams/${TEAM_A}/pawnPos`]: BOARD_SIZE,
        [`teams/${TEAM_A}/nextTurnStealing`]: false,
        turn: null,
      }),
    );
  });

  it('the gameOver diff WITHOUT meta/state commits (step one)', async () => {
    await expectAllowed('step-one win diff (no meta/state)', () =>
      acting(TEAM_A).database().ref(`rooms/${CODE}`).update({
        'game/phase': 'gameOver',
        'game/winner': TEAM_A,
        'game/lastResult': { moved: { [TEAM_A]: 1 } },
        [`teams/${TEAM_A}/pawnPos`]: BOARD_SIZE,
        [`teams/${TEAM_A}/nextTurnStealing`]: false,
        turn: null,
      }),
    );
  });

  it('the winner can then flip meta/state to ended (pawnPos already at the last cell)', async () => {
    await acting(TEAM_A).database().ref(`rooms/${CODE}`).update({
      'game/phase': 'gameOver',
      'game/winner': TEAM_A,
      'game/lastResult': { moved: { [TEAM_A]: 1 } },
      [`teams/${TEAM_A}/pawnPos`]: BOARD_SIZE,
      [`teams/${TEAM_A}/nextTurnStealing`]: false,
      turn: null,
    });
    await expectAllowed('step-two meta/state ended flip', () =>
      acting(TEAM_A).database().ref(`rooms/${CODE}/meta/state`).set('ended'),
    );
  });

  it('a team NOT at the last cell cannot flip meta/state to ended', async () => {
    await expectDenied('non-last-cell team flips ended', () =>
      acting(TEAM_B).database().ref(`rooms/${CODE}/meta/state`).set('ended'),
    );
  });

  it('the host can still end the game (single write, anytime)', async () => {
    await expectAllowed('host single-write end', () =>
      acting(HOST).database().ref(`rooms/${CODE}`).update({
        'meta/state': 'ended',
        'game/phase': 'gameOver',
        'game/winner': null,
        turn: null,
      }),
    );
  });
});