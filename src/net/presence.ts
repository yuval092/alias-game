/**
 * Reconnecting presence wiring.
 *
 * Uses the RTDB `.info/connected` sentinel plus `onDisconnect` so that
 * `teams/{uid}/present` is `true` while a client is connected and flips to
 * `false` the moment it drops — including on abrupt disconnect. Unlike the
 * one-shot `armPresence`, this subscription re-arms on EVERY reconnect, so a
 * team that briefly drops is not stranded as absent for the rest of the
 * session.
 *
 * Back-navigation keeps the socket alive (so `.info/connected` never flips), so
 * we additionally write `present:false` on `pagehide` and on the returned
 * cleanup, which a caller should invoke on unmount. Offline writes are queued
 * and replayed by the SDK. Returns an unsubscribe function.
 */
import { ref, set, onDisconnect, onValue } from 'firebase/database';
import { getDb } from './firebase';

/**
 * `roomPath` should already be the full path, e.g. `rooms/ABCDE`.
 */
export function setupPresence(roomPath: string, uid: string): () => void {
  const db = getDb();
  const presenceRef = ref(db, `${roomPath}/teams/${uid}/present`);

  const markPresent = () => {
    void set(presenceRef, true);
    // (Re-)arm the disconnect hook so presence drops if we vanish.
    onDisconnect(presenceRef).set(false);
  };
  const markAbsent = () => {
    void set(presenceRef, false);
  };

  const connectedRef = ref(db, '.info/connected');
  const off = onValue(connectedRef, (snap) => {
    if (snap.val() === true) {
      markPresent();
    } else {
      // Disconnected: reflect absence immediately as well.
      markAbsent();
    }
  });

  // Page-level departure (Back off the page, tab close) keeps the socket alive,
  // so `.info/connected` never flips — write absence explicitly.
  const onHide = () => markAbsent();
  if (typeof window !== 'undefined') window.addEventListener('pagehide', onHide);

  return () => {
    off();
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onHide);
    markAbsent();
  };
}
