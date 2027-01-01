import React, { createContext, useContext, useEffect } from 'react';
import {
  ClerkProvider as OfficialClerkProvider,
  useUser as useOfficialUser,
  useAuth as useOfficialAuth,
  useClerk as useOfficialClerk,
  useSignIn as useOfficialSignIn,
  useSignUp as useOfficialSignUp,
  SignedIn as OfficialSignedIn,
  SignedOut as OfficialSignedOut,
  SignIn as OfficialSignIn,
  SignUp as OfficialSignUp,
  SignInButton as OfficialSignInButton,
  SignOutButton as OfficialSignOutButton,
  UserButton as OfficialUserButton,
  UserProfile as OfficialUserProfile,
} from '@clerk/clerk-react';
import { useTheme } from '../context/ThemeContext';

interface ClerkConfigState {
  configured: boolean;
  loading: boolean;
  degraded: boolean;
  deferred?: boolean;
}

const CLERK_JS_URL = 'https://cdn.jsdelivr.net/npm/@clerk/clerk-js@5/dist/clerk.browser.js';
const CLERK_LOAD_TIMEOUT_MS = 8000;
const CLERK_IDLE_FALLBACK_DELAY_MS = 2500;

const ClerkConfigContext = createContext<ClerkConfigState>({
  configured: true,
  loading: false,
  degraded: false,
  deferred: false,
});

const DEGRADED_AUTH_STATE = {
  isLoaded: true,
  isSignedIn: false,
  userId: null,
  sessionId: null,
  orgId: null,
  orgRole: null,
  orgSlug: null,
  has: () => false,
  signOut: async () => {},
  getToken: async () => null,
};

const DEGRADED_USER_STATE = {
  isLoaded: true,
  isSignedIn: false,
  user: null,
};

const clerkLoadListeners = new Set<() => void>();
let pendingOpenSignIn = false;

