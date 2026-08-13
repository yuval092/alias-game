import { t } from '../i18n';
import type { Team } from '../core';
import { ICON_EMOJI, TEAM_COLOR_VAR } from './theme';
import { useLocale } from './useLocale';
import styles from './TeamAvatar.module.css';

interface Props {
  team: Team;
  /** Highlight the "you" badge (own team). */
  isYou?: boolean;
  size?: number;
}

/** A team's colored disc + icon, used in the lobby list and on the board. */
export default function TeamAvatar({ team, isYou, size = 40 }: Props) {
  const locale = useLocale();
  return (
    <span
      className={styles.avatar}
      style={{ background: TEAM_COLOR_VAR[team.color], width: size, height: size }}
    >
      <span className={styles.glyph} style={{ fontSize: size * 0.5 }}>
        {ICON_EMOJI[team.icon] ?? '•'}
      </span>
      {isYou && <span className={styles.you}>{t(locale, 'lobby.you')}</span>}
    </span>
  );
}
