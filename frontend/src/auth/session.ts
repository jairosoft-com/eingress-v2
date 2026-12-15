import { getSecuritySettings } from '../lib/securitySettingsStore';

export type AuthSession = {
  accessToken: string;
  adminName: string;
  email: string;
  expiresAt: number;
  issuedAt: number;
  lastActivityAt: number;
};

export type CreateSessionInput = {
  accessToken?: string;
  adminName?: string;
  email?: string;
  expiresAt?: number;
};

export const SESSION_STORAGE_KEY = 'eingress.admin.session';

const PERSISTENT_SESSION_MINUTES = 7 * 24 * 60;

function getSessionTimeoutMs() {
  const { auto_logout_enabled, keep_me_logged_in, session_timeout_minutes } = getSecuritySettings();
  const minutes =
    keep_me_logged_in || !auto_logout_enabled
      ? PERSISTENT_SESSION_MINUTES
      : session_timeout_minutes;

  return minutes * 60 * 1000;
}

function createAccessToken() {
  if (window.crypto.randomUUID) {
    return window.crypto.randomUUID();
  }

  return `frontend-session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function parseStoredSession(value: string | null): AuthSession | null {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value) as AuthSession;
  } catch {
    return null;
  }
}

function readSession(): AuthSession | null {
  const value = window.localStorage.getItem(SESSION_STORAGE_KEY);

  if (!value) {
    return null;
  }

  const parsed = parseStoredSession(value);

  if (!parsed) {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    return null;
  }

  return parsed;
}

function writeSession(session: AuthSession) {
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function isSessionValid(session: AuthSession | null, now = Date.now()) {
  return Boolean(session?.accessToken && session.expiresAt > now);
}

export function getStoredSession(now = Date.now()) {
  const session = readSession();

  if (!isSessionValid(session, now)) {
    clearStoredSession();
    return null;
  }

  return session;
}

export function createStoredSession(input: CreateSessionInput, now = Date.now()) {
  const session: AuthSession = {
    accessToken: input.accessToken ?? createAccessToken(),
    adminName: input.adminName ?? 'Admin',
    email: input.email ?? '',
    issuedAt: now,
    lastActivityAt: now,
    expiresAt: input.expiresAt ?? now + getSessionTimeoutMs(),
  };

  writeSession(session);

  return session;
}

export function refreshStoredSession(
  now = Date.now(),
  updates?: { accessToken?: string; expiresAt?: number },
) {
  const session = getStoredSession(now);

  if (!session) {
    return null;
  }

  const effectiveTimeoutMs = getSessionTimeoutMs();
  const targetExpiresAt = updates?.expiresAt ?? now + effectiveTimeoutMs;

  const refreshedSession: AuthSession = {
    ...session,
    accessToken: updates?.accessToken ?? session.accessToken,
    lastActivityAt: Math.max(session.lastActivityAt, now),
    expiresAt:
      session.lastActivityAt > now
        ? Math.min(session.expiresAt, session.lastActivityAt + effectiveTimeoutMs)
        : targetExpiresAt,
  };

  writeSession(refreshedSession);

  return refreshedSession;
}

export function clearStoredSession() {
  window.localStorage.removeItem(SESSION_STORAGE_KEY);
}

export function updateStoredSessionAdminName(adminName: string) {
  const session = getStoredSession();

  if (!session) {
    return null;
  }

  const updatedSession: AuthSession = {
    ...session,
    adminName,
  };

  writeSession(updatedSession);

  return updatedSession;
}