export function hasClerkSessionHint(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const search = window.location.search || '';
    const hash = window.location.hash || '';
    if (search.includes('__clerk_') || hash.includes('__clerk_')) {
      return true;
    }
    const cookieStr = document.cookie || '';
    if (!cookieStr) return false;
    const parts = cookieStr.split(';');
    for (const part of parts) {
      const [rawName, ...rest] = part.trim().split('=');
      const name = rawName || '';
      const val = rest.join('=').trim();
      if (!val) continue;
      if (
        name === '__session' ||
        name.startsWith('__session_') ||
        name === '__clerk_db_jwt' ||
        name.startsWith('__clerk_db_jwt_')
      ) {
        return true;
      }
      if ((name === '__client_uat' || name.startsWith('__client_uat_')) && val !== '0') {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function requestClerkLoad(options?: { openSignIn?: boolean }): void {
  if (options?.openSignIn) {
    pendingOpenSignIn = true;
  }
  clerkLoadListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

function isClerkFailureMessage(value: unknown): boolean {
  if (!value) return false;
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? `${value.name} ${value.message} ${value.stack || ''}`
        : String(value);
  const lower = text.toLowerCase();
  return (
    lower.includes('@clerk/') ||
    lower.includes('clerk.browser.js') ||
    lower.includes('clerkjs') ||
    lower.includes('clerk-js') ||
    lower.includes('failed to load clerk') ||
    lower.includes('clerk: failed')
  );
}

const DEGRADED_CLERK_CLIENT = {
  loaded: true,
  user: null,
  session: null,
  openSignIn: () => {
    requestClerkLoad({ openSignIn: true });
  },
  openSignUp: () => {
    requestClerkLoad({ openSignIn: true });
  },
  signOut: async () => {},
};

class ClerkErrorBoundary extends React.Component<
  { children: React.ReactNode; onDegrade: () => void },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; onDegrade: () => void }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onDegrade();
  }

  render() {
    if (this.state.hasError) {
      return (
        <ClerkConfigContext.Provider value={{ configured: false, loading: false, degraded: true, deferred: false }}>
          {this.props.children}
        </ClerkConfigContext.Provider>
      );
    }
    return this.props.children;
  }
}

let registeredGetToken: (() => Promise<string | null>) | null = null;

const ClerkTokenSynchronizer: React.FC = () => {
  const { getToken, isSignedIn } = useOfficialAuth();
  const clerk = useOfficialClerk();

  if (isSignedIn && typeof getToken === 'function') {
    registeredGetToken = () => getToken();
  }

  useEffect(() => {
    if (isSignedIn && typeof getToken === 'function') {
      registeredGetToken = () => getToken();
    } else {
      registeredGetToken = null;
    }
    return () => {
      registeredGetToken = null;
    };
  }, [getToken, isSignedIn]);

  useEffect(() => {
    if (pendingOpenSignIn && clerk?.loaded && typeof clerk.openSignIn === 'function') {
      pendingOpenSignIn = false;
      try {
        clerk.openSignIn();
      } catch {
        // ignore modal open errors
      }
    }
  }, [clerk]);

  return null;
};

/**
 * Default fallback Clerk appearance (Eclipse Dark). Dynamically overridden by ThemeContext.
 */
export const ECLIPSE_CLERK_APPEARANCE = {
  variables: {
    colorPrimary: '#B49AF8',
    colorBackground: '#12141E',
    colorInputBackground: '#191C29',
    colorInputText: '#F4F3FA',
    colorText: '#F4F3FA',
    colorTextSecondary: '#A1A5B5',
    borderRadius: '12px',
  },
};

function useDynamicClerkAppearance() {
  try {
    return useTheme().clerkAppearance;
  } catch {
    return ECLIPSE_CLERK_APPEARANCE;
  }
}

export const ClerkProvider: React.FC<{
  publishableKey?: string;
  afterSignOutUrl?: string;
  telemetry?: false | { disabled?: boolean; debug?: boolean };
  children: React.ReactNode;
}> = ({
  publishableKey = "pk_test_Z2VudGxlLXRvdWNhbi00Njg2LmNsZXJrLmFjY291bnRzLmRldiQ",
  afterSignOutUrl = '/',
  telemetry = false,
  children,
}) => {
  const appearance = useDynamicClerkAppearance();
  const [degraded, setDegraded] = React.useState(false);
  const [shouldMountClerk, setShouldMountClerk] = React.useState<boolean>(() =>
    hasClerkSessionHint()
  );

  // Register immediate trigger for sign-in UI or actions
  useEffect(() => {
    if (shouldMountClerk || degraded || !publishableKey) return;
    const triggerMount = () => setShouldMountClerk(true);
    clerkLoadListeners.add(triggerMount);

    let cancelled = false;
    let idleId: number | null = null;
    let timeoutId: number | null = null;

    const scheduleIdleLoad = () => {
      if (cancelled) return;
      const w = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      };
      if (typeof w.requestIdleCallback === 'function') {
        idleId = w.requestIdleCallback(
          () => {
            if (!cancelled) setShouldMountClerk(true);
          },
          { timeout: CLERK_IDLE_FALLBACK_DELAY_MS }
        );
      } else {
        timeoutId = window.setTimeout(() => {
          if (!cancelled) setShouldMountClerk(true);
        }, 1200);
      }
    };

    const onLoad = () => {
      timeoutId = window.setTimeout(scheduleIdleLoad, 250);
    };

    if (document.readyState === 'complete') {
      onLoad();
    } else {
      window.addEventListener('load', onLoad, { once: true });
      // Safety fallback if slow third-party resources delay the load event
      timeoutId = window.setTimeout(scheduleIdleLoad, 3500);
    }

    return () => {
      cancelled = true;
      clerkLoadListeners.delete(triggerMount);
      window.removeEventListener('load', onLoad);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      const w = window as Window & { cancelIdleCallback?: (id: number) => void };
      if (idleId !== null && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleId);
      }
    };
  }, [shouldMountClerk, degraded, publishableKey]);

  // Timeout and scoped error guards so Slow 4G Clerk script failures degrade silently
  useEffect(() => {
    if (!shouldMountClerk || degraded || !publishableKey) return;

    const handleWindowError = (event: ErrorEvent) => {
      const targetSrc = (event.target as HTMLScriptElement | null)?.src || '';
      if (
        isClerkFailureMessage(targetSrc) ||
        isClerkFailureMessage(event.filename) ||
        isClerkFailureMessage(event.message) ||
        isClerkFailureMessage(event.error)
      ) {
        event.preventDefault();
        setDegraded(true);
      }
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (isClerkFailureMessage(event.reason)) {
        event.preventDefault();
        setDegraded(true);
      }
    };

    window.addEventListener('error', handleWindowError, true);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    const loadTimer = window.setTimeout(() => {
      const clerkInstance = (window as { Clerk?: { loaded?: boolean } }).Clerk;
      if (!clerkInstance?.loaded) {
        setDegraded(true);
      }
    }, CLERK_LOAD_TIMEOUT_MS);

    return () => {
      window.removeEventListener('error', handleWindowError, true);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      window.clearTimeout(loadTimer);
    };
  }, [shouldMountClerk, degraded, publishableKey]);

  if (degraded || !publishableKey) {
    return (
      <ClerkConfigContext.Provider value={{ configured: false, loading: false, degraded: true, deferred: false }}>
        {children}
      </ClerkConfigContext.Provider>
    );
  }

  if (!shouldMountClerk) {
    return (
      <ClerkConfigContext.Provider value={{ configured: true, loading: false, degraded: true, deferred: true }}>
        {children}
      </ClerkConfigContext.Provider>
    );
  }

  return (
    <ClerkErrorBoundary onDegrade={() => setDegraded(true)}>
      <ClerkConfigContext.Provider value={{ configured: true, loading: false, degraded: false, deferred: false }}>
        <OfficialClerkProvider
          publishableKey={publishableKey}
          afterSignOutUrl={afterSignOutUrl}
          appearance={appearance}
          telemetry={telemetry}
          clerkJSUrl={CLERK_JS_URL}
        >
          <ClerkTokenSynchronizer />
          {children}
        </OfficialClerkProvider>
      </ClerkConfigContext.Provider>
    </ClerkErrorBoundary>
  );
};

