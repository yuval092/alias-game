/*
 * Hebrew dictionary. Typed `Record<Key, Message>` against the English master
 * (`Key`), so any key missing here (or extra here, or with the wrong type) is
 * a compile error — parity is enforced by the type system.
 *
 * Hebrew gender/plural handling:
 * - `result.moved` pluralizes "space" with Intl.PluralRules('he'), which
 *   distinguishes one / two / other (משבצת / משבצות).
 * - `game.team-explaining` treats a team as plural ("{team} מסבירים") — teams
 *   are collective, so this avoids the masculine/feminine (מסביר/מסבירה)
 *   either/or and is correct for both.
 * - `game-over.wins` uses the plural third-person masculine "ניצחו", which is
 *   standard for a group.
 */
import { plural } from './plural';
import type { Key } from './en';
import type { Message } from './types';

export const he: Record<Key, Message> = {
  // app
  'app-title': 'אליאס',

  // home
  'home.create-room': 'צור חדר',
  'home.create-room-submit': 'צור חדר',
  'home.join-with-code': 'הצטרף עם קוד',
  'home.enter-room-code': 'הזן קוד חדר',
  'home.join': 'הצטרף',
  'home.tagline': 'תסבירו בלי לומר את המילה.',
  'home.invalid-code': 'הזן קוד תקין בן 4–6 תווים',
  'home.invalid-team-name': 'הזן שם קבוצה (עד 24 תווים)',
  'home.create-error': 'לא ניתן היה ליצור את החדר. נסה שוב.',
  'home.join-error': 'לא ניתן היה להצטרף לחדר. בדוק את הקוד ונסה שוב.',
  'home.deck-language': 'שפת המילים',
  'home.team-color': 'צבע הקבוצה',
  'home.team-icon': 'אייקון הקבוצה',
  'home.creating': 'יוצר…',
  'home.joining': 'מצטרף…',

  // team creation
  'team.name': 'שם הקבוצה',
  'team.continue': 'המשך',

  // lobby
  'lobby.waiting': 'ממתינים לשחקנים…',
  'lobby.you-are-host': 'אתה המנחה',
  'lobby.start-game': 'התחל משחק',
  'lobby.settings': 'הגדרות',
  'lobby.leave': 'עזוב',
  'lobby.waiting-for-host': 'ממתינים שהמנחה יתחיל…',
  'lobby.you': 'אתה',
  'lobby.copy-code': 'הקש להעתקה',
  'lobby.copied': 'הועתק!',
  'lobby.teams': 'קבוצות',
  'lobby.host': 'מנחה',
  'lobby.room-code': 'קוד החדר',
  'lobby.active': 'מחובר',
  'lobby.away': 'לא מחובר',

  // settings
  'settings.timer-seconds': 'זמן בשניות',
  'settings.skip-penalty': 'עונש על ויתור',
  'settings.exact-landing': 'נחיתה מדויקת על הסיום',
  'settings.strict-forbidden': 'הקפדה על מילים אסורות',
  'settings.word-language': 'שפת המילים',
  'settings.hebrew': 'עברית',
  'settings.english': 'אנגלית',
  'settings.board-size': 'גודל הלוח',
  'settings.saved': 'נשמר',

  // game / explain
  'game.your-turn': 'התור שלך',
  'game.you-explaining': 'אתה מסביר',
  'game.team-explaining': '{team} מסבירים',
  'game.correct': 'נכון',
  'game.skip': 'ויתור',
  'game.who-got-it': 'מי קלט?',
  'game.no-one': 'אף אחד',
  'game.times-up': 'נגמר הזמן!',
  'game.stealing-round': 'סיבוב גניבה',
  'game.finish-reached': 'הגעתם לסיום!',
  'game.start': 'התחל',
  'game.finish': 'סיום',
  'game.waiting-for-award': 'ממתינים שהקבוצה תכריז…',

  // timer
  'timer.go': 'קדימה!',

  // result / game over
  'result.moved': ({ locale, params }) =>
    plural(locale, Number(params.n) || 0, {
      one: 'זז {n} משבצת',
      two: 'זז {n} משבצות',
      other: 'זז {n} משבצות',
    }),
  'result.turn-result': 'תוצאת התור',
  'result.waiting-for-team': 'ממתינים ש{team} ימשיך…',

  // host controls
  'host.skip-turn': 'דלג על תור תקוע',
  'host.end-game': 'סיים משחק',
  'game-over.wins': ({ params }) => `${params.team} ניצחו!`,
  'game-over.play-again': 'שחק שוב',
  'game-over.waiting-host': 'ממתינים שהמנחה ישחק שוב…',

  // team colors
  'team.color.orange': 'כתום',
  'team.color.blue': 'כחול',
  'team.color.teal': 'טורקיז',
  'team.color.violet': 'סגול',

  // team icons
  'icon.ship': 'אונייה',
  'icon.rocket': 'טיל',
  'icon.crown': 'כתר',
  'icon.bolt': 'ברק',
  'icon.star': 'כוכב',
};