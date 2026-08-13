import { motion } from 'framer-motion';
import { useGame } from '../store/gameStore';
import { wordAt } from '../core';
import { t } from '../i18n';
import { useLocale } from './useLocale';
import common from './common.module.css';
import styles from './TimeoutSteal.module.css';

/** Timer expired mid-word. The explaining team awards the open word to one of
 * the other teams (or no one); everyone else waits. Trust-based scoring. */
export default function TimeoutSteal() {
  const { state, deck, myUid, dispatch } = useGame();
  const locale = useLocale();
  const turn = state.turn;
  if (!turn) return null;

  const openWord = wordAt(deck, turn.cardIndex, turn.spaceNumber) ?? state.timeoutWord;
  const amExplainer = turn.teamId === myUid;

  return (
    <div className={styles.screen}>
      <motion.h1
        className={styles.title}
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
      >
        {t(locale, 'game.times-up')}
      </motion.h1>

      {/* The open word is secret — only the explaining team's device shows it,
          matching the rest of the game's trust model. */}
      {amExplainer && (
        <div className={styles.wordCard}>
          <span className={styles.word}>{openWord ?? ''}</span>
        </div>
      )}

      {amExplainer ? (
        <div className={styles.award}>
          <div className={styles.prompt}>{t(locale, 'game.who-got-it')}</div>
          <div className={styles.awardGrid}>
            {state.order
              .filter((id) => id !== turn.teamId)
              .map((id) => {
                const team = state.teams[id];
                if (!team) return null;
                return (
                  <button
                    key={id}
                    className={`${common.btn} ${common.btnSecondary}`}
                    onClick={() => void dispatch({ type: 'timeoutAward', winnerId: id })}
                  >
                    {team.name}
                  </button>
                );
              })}
            <button
              className={`${common.btn} ${common.btnDanger}`}
              onClick={() => void dispatch({ type: 'timeoutAward', winnerId: null })}
            >
              {t(locale, 'game.no-one')}
            </button>
          </div>
        </div>
      ) : (
        <p className={styles.waiting}>{t(locale, 'game.waiting-for-award')}</p>
      )}
    </div>
  );
}
