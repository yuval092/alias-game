import { readFileSync } from 'node:fs';
import { describe, beforeAll, beforeEach, afterAll, it, expect } from 'vitest';
import {
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { initialState, reduce, type GameState, type Team } from '../../src/core';
import { toRTDB } from '../../src/net/serialize';
import { getDeckWords } from '../../src/data/decks';

/**
 * Emulator-backed tests for firebase/database.rules.json.
 *
 * These require the RTDB emulator to be running. They are automatically
 * skipped when it is not (plain `npm test`), and are wired up by the
 * `test:rules` script which runs them under `firebase emulators:exec`.
 */
const emulatorAvailable = Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST);

const HOST = 'uid-host';
const TEAM_A = 'uid-a';
const TEAM_B = 'uid-b';
const OUTSIDER = 'uid-outside';
const CODE = 'AAA11';

function acting(uid: string | null) {
  return uid ? testEnv.authenticatedContext(uid) : testEnv.unauthenticatedContext();
}

async function seedRoom(opts: { state?: string; activeTeam?: string; currentWord?: string | null } = {}) {
  const state = opts.state ?? 'playing';
  const activeTeam = opts.activeTeam ?? TEAM_A;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx
      .database()
      .ref(`rooms/${CODE}`)
      .set({
        meta: {
          createdAt: 1,
          hostUid: HOST,
          state,
          lang: 'he',
          deckSource: 'bundled:he',
          deckSeed: 7,
          order: [TEAM_A, TEAM_B],
        },
        config: {
          timerSec: 60,
          exactFinish: false,
          skipPenalty: true,
          firstWordNum: 3,
          boardSize: 20,
          stealingSpaces: [5, 12],
          maxTeams: 4,
        },
        teams: {
          [TEAM_A]: {
            name: 'Alpha',
            color: 'orange',
            icon: '🦊',
            pawnPos: 4,
            present: true,
            joinedAt: 1,
            nextTurnStealing: false,
          },
          [TEAM_B]: {
            name: 'Beta',
            color: 'blue',
            icon: '🐻',
            pawnPos: 2,
            present: true,
            joinedAt: 2,
            nextTurnStealing: false,
          },
        },
        turn: {
          teamId: activeTeam,
          type: 'normal',
          spaceNumber: 1,
          cardIndex: 0,
          correct: 0,
          mistakes: 0,
          skips: 0,
          awards: {},
          currentWord: opts.currentWord === undefined ? 'secretWord' : opts.currentWord,
          currentResolved: false,
          endsAt: null,
        },
        game: {
          phase: 'lobby',
          winner: null,
          lastResult: null,
          timeoutWord: null,
        },
      });
  });
}

function makeTeam(id: string, name: string, color: Team['color'], pawnPos: number): Team {
  return { id, name, color, icon: 'icon', pawnPos, present: true, nextTurnStealing: false };
}

/** Seed the DB with a canonical RTDB room matching the given `GameState`. */
async function seedFromState(state: GameState) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx
      .database()
      .ref(`rooms/${CODE}`)
      .set({
        meta: {
          createdAt: 1,
          hostUid: HOST,
          state: state.phase === 'lobby' ? 'lobby' : state.phase === 'gameOver' ? 'ended' : 'playing',
          lang: 'he',
          deckSource: 'bundled:he',
          deckSeed: state.deckSeed,
          order: state.order,
        },
        config: state.config,
        teams: Object.fromEntries(
          Object.entries(state.teams).map(([id, t]) => [
            id,
            { name: t.name, color: t.color, icon: t.icon, pawnPos: t.pawnPos, present: t.present, joinedAt: 1, nextTurnStealing: t.nextTurnStealing },
          ]),
        ),
        turn: state.turn,
        game: { phase: state.phase, winner: state.winner, lastResult: state.lastResult, timeoutWord: state.timeoutWord },
      });
  });
}

let testEnv: RulesTestEnvironment;