export function useUser() {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return DEGRADED_USER_STATE as unknown as ReturnType<typeof useOfficialUser>;
  try {
    return useOfficialUser();
  } catch {
    return DEGRADED_USER_STATE as unknown as ReturnType<typeof useOfficialUser>;
  }
}

export function useAuth() {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return DEGRADED_AUTH_STATE as unknown as ReturnType<typeof useOfficialAuth>;
  try {
    const authResult = useOfficialAuth();
    if (authResult.isSignedIn && typeof authResult.getToken === 'function') {
      registeredGetToken = () => authResult.getToken();
    }
    return authResult;
  } catch {
    return DEGRADED_AUTH_STATE as unknown as ReturnType<typeof useOfficialAuth>;
  }
}

export function useClerk() {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return DEGRADED_CLERK_CLIENT as unknown as ReturnType<typeof useOfficialClerk>;
  try {
    return useOfficialClerk();
  } catch {
    return DEGRADED_CLERK_CLIENT as unknown as ReturnType<typeof useOfficialClerk>;
  }
}

export function useSignIn() {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) {
    return { isLoaded: false, signIn: null, setActive: async () => {} } as unknown as ReturnType<typeof useOfficialSignIn>;
  }
  try {
    return useOfficialSignIn();
  } catch {
    return { isLoaded: false, signIn: null, setActive: async () => {} } as unknown as ReturnType<typeof useOfficialSignIn>;
  }
}

export function useSignUp() {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) {
    return { isLoaded: false, signUp: null, setActive: async () => {} } as unknown as ReturnType<typeof useOfficialSignUp>;
  }
  try {
    return useOfficialSignUp();
  } catch {
    return { isLoaded: false, signUp: null, setActive: async () => {} } as unknown as ReturnType<typeof useOfficialSignUp>;
  }
}

export const SignedIn: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return null;
  return <OfficialSignedIn>{children}</OfficialSignedIn>;
};

export const SignedOut: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return <>{children}</>;
  return <OfficialSignedOut>{children}</OfficialSignedOut>;
};

