/**
 * Firebase configuration resolver.
 *
 * Reads `import.meta.env.VITE_FIREBASE_*`. When none are present (local dev,
 * CI, or a .env-less checkout) we fall back to emulator-local defaults so the
 * app starts and talks to the RTDB/Auth emulators without any setup.
 */
export interface ResolvedFirebaseConfig {
  apiKey: string;
  authDomain: string;
  databaseURL: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

function present(key: string): boolean {
  const v = env[key];
  return typeof v === 'string' && v.trim().length > 0;
}

export const EMULATOR_PROJECT = 'demo-alias';
export const EMULATOR_DATABASE_URL = 'http://localhost:9000/?ns=demo-alias-default-rtdb';
export const EMULATOR_AUTH_URL = 'http://localhost:9099';

/**
 * True when no real Firebase project credentials are configured. In that case
 * the firebase module connects to the local emulators.
 */
export const isEmulator = !(
  present('VITE_FIREBASE_API_KEY') && present('VITE_FIREBASE_PROJECT_ID')
);

function str(key: string): string {
  return env[key] ?? '';
}

export const firebaseConfig: ResolvedFirebaseConfig = isEmulator
  ? {
      apiKey: 'emulator-api-key',
      authDomain: `${EMULATOR_PROJECT}.firebaseapp.com`,
      databaseURL: EMULATOR_DATABASE_URL,
      projectId: EMULATOR_PROJECT,
      storageBucket: `${EMULATOR_PROJECT}.appspot.com`,
      messagingSenderId: '000000000000',
      appId: `1:000000000000:web:emulator`,
    }
  : {
      apiKey: str('VITE_FIREBASE_API_KEY'),
      authDomain: str('VITE_FIREBASE_AUTH_DOMAIN'),
      databaseURL: str('VITE_FIREBASE_DATABASE_URL'),
      projectId: str('VITE_FIREBASE_PROJECT_ID'),
      storageBucket: str('VITE_FIREBASE_STORAGE_BUCKET'),
      messagingSenderId: str('VITE_FIREBASE_MESSAGING_SENDER_ID'),
      appId: str('VITE_FIREBASE_APP_ID'),
    };