/*
 * English dictionary — the SOURCE OF TRUTH for the key union (`Key`).
 * he.ts is typed `Record<Key, Message>`, so a missing or extra key there is
 * a compile error, which keeps the two languages in sync by construction.
 *
 * Keys are flat and kebab-cased. Most values are plain template strings with
 * `{param}` placeholders; the few that need per-locale pluralization/gender
 * are `Message` functions (see `result.moved`). Add new strings here and to
 * he.ts, and the key union grows automatically.
 */
import { plural } from './plural';
import type { Message } from './types';

export const en = {
  // app
  'app-title': 'Alias',

  // home
  'home.create-room': 'Create a room',
  'home.create-room-submit': 'Create Room',
  'home.join-with-code': 'Join with a code',
  'home.enter-room-code': 'Enter room code',
  'home.join': 'Join',
  'home.tagline': 'Explain it without saying it.',
  'home.invalid-code': 'Enter a valid 4–6 character code',
  'home.invalid-team-name': 'Enter a team name (up to 24 characters)',
  'home.create-error': "Couldn't create the room. Please try again.",
  'home.join-error': "Couldn't join that room. Check the code and try again.",
  'home.deck-language': 'Word deck language',
  'home.team-color': 'Team color',
  'home.team-icon': 'Team icon',
  'home.creating': 'Creating…',
  'home.joining': 'Joining…',

  // team creation
  'team.name': 'Team name',
  'team.continue': 'Continue',

  // lobby
  'lobby.waiting': 'Waiting for players…',
  'lobby.you-are-host': "You're the host",
  'lobby.start-game': 'Start game',
  'lobby.settings': 'Settings',
  'lobby.leave': 'Leave',
  'lobby.waiting-for-host': 'Waiting for the host to start…',
  'lobby.you': 'You',
  'lobby.copy-code': 'Tap to copy',
  'lobby.copied': 'Copied!',
  'lobby.teams': 'Teams',
  'lobby.host': 'Host',
  'lobby.room-code': 'Room code',
  'lobby.active': 'Active',
  'lobby.away': 'Away',

  // settings
  'settings.timer-seconds': 'Timer (seconds)',
  'settings.skip-penalty': 'Skip penalty',
  'settings.exact-landing': 'Exact landing on finish',
  'settings.strict-forbidden': 'Strict forbidden words',
  'settings.word-language': 'Word language',
  'settings.hebrew': 'Hebrew',
  'settings.english': 'English',
  'settings.board-size': 'Board size',
  'settings.saved': 'Saved',

  // game / explain
  'game.your-turn': 'Your turn',
  'game.you-explaining': 'You are explaining',
  'game.team-explaining': '{team} is explaining',
  'game.correct': 'Correct',
  'game.skip': 'Skip',
  'game.who-got-it': 'Who got it?',
  'game.no-one': 'No one',
  'game.times-up': "Time's up!",
  'game.stealing-round': 'Stealing round',
  'game.finish-reached': 'You reached the finish!',
  'game.start': 'Start',
  'game.finish': 'Finish',
  'game.waiting-for-award': 'Waiting for the team to award…',

  // timer
  'timer.go': 'GO!',

  // result / game over
  'result.moved': ({ locale, params }) =>
    plural(locale, Number(params.n) || 0, {
      one: 'moved {n} space',
      other: 'moved {n} spaces',
    }),
  'result.turn-result': 'Turn result',
  'result.waiting-for-team': 'Waiting for {team} to continue…',

  // host controls
  'host.skip-turn': 'Skip stuck turn',
  'host.end-game': 'End game',
  'game-over.wins': ({ params }) => `${params.team} wins!`,
  'game-over.play-again': 'Play again',
  'game-over.waiting-host': 'Waiting for the host to play again…',

  // team colors
  'team.color.orange': 'Orange',
  'team.color.blue': 'Blue',
  'team.color.teal': 'Teal',
  'team.color.violet': 'Purple',

  // team icons
  'icon.ship': 'Ship',
  'icon.rocket': 'Rocket',
  'icon.crown': 'Crown',
  'icon.bolt': 'Bolt',
  'icon.star': 'Star',
} satisfies Record<string, Message>;

export type Key = keyof typeof en;