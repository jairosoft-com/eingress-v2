import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  AuthSession,
  SESSION_STORAGE_KEY,
  clearStoredSession,
  createStoredSession,
  getStoredSession,
  isSessionValid,
  parseStoredSession,
  refreshStoredSession,
  updateStoredSessionAdminName,
} from './session';
import { AuthContext, AuthContextValue, SignInInput } from './context';
import { API_BASE_URL } from '../lib/api';
import {
  SECURITY_SETTINGS_STORAGE_KEY,
  getSecuritySettings,
  setSecuritySettings,
  syncSecuritySettingsFromStorage,
} from '../lib/securitySettingsStore';

const activityEvents = ['click', 'keydown', 'mousemove', 'scroll', 'touchstart'];
const FORCE_LOGOUT_STORAGE_KEY = 'eingress.auth.force-logout';
const ACTIVITY_REFRESH_THROTTLE_MS = 30_000;
const SERVER_REFRESH_INTERVAL_MS = 2 * 60_000;
const WS_BASE_URL = API_BASE_URL.replace(/^http/, 'ws').replace(/\/api$/, '/ws');

type LoginResponse = {
  accessToken: string;
  adminName: string;
  email: string;
  expiresAt: number;
  autoLogoutEnabled: boolean;
  idleTimeoutWarningMinutes: number;
  keepMeLoggedIn: boolean;
  sessionTimeoutMinutes: number;
};

export class AuthError extends Error {
  lockedUntil?: number;

  constructor(message: string, lockedUntil?: number) {
    super(message);
    this.name = 'AuthError';
    this.lockedUntil = lockedUntil;
  }
}

