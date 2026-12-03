import type { Session } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase, type Tables } from "@/lib/supabase";

type Profile = Pick<Tables<"profiles">, "user_id" | "display_name" | "home_currency" | "email">;

interface AuthState {
  session: Session | null;
  userId: string | null;
  profile: Profile | null;
  loading: boolean;
}

const AuthContext = createContext<AuthState>({ session: null, userId: null, profile: null, loading: true });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loadedProfile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;
  // A profile loaded for a previous user is never shown for the next one.
  const profile = userId && loadedProfile?.user_id === userId ? loadedProfile : null;
  useEffect(() => {
    if (!userId) return;
    supabase
      .from("profiles")
      .select("user_id, display_name, home_currency, email")
      .eq("user_id", userId)
      .single()
      .then(({ data }) => setProfile(data));
  }, [userId]);

  return <AuthContext.Provider value={{ session, userId, profile, loading }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthContext);
}

/** The signed-in user's id. Only use inside screens behind the auth guard. */
export function useUserId(): string {
  const { userId } = useAuth();
  if (!userId) throw new Error("useUserId called while signed out");
  return userId;
}

export function useCurrency(): string {
  return useAuth().profile?.home_currency ?? "USD";
}
