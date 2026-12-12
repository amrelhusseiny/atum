// Small API client for the console.

export type PortInfo = {
  port: number;
  label: string;
  url?: string;
};

export type HistoryInstance = {
  name: string;
  destroyed: boolean;
  lastSync: string;
  sessions: number;
  messages: number;
  cost: number;
  tokensIn: number;
  tokensOut: number;
  lastUpdated: string;
  keptSessions: number;
};

export type HistorySession = {
  id: string;
  title: string;
  agent: string;
  created: string;
  updated: string;
  messages: number;
  cost: number;
  tokensIn: number;
  tokensOut: number;
  synced: string;
  sourceDeleted: boolean;
  instanceDestroyed?: boolean;
};

export type HistoryMessage = {
  id: string;
  type: string;
  time: string;
  text: string;
};

export type HistoryHit = {
  instance: string;
  destroyed: boolean;
  session: string;
  title: string;
  agent: string;
  message: string;
  type: string;
  time: string;
  snippet: string;
  rank: number;
};

export type Health = {
  state: "down" | "crashloop" | "starting" | "degraded" | "asleep" | "ok";
  since: string;
  reason: string;
};

export type Instance = {
  name: string;
  health?: Health;
  persistent: boolean;
  hibernated?: boolean;
  hibernatedAt?: string;
  keepsSessions: boolean;
  keepsFiles: boolean;
  // The two switches this instance was created with. Absent on an instance
  // from before they existed: it has neither.
  memory?: boolean;
  archive?: boolean;
  memoryLimit: string | null;
  memoryUsed: number | null;
  lastCrash: { reason: string; exitCode: number | null; finishedAt: string | null; oom: boolean } | null;
  ready: boolean;
  replicas: number;
  readyReplicas: number;
  restarts: number;
  phase: string;
  nodePort: number | null;
  sshPort: number | null;
  host: string;
  url: string;
  username: string;
  password: string;
  opencodeVersion: string | null;
  capabilities: Record<string, unknown> | null;
  exposed: boolean;
  tunnel: boolean;
  published: boolean;
  lastSession: string;
  ports: PortInfo[];
  created: string;
  version: string;
  image: string;
  model: string;
  provider: string;
  modelID: string;
};

export type Role = "admin" | "operator" | "viewer" | "agent";

export type UserInfo = {
  name: string;
  role: Role;
  created: string;
  disabled: boolean;
  capabilities: string[];
};

export type TokenInfo = {
  name: string;
  owner: string;
  role: Role | "";
  scopes: string[];
  instances: string[];
  created: string;
  expires: string;
  lastUsed: string;
};

export type Me = {
  name: string;
  role: Role | "";
  via: string;
  capabilities: string[];
  breakGlass: boolean;
};

export type SecretInfo = {
  name: string;
  hosts: string[];
  header: string | null;
  prefix: string | null;
  description: string;
  /** The provider whose api key this is, if any. */
  provider?: string | null;
};

export type Policy = {
  secrets: Record<string, any>;
  providers: Record<string, any>;
};

export type Provider = {
  id: string;
  label: string;
  secret: string;
  baseURL: string;
  header: string;
  prefix: string;
  models: string[];
  package?: string;
  inherit?: boolean;
  routes?: Record<string, string>;
  /** Whether a key is already stored in the console. */
  hasKey: boolean;
  /** When the model list was last read from the provider. */
  modelsAt: string;
};

export type ProviderProbe = {
  ok: boolean;
  status: number;
  url?: string;
  elapsedMs?: number;
  models?: string[];
  count?: number;
  error?: string;
  hint?: string;
};

export type ProviderRefresh = ProviderProbe & {
  id: string;
  skipped?: boolean;
  modelsAt?: string;
};

export type System = {
  cpuMillicores: number;
  memoryBytes: number;
  pods: number;
};

export type ProviderPreset = {
  label: string;
  baseURL: string;
  header: string;
  prefix: string;
  models: string[];
  package?: string;
  inherit?: boolean;
};

export type State = {
  instances: Instance[];
  // The newest OpenCode build on the node, so the page can say an instance is
  // behind it. Null when no version has been seeded.
  newestVersion: string | null;
  appHost: string;
  refreshedAt: string;
  system: System;
  secrets: SecretInfo[];
  providers: Provider[];
  presets: Record<string, ProviderPreset>;
  policy: Policy;
  namespace: string;
  baseDomain: string;
  version: string;
  sshUser: string;
  models: string[];
};

// A backup is a file, not JSON: send the File as the body so the browser
// streams it instead of reading a multi-megabyte store into a string.
async function uploadDb<T>(path: string, file: File, mode: "merge" | "replace"): Promise<T> {
  const res = await fetch(`${path}?mode=${encodeURIComponent(mode)}`, {
    method: "POST",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: text };
  }
  if (!res.ok) {
    const detail =
      typeof body?.error === "string" ? body.error : body?.error?.message || body?.message;
    const err = new Error(detail || `HTTP ${res.status}`);
    (err as any).status = res.status;
    throw err;
  }
  return body as T;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { error: text };
  }
  if (!res.ok) {
    const err = new Error(body?.error || `HTTP ${res.status}`);
    (err as any).status = res.status;
    if (res.status === 401) window.dispatchEvent(new Event("oc-auth-required"));
    throw err;
  }
  return body as T;
}

