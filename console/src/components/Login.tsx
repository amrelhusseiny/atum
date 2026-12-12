import { useState } from "react";
import { Loader2, LogIn } from "lucide-react";
import { Button, Field, Input, Mark } from "./ui";

// The one browser login. Basic auth still exists for curl and scripts, but the
// UI uses a short-lived session cookie so the public PWA shell can load first.
export function Login({
  onLogin,
}: {
  onLogin: (username: string, password: string) => Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onLogin(username.trim(), password);
    } catch (err: any) {
      setError(err.message || "could not sign in");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-desk p-3 sm:p-5 flex items-center justify-center">
      <main className="sheet w-full max-w-sm bg-paper border border-ink sheet-shadow p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          <Mark size={22} />
          <div className="leading-tight">
            <h1 className="text-[16px] font-semibold text-ink">OpenCode Sandbox</h1>
            <p className="label mt-1">console access</p>
          </div>
        </div>

        <form onSubmit={submit}>
          <Field label="Username">
            {(fieldId) => (
            <Input
              id={fieldId}
              value={username}
              onChange={setUsername}
              placeholder="opencode"
              mono
              autoFocus
            />
            )}
          </Field>
          <Field label="Password">
            {(fieldId) => (
            <Input
              id={fieldId}
              value={password}
              onChange={setPassword}
              placeholder="password"
              type="password"
              mono
            />
            )}
          </Field>

          {error ? (
            <p className="mb-4 text-[12px] text-signal leading-relaxed" role="alert">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={busy || !username.trim() || !password} className="w-full">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <LogIn size={14} />}
            {busy ? "Signing in" : "Sign in"}
          </Button>
        </form>

        <p className="mt-5 text-[11px] text-muted leading-relaxed">
          The session is kept in an HttpOnly cookie. Your password is not stored in the
          browser.
        </p>
      </main>
    </div>
  );
}
