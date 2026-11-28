import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";

export type AuthIdentity = { id: string; email: string | null };
export type LfmsProfile = { id: string; full_name: string; email: string; employee_id: string | null; status: string };
type IdentityStatus = "idle" | "loading" | "ready" | "error";
type AccessStatus = "idle" | "loading" | "ready" | "unassigned" | "error";
type AccessData = { profile: LfmsProfile; roles: string[]; permissions: string[] };
type AccessResponse = { success: boolean; data?: AccessData };
type SettledAccess = { token: string; status: "ready" | "unassigned" };
type AuthContextValue = {
  user: User | null; session: Session | null; identity: AuthIdentity | null; profile: LfmsProfile | null;
  roles: string[]; permissions: string[]; loading: boolean; identityStatus: IdentityStatus;
  accessStatus: AccessStatus; identityError: string | null; isAuthenticated: boolean;
  hasRole: (role: string) => boolean; can: (permission: string) => boolean;
  signIn: (email: string, password: string) => Promise<void>; signOut: () => Promise<void>;
  refreshIdentity: () => Promise<AuthIdentity>;
};
const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function errorMessage(error: unknown): string {
  const response = (error as { response?: { data?: { message?: string } } })?.response;
  return response?.data?.message
    ?? (error instanceof Error ? error.message : "Unable to verify your LFMS account.");
}

