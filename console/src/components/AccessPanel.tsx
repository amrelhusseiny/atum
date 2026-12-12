import { useEffect, useMemo, useState } from "react";
import { Copy, KeyRound, Plus, RefreshCw, ShieldCheck, UserPlus, Users, X } from "lucide-react";
import { api, type Role, type TokenInfo, type UserInfo } from "../lib/api";
import { copyText } from "../lib/copy";
import { Button, Chip, Field, Input } from "./ui";

// Who may use this console, and what each of them may do.
//
// Two halves, because they are one question: the people who sign in, and the
// tokens that act for them. A token is not a separate thing to think about - it
// is a person's authority, narrowed, handed to an agent.
//
// Everything here is behind `users:manage`, which only an admin holds.

const ROLE_HINT: Record<string, string> = {
  admin: "Everything: instances, secrets, providers, tokens and users.",
  operator: "Runs instances - create, destroy, prompt, shell. No secrets, no users.",
  viewer: "Reads the console: instances, usage and the audit trail. Changes nothing.",
  agent: "An MCP client: reads instances and runs prompts. Cannot change or shell into anything.",
};

const ROLES: Role[] = ["admin", "operator", "viewer", "agent"];

function when(iso: string): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return new Date(t).toLocaleDateString();
}

export function AccessPanel({ onToast }: { onToast: (t: "ok" | "err", m: string) => void }) {
  const [users, setUsers] = useState<UserInfo[]>([]);
  const [breakGlass, setBreakGlass] = useState<string | null>(null);
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // The form state, one per half.
  const [adding, setAdding] = useState(false);
  const [newUser, setNewUser] = useState({ name: "", password: "", role: "operator" as Role });
  const [minting, setMinting] = useState(false);
  const [newToken, setNewToken] = useState({
    name: "",
    role: "agent" as Role,
    instances: "",
    ttlDays: 0,
  });
  // The plaintext token, shown once and never again.
  const [shown, setShown] = useState<{ name: string; token: string } | null>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [u, t] = await Promise.all([api.users(), api.tokens()]);
      setUsers(u.users);
      setBreakGlass(u.breakGlass);
      setTokens(t.tokens);
    } catch (e: any) {
      setError(e.message || "Could not read the access list");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const admins = useMemo(() => users.filter((u) => u.role === "admin" && !u.disabled).length, [users]);

  const createUser = async () => {
    try {
      await api.createUser(newUser);
      onToast("ok", `${newUser.name} can sign in as ${newUser.role}`);
      setAdding(false);
      setNewUser({ name: "", password: "", role: "operator" });
      await load();
    } catch (e: any) {
      onToast("err", e.message || "Could not create the user");
    }
  };

  const changeRole = async (name: string, role: Role) => {
    try {
      await api.updateUser(name, { role });
      await load();
    } catch (e: any) {
      onToast("err", e.message || "Could not change the role");
    }
  };

  const setDisabled = async (name: string, disabled: boolean) => {
    try {
      await api.updateUser(name, { disabled });
      await load();
    } catch (e: any) {
      onToast("err", e.message || "Could not change the account");
    }
  };

  const removeUser = async (name: string) => {
    if (!window.confirm(`Remove ${name}? Their sessions stop immediately.`)) return;
    try {
      await api.deleteUser(name);
      onToast("ok", `${name} was removed`);
      await load();
    } catch (e: any) {
      onToast("err", e.message || "Could not remove the user");
    }
  };

  const mint = async () => {
    try {
      const r = await api.createToken({
        name: newToken.name,
        role: newToken.role,
        instances: newToken.instances
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        ...(newToken.ttlDays > 0 ? { ttlSeconds: newToken.ttlDays * 86400 } : {}),
      });
      setShown({ name: r.name, token: r.token });
      setMinting(false);
      setNewToken({ name: "", role: "agent", instances: "", ttlDays: 0 });
      await load();
    } catch (e: any) {
      onToast("err", e.message || "Could not mint the token");
    }
  };

  const revoke = async (name: string) => {
    if (!window.confirm(`Revoke '${name}'? Anything using it stops working.`)) return;
    try {
      await api.revokeToken(name);
      onToast("ok", `'${name}' was revoked`);
      await load();
    } catch (e: any) {
      onToast("err", e.message || "Could not revoke the token");
    }
  };

  return (
    <div className="space-y-4">
      <section className="sheet bg-paper">
        <header className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2 border-b rule-faint">
          <ShieldCheck size={14} className="text-accent" />
          <h2 className="text-[13px] text-ink">Access</h2>
          <span className="label">
            {loading ? "reading" : `${users.length} user${users.length === 1 ? "" : "s"} · ${tokens.length} token${tokens.length === 1 ? "" : "s"}`}
          </span>
          <div className="flex-1" />
          <Button variant="subtle" size="sm" onClick={load} disabled={loading} title="Read it again">
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </Button>
        </header>

        <div className="px-4 py-3 space-y-4">
          <p className="text-[12px] text-muted leading-relaxed max-w-2xl">
            Who may use this console, and what each of them may do. A token is a person's
            authority, narrowed, handed to an agent — so it is never more powerful than whoever
            minted it.
          </p>
          {error ? <p className="text-[12px] text-signal">{error}</p> : null}

          {/* --- users --- */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Users size={13} className="text-muted" />
              <h3 className="text-[12px] text-ink">People</h3>
              <div className="flex-1" />
              <Button variant="subtle" size="sm" onClick={() => setAdding((v) => !v)}>
                <UserPlus size={13} />
                Add a user
              </Button>
            </div>

            {adding ? (
              <div className="border border-ink p-3 mb-2 space-y-2">
                <Field label="Username" hint="Lowercase letters, digits and dashes. Shown in the audit trail.">
                  {(id) => (
                    <Input
                      id={id}
                      value={newUser.name}
                      onChange={(v) => setNewUser({ ...newUser, name: v })}
                      placeholder="sam"
                    />
                  )}
                </Field>
                <Field label="Password" hint="At least a few words. They can change it later.">
                  {(id) => (
                    <Input
                      id={id}
                      type="password"
                      value={newUser.password}
                      onChange={(v) => setNewUser({ ...newUser, password: v })}
                    />
                  )}
                </Field>
                <Field label="Role" hint={ROLE_HINT[newUser.role]}>
                  {(id) => (
                    <select
                      id={id}
                      value={newUser.role}
                      onChange={(e) => setNewUser({ ...newUser, role: e.target.value as Role })}
                      className="h-8 w-full border border-faint bg-paper px-2 text-[12px] text-ink outline-none hover:border-ink"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <div className="flex gap-2">
                  <Button size="sm" onClick={createUser} disabled={!newUser.name || !newUser.password}>
                    Create
                  </Button>
                  <Button variant="subtle" size="sm" onClick={() => setAdding(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}

            <ul className="divide-y rule-faint border border-faint">
              {users.map((u) => (
                <li key={u.name} className="flex flex-wrap items-center gap-2 px-2.5 py-2">
                  <span className="font-mono text-[12px] text-ink">{u.name}</span>
                  {u.disabled ? <Chip tone="signal">disabled</Chip> : null}
                  <select
                    value={u.role}
                    onChange={(e) => changeRole(u.name, e.target.value as Role)}
                    aria-label={`Role for ${u.name}`}
                    className="h-7 border border-faint bg-paper px-1 text-[11px] text-ink outline-none hover:border-ink"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] text-muted hidden sm:inline">{ROLE_HINT[u.role]}</span>
                  <div className="flex-1" />
                  <button
                    onClick={() => setDisabled(u.name, !u.disabled)}
                    className="text-[11px] text-muted hover:text-ink px-1.5 py-1"
                  >
                    {u.disabled ? "enable" : "disable"}
                  </button>
                  <button
                    onClick={() => removeUser(u.name)}
                    disabled={admins <= 1 && u.role === "admin"}
                    title={
                      admins <= 1 && u.role === "admin"
                        ? "The last admin cannot be removed - promote someone else first"
                        : "Remove this user"
                    }
                    className="text-[11px] text-signal hover:underline px-1.5 py-1 disabled:opacity-35 disabled:pointer-events-none"
                  >
                    remove
                  </button>
                </li>
              ))}
              {breakGlass ? (
                <li className="flex flex-wrap items-center gap-2 px-2.5 py-2 bg-tint">
                  <span className="font-mono text-[12px] text-ink">{breakGlass}</span>
                  <Chip tone="accent">break-glass · admin</Chip>
                  <span className="text-[11px] text-muted">
                    the CONSOLE_PASSWORD account; it is your way back in and cannot be edited here
                  </span>
                </li>
              ) : null}
            </ul>
          </div>

          {/* --- tokens --- */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <KeyRound size={13} className="text-muted" />
              <h3 className="text-[12px] text-ink">Tokens</h3>
              <div className="flex-1" />
              <Button variant="subtle" size="sm" onClick={() => setMinting((v) => !v)}>
                <Plus size={13} />
                Mint a token
              </Button>
            </div>

            {shown ? (
              <div className="border border-accent bg-paper p-3 mb-2">
                <p className="text-[12px] text-ink">
                  <span className="font-mono">{shown.name}</span> — copy it now, it is shown once.
                </p>
                <div className="flex items-center gap-2 mt-2">
                  <code className="flex-1 min-w-0 break-all font-mono text-[11px] text-ink bg-tint px-2 py-1">
                    {shown.token}
                  </code>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={async () => {
                      const ok = await copyText(shown.token);
                      onToast(ok ? "ok" : "err", ok ? "Copied" : "Could not copy");
                    }}
                    title="Copy the token"
                  >
                    <Copy size={13} />
                  </Button>
                  <Button size="sm" variant="subtle" onClick={() => setShown(null)} title="Hide it">
                    <X size={13} />
                  </Button>
                </div>
              </div>
            ) : null}

            {minting ? (
              <div className="border border-ink p-3 mb-2 space-y-2">
                <Field label="Name" hint="What will show in the audit trail.">
                  {(id) => (
                    <Input
                      id={id}
                      value={newToken.name}
                      onChange={(v) => setNewToken({ ...newToken, name: v })}
                      placeholder="claude-desktop"
                    />
                  )}
                </Field>
                <Field label="Role" hint={ROLE_HINT[newToken.role]}>
                  {(id) => (
                    <select
                      id={id}
                      value={newToken.role}
                      onChange={(e) => setNewToken({ ...newToken, role: e.target.value as Role })}
                      className="h-8 w-full border border-faint bg-paper px-2 text-[12px] text-ink outline-none hover:border-ink"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field
                  label="Instances"
                  hint="Comma separated, or empty for all. This is what contains an agent."
                >
                  {(id) => (
                    <Input
                      id={id}
                      value={newToken.instances}
                      onChange={(v) => setNewToken({ ...newToken, instances: v })}
                      placeholder="daily-digest, factory"
                    />
                  )}
                </Field>
                <Field label="Expires" hint="0 means it does not expire on its own.">
                  {(id) => (
                    <select
                      id={id}
                      value={String(newToken.ttlDays)}
                      onChange={(e) => setNewToken({ ...newToken, ttlDays: Number(e.target.value) })}
                      className="h-8 w-full border border-faint bg-paper px-2 text-[12px] text-ink outline-none hover:border-ink"
                    >
                      <option value="0">never</option>
                      <option value="1">in a day</option>
                      <option value="7">in a week</option>
                      <option value="30">in 30 days</option>
                    </select>
                  )}
                </Field>
                <div className="flex gap-2">
                  <Button size="sm" onClick={mint} disabled={!newToken.name}>
                    Mint
                  </Button>
                  <Button variant="subtle" size="sm" onClick={() => setMinting(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}

            <ul className="divide-y rule-faint border border-faint">
              {tokens.map((t) => (
                <li key={t.name} className="flex flex-wrap items-center gap-2 px-2.5 py-2">
                  <span className="font-mono text-[12px] text-ink">{t.name}</span>
                  <Chip>{t.role || "legacy"}</Chip>
                  {t.instances.length ? (
                    <Chip tone="chip" title="Only these instances">
                      {t.instances.join(", ")}
                    </Chip>
                  ) : (
                    <Chip title="Every instance">all instances</Chip>
                  )}
                  <span className="text-[11px] text-muted">
                    {t.owner ? `by ${t.owner} · ` : ""}used {when(t.lastUsed)}
                    {t.expires ? ` · expires ${new Date(t.expires).toLocaleDateString()}` : ""}
                  </span>
                  <div className="flex-1" />
                  <button
                    onClick={() => revoke(t.name)}
                    className="text-[11px] text-signal hover:underline px-1.5 py-1"
                  >
                    revoke
                  </button>
                </li>
              ))}
              {!loading && tokens.length === 0 ? (
                <li className="px-2.5 py-2 text-[12px] text-muted">
                  No tokens yet. Mint one to let an agent talk to this console.
                </li>
              ) : null}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