export const api = {
  login: (username: string, password: string) =>
    req<{ ok: boolean }>("/api/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => req<{ ok: boolean }>("/api/logout", { method: "POST" }),
  system: () => req<{ system: System; at: string }>("/api/system"),
  me: () => req<Me>("/api/me"),
  users: () =>
    req<{ users: UserInfo[]; breakGlass: string | null }>("/api/users"),
  createUser: (body: { name: string; password: string; role: Role }) =>
    req<UserInfo>("/api/users", { method: "POST", body: JSON.stringify(body) }),
  updateUser: (
    name: string,
    body: { role?: Role; password?: string; disabled?: boolean },
  ) =>
    req<UserInfo>(`/api/users/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteUser: (name: string) =>
    req<{ name: string; deleted: boolean }>(`/api/users/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
  historyInstances: () =>
    req<{ instances: HistoryInstance[]; count: number }>("/api/history/instances"),
  historySessions: (name: string, { limit = 100 } = {}) =>
    req<{ instance: string; sessions: HistorySession[]; count: number }>(
      `/api/history/instances/${encodeURIComponent(name)}/sessions?limit=${limit}`,
    ),
  historySession: (name: string, id: string) =>
    req<{ instance: string; session: HistorySession }>(
      `/api/history/instances/${encodeURIComponent(name)}/sessions/${encodeURIComponent(id)}`,
    ),
  historyMessages: (name: string, id: string, { limit = 50, cursor = 0 } = {}) =>
    req<{
      instance: string;
      session: string;
      data: HistoryMessage[];
      total: number;
      nextCursor: number | null;
    }>(
      `/api/history/instances/${encodeURIComponent(name)}/sessions/${encodeURIComponent(id)}/messages?limit=${limit}&cursor=${cursor}`,
    ),
  historySearch: ({
    q,
    instance = "",
    since = "",
    until = "",
    limit = 20,
    offset = 0,
  }: { q: string; instance?: string; since?: string; until?: string; limit?: number; offset?: number }) => {
    const query = new URLSearchParams({ q });
    if (instance) query.set("instance", instance);
    if (since) query.set("since", since);
    if (until) query.set("until", until);
    query.set("limit", String(limit));
    query.set("offset", String(offset));
    return req<{
      query: string;
      total: number;
      results: HistoryHit[];
      limit: number;
      offset: number;
      range: { since: string; until: string; all: boolean };
    }>(`/api/history/search?${query.toString()}`);
  },
  historyExportUrl: (name: string, id: string, format: "md" | "json" = "md") =>
    `/api/history/instances/${encodeURIComponent(name)}/sessions/${encodeURIComponent(id)}/export?format=${format}`,
  historyStatus: () =>
    req<{
      instances: number;
      alive: number;
      destroyed: number;
      sessions: number;
      deletedSessions: number;
      messages: number;
      bytes: number;
      lastSync: string;
      engine: Array<{ name: string; mode: string; lastRun: string; error: string }>;
    }>("/api/history/status"),
  ragStatus: () =>
    req<{
      documents: number;
      chunks: number;
      bytes: number;
      embeddedChunks: number;
      lastWrite: string;
      dimensions: number;
      versions: number;
      versionBytes: number;
      embedding?: { ok: boolean; provider: string; model: string; error?: string; batch?: number };
    }>("/api/rag/status"),
  ragBackupUrl: () => "/api/rag/export",
  historyBackupUrl: () => "/api/history/export",
  importRag: (file: File, mode: "merge" | "replace") =>
    uploadDb<{ ok: boolean; mode: string; imported: Record<string, number> }>(
      "/api/rag/import",
      file,
      mode,
    ),
  importHistory: (file: File, mode: "merge" | "replace") =>
    uploadDb<{ ok: boolean; mode: string; imported: Record<string, number> }>(
      "/api/history/import",
      file,
      mode,
    ),
  tokens: () => req<{ tokens: TokenInfo[] }>("/api/tokens"),
  createToken: (body: {
    name: string;
    role?: Role;
    instances?: string[];
    ttlSeconds?: number;
  }) =>
    req<{ name: string; token: string; role: Role; instances: string[]; note: string }>(
      "/api/tokens",
      { method: "POST", body: JSON.stringify(body) },
    ),
  revokeToken: (name: string) =>
    req<{ name: string; revoked: boolean }>(`/api/tokens/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),
  audit: () =>
    req<{
      events: string[];
      records?: {
        at: string;
        actor: string;
        action: string;
        detail: string;
        target?: string;
        status?: string;
        via?: string;
      }[];
      limit?: number;
    }>("/api/audit"),
  // `since`/`until` are ISO strings or a bare date; omitted means all time. The
  // console answers from the archive as well as from running instances, so the
  // window is the difference between a lifetime total and a week.
  usage: (options: { force?: boolean; since?: string; until?: string } = {}) => {
    const query = new URLSearchParams();
    if (options.force) query.set("refresh", "1");
    if (options.since) query.set("since", options.since);
    if (options.until) query.set("until", options.until);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return req<any>(`/api/usage${suffix}`);
  },
  state: () => req<State>("/api/state"),
  createInstance: (body: {
    name: string;
    model?: string;
    password?: string;
    provider?: string;
    memory?: string;
    persistent?: boolean;
    memoryTools?: boolean;
    archive?: boolean;
  }) =>
    req<{ name: string; url: string; password: string; version: string }>("/api/instances", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  versions: () =>
    req<{ versions: string[]; newest: string | null; inUse: Record<string, number> }>(
      "/api/versions",
    ),
  upgradeInstance: (name: string, version?: string, waitSeconds?: number) =>
    req<{ name: string; upgraded: boolean; from: string; to: string; delta: string }>(
      `/api/instances/${encodeURIComponent(name)}/upgrade`,
      {
        method: "POST",
        body: JSON.stringify({
          ...(version ? { version } : {}),
          ...(waitSeconds ? { waitSeconds } : {}),
        }),
      },
    ),
  hibernateInstance: (name: string) =>
    req<{ name: string; hibernated: boolean; changed: boolean }>(
      `/api/instances/${encodeURIComponent(name)}/hibernate`,
      { method: "POST" },
    ),
  wakeInstance: (name: string) =>
    req<{ name: string; hibernated: boolean; changed: boolean }>(
      `/api/instances/${encodeURIComponent(name)}/wake`,
      { method: "POST" },
    ),
  destroyInstance: (name: string) =>
    req<{ name: string }>(`/api/instances/${encodeURIComponent(name)}`, { method: "DELETE" }),
  duplicateInstance: (source: string, name: string) =>
    req<{ name: string; url: string; password: string }>(
      `/api/instances/${encodeURIComponent(source)}/duplicate`,
      { method: "POST", body: JSON.stringify({ name }) },
    ),
  logs: (name: string) =>
    req<{ logs: string }>(`/api/instances/${encodeURIComponent(name)}/logs`),
  ports: (name: string) =>
    req<{ name: string; ports: PortInfo[] }>(`/api/instances/${encodeURIComponent(name)}/ports`),
  exposePort: (name: string, port: number) =>
    req<{
      name: string;
      ports: PortInfo[];
      url: string;
      probe: { reachable: boolean; address: string; detail: string };
    }>(`/api/instances/${encodeURIComponent(name)}/ports`, {
      method: "POST",
      body: JSON.stringify({ port }),
    }),
  unexposePort: (name: string, port: number) =>
    req<{ name: string; ports: PortInfo[] }>(
      `/api/instances/${encodeURIComponent(name)}/ports/${port}`,
      { method: "DELETE" },
    ),
  workspace: (name: string, path: string) =>
    req<{ path: string; entries: { path: string; type: string }[] }>(
      `/api/instances/${encodeURIComponent(name)}/workspace?path=${encodeURIComponent(path)}`,
    ),
  downloadKey: async (name: string) => {
    const res = await fetch(`/api/instances/${encodeURIComponent(name)}/ssh-key`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const key = await res.text();
    // Trigger the download in the browser.
    const blob = new Blob([key], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `opencode-${name}.key`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  saveSecret: (
    name: string,
    body: { value?: string; hosts?: string[]; header?: string; prefix?: string; description?: string },
  ) =>
    req<{ ok: boolean }>(`/api/secrets/${encodeURIComponent(name)}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteSecret: (name: string) =>
    req<{ ok: boolean }>(`/api/secrets/${encodeURIComponent(name)}`, {
      method: "DELETE",
      body: JSON.stringify({ delete: true }),
    }),
  saveProvider: (id: string, body: any) =>
    req<{ ok: boolean; id: string; refresh?: ProviderRefresh }>(
      `/api/providers/${encodeURIComponent(id)}`,
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
    ),
  deleteProvider: (id: string) =>
    req<{ ok: boolean }>(`/api/providers/${encodeURIComponent(id)}`, {
      method: "DELETE",
      body: JSON.stringify({ delete: true }),
    }),
  testProvider: (body: any) =>
    req<ProviderProbe>("/api/providers/test", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  refreshProvider: (id: string) =>
    req<ProviderRefresh>(`/api/providers/${encodeURIComponent(id)}/refresh`, {
      method: "POST",
    }),
  refreshProviders: () =>
    req<{ results: ProviderRefresh[] }>("/api/providers/refresh", {
      method: "POST",
    }),
};
