"use client";

import { useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { login, signup, useAuthConfig } from "@/lib/client/store";
import { Logo } from "./Logo";

export function AuthScreen() {
  // Hide "Sign up" when an admin has closed sign-ups (the server enforces it too).
  const { data: authConfig, isLoading: configLoading } = useAuthConfig();
  const signupsOpen = authConfig?.allowSignups !== false;
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") await login(email, password);
      else await signup(name, email, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const input =
    "w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm outline-none transition focus:border-accent/60 focus:ring-4 focus:ring-accent/10";

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <Logo size={36} />
          <h1 className="font-serif text-3xl tracking-tight">
            {mode === "login" ? "Welcome back" : "Create your account"}
          </h1>
          <p className="text-sm text-muted">
            {mode === "login" ? "Log in to pick up where you left off." : "Your chats are saved to your account."}
          </p>
        </div>

        <form onSubmit={submit} className="space-y-4 rounded-3xl border border-line bg-surface p-6 shadow-[0_12px_32px_-16px_rgb(0_0_0/0.18)]">
          {mode === "signup" && (
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium">Name</span>
              <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Optional" />
            </label>
          )}
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Email</span>
            <input
              className={input}
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoFocus
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Password</span>
            <input
              className={input}
              type="password"
              required
              minLength={mode === "signup" ? 8 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />
            {mode === "signup" && <span className="text-xs text-muted">At least 8 characters.</span>}
          </label>

          {error && (
            <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 py-2.5 text-sm font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {busy && <LoaderCircle size={16} className="animate-spin" />}
            {mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>

        {configLoading ? (
          // Placeholder until we know whether sign-ups are open, so the footer doesn't flicker.
          <div className="mt-5 flex h-5 items-center justify-center" aria-hidden>
            <div className="h-3.5 w-48 animate-pulse rounded-full bg-line" />
          </div>
        ) : mode === "login" && !signupsOpen ? (
          <p className="mt-5 text-center text-sm text-muted">
            {authConfig?.private ? "This is a private app: only its owner can log in." : "New sign-ups are currently closed."}
          </p>
        ) : (
          <p className="mt-5 text-center text-sm text-muted">
            {mode === "login" ? "No account yet? " : "Already have an account? "}
            <button
              type="button"
              className="font-medium text-accent hover:underline"
              onClick={() => {
                setMode(mode === "login" ? "signup" : "login");
                setError(null);
              }}
            >
              {mode === "login" ? "Sign up" : "Log in"}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
