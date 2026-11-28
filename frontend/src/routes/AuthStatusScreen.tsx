import { AlertCircle, LoaderCircle, RefreshCw } from "lucide-react";

type WorkspaceAccessStatusProps = {
  status: "idle" | "loading" | "error" | "unassigned";
  error: string | null;
  onRetry: () => void;
  onSignOut: () => void;
  retrying?: boolean;
};

/**
 * Rendered inside the authenticated shell so authorization never blocks the
 * user with a full-screen spinner. Restricted content is not rendered until
 * the server-verified access status is ready.
 */
export function WorkspaceAccessStatus({
  status,
  error,
  onRetry,
  onSignOut,
  retrying = false,
}: WorkspaceAccessStatusProps) {
  if (status === "idle" || status === "loading") {
    return (
      <p aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
        Loading your LFMS workspace…
      </p>
    );
  }

  if (status === "unassigned") {
    return (
      <section role="alert" className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-card p-8 text-center shadow-sm">
        <AlertCircle aria-hidden="true" className="mx-auto h-8 w-8 text-amber-700" />
        <h1 className="mt-5 text-xl font-semibold text-foreground">Access has not been assigned</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Your sign-in was successful, but this account has no active LFMS role. The workspace remains locked until a role is assigned. Contact an administrator for access.
        </p>
        <button type="button" onClick={onSignOut} className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-700">
          Sign out
        </button>
      </section>
    );
  }

  return (
    <section role="alert" className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-card p-8 text-center shadow-sm">
      <AlertCircle aria-hidden="true" className="mx-auto h-8 w-8 text-amber-700" />
      <h1 className="mt-5 text-xl font-semibold text-foreground">We couldn’t verify your LFMS access</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {error ?? "Authorization data could not be verified. Check your connection and try again."}
      </p>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Your workspace stays locked until the LFMS server confirms your permissions.
      </p>
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className="mt-6 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <RefreshCw aria-hidden="true" className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} />
        {retrying ? "Retrying…" : "Try again"}
      </button>
    </section>
  );
}