function decodeAccessTokenAdminId(accessToken: string): string | null {
  try {
    const payloadSegment = accessToken.split('.')[1];

    if (!payloadSegment) {
      return null;
    }

    const base64 = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded)) as { adminId?: string | number };

    return payload.adminId != null ? String(payload.adminId) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => getStoredSession());
  const lastRefreshAt = useRef(0);
  const lastServerRefreshAt = useRef(0);
  const refreshInFlightRef = useRef<Promise<AuthSession | null> | null>(null);
  const hasSession = Boolean(session?.accessToken);

  const clearSession = useCallback(() => {
    clearStoredSession();
    setSession(null);
  }, []);

  // Local logout: clear this tab, then notify other tabs. Their handler only
  // clears and never re-broadcasts, so tabs cannot log each other out in a loop.
  const handleLogout = useCallback(() => {
    clearSession();
    window.localStorage.setItem(FORCE_LOGOUT_STORAGE_KEY, `${Date.now()}`);
  }, [clearSession]);

  const refreshServerSession = useCallback(async (force = false): Promise<AuthSession | null> => {
    const currentSession = getStoredSession();

    if (!currentSession?.accessToken) {
      return null;
    }

    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const now = Date.now();
    if (!force && now - lastServerRefreshAt.current < SERVER_REFRESH_INTERVAL_MS) {
      return currentSession;
    }

    const tokenUsed = currentSession.accessToken;
    const promise = (async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenUsed}`,
          },
        });

        const data = (await response.json().catch(() => null)) as Partial<LoginResponse> | null;

        if (!response.ok || !data?.accessToken) {
          return getStoredSession();
        }

        if (
          data.autoLogoutEnabled !== undefined &&
          data.idleTimeoutWarningMinutes !== undefined &&
          data.keepMeLoggedIn !== undefined &&
          data.sessionTimeoutMinutes !== undefined
        ) {
          setSecuritySettings({
            auto_logout_enabled: data.autoLogoutEnabled,
            idle_timeout_warning_minutes: data.idleTimeoutWarningMinutes,
            keep_me_logged_in: data.keepMeLoggedIn,
            session_timeout_minutes: data.sessionTimeoutMinutes,
          });
        }

        lastServerRefreshAt.current = Date.now();
        const updatedSession = refreshStoredSession(Date.now(), {
          accessToken: data.accessToken,
          expiresAt: data.expiresAt,
        });
        setSession(updatedSession);
        return updatedSession;
      } catch {
        return getStoredSession();
      } finally {
        refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    const handleStorageSync = (event: StorageEvent) => {
      if (event.key === FORCE_LOGOUT_STORAGE_KEY) {
        clearSession();
        return;
      }

      if (event.key === SESSION_STORAGE_KEY) {
        const nextSession = parseStoredSession(event.newValue);
        setSession(isSessionValid(nextSession, Date.now()) ? nextSession : null);
        return;
      }

      if (event.key === SECURITY_SETTINGS_STORAGE_KEY) {
        syncSecuritySettingsFromStorage();
      }
    };

    window.addEventListener('storage', handleStorageSync);

    return () => {
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [clearSession]);

  useEffect(() => {
    if (!hasSession) {
      return;
    }

    const expireInvalidSession = () => {
      const storedSession = getStoredSession();
      setSession((current) => {
        if (!storedSession) {
          return null;
        }
        if (
          current &&
          current.accessToken === storedSession.accessToken &&
          current.expiresAt === storedSession.expiresAt &&
          current.adminName === storedSession.adminName
        ) {
          return current;
        }
        return storedSession;
      });
    };

    const currentAdminId = session?.accessToken
      ? decodeAccessTokenAdminId(session.accessToken)
      : null;
    let socket: WebSocket | null = null;
    let reconnectTimeoutId: number | null = null;
    let shouldReconnect = true;

    const recordActivity = () => {
      const { auto_logout_enabled, idle_timeout_warning_minutes, keep_me_logged_in } =
        getSecuritySettings();

      if (!auto_logout_enabled || keep_me_logged_in) {
        return;
      }

      const storedSession = getStoredSession();

      if (!storedSession) {
        setSession(null);
        return;
      }

      // Once the idle warning is showing, only an explicit "stay signed in"
      // response (extendSession) should reset the clock, not ambient mouse
      // movement, so an unattended screen still logs out on schedule.
      if (storedSession.expiresAt - Date.now() <= idle_timeout_warning_minutes * 60_000) {
        return;
      }

      const now = Date.now();
      const latestActivityAt = Math.max(lastRefreshAt.current, storedSession.lastActivityAt);

      if (now - latestActivityAt < ACTIVITY_REFRESH_THROTTLE_MS) {
        return;
      }

      lastRefreshAt.current = now;
      const refreshedSession = refreshStoredSession(now);
      setSession(refreshedSession);
      void refreshServerSession(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        return;
      }

      expireInvalidSession();
      recordActivity();
    };

    const intervalId = window.setInterval(expireInvalidSession, 10_000);

    activityEvents.forEach((eventName) => {
      window.addEventListener(eventName, recordActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const originalFetch = window.fetch.bind(window);

    window.fetch = async (...args) => {
      const response = await originalFetch(...args);

      if (response.status === 401) {
        const requestUrl =
          typeof args[0] === 'string'
            ? args[0]
            : args[0] instanceof URL
              ? args[0].toString()
              : (args[0] as Request).url;

        if (requestUrl.startsWith(API_BASE_URL) && !requestUrl.includes('/auth/login')) {
          const requestInit = args[1];
          const headers = new Headers(
            requestInit?.headers ?? (args[0] instanceof Request ? args[0].headers : undefined),
          );
          const authHeader = headers.get('Authorization');
          const sentToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
          const latestSession = getStoredSession();

          // Only terminate if the 401 wasn't from a stale token already superseded by another tab.
          if (!sentToken || !latestSession || latestSession.accessToken === sentToken) {
            handleLogout();
          } else {
            setSession(latestSession);
          }
        }
      }

      return response;
    };

    const connectRealtimeSocket = () => {
      socket = new WebSocket(WS_BASE_URL);

      socket.addEventListener('message', (event) => {
        try {
          const message = JSON.parse(event.data as string) as {
            payload?: { adminId?: string | number };
            type?: string;
          };

          if (
            message.type === 'auth:password-changed' &&
            currentAdminId != null &&
            message.payload?.adminId != null &&
            String(message.payload.adminId) === currentAdminId
          ) {
            shouldReconnect = false;
            socket?.close();
            handleLogout();
          }
        } catch {
          // Ignore invalid realtime messages.
        }
      });

      socket.addEventListener('close', () => {
        if (!shouldReconnect) {
          return;
        }

        reconnectTimeoutId = window.setTimeout(connectRealtimeSocket, 2000);
      });
    };

    connectRealtimeSocket();

    return () => {
      shouldReconnect = false;
      window.clearInterval(intervalId);
      activityEvents.forEach((eventName) => {
        window.removeEventListener(eventName, recordActivity);
      });
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.fetch = originalFetch;

      if (reconnectTimeoutId) {
        window.clearTimeout(reconnectTimeoutId);
      }

      socket?.close();
    };
  }, [handleLogout, hasSession, refreshServerSession, session?.accessToken]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      isAuthenticated: Boolean(session),
      async signIn(input: SignInInput) {
        if (!input.usernameOrEmail.trim() || !input.password.trim()) {
          throw new Error('Username/email and password are required.');
        }

        const response = await fetch(`${API_BASE_URL}/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            usernameOrEmail: input.usernameOrEmail,
            password: input.password,
            rfidCode: input.rfidCode,
          }),
        });

        const data = (await response.json().catch(() => null)) as
          | (Partial<LoginResponse> & { error?: string; lockedUntil?: number })
          | null;

        if (!response.ok || !data?.accessToken) {
          throw new AuthError(data?.error || 'Authentication failed.', data?.lockedUntil);
        }

        // Seed the security settings store from the login response itself,
        // rather than waiting on the separate /settings fetch, so the idle
        // warning never briefly evaluates this fresh session against a
        // stale/default warning window before that fetch resolves.
        if (
          data.autoLogoutEnabled !== undefined &&
          data.idleTimeoutWarningMinutes !== undefined &&
          data.keepMeLoggedIn !== undefined &&
          data.sessionTimeoutMinutes !== undefined
        ) {
          setSecuritySettings({
            auto_logout_enabled: data.autoLogoutEnabled,
            idle_timeout_warning_minutes: data.idleTimeoutWarningMinutes,
            keep_me_logged_in: data.keepMeLoggedIn,
            session_timeout_minutes: data.sessionTimeoutMinutes,
          });
        }

        const createdSession = createStoredSession({
          accessToken: data.accessToken,
          adminName: data.adminName,
          email: data.email,
          expiresAt: data.expiresAt,
        });

        lastServerRefreshAt.current = Date.now();
        setSession(createdSession);

        return createdSession;
      },
      signOut() {
        handleLogout();
      },
      extendSession() {
        lastRefreshAt.current = Date.now();
        setSession(refreshStoredSession());
        void refreshServerSession(true);
      },
      updateAdminName(adminName: string) {
        const updated = updateStoredSessionAdminName(adminName);
        if (updated) {
          setSession(updated);
        }
      },
    }),
    [handleLogout, refreshServerSession, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
