import { useState } from 'react';
import type { FormEvent } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { initialState } from '../core';
import type { Team, TeamColor } from '../core';
import { t, getLocale, setLocale } from '../i18n';
import type { Locale, Key } from '../i18n';
import { signInAnonymouslyIdempotent } from '../net/firebase';
import { RoomClient, isValidCode, normalizeCode } from '../net/client';
import { TEAM_COLORS, ICON_KEYS, ICON_EMOJI, TEAM_COLOR_VAR, randomRoomCode } from './theme';
import { useLocale } from './useLocale';
import common from './common.module.css';
import styles from './Home.module.css';

type Mode = 'create' | 'join';

export default function Home() {
  const locale = useLocale();
  const navigate = useNavigate();

  const [mode, setMode] = useState<Mode | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState<TeamColor>('orange');
  const [icon, setIcon] = useState<string>('ship');
  const [deckLang, setDeckLang] = useState<Locale>(getLocale()); // word-deck language
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const teamDraft = (uid: string): Team => ({
    id: uid,
    name: name.trim(),
    color,
    icon,
    pawnPos: 0,
    present: true,
    nextTurnStealing: false,
  });

  const validateName = (): boolean => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t(locale, 'home.invalid-team-name'));
      return false;
    }
    if (trimmed.length > 24) {
      setError(t(locale, 'home.invalid-team-name'));
      return false;
    }
    return true;
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!validateName()) return;
    setBusy(true);
    const client = new RoomClient();
    const defaultConfig = initialState().config;
    try {
      const user = await signInAnonymouslyIdempotent();
      const deckSeed = Math.floor(Math.random() * 2 ** 31);
      const team = teamDraft(user.uid);
      // Retry with a fresh code if the chosen one collides with an existing room.
      for (let attempt = 0; attempt < 6; attempt++) {
        const candidate = randomRoomCode(5);
        if (!isValidCode(candidate)) continue;
        try {
          await client.createRoom(candidate, team, defaultConfig, deckLang, deckSeed);
          navigate(`/room/${candidate}`);
          return;
        } catch {
          // collision or transient — try another code
        }
      }
      setError(t(locale, 'home.create-error'));
    } catch {
      setError(t(locale, 'home.create-error'));
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const norm = normalizeCode(code);
    const trimmedName = name.trim();
    if (!isValidCode(norm)) {
      setError(t(locale, 'home.invalid-code'));
      return;
    }
    if (!trimmedName) {
      setError(t(locale, 'home.invalid-team-name'));
      return;
    }
    if (trimmedName.length > 24) {
      setError(t(locale, 'home.invalid-team-name'));
      return;
    }
    setBusy(true);
    const client = new RoomClient();
    try {
      const user = await signInAnonymouslyIdempotent();
      await client.joinRoom(norm, teamDraft(user.uid));
      navigate(`/room/${norm}`);
    } catch {
      setError(t(locale, 'home.join-error'));
      setBusy(false);
    }
  };

  const picker = (
    <>
      <div className={common.field}>
        <span className={common.label}>{t(locale, 'team.name')}</span>
        <input
          className={common.input}
          value={name}
          maxLength={24}
          dir="auto"
          placeholder={t(locale, 'team.name')}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className={common.field}>
        <span className={common.label}>{t(locale, 'home.team-color')}</span>
        <div className={common.chipRow}>
          {TEAM_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`${common.chip} ${color === c ? common.chipActive : ''}`}
              style={{ background: TEAM_COLOR_VAR[c] }}
              aria-label={t(locale, `team.color.${c}` as Key)}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
      </div>
      <div className={common.field}>
        <span className={common.label}>{t(locale, 'home.team-icon')}</span>
        <div className={common.chipRow}>
          {ICON_KEYS.map((k) => (
            <button
              key={k}
              type="button"
              className={`${common.chip} ${icon === k ? common.chipActive : ''}`}
              aria-label={t(locale, `icon.${k}` as Key)}
              onClick={() => setIcon(k)}
            >
              <span style={{ fontSize: 22, lineHeight: 1 }}>{ICON_EMOJI[k]}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );

  return (
    <main className={common.shell}>
      <div className={styles.topbar}>
        <button
          type="button"
          className={common.btn + ' ' + common.btnSecondary + ' ' + styles.langBtn}
          onClick={() => setLocale(locale === 'he' ? 'en' : 'he')}
        >
          {locale === 'he' ? 'EN' : 'עברית'}
        </button>
      </div>

      <motion.h1
        className={styles.title}
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        {t(locale, 'app-title')}
      </motion.h1>
      <p className={styles.tagline}>{t(locale, 'home.tagline')}</p>

      <div className={styles.actions}>
        <motion.button
          type="button"
          className={`${common.btn} ${common.btnPrimary}`}
          whileTap={{ scale: 0.96 }}
          onClick={() => {
            setMode(mode === 'create' ? null : 'create');
            setError(null);
          }}
        >
          {t(locale, 'home.create-room-submit')}
        </motion.button>
        <motion.button
          type="button"
          className={`${common.btn} ${common.btnSecondary}`}
          whileTap={{ scale: 0.96 }}
          onClick={() => {
            setMode(mode === 'join' ? null : 'join');
            setError(null);
          }}
        >
          {t(locale, 'home.join-with-code')}
        </motion.button>
      </div>

      {mode !== null && (
        <motion.form
          key={mode}
          className={styles.form}
          onSubmit={mode === 'create' ? handleCreate : handleJoin}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          {mode === 'create' ? (
            <>
              <div className={common.field}>
                <span className={common.label}>{t(locale, 'home.deck-language')}</span>
                <div className={common.segmented}>
                  {(['he', 'en'] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      style={{ flex: 1 }}
                      className={`${common.btn} ${deckLang === l ? common.btnPrimary : common.btnSecondary}`}
                      onClick={() => setDeckLang(l)}
                    >
                      {t(locale, l === 'he' ? 'settings.hebrew' : 'settings.english')}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className={common.field}>
              <span className={common.label}>{t(locale, 'home.enter-room-code')}</span>
              <input
                className={common.input}
                value={code}
                maxLength={6}
                autoCapitalize="characters"
                autoCorrect="off"
                dir="ltr"
                placeholder="ABCDE"
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </div>
          )}

          {picker}

          {error && <p className={common.error}>{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className={`${common.btn} ${common.btnPrimary}`}
          >
            {busy
              ? t(locale, mode === 'create' ? 'home.creating' : 'home.joining')
              : t(locale, mode === 'create' ? 'home.create-room-submit' : 'home.join')}
          </button>
        </motion.form>
      )}
    </main>
  );
}
