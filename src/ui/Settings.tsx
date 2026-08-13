import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { useGame } from '../store/gameStore';
import type { Config } from '../core';
import { t } from '../i18n';
import { useLocale } from './useLocale';
import common from './common.module.css';
import styles from './Settings.module.css';

/** Host-only lobby settings: timer, skip penalty, exact landing, board size.
 * Edits are staged locally and committed via `setConfig` on Save. */
export default function Settings() {
  const { state, dispatch } = useGame();
  const locale = useLocale();

  const [cfg, setCfg] = useState<Config>({ ...state.config });
  const [saved, setSaved] = useState(false);

  const commit = () => {
    void dispatch({ type: 'setConfig', config: cfg });
    setSaved(true);
    setTimeout(() => setSaved(false), 1400);
  };

  const setNum = (key: 'timerSec' | 'boardSize') => (e: ChangeEvent<HTMLInputElement>) => {
    const n = Number(e.target.value);
    if (Number.isFinite(n)) setCfg((c) => ({ ...c, [key]: n }));
  };

  const toggle = (key: 'exactFinish' | 'skipPenalty') =>
    setCfg((c) => ({ ...c, [key]: !c[key] }));

  return (
    <div className={styles.panel}>
      <span className={styles.title}>{t(locale, 'lobby.settings')}</span>

      <div className={styles.field}>
        <span className={common.label}>{t(locale, 'settings.timer-seconds')}</span>
        <input
          className={common.input}
          type="number"
          min={10}
          max={300}
          value={cfg.timerSec}
          onChange={setNum('timerSec')}
        />
      </div>

      <div className={styles.field}>
        <span className={common.label}>{t(locale, 'settings.board-size')}</span>
        <input
          className={common.input}
          type="number"
          min={10}
          max={80}
          value={cfg.boardSize}
          onChange={setNum('boardSize')}
        />
      </div>

      <label className={styles.switchRow}>
        <span>{t(locale, 'settings.skip-penalty')}</span>
        <input type="checkbox" checked={cfg.skipPenalty} onChange={() => toggle('skipPenalty')} />
      </label>

      <label className={styles.switchRow}>
        <span>{t(locale, 'settings.exact-landing')}</span>
        <input type="checkbox" checked={cfg.exactFinish} onChange={() => toggle('exactFinish')} />
      </label>

      <button className={`${common.btn} ${common.btnSecondary}`} onClick={commit}>
        {saved ? t(locale, 'settings.saved') : t(locale, 'team.continue')}
      </button>
    </div>
  );
}
