import axios, { type InternalAxiosRequestConfig } from "axios";
import type { AuthError, Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  _authRetry?: boolean;
};
type RefreshResult = { data: { session: Session | null }; error: AuthError | null };
let refreshInFlight: Promise<RefreshResult> | null = null;

function refreshSessionOnce(): Promise<RefreshResult> {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (!refreshInFlight) {
    refreshInFlight = supabase.auth.refreshSession().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

// In local development, Vite (5173) and Laravel (8000) run on separate
// origins. Default to Laravel's API instead of allowing auth requests to fall
// through to Vite's SPA index.html when VITE_API_BASE_URL is missing.
const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const apiBaseUrl =
  configuredApiBaseUrl ||
  (import.meta.env.DEV ? "http://localhost:8000/api" : "/api");

export const api = axios.create({
  baseURL: apiBaseUrl,
  headers: { Accept: "application/json", "Content-Type": "application/json" },
  // Allow protected API calls to complete their Supabase auth, authorization,
  // and data reads without the browser aborting at the previous 15-second limit.
  timeout: 45000,
});

api.interceptors.request.use(async (config) => {
  if (!supabase) return config;

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;

  const accessToken = data.session?.access_token;
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  } else {
    delete config.headers.Authorization;
  }

  return config;
});

async function clearLocalSession(): Promise<void> {
  if (!supabase) return;

  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Preserve the original API error; the auth state listener will sync on success.
  }
}

api.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error) || error.response?.status !== 401 || !supabase) {
      return Promise.reject(error);
    }

    const config = error.config as RetryableRequestConfig | undefined;
    if (!config) return Promise.reject(error);

    if (config._authRetry) {
      await clearLocalSession();
      return Promise.reject(error);
    }

    config._authRetry = true;

    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError || !session) {
      return Promise.reject(error);
    }

    const { data, error: refreshError } = await refreshSessionOnce();

    if (refreshError) {
      if (refreshError.status === 400) await clearLocalSession();
      return Promise.reject(error);
    }

    if (!data.session?.access_token) {
      await clearLocalSession();
      return Promise.reject(error);
    }

    config.headers.Authorization = `Bearer ${data.session.access_token}`;
    return api.request(config);
  },
);
