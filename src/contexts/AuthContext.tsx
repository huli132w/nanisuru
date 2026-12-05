import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { Tables } from '../types/database.types';

export type Profile = Tables<'profiles'>;

const POST_LOGIN_REDIRECT_KEY = 'nanisuru_post_login_redirect';

export interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  signInWithGoogle: (redirectPath?: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setProfileLocally: (nextProfile: Profile) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function savePostLoginRedirect(path: string): void {
  if (!path || path.startsWith('/login')) return;
  try {
    sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, path);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function consumePostLoginRedirect(): string | null {
  try {
    const saved = sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY);
    if (saved) {
      sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
      return saved.startsWith('/') && !saved.startsWith('//') ? saved : null;
    }
  } catch {
    // Ignore storage errors.
  }
  return null;
}

async function fetchProfileWithRetry(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (!error && data) return data;

  // Brief retry in case auth.users -> handle_new_user trigger just committed.
  await new Promise((resolve) => setTimeout(resolve, 400));
  const retry = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  return retry.error ? null : retry.data;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadProfile = useCallback(async (userId: string | undefined) => {
    if (!userId) {
      setProfile(null);
      return;
    }
    const nextProfile = await fetchProfileWithRetry(userId);
    setProfile(nextProfile);
  }, []);

  useEffect(() => {
    let active = true;

    async function initialize() {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession();

        if (!active) return;
        setSession(initialSession);

        if (initialSession?.user) {
          const initialProfile = await fetchProfileWithRetry(initialSession.user.id);
          if (active) setProfile(initialProfile);
        } else {
          setProfile(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void initialize();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);

      if (nextSession?.user) {
        void loadProfile(nextSession.user.id);
      } else {
        setProfile(null);
      }
      setLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [loadProfile]);

  const signInWithGoogle = useCallback(async (redirectPath?: string) => {
    if (redirectPath) {
      savePostLoginRedirect(redirectPath);
    }

    const redirectTo = `${window.location.origin}/login`;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        queryParams: {
          prompt: 'select_account',
        },
      },
    });

    return { error: error ? new Error(error.message) : null };
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    await loadProfile(session?.user?.id);
  }, [loadProfile, session?.user?.id]);

  const setProfileLocally = useCallback((nextProfile: Profile) => {
    setProfile(nextProfile);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      loading,
      signInWithGoogle,
      signOut,
      refreshProfile,
      setProfileLocally,
    }),
    [session, profile, loading, signInWithGoogle, signOut, refreshProfile, setProfileLocally],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
