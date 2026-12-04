import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { auth } from './firebaseAuth';

/**
 * Admin Authentication Service (Firebase Authentication)
 * Authenticates administrator credentials directly via Firebase Auth so
 * Firestore security rules (`request.auth != null`) enforce write access server-side.
 * No passwords or hashes are stored in client code.
 */

const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL as string) || 'admin@inventariosme.local';
const SESSION_KEY = 'inventario_sme_admin_session';
const ATTEMPTS_KEY = 'inventario_sme_admin_attempts';
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface AdminSession {
  user: string;
  loggedAt: number;
}

function getLockRemainingMs(): number {
  try {
    const raw = sessionStorage.getItem(ATTEMPTS_KEY);
    if (!raw) return 0;
    const { count, lockedUntil } = JSON.parse(raw);
    if (count >= MAX_ATTEMPTS && lockedUntil > Date.now()) return lockedUntil - Date.now();
    if (lockedUntil && lockedUntil <= Date.now()) sessionStorage.removeItem(ATTEMPTS_KEY);
  } catch {
    // no-op
  }
  return 0;
}

function registerFailedAttempt(): void {
  try {
    const raw = sessionStorage.getItem(ATTEMPTS_KEY);
    const prev = raw ? JSON.parse(raw) : { count: 0 };
    const count = (prev.count || 0) + 1;
    sessionStorage.setItem(
      ATTEMPTS_KEY,
      JSON.stringify({ count, lockedUntil: count >= MAX_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0 })
    );
  } catch {
    // no-op
  }
}

/**
 * Checks if current browser session is authenticated as admin in Firebase Auth
 */
export function isAdminAuthenticated(): boolean {
  if (auth.currentUser) return true;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    const session: AdminSession = JSON.parse(raw);
    if (Date.now() - session.loggedAt > SESSION_MAX_AGE_MS) {
      sessionStorage.removeItem(SESSION_KEY);
      return false;
    }
    return Boolean(session.user) && Boolean(auth.currentUser);
  } catch {
    return false;
  }
}

/**
 * Authenticates user via Firebase Auth (Email/Password) and stores session state.
 * Accepts either 'admin' (mapped to ADMIN_EMAIL) or a full email address.
 */
export async function authenticateAdmin(user: string, pass: string): Promise<boolean> {
  const cleanUser = (user || '').trim().toLowerCase();
  const cleanPass = (pass || '').trim();

  if (!cleanUser || !cleanPass) return false;
  if (getLockRemainingMs() > 0) return false;

  const email = cleanUser.includes('@')
    ? cleanUser
    : cleanUser === 'admin'
      ? ADMIN_EMAIL
      : '';

  if (!email) {
    registerFailedAttempt();
    return false;
  }

  try {
    await signInWithEmailAndPassword(auth, email, cleanPass);
    try {
      sessionStorage.removeItem(ATTEMPTS_KEY);
      const session: AdminSession = {
        user: email,
        loggedAt: Date.now()
      };
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // no-op
    }
    return true;
  } catch {
    registerFailedAttempt();
    return false;
  }
}

/**
 * Clears admin session and signs out of Firebase Auth (locks back to read-only mode)
 */
export function logoutAdmin(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // no-op
  }
  signOut(auth).catch(() => {});
}