export const SignIn: React.FC<any> = (props) => {
  const ctx = useContext(ClerkConfigContext);
  const dynamicAppearance = useDynamicClerkAppearance();
  useEffect(() => {
    if (ctx.deferred) requestClerkLoad();
  }, [ctx.deferred]);
  if (ctx.degraded) {
    return (
      <div className="p-4 text-center text-xs text-[var(--text-secondary)]">
        {ctx.deferred ? 'Loading sign-in…' : 'Sign-in is temporarily unavailable.'}
      </div>
    );
  }
  return (
    <OfficialSignIn
      {...props}
      appearance={{
        ...dynamicAppearance,
        ...(props.appearance || {}),
        variables: {
          ...dynamicAppearance.variables,
          ...(props.appearance?.variables || {}),
        },
      }}
    />
  );
};

export const SignUp: React.FC<any> = (props) => {
  const ctx = useContext(ClerkConfigContext);
  const dynamicAppearance = useDynamicClerkAppearance();
  useEffect(() => {
    if (ctx.deferred) requestClerkLoad();
  }, [ctx.deferred]);
  if (ctx.degraded) {
    return (
      <div className="p-4 text-center text-xs text-[var(--text-secondary)]">
        {ctx.deferred ? 'Loading sign-up…' : 'Sign-up is temporarily unavailable.'}
      </div>
    );
  }
  return (
    <OfficialSignUp
      {...props}
      appearance={{
        ...dynamicAppearance,
        ...(props.appearance || {}),
        variables: {
          ...dynamicAppearance.variables,
          ...(props.appearance?.variables || {}),
        },
      }}
    />
  );
};

export const SignInButton: React.FC<any> = ({ children, ...props }) => {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) {
    if (React.isValidElement(children)) {
      const childProps = (children as React.ReactElement<any>).props || {};
      return React.cloneElement(children as React.ReactElement<any>, {
        onClick: (e: React.MouseEvent) => {
          if (typeof childProps.onClick === 'function') childProps.onClick(e);
          if (!e.defaultPrevented && ctx.deferred) {
            requestClerkLoad({ openSignIn: props.mode === 'modal' || !props.mode });
          }
        },
      });
    }
    return (
      <button
        type="button"
        onClick={() => {
          if (ctx.deferred) requestClerkLoad({ openSignIn: true });
        }}
      >
        {children || 'Sign in'}
      </button>
    );
  }
  return <OfficialSignInButton {...props}>{children}</OfficialSignInButton>;
};

export const SignOutButton: React.FC<any> = ({ children, ...props }) => {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return null;
  return <OfficialSignOutButton {...props}>{children}</OfficialSignOutButton>;
};

export const UserButton: React.FC<any> = (props) => {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return null;
  return <OfficialUserButton {...props} />;
};

export const UserProfile: React.FC<any> = (props) => {
  const ctx = useContext(ClerkConfigContext);
  if (ctx.degraded) return null;
  return <OfficialUserProfile {...props} />;
};

function readSessionCookieFromDocument(): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  try {
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const [rawName, ...rest] = part.trim().split('=');
      if (rawName === '__session' || (rawName && rawName.startsWith('__session_'))) {
        const val = decodeURIComponent(rest.join('=').trim());
        if (val && val.split('.').length === 3) return val;
      }
    }
  } catch {}
  return null;
}

async function resolveClerkTokenOnce(): Promise<string | null> {
  if (registeredGetToken) {
    try {
      const token = await registeredGetToken();
      if (token && token.split('.').length === 3) return token;
    } catch {}
  }

  try {
    const clerkInstance = (window as any).Clerk;
    if (clerkInstance?.session && typeof clerkInstance.session.getToken === 'function') {
      const token = await clerkInstance.session.getToken();
      if (token && token.split('.').length === 3) return token;
    }
    const activeSession = clerkInstance?.client?.activeSessions?.[0] || clerkInstance?.client?.sessions?.[0];
    if (activeSession && typeof activeSession.getToken === 'function') {
      const token = await activeSession.getToken();
      if (token && token.split('.').length === 3) return token;
    }
  } catch {}

  return readSessionCookieFromDocument();
}

/**
 * Retrieves the cryptographically signed Clerk JWT from the active Clerk browser SDK session.
 */
export async function getClerkSessionToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;

  const firstAttempt = await resolveClerkTokenOnce();
  if (firstAttempt) return firstAttempt;

  if (registeredGetToken || (window as any).Clerk?.user || (window as any).Clerk?.session) {
    await new Promise((r) => setTimeout(r, 150));
    return resolveClerkTokenOnce();
  }

  return null;
}
