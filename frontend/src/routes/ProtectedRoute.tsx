import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import AppShell from "@/components/layout/AppShell";

export function ProtectedRoute() {
  const location = useLocation();
  const { loading, session } = useAuth();

  // Render the shell while Supabase restores the local session. AppShell keeps
  // protected content gated until Laravel confirms access, so no full-screen
  // verification wait is needed here.
  if (!loading && !session) return <Navigate to="/login" replace state={{ from: location }} />;

  return <AppShell />;
}
