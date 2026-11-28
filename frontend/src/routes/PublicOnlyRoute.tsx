import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

type LoginDestination = {
  from?: {
    pathname?: string;
  };
};

export function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { loading, session } = useAuth();

  // Show the login form while the local session restores; there is no need to
  // block it with a verification screen. A Supabase session is enough to leave
  // the login page. Server authorization is resolved in the protected shell.
  if (!loading && session) {
    const requested = (location.state as LoginDestination | null)?.from?.pathname;
    const destination = requested && requested !== "/login" ? requested : "/dashboard";
    return <Navigate to={destination} replace />;
  }

  return <>{children}</>;
}