function isRoleNotAssigned(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 403 && response.data?.code === "role_not_assigned";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [identity, setIdentity] = useState<AuthIdentity | null>(null);
  const [profile, setProfile] = useState<LfmsProfile | null>(null);
  const [roles, setRoles] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus>("idle");
  const [accessStatus, setAccessStatus] = useState<AccessStatus>("idle");
  const [identityError, setIdentityError] = useState<string | null>(null);

  const authEvent = useRef(false);
  const generation = useRef(0);
  const tokenRef = useRef<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const inFlight = useRef<{ token: string; promise: Promise<void> } | null>(null);
  const settled = useRef<SettledAccess | null>(null);

  const clearAuthState = useCallback(() => {
    generation.current += 1;
    tokenRef.current = null;
    userIdRef.current = null;
    inFlight.current = null;
    settled.current = null;
    setIdentity(null);
    setProfile(null);
    setRoles([]);
    setPermissions([]);
    setIdentityError(null);
    setIdentityStatus("idle");
    setAccessStatus("idle");
  }, []);

  const verifyAccess = useCallback(async (token: string, options?: { force?: boolean }): Promise<void> => {
    if (!token) throw new Error("No authenticated session is available.");

    if (options?.force) {
      inFlight.current = null;
      settled.current = null;
    } else {
      // One verification per token. StrictMode, auth events, and concurrent
      // route renders share the same promise instead of racing duplicate calls.
      if (inFlight.current?.token === token) return inFlight.current.promise;
      // A settled token (including an unassigned account) must not be rechecked
      // just because Supabase emitted another session event.
      if (settled.current?.token === token) return;
    }

    const currentGeneration = generation.current;
    setAccessStatus("loading");
    setIdentityError(null);

    const promise = (async () => {
      try {
        const response = await api.get<AccessResponse>("/v1/auth/access");
        const access = response.data?.data;
        if (!access || !Array.isArray(access.roles) || !Array.isArray(access.permissions)) {
          throw new Error("Invalid authorization response.");
        }

        if (generation.current === currentGeneration) {
          setProfile(access.profile);
          setRoles(access.roles);
          setPermissions(access.permissions);
          setAccessStatus("ready");
          settled.current = { token, status: "ready" };
        }
      } catch (error) {
        if (generation.current !== currentGeneration) throw error;

        if (isRoleNotAssigned(error)) {
          setProfile(null);
          setRoles([]);
          setPermissions([]);
          setIdentityError(null);
          setAccessStatus("unassigned");
          settled.current = { token, status: "unassigned" };
          return;
        }

        setAccessStatus("error");
        setIdentityError(errorMessage(error));
        throw error;
      } finally {
        if (inFlight.current?.token === token) inFlight.current = null;
      }
    })();

    inFlight.current = { token, promise };
    return promise;
  }, []);

  useEffect(() => {
    if (!supabase) {
      setSession(null);
      setLoading(false);
      return;
    }

    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!active) return;
      authEvent.current = true;
      setSession(next);
      setLoading(false);
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || authEvent.current) return;
      setSession(error ? null : data.session);
      setLoading(false);
    }).catch(() => {
      if (active && !authEvent.current) {
        setSession(null);
        setLoading(false);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const sessionToken = session?.access_token ?? null;
  const sessionUserId = session?.user.id ?? null;
  const sessionEmail = session?.user.email ?? null;

  useEffect(() => {
    if (!sessionUserId || !sessionToken) {
      clearAuthState();
      return;
    }

    const token = sessionToken;
    const userId = sessionUserId;
    const email = sessionEmail;

    // A different token or identity invalidates every server-issued permission.
    // The local Supabase session is only used for display, never for access.
    if (tokenRef.current !== token || userIdRef.current !== userId) {
      generation.current += 1;
      inFlight.current = null;
      settled.current = null;
      tokenRef.current = token;
      userIdRef.current = userId;
      setProfile(null);
      setRoles([]);
      setPermissions([]);
      setAccessStatus("idle");
    }

    setIdentity({ id: userId, email });
    setIdentityError(null);
    setIdentityStatus("ready");

    const currentGeneration = generation.current;
    if (settled.current?.token === token) {
      setAccessStatus(settled.current.status === "ready" ? "ready" : "unassigned");
      return;
    }

    void verifyAccess(token).catch((error: unknown) => {
      if (generation.current === currentGeneration) {
        setAccessStatus("error");
        setIdentityError(errorMessage(error));
      }
    });
  }, [sessionToken, sessionUserId, sessionEmail, clearAuthState, verifyAccess]);

  const refreshIdentity = useCallback(async () => {
    if (!supabase) throw new Error("Supabase is not configured.");

    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;

    const nextSession = data.session;
    if (!nextSession?.user?.id || !nextSession.access_token) {
      throw new Error("No authenticated session is available.");
    }

    const token = nextSession.access_token;
    if (tokenRef.current !== token || userIdRef.current !== nextSession.user.id) {
      generation.current += 1;
      inFlight.current = null;
      settled.current = null;
      tokenRef.current = token;
      userIdRef.current = nextSession.user.id;
    }

    const nextIdentity: AuthIdentity = {
      id: nextSession.user.id,
      email: nextSession.user.email ?? null,
    };
    setIdentity(nextIdentity);
    setIdentityError(null);
    setIdentityStatus("ready");

    const pending = inFlight.current;
    if (pending?.token === token) {
      await pending.promise;
    } else {
      await verifyAccess(token, { force: true });
    }

    return nextIdentity;
  }, [verifyAccess]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error("Supabase is not configured.");
    clearAuthState();
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  }, [clearAuthState]);

  const signOut = useCallback(async () => {
    if (!supabase) throw new Error("Supabase is not configured.");
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) throw error;
    clearAuthState();
  }, [clearAuthState]);

  const value = useMemo<AuthContextValue>(() => ({
    user: session?.user ?? null, session, identity, profile, roles, permissions, loading,
    identityStatus, accessStatus, identityError,
    // Authorization comes only from the successful Laravel /auth/access response.
    isAuthenticated: Boolean(session && identity && identityStatus === "ready" && accessStatus === "ready"),
    hasRole: (role) => accessStatus === "ready" && roles.includes(role),
    can: (permission) => accessStatus === "ready" && permissions.includes(permission),
    signIn, signOut, refreshIdentity,
  }), [session, identity, profile, roles, permissions, loading, identityStatus, accessStatus, identityError, signIn, signOut, refreshIdentity]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider.");
  return value;
}
