import { useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import { useGame } from '../store/gameStore';
import { wordAt } from '../core';
import type { Team } from '../core';
import { t } from '../i18n';
import Board from './Board';
import Timer from './Timer';
import { useLocale } from './useLocale';
import common from './common.module.css';
import styles from './GameScreen.module.css';

/** Lock that swallows rapid duplicate taps on a scoring button (PLAN §5.2:
 * 250 ms post-tap lock) so a double-fire can't score one word twice. */
function useTapLock(ms: number): () => boolean {
  const last = useRef(0);
  return useCallback(() => {
    const now = Date.now();
    if (now - last.current < ms) return true; // locked — ignore this tap
    last.current = now;
    return false;
  }, [ms]);
}

/** The "explain" phase. The active team's device shows the word card + score
 * buttons (or award buttons on a stealing turn); every other device shows the
 * shared board + large countdown. `remaining` is owned by the Room container so
 * only one countdown timer runs. */
export default function GameScreen({ remaining }: { remaining: number }) {
  const { state, deck, myUid, dispatch } = useGame();
  const locale = useLocale();
  const locked = useTapLock(250);
  const turn = state.turn;
  if (!turn) return null;

  const amActive = turn.teamId === myUid;
  const teams = state.order.map((id) => state.teams[id]).filter(Boolean);
  const activeTeam = state.teams[turn.teamId];
  const word = wordAt(deck, turn.cardIndex, turn.spaceNumber);

  return (
    <div className={styles.screen}>
      {amActive ? (
        <ExplainerView word={word} remaining={remaining} isStealing={turn.type === 'stealing'} />
      ) : (
        <SpectatorView
          teams={teams}
          activeTeam={activeTeam}
          activeTeamId={turn.teamId}
          remaining={remaining}
          isStealing={turn.type === 'stealing'}
          boardSize={state.config.boardSize}
          stealingSpaces={state.config.stealingSpaces}
        />
      )}

      {amActive &&
        (turn.type === 'normal' ? (
          <motion.div
            className={styles.controls}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <button
              className={`${common.btn} ${styles.correct}`}
              onClick={() => {
                if (locked()) return;
                void dispatch({ type: 'wordCorrect' });
              }}
            >
              {t(locale, 'game.correct')}
            </button>
            <button
              className={`${common.btn} ${styles.skip}`}
              onClick={() => {
                if (locked()) return;
                void dispatch({ type: 'wordSkip' });
              }}
            >
              {t(locale, 'game.skip')}
            </button>
          </motion.div>
        ) : (
          <AwardControls otherTeamIds={state.order.filter((id) => id !== turn.teamId)} />
        ))}
    </div>
  );
}

function StealBadge({ isStealing }: { isStealing: boolean }) {
  const locale = useLocale();
  if (!isStealing) return null;
  return <span className={styles.stealBadge}>{t(locale, 'game.stealing-round')}</span>;
}

function ExplainerHeader({ isStealing }: { isStealing: boolean }) {
  const locale = useLocale();
  return (
    <div className={styles.banner}>
      <span>{t(locale, 'game.you-explaining')}</span>
      <StealBadge isStealing={isStealing} />
    </div>
  );
}

function ExplainerView({
  word,
  remaining,
  isStealing,
}: {
  word: string | null;
  remaining: number;
  isStealing: boolean;
}) {
  return (
    <>
      <ExplainerHeader isStealing={isStealing} />
      <div className={styles.miniTimer}>
        <Timer seconds={remaining} mini />
      </div>
      <motion.div
        key={word ?? '_'}
        className={styles.wordCard}
        initial={{ rotateY: 90, opacity: 0 }}
        animate={{ rotateY: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 20 }}
      >
        <span className={styles.word}>{word ?? ''}</span>
      </motion.div>
    </>
  );
}

function SpectatorView({
  teams,
  activeTeam,
  activeTeamId,
  remaining,
  isStealing,
  boardSize,
  stealingSpaces,
}: {
  teams: Team[];
  activeTeam?: Team;
  activeTeamId: string;
  remaining: number;
  isStealing: boolean;
  boardSize: number;
  stealingSpaces: number[];
}) {
  const locale = useLocale();
  return (
    <>
      <div className={styles.banner}>
        <span>
          {activeTeam ? t(locale, 'game.team-explaining', { team: activeTeam.name }) : ''}
        </span>
        <StealBadge isStealing={isStealing} />
      </div>
      <div className={styles.bigTimer}>
        <Timer seconds={remaining} />
      </div>
      <Board
        teams={teams}
        boardSize={boardSize}
        stealingSpaces={stealingSpaces}
        activeTeamId={activeTeamId}
      />
    </>
  );
}

/** Award UI during a stealing turn — "Who got it?" per other team, or none. */
function AwardControls({ otherTeamIds }: { otherTeamIds: string[] }) {
  const { state, dispatch } = useGame();
  const locale = useLocale();
  const locked = useTapLock(250);
  return (
    <motion.div className={styles.award} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <div className={styles.awardTitle}>{t(locale, 'game.who-got-it')}</div>
      <div className={styles.awardGrid}>
        {otherTeamIds.map((id) => {
          const team = state.teams[id];
          if (!team) return null;
          return (
            <button
              key={id}
              className={`${common.btn} ${common.btnSecondary}`}
              onClick={() => {
                if (locked()) return;
                void dispatch({ type: 'stealWordCorrect', winnerId: id });
              }}
            >
              {team.name}
            </button>
          );
        })}
        <button
          className={`${common.btn} ${common.btnDanger}`}
          onClick={() => {
            if (locked()) return;
            void dispatch({ type: 'stealWordNone' });
          }}
        >
          {t(locale, 'game.no-one')}
        </button>
      </div>
    </motion.div>
  );
}
