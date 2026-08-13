/**
 * Presence wiring.
 *
 * Uses the RTDB `.info/connected` sentinel plus `onDisconnect` so that
 * `teams/{uid}/present` is `true` while a client is connected and flips to
 * `false` the moment it drops (including on abrupt disconnect). Offline writes
 * are queued and replayed by the SDK. Returns an unsubscribe function.
 */
import { ref, set, onDisconnect, onValue } from 'firebase/database';
import { getDb } from './firebase';

/**
 * `roomPath` should already be the full path, e.g. `rooms/ABCDE`.
 */
export function setupPresence(roomPath: string, uid: string): () => void {
  const db = getDb();
  const presenceRef = ref(db, `${roomPath}/teams/${uid}/present`);

  const connectedRef = ref(db, '.info/connected');
  const off = onValue(connectedRef, (snap) => {
    if (snap.val() === true) {
      // Connected: mark present and arm the disconnect hook.
      void set(presenceRef, true);
      onDisconnect(presenceRef).set(false);
    } else {
      // Disconnected: reflect absense immediately as well.
      void set(presenceRef, false);
    }
  });

  return off;
}