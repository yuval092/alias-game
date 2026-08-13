import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useGame } from '../store/gameStore';
import type { Config } from '../core';
import { t } from '../i18n';
import { useLocale } from './useLocale';
import common from './common.module.css';
import styles from './Settings.module.css';

// Bounds mirrored from the inputs; committing clamps to these so a bad number
// can never reach the reducer (which has no upper bound of its own).
const TIMER_MIN = 10;
const TIMER_MAX = 300;
const BOARD_MIN = 10;
const BOARD_MAX = 80;

function clamp(min: number, max: number, value: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Host-only lobby settings: timer, skip penalty, exact landing, board size.
 * Edits are staged locally and committed via `setConfig` on Save. */
export default function Settings() {
  const { state, dispatch } = useGame();
  const locale = useLocale();

  const [cfg, setCfg] = useState<Config>({ ...state.config });
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the staged config in sync with the live room config (the first room
  // payload can arrive after this panel mounts on refresh), but never clobber a
  // host's unsaved edits.
  useEffect(() => {
    if (dirty) return;
    setCfg((c) => (c === state.config ? c : { ...state.config }));
  }, [state.config, dirty]);

  // L9: clear the "Saved" feedback timer if we unmount before it fires.
  useEffect(() => () => {
    if (savedTimer.current) clearTimeout(savedTimer.current);
  }, []);

  const commit = () => {
    const clamped: Config = {
      ...cfg,
      timerSec: clamp(TIMER_MIN, TIMER_MAX, cfg.timerSec),
      boardSize: clamp(BOARD_MIN, BOARD_MAX, cfg.boardSize),
    };
    void dispatch({ type: 'setConfig', config: clamped });
    setCfg(clamped);
    setDirty(false);
    setSaved(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSaved(false), 1400);
  };

  // H7: reject NaN/empty while typing (the inputs carry min/max for the
  // spinner); final values are clamped on commit.
  const setNum =
    (key: 'timerSec' | 'boardSize', fallback: number) =>
    (e: ChangeEvent<HTMLInputElement>) => {
      const n = Number(e.target.value);
      setCfg((c) => ({ ...c, [key]: Number.isFinite(n) ? n : fallback }));
      setDirty(true);
    };

  const toggle = (key: 'exactFinish' | 'skipPenalty') => {
    setCfg((c) => ({ ...c, [key]: !c[key] }));
    setDirty(true);
  };

  return (
    <div className={styles.panel}>
      <span className={styles.title}>{t(locale, 'lobby.settings')}</span>

      <div className={styles.field}>
        <span className={common.label}>{t(locale, 'settings.timer-seconds')}</span>
        <input
          className={common.input}
          type="number"
          min={TIMER_MIN}
          max={TIMER_MAX}
          value={cfg.timerSec}
          onChange={setNum('timerSec', TIMER_MIN)}
        />
      </div>

      <div className={styles.field}>
        <span className={common.label}>{t(locale, 'settings.board-size')}</span>
        <input
          className={common.input}
          type="number"
          min={BOARD_MIN}
          max={BOARD_MAX}
          value={cfg.boardSize}
          onChange={setNum('boardSize', BOARD_MIN)}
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