describe.skipIf(!emulatorAvailable)('RTDB security rules', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-alias',
      database: {
        rules: readFileSync('firebase/database.rules.json', 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref().set(null);
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  it('unauthenticated user cannot read or write any room', async () => {
    await seedRoom();
    const db = acting(null).database();
    await expect(db.ref(`rooms/${CODE}`).get()).rejects.toThrow(/permission/i);
    await expect(db.ref(`rooms/${CODE}/meta/state`).set('ended')).rejects.toThrow(/permission/i);
    await expect(db.ref(`rooms/${CODE}`).set({ anything: true })).rejects.toThrow(/permission/i);
  });

  it('non-member cannot read or write a playing room', async () => {
    await seedRoom({ state: 'playing' });
    const db = acting(OUTSIDER).database();
    await expect(db.ref(`rooms/${CODE}`).get()).rejects.toThrow(/permission/i);
    await expect(db.ref(`rooms/${CODE}/teams`).get()).rejects.toThrow(/permission/i);
    await expect(db.ref(`rooms/${CODE}/config/timerSec`).set(30)).rejects.toThrow(/permission/i);
  });

  it('non-member CAN read a lobby room (to join)', async () => {
    await seedRoom({ state: 'lobby' });
    const db = acting(OUTSIDER).database();
    const snap = await db.ref(`rooms/${CODE}`).get();
    expect(snap.exists()).toBe(true);
    expect(snap.val().meta.state).toBe('lobby');
  });

  it('member CAN read a playing room', async () => {
    await seedRoom({ state: 'playing' });
    const db = acting(TEAM_B).database();
    const snap = await db.ref(`rooms/${CODE}`).get();
    expect(snap.exists()).toBe(true);
    expect(snap.val().meta.state).toBe('playing');
  });

  it('every member can read turn.currentWord (word visibility is a UI concern)', async () => {
    await seedRoom({ state: 'playing', activeTeam: TEAM_A, currentWord: 'סוד' });

    // There is intentionally NO server-side word secrecy. Every member can read
    // `turn.currentWord` (and `game.timeoutWord`) because the word is always
    // derivable by them anyway: the bundled deck ships inside the client
    // bundle, and a custom deck's `deck.words` is readable by all members; the
    // current word is just wordAt(deck, cardIndex, spaceNumber). So a `.read`
    // restriction in the database would provide no real security boundary.
    // Word visibility is handled purely in the UI: only the active team's
    // screen renders the card.
    const memberDb = acting(TEAM_B).database();
    const turn = (await memberDb.ref(`rooms/${CODE}/turn`).get()).val();
    expect(turn.currentWord).toBe('סוד');
  });

  it('a team can write its own name/color/icon but not another team\'s', async () => {
    await seedRoom();
    const b = acting(TEAM_B);

    // own team editable
    await expect(b.database().ref(`rooms/${CODE}/teams/${TEAM_B}/name`).set('Bravo')).resolves.toBeUndefined();
    await expect(b.database().ref(`rooms/${CODE}/teams/${TEAM_B}/color`).set('teal')).resolves.toBeUndefined();
    await expect(b.database().ref(`rooms/${CODE}/teams/${TEAM_B}/icon`).set('🦄')).resolves.toBeUndefined();

    // another team's fields blocked
    await expect(b.database().ref(`rooms/${CODE}/teams/${TEAM_A}/name`).set('Renamed')).rejects.toThrow(/permission/i);
    await expect(b.database().ref(`rooms/${CODE}/teams/${TEAM_A}/color`).set('teal')).rejects.toThrow(/permission/i);
    await expect(b.database().ref(`rooms/${CODE}/teams/${TEAM_A}/icon`).set('🐲')).rejects.toThrow(/permission/i);
  });

  it('a self-join creates the team node (with joinedAt and pawnPos 0)', async () => {
    await seedRoom({ state: 'lobby' });
    const out = acting(OUTSIDER);
    await expect(
      out
        .database()
        .ref(`rooms/${CODE}/teams/${OUTSIDER}`)
        .set({
          name: 'Cee',
          color: 'violet',
          icon: '🐙',
          present: true,
          joinedAt: 99,
          nextTurnStealing: false,
          pawnPos: 0,
        }),
    ).resolves.toBeUndefined();
  });

  it('a team cannot move its own pawnPos when not the active team', async () => {
    await seedRoom({ activeTeam: TEAM_A });
    // TEAM_B is not the active team and cannot move its own pawn
    await expect(acting(TEAM_B).database().ref(`rooms/${CODE}/teams/${TEAM_B}/pawnPos`).set(10)).rejects.toThrow(
      /permission/i,
    );
  });

  it('the active team CAN move pawns; host CAN move any pawn', async () => {
    await seedRoom({ activeTeam: TEAM_A });
    // active team moves its own pawn
    await expect(acting(TEAM_A).database().ref(`rooms/${CODE}/teams/${TEAM_A}/pawnPos`).set(9)).resolves.toBeUndefined();
    // active team can also resolve movement on another team (steal turns)
    await expect(acting(TEAM_A).database().ref(`rooms/${CODE}/teams/${TEAM_B}/pawnPos`).set(6)).resolves.toBeUndefined();
    // host can move any pawn
    await expect(acting(HOST).database().ref(`rooms/${CODE}/teams/${TEAM_A}/pawnPos`).set(11)).resolves.toBeUndefined();
  });

  it('non-active team cannot write turn', async () => {
    await seedRoom({ activeTeam: TEAM_A });
    await expect(acting(TEAM_B).database().ref(`rooms/${CODE}/turn/correct`).set(5)).rejects.toThrow(/permission/i);
  });

  it('active team CAN write turn; host can force-skip a turn', async () => {
    await seedRoom({ activeTeam: TEAM_A });
    await expect(
      acting(TEAM_A).database().ref(`rooms/${CODE}/turn`).update({ correct: 1, mistakes: 0 }),
    ).resolves.toBeUndefined();
    await expect(
      acting(HOST).database().ref(`rooms/${CODE}/turn`).update({ correct: 0, endsAt: 1700000000000 }),
    ).resolves.toBeUndefined();
  });

  it('non-host cannot change meta/state', async () => {
    await seedRoom({ state: 'lobby' });
    await expect(acting(TEAM_B).database().ref(`rooms/${CODE}/meta/state`).set('ended')).rejects.toThrow(/permission/i);
    await expect(acting(HOST).database().ref(`rooms/${CODE}/meta/state`).set('playing')).resolves.toBeUndefined();
  });

  it('config is host-only while in lobby; host cannot write config after lobby', async () => {
    await seedRoom({ state: 'lobby' });
    // non-host blocked even in lobby
    await expect(acting(TEAM_B).database().ref(`rooms/${CODE}/config/timerSec`).set(45)).rejects.toThrow(/permission/i);
    // host allowed while in lobby
    await expect(acting(HOST).database().ref(`rooms/${CODE}/config/timerSec`).set(45)).resolves.toBeUndefined();

    await seedRoom({ state: 'playing' });
    // host blocked once the game starts
    await expect(acting(HOST).database().ref(`rooms/${CODE}/config/timerSec`).set(30)).rejects.toThrow(/permission/i);
  });

  it('deck is host-only while in lobby', async () => {
    await seedRoom({ state: 'lobby' });
    await expect(acting(TEAM_B).database().ref(`rooms/${CODE}/deck/words`).set(['a', 'b'])).rejects.toThrow(/permission/i);
    await expect(acting(HOST).database().ref(`rooms/${CODE}/deck/words`).set(['a', 'b'])).resolves.toBeUndefined();
  });

  it('valid writes succeed; malformed writes fail validation', async () => {
    await seedRoom({ activeTeam: TEAM_A });
    const a = acting(TEAM_A);

    // valid: pawn moved within board size
    await expect(a.database().ref(`rooms/${CODE}/teams/${TEAM_A}/pawnPos`).set(boardSize())).resolves.toBeUndefined();

    // malformed: negative pawnPos
    await expect(a.database().ref(`rooms/${CODE}/teams/${TEAM_A}/pawnPos`).set(-1)).rejects.toThrow(/permission/i);
    // malformed: pawnPos beyond board size
    await expect(a.database().ref(`rooms/${CODE}/teams/${TEAM_A}/pawnPos`).set(boardSize() + 1)).rejects.toThrow(
      /permission/i,
    );
    // malformed: wrong type
    await expect(a.database().ref(`rooms/${CODE}/teams/${TEAM_A}/pawnPos`).set('abc')).rejects.toThrow(/permission/i);

    // malformed: name too long
    await expect(
      acting(TEAM_A).database().ref(`rooms/${CODE}/teams/${TEAM_A}/name`).set('x'.repeat(25)),
    ).rejects.toThrow(/permission/i);
    // valid: 24-char name
    await expect(
      acting(TEAM_A).database().ref(`rooms/${CODE}/teams/${TEAM_A}/name`).set('x'.repeat(24)),
    ).resolves.toBeUndefined();

    // malformed: bad color
    await expect(acting(TEAM_A).database().ref(`rooms/${CODE}/teams/${TEAM_A}/color`).set('gold')).rejects.toThrow(
      /permission/i,
    );

    // malformed: wrong turn.type
    await expect(a.database().ref(`rooms/${CODE}/turn/type`).set('sneaky')).rejects.toThrow(/permission/i);
  });

  it('any authenticated user can create a brand-new room', async () => {
    const db = acting(TEAM_A).database();
    const brandNew = 'BB22B';
    await expect(
      db.ref(`rooms/${brandNew}`).set({
        meta: {
          createdAt: 123,
          hostUid: TEAM_A,
          state: 'lobby',
          lang: 'he',
          deckSource: 'bundled:he',
          deckSeed: 1,
          order: [],
        },
        config: { timerSec: 60, exactFinish: false, skipPenalty: true, firstWordNum: 1, boardSize: 20, stealingSpaces: [], maxTeams: 4 },
        turn: {
          teamId: TEAM_A,
          type: 'normal',
          spaceNumber: 1,
          cardIndex: 0,
          correct: 0,
          mistakes: 0,
          skips: 0,
          awards: {},
          currentWord: null,
          currentResolved: false,
          endsAt: null,
        },
        game: { phase: 'lobby', winner: null, lastResult: null, timeoutWord: null },
      }),
    ).resolves.toBeUndefined();

    // the creator can now read their own lobby room back
    const snap = await db.ref(`rooms/${brandNew}`).get();
    expect(snap.val().meta.hostUid).toBe(TEAM_A);
  });

  it('client createRoom payload succeeds (mirrors src/net/client.ts createRoom)', async () => {
    const uid = TEAM_A;
    const db = acting(uid).database();
    const code = 'BB22B';
    const config = {
      timerSec: 60,
      exactFinish: false,
      skipPenalty: true,
      firstWordNum: 1,
      boardSize: 20,
      stealingSpaces: [],
      maxTeams: 4,
    };
    const payload: Record<string, unknown> = {
      'meta/createdAt': 123,
      'meta/hostUid': uid,
      'meta/state': 'lobby',
      'meta/lang': 'he',
      'meta/deckSource': 'bundled:he' as const,
      'meta/deckSeed': 7,
      'meta/order': [uid],
      config,
      [`teams/${uid}/name`]: 'Alpha',
      [`teams/${uid}/color`]: 'orange',
      [`teams/${uid}/icon`]: '🦊',
      [`teams/${uid}/pawnPos`]: 0,
      [`teams/${uid}/present`]: true,
      [`teams/${uid}/joinedAt`]: 456,
      [`teams/${uid}/nextTurnStealing`]: false,
    };

    await expect(db.ref(`rooms/${code}`).update(payload)).resolves.toBeUndefined();

    // the creator can now read their own lobby room back
    const snap = await db.ref(`rooms/${code}`).get();
    expect(snap.val().meta.hostUid).toBe(uid);
    expect(snap.val().teams[uid].pawnPos).toBe(0);
  });

  // --------------------------------------------------------------------------
  // Security regression — the relaxed root ".write" must not let a member or a
  // stranger hijack another room (host/meta stay with the host).
  // --------------------------------------------------------------------------
  it('a non-host member cannot overwrite the room/host via a root update', async () => {
    await seedRoom();
    const db = acting(TEAM_B).database();
    // TEAM_B is a member but not the host: root-level updates stay denied, so
    // it cannot repoint hostUid or end the game.
    await expect(
      db.ref(`rooms/${CODE}`).update({ 'meta/hostUid': TEAM_B, 'meta/state': 'ended' }),
    ).rejects.toThrow(/permission/i);
    await expect(db.ref(`rooms/${CODE}/meta/hostUid`).set(TEAM_B)).rejects.toThrow(/permission/i);
  });

  it('a stranger cannot hijack an existing room', async () => {
    await seedRoom();
    const db = acting(OUTSIDER).database();
    await expect(
      db.ref(`rooms/${CODE}`).set({ meta: { hostUid: OUTSIDER, state: 'lobby' } }),
    ).rejects.toThrow(/permission/i);
    await expect(db.ref(`rooms/${CODE}/meta/hostUid`).set(OUTSIDER)).rejects.toThrow(/permission/i);
  });

  // --------------------------------------------------------------------------
  // REPRO 1 — joinRoom meta/order transaction (src/net/client.ts joinRoom)
  // --------------------------------------------------------------------------
  it('REPRO FAIL: a joining (non-host) team can append itself to meta/order (joinRoom)', async () => {
    // Room created by HOST; TEAM_A is already a member. OUTSIDER joins.
    await seedRoom({ state: 'lobby' });
    const joiner = acting(OUTSIDER);
    const db = joiner.database();

    // the self-team write (mirrors joinRoom's first update) — expected to pass
    await expect(
      db.ref(`rooms/${CODE}/teams/${OUTSIDER}`).set({
        name: 'Cee',
        color: 'violet',
        icon: '🐙',
        present: true,
        joinedAt: 99,
        nextTurnStealing: false,
        pawnPos: 0,
      }),
    ).resolves.toBeUndefined();

    // the meta/order transaction (mirrors joinRoom's runTransaction) — appends self
    // The joiner is NOT the host, so the current host-only rule denies this.
    const orderRef = db.ref(`rooms/${CODE}/meta/order`);
    const result = await orderRef.transaction((current: unknown) => {
      const arr = Array.isArray(current) ? [...current] : [];
      if (!arr.includes(OUTSIDER)) arr.push(OUTSIDER);
      return arr;
    });
    expect(result.committed).toBe(true);
    // the joiner appended only itself to the turn order
    expect((await db.ref(`rooms/${CODE}/meta/order`).get()).val()).toEqual([TEAM_A, TEAM_B, OUTSIDER]);
  });

  // --------------------------------------------------------------------------
  // REPRO 2 — dispatch root update (src/net/client.ts dispatch via toRTDB)
  // --------------------------------------------------------------------------
  it('REPRO FAIL: host can start the game, a root-level multi-location update', async () => {
    // Room created by HOST; TEAM_A joined. The DEEP ROOT ".write" is currently
    // create-only ("!data.exists()"), so ANY in-game update() against the room
    // root is denied — even the host's startGame dispatch. This mirrors the
    // reported production error: `update at /rooms/NSZRN failed` right after the
    // room was created (the host clicks Start, the joiner having just joined).
    const base = initialState({
      timerSec: 60,
      exactFinish: false,
      skipPenalty: true,
      firstWordNum: 1,
      boardSize: 20,
      stealingSpaces: [5, 12],
      maxTeams: 4,
    });
    const state: GameState = {
      ...base,
      phase: 'lobby',
      order: [HOST, TEAM_A],
      teams: {
        [HOST]: makeTeam(HOST, 'Host', 'orange', 0),
        [TEAM_A]: makeTeam(TEAM_A, 'Alpha', 'blue', 0),
      },
      deckSeed: 1,
    };
    await seedFromState(state);

    // Exactly the flat payload RoomClient.dispatch writes for startGame:
    // toRTDB(reduce(state, {type:'startGame'})). It is one root "update".
    const next = reduce(state, { type: 'startGame', deckSeed: 42 }, { now: Date.now(), deck: getDeckWords('he') });
    expect(next).not.toBe(state); // the action really started the game
    const payload = toRTDB(next);

    const db = acting(HOST).database();
    await expect(db.ref(`rooms/${CODE}`).update(payload)).resolves.toBeUndefined();
    expect((await db.ref(`rooms/${CODE}/meta/state`).get()).val()).toBe('playing');
  });

  // --------------------------------------------------------------------------
  // Room deletion — a finished/unused room is cleaned up by its host only.
  // --------------------------------------------------------------------------
  it('a non-host member or stranger cannot delete the room', async () => {
    await seedRoom({ state: 'playing' });
    // a member who is not the host cannot delete the room...
    await expect(acting(TEAM_B).database().ref(`rooms/${CODE}`).set(null)).rejects.toThrow(/permission/i);
    // ...and neither can a total stranger.
    await expect(acting(OUTSIDER).database().ref(`rooms/${CODE}`).set(null)).rejects.toThrow(/permission/i);
    // the room is still intact (a member can still read its meta)
    const hostUid = (await acting(TEAM_B).database().ref(`rooms/${CODE}/meta/hostUid`).get()).val();
    expect(hostUid).toBe(HOST);
  });

  it('the HOST can delete the room; non-hosts cannot evict a host-owned room', async () => {
    // (a) host deletes the whole room, starting from a playing state (the
    //     toughest case — every descendant node must permit the host delete).
    await seedRoom({ state: 'playing' });
    await expect(acting(HOST).database().ref(`rooms/${CODE}`).set(null)).resolves.toBeUndefined();

    // verify the entire room is gone (read through the emulator, bypassing the
    // read rules which would deny reading a non-existent room)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      expect((await ctx.database().ref(`rooms/${CODE}`).get()).val()).toBeNull();
    });

    // (b) the same full-room delete by a non-host is denied
    await seedRoom();
    await expect(acting(TEAM_B).database().ref(`rooms/${CODE}`).set(null)).rejects.toThrow(/permission/i);
    await expect(acting(OUTSIDER).database().ref(`rooms/${CODE}`).set(null)).rejects.toThrow(/permission/i);
  });
});

function boardSize(): number {
  return 20;
}
