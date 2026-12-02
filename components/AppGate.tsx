"use client";

import { CircleExclamationPoint } from "lucide-react";
import { useMe } from "@/lib/client/store";
import { AuthScreen } from "./AuthScreen";
import { ChatApp } from "./ChatApp";
import { Logo } from "./Logo";

/** Shows the login screen or the chat, depending on the session. */
export function AppGate() {
  const { user, error } = useMe();

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <div className="max-w-md space-y-3 rounded-3xl border border-line bg-surface p-6 text-center">
          <CircleExclamationPoint size={28} className="mx-auto text-danger" />
          <h1 className="font-serif text-2xl">The app can&apos;t start</h1>
          <p className="text-sm text-muted">{error.message}</p>
        </div>
      </div>
    );
  }
  if (user === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Logo size={32} className="animate-pulse" />
      </div>
    );
  }
  if (user === null) return <AuthScreen />;
  // Keyed by user so nothing from a previous session's state carries over.
  return <ChatApp key={user.id} user={user} />;
}
