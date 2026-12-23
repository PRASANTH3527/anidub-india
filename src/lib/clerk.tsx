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
}

const ClerkConfigContext = createContext<ClerkConfigState>({
  configured: true,
  loading: false,
  degraded: false,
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

const DEGRADED_CLERK_CLIENT = {
  loaded: true,
  user: null,
  session: null,
  openSignIn: () => {},
  openSignUp: () => {},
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
        <ClerkConfigContext.Provider value={{ configured: false, loading: false, degraded: true }}>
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

  if (degraded || !publishableKey) {
    return (
      <ClerkConfigContext.Provider value={{ configured: false, loading: false, degraded: true }}>
        {children}
      </ClerkConfigContext.Provider>
    );
  }

  return (
    <ClerkErrorBoundary onDegrade={() => setDegraded(true)}>
      <ClerkConfigContext.Provider value={{ configured: true, loading: false, degraded: false }}>
        <OfficialClerkProvider
          publishableKey={publishableKey}
          afterSignOutUrl={afterSignOutUrl}
          appearance={appearance}
          telemetry={telemetry}
          clerkJSUrl="https://cdn.jsdelivr.net/npm/@clerk/clerk-js@5/dist/clerk.browser.js"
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
  return useOfficialSignIn();
}

export function useSignUp() {
  return useOfficialSignUp();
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
  const dynamicAppearance = useDynamicClerkAppearance();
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
  const dynamicAppearance = useDynamicClerkAppearance();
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
  return <OfficialSignInButton {...props}>{children}</OfficialSignInButton>;
};

export const SignOutButton: React.FC<any> = ({ children, ...props }) => {
  return <OfficialSignOutButton {...props}>{children}</OfficialSignOutButton>;
};

export const UserButton: React.FC<any> = (props) => {
  return <OfficialUserButton {...props} />;
};

export const UserProfile: React.FC<any> = (props) => {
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
