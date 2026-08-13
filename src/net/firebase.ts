/**
 * Thin Firebase initialization wrapper.
 *
 * Handles the singleton lifecycle (guarding against double `initializeApp` in
 * Vite HMR), emulator wiring, and anonymous-sign-in idempotency. Everything
 * else imports its lazily-initialized singletons through here.
 */
import { initializeApp } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { getDatabase, connectDatabaseEmulator } from 'firebase/database';
import type { Database } from 'firebase/database';
import {
  getAuth,
  connectAuthEmulator,
  signInAnonymously,
  setPersistence,
  onAuthStateChanged,
  browserLocalPersistence,
} from 'firebase/auth';
import type { Auth, User } from 'firebase/auth';
import { firebaseConfig, isEmulator } from './config';

let app: FirebaseApp | null = null;
let db: Database | null = null;
let auth: Auth | null = null;
let emulatorWired = false;

export function getFirebaseApp(): FirebaseApp {
  if (!app) {
    app = initializeApp(firebaseConfig);
    if (isEmulator && !emulatorWired) {
      // RTDB emulator through `connectDatabaseEmulator` handles the
      // `?ns=`-embedded namespace automatically.
      connectDatabaseEmulator(getDatabase(app), '127.0.0.1', 9000);
      connectAuthEmulator(getAuth(app), 'http://127.0.0.1:9099', { disableWarnings: true });
      emulatorWired = true;
    }
  }
  return app;
}

/** Lazily resolves the Realtime Database instance for the app. */
export function getDb(): Database {
  if (!db) db = getDatabase(getFirebaseApp());
  return db;
}

/** Lazily resolves the Auth instance for the app. */
export function getAuthInstance(): Auth {
  if (!auth) auth = getAuth(getFirebaseApp());
  return auth;
}

/**
 * Signs in anonymously, resolving to the already-signed-in user if one exists
 * (idempotent across HMR / repeated calls). Anonymous auth is stable on a
 * device thanks to browserLocalPersistence.
 */
export async function signInAnonymouslyIdempotent(): Promise<User> {
  const a = getAuthInstance();
  const existing = a.currentUser;
  if (existing) return existing;
  await setPersistence(a, browserLocalPersistence);
  const cred = await signInAnonymously(a);
  return cred.user;
}

/**
 * Subscribes to auth state changes. Returns an unsubscribe function.
 * `cb` receives the signed-in user (or null after sign-out).
 */
export function subscribeAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(getAuthInstance(), cb);
}