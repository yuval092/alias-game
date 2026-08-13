# Alias Web — Architecture & Implementation Plan

> Status: **Approved for implementation.** All open decisions resolved (see §11).

---

## 0. TL;DR

| Concern | Decision |
|---|---|
| Game | Alias (Israeli "red" classic), one phone = one team, in-person around a table |
| Hosting | GitHub Pages (static SPA, **hash routing**) |
| Backend | **Firebase Realtime Database** (Spark free tier) |
| Frontend | **React + TypeScript + Vite**, **Framer Motion** for animation, design tokens as CSS custom properties + CSS Modules |
| i18n / RTL | Custom typed `en`/`he` dictionary + `Intl`; RTL via `dir`/`lang` + CSS logical properties |
| Design | Warm "board-game" aesthetic, mobile-first, tabular timer, colorblind-safe teams |
| Words | Original bundled **Hebrew + English** starter lists, **plus** custom-list import |
| Testing | Vitest (pure core) · RTDB emulator + rules-unit-testing · Playwright multi-context E2E · GitHub Actions CI |
| Cost | $0 (GitHub Pages + RTDB free tier are ample at friends-in-person scale) |

---

## 1. Research summary

Five independent research tracks produced the following key findings (full source lists are in each agent's report):

1. **Original Alias rules** (Tactic Games / Israeli classic). Confirmed from two official rules PDFs + Hebrew and English secondary sources:
   - Win by being the **first team to reach the Finish space**.
   - Board = a winding track of **numbered spaces 1–8** repeating; Start + Finish; a handful of **"stealing" spaces** interspersed.
   - Cards = **8 words each, numbered 1–8**; no difficulty tiers. The **number on the pawn's current space selects which word** to explain.
   - Turn = one explainer describes words; teammates guess; a **~60 s sand timer** caps the turn.
   - Movement = **+1 space per correct guess, −1 per mistake/skip** (net, applied at turn end). No die for movement.
   - **Stealing space** → next turn is played with **all teams allowed to guess**, and the **guessing team** scores each word (official text: "this time ALL teams are allowed to guess. For each correct guess, the guessing team moves 1 step forward").
   - **Timer-expiry mid-word** → the mid-word becomes a free-for-all; first team to guess scores it.
   - **Uncertain/edition-dependent** → made configurable: board size, exact timer seconds, first-turn word selector, exact-landing-on-finish, extended forbidden-explanation list.
2. **Hosting + backend**: GitHub Pages + RTDB **confirmed** as the best fit. `onDisconnect` presence, `ServerValue.TIMESTAMP` absolute-deadline timers, and atomic multi-location updates + transactions directly solve the three hardest problems (presence, timer sync, race conditions). Firestore lacks native presence; Supabase is overkill and pauses after inactivity; Ably/Pusher are channels not a database; self-hosted WebSocket is disproportionate engineering.
3. **Frontend + RTL**: TypeScript for state + protocol typing; custom typed i18n (2 locales don't justify i18next); RTL falls out of writing CSS with logical properties. Fonts: Heebo (HE) + Inter (Latin) body, Rubik for large display numerals. (Framework settled by user decision — see §11.)
4. **Mobile UX + design**: token-level spec produced — safe-area handling, 44–64 px touch targets, tabular-numeral timer with ≤10 s color/pulse escalation, Vibration API (Android; iOS needs sound fallback), colorblind-safe 4-team palette, warm dark palette.
5. **Testing**: pure game core in Vitest (ms, no mocks); RTDB emulator + `@firebase/rules-unit-testing` for integration + security; Playwright multi-context for multi-player E2E; GitHub Actions for CI + Pages deploy.

---

## 2. Game rules model (reconciled)

### 2.1 Core loop

```
[Lobby] ──start──▶ [Explain] ──timer done──▶ [Result] ──▶ next team's [Explain] … [Game over]
                       │
                       └──timer expires mid-word──▶ [Timeout steal] ──▶ [Result]
```

- **One phone = one team.** Multiple people share a phone; only their aggregate result is recorded. No per-player accounts.
- A **team** has: `name`, `color`, `icon`, and a `pawnPos` on the shared board. `pawnPos` *is* the score.
- Turn order is fixed at start (join order, or host-specified).

### 2.2 Explain phase

There are **two turn types**, identical in structure (timer-limited, word selected by pawn-space number) and differing **only in scoring mode**:

| Turn type | Who may guess | Scoring input |
|---|---|---|
| **normal** | the active team only | "Correct" (+1 to self) / "Skip" (−1 to self) |
| **stealing** | all teams | "Who got it?" → +1 to chosen team / "No one" |

- The active team's phone shows the **current word** (large) + a **small timer**; every other phone shows the **board + large timer**.
- Word selection: the pawn's current space has a number `n` (1–8). Words are drawn from a shuffled deck of 8-word cards; the word shown is `card.words[n-1]`. The number is constant for the whole turn (the pawn doesn't move until the turn ends).
- "Correct"/"Skip" (or the award buttons) advance to the next card. "Mistake" (explaining the word itself) is treated as a skip: −1, advance.
- Timer runs ~60 s (configurable). Expiry handling in §2.4.

### 2.3 Result phase

- **normal turn:** net = `correct − (mistakes + skips)`, clamped to `[0, finish]`; the active team's pawn moves by that amount.
- **stealing turn:** each team's pawn moves by the number of words awarded to it during the turn (award mode already tracked per-team).
- A brief interstitial shows the movement ("+4, moved to space 12"); auto-advance ~2.5 s.
- If a pawn's path crossed a stealing space, that team's **next** turn is flagged as a stealing turn.
- If a pawn reaches the finish → **Game over**, that team wins.

### 2.4 Timer-expiry mid-word ("timeout steal")

Official (verbatim): *"If you are explaining a word when the time runs out, ALL teams can try to guess it. The first team to get it moves 1 step forward."*

- **normal turn:** when the timer hits zero while a word is mid-explanation, the turn enters **timeout-steal**: the current word is "open", every team may shout a guess, and the explaining team's phone records which team got it (+1 to that team) or "no one".
- **stealing turn:** all teams are already guessing, so expiry simply ends the turn (an unresolved current word is unawarded).
- Other phones never see the word at any point — the steal is verbal; only scoring changes.

### 2.5 Stealing space — trigger

Official (verbatim): *"Passing or ending up on a stealing space means that the team's following turn is played without the timer."*

**Resolved rule:** passing or landing on a stealing space flags that team's **next turn** as a stealing turn. The stealing turn is **timer-limited** (same duration as a normal turn) rather than a fixed 5-card count — per user decision. All teams may guess, and the guessing team scores each word.

### 2.6 Configurable options (house rules)

All default to official values; exposed in the lobby as "advanced settings":

| Option | Default | Notes |
|---|---|---|
| Timer seconds | 60 | "less than a minute" per some Hebrew sources |
| Exact landing on finish | off | official says "reach", some groups require exact |
| Skip penalty (−1) | on | some casual groups play free skips |
| First-turn word number | random 1–8 | official variants: opponents pick / die / spinner |
| Extended forbidden list | off | no foreign langs / rhymes / pointing (common Israeli house rule) |
| Board size / stealing-space positions | see §3 | no canonical layout exists |

---

## 3. Architecture

```
[Phone A]  [Phone B]  [Phone C]  …        (React SPA, one per team)
    │           │           │
    └───────────┼───────────┘
                ▼
   Firebase Realtime Database  (rooms/{code}/…)
                ▲
        GitHub Pages  (static hosting of the SPA, hash routing)
```

- **Static frontend** (GitHub Pages) + **external realtime backend** (RTDB) = no server to run, deploy, or clean up.
- **Identity:** Firebase **Anonymous Auth**, persistence set to **LOCAL** so each device keeps a stable `uid` across refreshes. A team's `uid` == its node key == its "team id".
- **Room code:** pronounceable, unguessable (reduced alphabet, no `I/O/0/1`), 5 chars. It is both the RTDB path segment and the join secret.

### 3.1 Firebase data model

```
rooms/{code}/
  meta/        { createdAt, hostUid, state: 'lobby'|'playing'|'ended', lang: 'he'|'en',
                 deckSource: 'bundled:he'|'bundled:en'|'custom', deckSeed, nextTeamIdx }
  config/      { timerSec, exactFinish, skipPenalty, firstWordNum,
                 boardSize, stealingSpaces: number[], maxTeams }
  deck/        { words: string[] }          // present only when deckSource === 'custom'
  teams/{uid}/ { name, color, icon, pawnPos, present, joinedAt, nextTurnStealing }
  turn/        { teamId, type: 'normal'|'stealing',
                 spaceNumber,               // 1–8, from pawn position at turn start
                 cardIndex,                 // next card to draw (shared, monotonic)
                 correct, mistakes, skips,  // normal turns
                 awards: { [teamId]: number }, // stealing turns
                 currentWord,               // { cardIndex, word } | null
                 currentResolved,           // bool
                 startedAt, endsAt }        // endsAt = ServerValue.TIMESTAMP-based absolute epoch
  game/        { winner: uid|null, endedAt }
```

- **Bundled decks:** the app ships `he`/`en` word lists; `meta.deckSeed` drives a **seeded shuffle** (Fisher–Yates + `mulberry32`), so every client derives an identical deck from one number. `turn.cardIndex` advances. Words are grouped into 8-word "cards" at draw time: `word = deck[8*cardIndex + spaceNumber − 1]`.
- **Custom decks:** a pasted/imported list is stored once under `rooms/{code}/deck/words`.
- **`pawnPos` is the score** — no separate score field. Movement updates `pawnPos`.
- Turn counters (`correct/mistakes/skips` or `awards`) are transient per-turn; they reset when `turn` is replaced at resolve.

### 3.2 Synchronization & timer strategy

- **Absolute-deadline timers:** on starting a turn, the active team writes `turn.startedAt = ServerValue.TIMESTAMP` and `turn.endsAt = startedAt + timerSec*1000`. Every client renders `remaining = endsAt − (now + serverTimeOffset)` locally — no per-second writes, no jitter, and **lossless on reconnect** (a returning phone just re-reads the absolute deadline).
- **Presence:** each client sets `teams/{uid}/present = true` and registers `onDisconnect` → `false`. Offline writes are queued and replayed by the RTDB SDK.
- **Expiry transition:** the active team's client detects `now ≥ endsAt` and writes the timeout-steal/resolve transition. RTDB security rules also check `now ≥ endsAt` (RTDB exposes server `now`) to prevent premature ending.

### 3.3 Security rules (sketch — refined in implementation with emulator tests)

Threat model = friends in person; the goal is **preventing accidental corruption and out-of-turn meddling**, not defending against a determined attacker.

```
"rooms": { "$room": {
  ".read": "auth != null && (data.child('meta/state').val() == 'lobby'
                              || data.child('teams/'+auth.uid).exists())",
  "teams": { "$uid": {
    ".write": "auth.uid == $uid || auth.uid == data.parent().child('turn/teamId').val()",
    "name":    { ".validate": "newData.isString() && newData.val().length <= 24" },
    "pawnPos": { ".validate": "newData.isNumber() && newData.val() >= 0
                              && newData.val() <= root.child('rooms/'+$room+'/config/boardSize').val()" }
  }},
  "turn": {
    ".write": "auth.uid == data.child('teamId').val() || auth.uid == data.parent().child('meta/hostUid').val()"
  },
  "meta": { "state": { ".write": "auth.uid == data.parent().child('hostUid').val()" } },
  "config": { ".write": "root.child('rooms/'+$room+'/meta/state').val() == 'lobby'
                         && auth.uid == root.child('rooms/'+$room+'/meta/hostUid').val()" }
}}
```

**Trust boundary (explicit):** the active team is authoritative for its own turn's scoring and movement — inherent to a trust-based game (they hold the cards and the scoring phone anyway). Rules stop *other* teams from writing during someone else's turn, and stop anyone from writing after `state != 'playing'`.

### 3.4 Host, disconnection, reconnection

- **Host** = room creator. Powers: configure, start, end, and force-skip a stuck turn.
- **Active team disconnects mid-turn:** the turn stalls ("waiting for {team}…"); after a grace period the host can force-skip. On reconnect, the team resumes from server state.
- **Host disconnects:** show "host left" and let the group restart; **lowest-uid re-election** is a cheap v2 addition.

---

## 4. Game state machine (pure core)

`core/` is a framework- and network-free TypeScript module. `reduce(state, action) → state` is total and pure; time and randomness are injected (so tests are deterministic).

```ts
type Phase = 'lobby' | 'explain' | 'timeoutSteal' | 'result' | 'gameOver';

interface GameState {
  phase: Phase;
  config: Config;
  teams: Record<string, Team>;       // Team { name,color,icon,pawnPos,present,nextTurnStealing }
  order: string[];                   // turn order (team uids)
  deckSeed: number;
  cardIndex: number;
  turn: {                            // null in lobby
    type: 'normal' | 'stealing';
    teamId: string;
    spaceNumber: number;             // 1–8
    correct: number; mistakes: number; skips: number;   // normal
    awards: Record<string, number>;                      // stealing
    currentWord: { cardIndex: number; word: string } | null;
    currentResolved: boolean;
    endsAt: number | null;
  } | null;
  timeoutWord: { cardIndex: number; word: string } | null;
  winner: string | null;
}

type Action =
  | { type: 'joinTeam'; team: Team }            | { type: 'leaveTeam'; teamId: string }
  | { type: 'setConfig'; config: Config }       | { type: 'startGame' }
  | { type: 'wordCorrect' }                     | { type: 'wordSkip' }            // normal
  | { type: 'stealWordCorrect'; winnerId: string } | { type: 'stealWordNone' }    // stealing
  | { type: 'timerExpired' }                    | { type: 'timeoutAward'; winnerId: string | null }
  | { type: 'resolve' }                         | { type: 'endTurnEarly' }
  | { type: 'endGame' };
```

**Validation invariants enforced by the reducer (each throws/ignores if violated):**
- Scoring actions only valid during `explain`/`timeoutSteal` and only from the active team.
- `currentWord` resolved exactly once; no double-award.
- `timerExpired` only if `now ≥ endsAt`; no double expiry.
- `resolve` is idempotent; movement clamped to `[0, boardSize]`.
- Turn transitions are total — every `(state, action)` has a defined result (no crash paths).

The reducer is the single place scoring, special-cell, and expiry semantics live, so all of it is unit-testable in milliseconds.

---

## 5. Frontend & UX

### 5.1 Stack

- **React 18 + TypeScript + Vite.** State: a lightweight reducer-driven store (`useSyncExternalStore` or a tiny custom store) — no Redux. `net/` adapter subscribes to RTDB and feeds normalized actions into `store.dispatch` → `core/reduce`.
- **Animation:** **Framer Motion** (the `motion` package) for micro-interactions, phase transitions, timer pulse, pawn movement, and celebration.
- **Styling:** design tokens as **CSS custom properties** (`tokens.css`) + **CSS Modules** per component. Framer Motion handles motion; CSS handles layout/color with logical properties.
- **i18n:** hand-rolled typed dictionary `en.ts` / `he.ts`; `en` is the master type so missing `he` keys are compile errors. Hebrew gender/plurals via `Intl.PluralRules('he')`; numbers/dates via `Intl.*`. **UI locale** (per-device, `navigator.language` default) is separate from **word-deck language** (per-room).
- **RTL:** `dir`/`lang` on `<html>`; **logical properties only** (`margin-inline-*`, `inset-inline-*`, `text-align: start`); directional icons flip via `[dir="rtl"] .icon-back { transform: scaleX(-1) }`; `dir="auto"` on user-entered names.

### 5.2 Design tokens (from UX research)

- Palette: warm dark table (`--bg #1E1B1A`, `--surface #2A2624`, `--ink #F6EFE6`), amber accent `#F2A33C`, danger `#FF5040`, ok `#3FBF7F`.
- Team colors (colorblind-safe): `#E4572E` (orange), `#3D6DE0` (blue), `#2A9D8F` (teal), `#B03BE0` (violet). Each team = color + icon + name.
- Type: word `clamp(64px,20vw,160px)`; shared timer `clamp(72px,24vw,220px)` tabular; explainer mini-timer `clamp(24px,6vw,40px)`; display font Rubik, body Heebo/Inter; `font-display: swap` + `unicode-range` subsetting.
- Touch: primary buttons 56–64 px, 250 ms post-tap lock; `overscroll-behavior:none`, `touch-action:manipulation`, `user-select:none`, safe-area `env()` insets.
- Timer escalation: normal → amber at ≤10 s → red at 0, with a 1 Hz (faster at ≤5 s) `transform`-only pulse.
- **Vibration** on expiry: `navigator.vibrate([200,100,200])` (Android; iOS Safari no-op → rely on **sound + visual**). Short "time's up" chime on the explainer's device only; persistent mute.

### 5.3 Screens

1. **Home** — Create a room / Join with code.
2. **Lobby** — enter team name, pick color/icon, see who's in, host toggles settings, Start.
3. **Game (board view)** — shared board with all pawns, large timer, "whose turn" banner. For the active team, the board is replaced by the **card view** (word + small timer + Correct/Skip, or team-award buttons on steal turns).
4. **Timeout steal** — current word + "who got it?" team buttons.
5. **Result** — "+N, moved to space X" interstitial.
6. **Game over** — winner + rematch.

---

## 6. Project structure

```
alias-game/
  src/
    core/            # PURE logic — no firebase/DOM/React imports
      types.ts  reduce.ts  rules.ts  board.ts  deck.ts  rng.ts  index.ts
    net/             # thin Firebase adapter (init, refs, listeners, serialization)
      client.ts  presence.ts
    store/           # React store wrapping core/reduce + subscriptions
    i18n/            # en.ts he.ts t.ts
    ui/              # React components + CSS Modules + tokens
      Home.tsx  Lobby.tsx  Board.tsx  Card.tsx  Timer.tsx …
      styles/tokens.css  global.css
    main.tsx
  test/
    unit/            # Vitest — core only (fast, no mocks)
    integration/     # RTDB emulator round-trip + multi-client convergence
    rules/           # @firebase/rules-unit-testing
    e2e/             # Playwright multi-context (mobile viewports)
  firebase/
    database.rules.json
  .github/workflows/ci.yml
  docs/PLAN.md
```

**Hard rule:** `core/` imports nothing from `net/`, `store/`, or `ui/`. Data flow is `net/client → store.dispatch → core/reduce → UI`.

---

## 7. Testing strategy

| Layer | Tool | Depends on Firebase | Covers |
|---|---|---|---|
| Unit | Vitest | none | state machine, scoring, special cells, expiry, invalid transitions, duplicate-score rejection |
| Integration | RTDB emulator | emulator | serialization round-trip, multi-client convergence, presence |
| Security rules | `@firebase/rules-unit-testing` | emulator | every allow + deny path (unauthorized writes, out-of-turn writes, malformed payloads) |
| E2E | Playwright (multi-context) | dev server + emulator | create→join→play→score→expiry→disconnect, mobile viewports |
| CI | GitHub Actions | orchestration | lint + type-check + tests, then Pages deploy |

Not automated: true multi-device latency, low-end device perf, and the "feel" of animations — validated manually on two phones.

---

## 8. Deployment

1. Create a GitHub repo (the working dir isn't a git repo yet — this is the one infra step requiring your account).
2. `firebase init` → create a project, enable RTDB + Anonymous Auth, write `database.rules.json`, deploy rules.
3. GitHub Actions workflow: `npm ci → lint → tsc → vitest → (emulator) rules/integration → playwright → build → deploy-pages`.
4. Hash routing (`/#/room/CODE`) avoids all SPA/404 config on Pages.

---

## 9. Edge cases & race conditions

- **Double scoring** — reducer enforces single resolution of each word; security rules stop out-of-turn writes.
- **Timer expiry race** — only the active team transitions; rules gate on `now ≥ endsAt`; idempotent.
- **Stealing-space chains** — a stealing turn whose movement crosses another stealing space sets `nextTurnStealing` again (still one turn, no infinite recursion).
- **Movement applied at turn end** — prevents a pawn "pausing" on a stealing space mid-turn; simplification documented.
- **Skip clamping** — `pawnPos` never below 0 (start).
- **Disconnect mid-turn** — pawn persists; host can force-skip; reconnect resumes from server state.
- **Concurrent scoring (steal turn)** — awarding is serialized through the active team's phone (single writer), avoiding lost updates.
- **Host leaves** — "host left" state; lowest-uid re-election as v2.
- **Malformed writes** — validators in rules + a `zod` schema check in the `net/` adapter reject bad payloads before they reach the reducer.

---

## 10. Implementation tasks (dispatch order)

These will be dispatched to Sonnet implementation agents, one cluster at a time, with me integrating:

1. **Scaffold** — Vite + React + TS + Vitest + Playwright + ESLint + Firebase config; CI skeleton.
2. **Game core** — `types`, `reduce`, `board`, `deck`, seeded `rng` + full unit test suite.
3. **Firebase adapter + security rules** — `net/client`, `presence`, serialization; `database.rules.json` + rules/integration tests.
4. **i18n + RTL** — `en`/`he` dictionaries, `t()`, `Intl` helpers, `<html dir/lang>` wiring.
5. **Design tokens + global CSS** — tokens, safe areas, typography, logical properties.
6. **UI screens** — Home/Lobby/Board/Card/Timeout/Result/GameOver components + Framer Motion.
7. **Timer + vibration + sound** — tabular countdown, escalation, Vibration API, chime.
8. **Word decks** — bundled HE+EN lists + custom import.
9. **E2E tests** — Playwright multi-context flows.
10. **Deploy wiring** — Actions workflow, Pages, rules deploy.
11. **Polish + integration review** — cross-check tokens, motion, RTL in both languages, final pass.

---

## 11. Resolved decisions

| Question | Decision |
|---|---|
| Stealing-space semantics | **Official next-turn rule, but timer-limited** (no 5-word cap). A stealing turn = a normal-length turn where all teams guess and the guessing team scores each word. |
| Frontend framework | **React + Vite + TS + Framer Motion.** Chosen for the richest path to a polished, animated mobile UI; cold-start size explicitly not a concern. |
| Word content | **Bundled original HE+EN starter lists + custom-list import.** The copyrighted Tactic deck is not reproduced. |
