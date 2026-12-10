import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Lock, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { isClientSupabaseConfigured } from "@/integrations/supabase/config";
import { selectUserProfile } from "@/lib/profile-query";
import { createFirstAdmin } from "@/lib/team.functions";
import { validatePassword } from "@/lib/team-rules";
import { usernameToLoginEmail, validateUsername } from "@/lib/username";
import { PasswordInput } from "@/components/matchqa/PasswordInput";
import { SupabaseUnavailableCard } from "@/components/matchqa/SupabaseUnavailableCard";

const REMEMBERED_USERNAME_KEY = "matchqa:remembered-username";

function safeRedirect(value: string | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/auth")) {
    return "/dashboard";
  }
  return value;
}

function readRememberedUsername(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(REMEMBERED_USERNAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeRememberedUsername(username: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (username) {
      window.localStorage.setItem(REMEMBERED_USERNAME_KEY, username);
    } else {
      window.localStorage.removeItem(REMEMBERED_USERNAME_KEY);
    }
  } catch {
    // Ignore storage restrictions.
  }
}

export function LoginFormCard({ redirectTo }: { redirectTo?: string | undefined }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const configured = isClientSupabaseConfigured();
  const setup = useQuery({
    queryKey: ["app-has-admin"],
    enabled: configured,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("app_has_admin");
      if (error) throw error;
      return data === true;
    },
  });

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [showForgotNote, setShowForgotNote] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const saved = readRememberedUsername();
    if (saved) {
      setUsername(saved);
      setRememberMe(true);
    }
  }, []);

  if (!configured || setup.isError) {
    return (
      <SupabaseUnavailableCard
        error={setup.error}
        onRetry={() => {
          void setup.refetch();
        }}
      />
    );
  }

  const needsSetup = setup.data === false;

  const signIn = async (trimmedUsername: string) => {
    const { data, error: signInError } = await supabase.auth.signInWithPassword({
      email: usernameToLoginEmail(trimmedUsername),
      password,
    });
    if (signInError) {
      if (/inactive/i.test(signInError.message)) {
        throw new Error("Your account is inactive. Contact your administrator.");
      }
      throw new Error("Incorrect username or password.");
    }
    const userId = data.user?.id;
    if (userId) {
      const { data: profile } = await selectUserProfile(supabase, userId);
      if (profile && profile.is_active === false) {
        await supabase.auth.signOut();
        throw new Error("Your account is inactive. Contact your administrator.");
      }
    }
    queryClient.removeQueries({ queryKey: ["me"] });
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const trimmed = username.trim();
    const usernameErr = validateUsername(trimmed);
    if (usernameErr) {
      setError(usernameErr);
      return;
    }
    if (!password) {
      setError("Password is required.");
      return;
    }
    if (needsSetup) {
      const passwordErr = validatePassword(password);
      if (passwordErr) {
        setError(passwordErr);
        return;
      }
    }

    setBusy(true);
    try {
      if (needsSetup) {
        await createFirstAdmin({ data: { username: trimmed, password } });
      }
      await signIn(trimmed);
      writeRememberedUsername(rememberMe && trimmed ? trimmed : null);
      await navigate({ to: safeRedirect(redirectTo), replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-screen login-mockup-screen">
      <section
        className="login-card login-mockup-card"
        aria-label={needsSetup ? "Create admin account" : "Sign in"}
      >
        <div className="login-mockup-emblem" aria-hidden="true">
          <div className="login-mockup-emblem-core">
            <svg
              viewBox="0 0 48 48"
              className="login-mockup-emblem-svg"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="24" cy="16" r="7.2" />
              <path d="M10.5 36.5c1.9-7 7.1-10.6 13.5-10.6s11.6 3.6 13.5 10.6H10.5Z" />
            </svg>
          </div>
        </div>

        <h1 className={needsSetup ? "login-setup-title" : "sr-only"}>
          {needsSetup ? "Create admin account" : "Sign in to MatchQA"}
        </h1>
        {needsSetup && (
          <p className="login-setup-sub">
            No administrator exists yet. Set the admin username and password for this workspace.
          </p>
        )}

        {error && (
          <div className="error-box login-mockup-error" role="alert">
            {error}
          </div>
        )}

        <form className="login-mockup-form" onSubmit={handleSubmit} noValidate>
          <div className="login-input-row">
            <span className="login-input-cap" aria-hidden="true">
              <User size={17} strokeWidth={2} fill="currentColor" />
            </span>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Username"
              aria-label="Username"
              autoComplete="username"
              required
            />
          </div>

          <div className="login-input-row">
            <span className="login-input-cap" aria-hidden="true">
              <Lock size={16} strokeWidth={2} fill="currentColor" />
            </span>
            <PasswordInput
              id="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder="•••••••••••"
              aria-label="Password"
              autoComplete={needsSetup ? "new-password" : "current-password"}
              required
            />
          </div>

          <div className="login-options-row">
            <label className="login-remember">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => {
                  const next = e.target.checked;
                  setRememberMe(next);
                  if (!next) writeRememberedUsername(null);
                }}
              />
              <span className="login-remember-box" aria-hidden="true">
                {rememberMe && <Check size={11} strokeWidth={3} />}
              </span>
              <span>Remember me</span>
            </label>

            <button
              type="button"
              className="login-forgot-btn"
              onClick={() => setShowForgotNote((prev) => !prev)}
              aria-expanded={showForgotNote}
            >
              Forgot Password?
            </button>
          </div>

          {showForgotNote && (
            <div className="login-forgot-note" role="status">
              Accounts are managed internally. Ask your administrator to reset your password on the
              Users page.
            </div>
          )}

          <button type="submit" className="login-mockup-submit" disabled={busy || setup.isPending}>
            {busy ? (
              <>
                <span className="spin" /> PLEASE WAIT…
              </>
            ) : needsSetup ? (
              "CREATE ADMIN ACCOUNT"
            ) : (
              "LOGIN"
            )}
          </button>
        </form>
      </section>
    </main>
  );
}
