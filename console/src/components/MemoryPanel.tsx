import { useEffect, useRef, useState } from "react";
import { Archive, Database, Download, History, RefreshCw, Upload } from "lucide-react";
import { api } from "../lib/api";
import { Button, Chip } from "./ui";

// What is in memory, and whether it can be added to.
//
// Stats only, by design: writing is done through the API and the MCP tools, not
// from this page. The numbers here are how an operator answers "is it working,
// how big is it, and is the embedding provider reachable" without a curl.

type RagStatus = {
  documents: number;
  chunks: number;
  bytes: number;
  embeddedChunks: number;
  lastWrite: string;
  dimensions: number;
  versions: number;
  versionBytes: number;
  embedding?: {
    ok: boolean;
    provider: string;
    model: string;
    url?: string;
    error?: string;
    batch?: number;
  };
};

type HistoryStatus = {
  instances: number;
  alive: number;
  destroyed: number;
  sessions: number;
  deletedSessions: number;
  messages: number;
  bytes: number;
  lastSync: string;
  engine: Array<{ name: string; mode: string; lastRun: string; error: string }>;
};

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

function size(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

export function MemoryPanel({
  onToast,
  me,
}: {
  onToast: (t: "ok" | "err", m: string) => void;
  me?: { capabilities: string[] } | null;
}) {
  const [status, setStatus] = useState<RagStatus | null>(null);
  const [history, setHistory] = useState<HistoryStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [busy, setBusy] = useState<"" | "rag" | "history">("");
  const ragFile = useRef<HTMLInputElement>(null);
  const historyFile = useRef<HTMLInputElement>(null);

  const canBackup = Boolean(me?.capabilities?.includes("backup:write"));

  const load = async () => {
    setLoading(true);
    setError("");
    // Both stores, in one pass: they are separate projects, but the operator
    // answering "is it working" should not have to open two pages.
    const [rag, hist] = await Promise.allSettled([api.ragStatus(), api.historyStatus()]);
    if (rag.status === "fulfilled") setStatus(rag.value);
    if (hist.status === "fulfilled") setHistory(hist.value);
    setError(
      rag.status === "rejected"
        ? String((rag.reason as any)?.message || "Could not read the memory store")
        : hist.status === "rejected"
          ? String((hist.reason as any)?.message || "Could not read the session archive")
          : "",
    );
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const download = (url: string) => {
    const link = document.createElement("a");
    link.href = url;
    // No download attribute: the endpoint's content-disposition names the file
    // (rag-20261130-....db.gz), and the empty value would name it "export".
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const upload = async (kind: "rag" | "history", file: File | undefined) => {
    if (!file) return;
    setBusy(kind);
    try {
      const result =
        kind === "rag" ? await api.importRag(file, mode) : await api.importHistory(file, mode);
      const n =
        kind === "rag"
          ? result.imported.added ?? result.imported.documents ?? 0
          : result.imported.sessions ?? 0;
      onToast(
        "ok",
        kind === "rag"
          ? `Imported ${n} document(s) into memory`
          : `Imported ${n} session(s) into the archive`,
      );
      await load();
    } catch (err: any) {
      onToast("err", err?.message || "the import failed");
    } finally {
      setBusy("");
      if (ragFile.current) ragFile.current.value = "";
      if (historyFile.current) historyFile.current.value = "";
    }
  };

  const embedding = status?.embedding;

  return (
    <div className="space-y-4">
      <section className="sheet bg-paper">
        <header className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2 border-b rule-faint">
          <Database size={14} className="text-accent" />
          <h2 className="text-[13px] text-ink">Memory</h2>
          <span className="label">{loading ? "reading" : "documents and vectors"}</span>
          <div className="flex-1" />
          <Button variant="subtle" size="sm" onClick={load} disabled={loading} title="Read it again">
            <RefreshCw size={13} className={loading ? "animate-spin" : undefined} />
            Refresh
          </Button>
        </header>

        <div className="px-4 py-3 space-y-4">
          <p className="text-[12px] text-muted leading-relaxed max-w-2xl">
            A document store with embeddings, written on demand through the API and the MCP tools
            (<code className="font-mono text-[11px]">rag_put</code>,{" "}
            <code className="font-mono text-[11px]">rag_search</code>). Nothing is indexed
            automatically. This page only reports what is there.
          </p>

          {error ? <p className="text-[12px] text-signal">{error}</p> : null}

          {status ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                ["documents", String(status.documents)],
                ["chunks", String(status.chunks)],
                ["text", size(status.bytes)],
                ["last write", when(status.lastWrite)],
              ].map(([label, value]) => (
                <div key={label} className="sheet bg-paper px-3 py-2.5">
                  <p className="label">{label}</p>
                  <p className="font-mono text-[15px] text-ink mt-1 tabular-nums">{value}</p>
                </div>
              ))}
            </div>
          ) : null}

          {status ? (
            <div className="border border-faint px-3 py-2.5 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-ink">Embedding</span>
                {embedding?.ok ? (
                  <Chip tone="accent">{embedding.provider}</Chip>
                ) : (
                  <Chip tone="signal">unreachable</Chip>
                )}
                <span className="font-mono text-[11px] text-muted">{embedding?.model || ""}</span>
                {status.dimensions ? (
                  <span className="font-mono text-[11px] text-muted">
                    {status.dimensions} dims
                    {embedding?.batch ? ` · ${embedding.batch} per request` : ""}
                  </span>
                ) : null}
              </div>
              {embedding?.error ? (
                <p className="text-[11.5px] text-signal">{embedding.error}</p>
              ) : null}
              {status.versions ? (
                <p className="text-[11.5px] text-muted">
                  {status.versions} earlier version(s) kept — {size(status.versionBytes)} of
                  overwritten history, capped per document
                </p>
              ) : null}
              {status.embeddedChunks !== status.chunks ? (
                <p className="text-[11.5px] text-signal">
                  {status.chunks - status.embeddedChunks} chunk(s) have no vector and cannot be
                  found by search
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="text-[11.5px] text-muted">
            Search, write and delete are on <code className="font-mono">/api/v1/rag</code> and the
            MCP tools; this page does not write. An agent may add and overwrite, but only an
            operator can delete.
          </p>
        </div>
      </section>

      <section className="sheet bg-paper">
        <header className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2 border-b rule-faint">
          <History size={14} className="text-accent" />
          <h2 className="text-[13px] text-ink">Session history</h2>
          <span className="label">
            {loading ? "reading" : `${history?.alive || 0} live · ${history?.destroyed || 0} kept`}
          </span>
        </header>

        <div className="px-4 py-3 space-y-4">
          <p className="text-[12px] text-muted leading-relaxed max-w-2xl">
            A copy of every instance's OpenCode sessions, pulled over its own API and kept on the
            console's volume. Destroying a sandbox does not delete what was said in it — the rows
            stay, marked as coming from a source that is gone.
          </p>

          {history ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                ["sessions", String(history.sessions)],
                ["messages", String(history.messages)],
                ["instances", `${history.alive} live / ${history.destroyed} kept`],
                ["store", `${size(history.bytes)}${history.lastSync ? ` · ${when(history.lastSync)}` : ""}`],
              ].map(([label, value]) => (
                <div key={label} className="sheet bg-paper px-3 py-2.5">
                  <p className="label">{label}</p>
                  <p className="font-mono text-[13px] text-ink mt-1 tabular-nums break-words">{value}</p>
                </div>
              ))}
            </div>
          ) : null}

          {history?.deletedSessions ? (
            <p className="text-[11.5px] text-muted">
              {history.deletedSessions} session(s) outlive their sandbox — read them on{" "}
              <code className="font-mono">/api/v1/history</code>
            </p>
          ) : null}

          {history?.engine?.length ? (
            <div className="border border-faint px-3 py-2.5 space-y-1">
              <p className="label">engine</p>
              {history.engine.slice(0, 8).map((e) => (
                <p key={e.name} className="text-[11.5px] text-muted font-mono flex flex-wrap gap-2">
                  <span className="text-ink">{e.name}</span>
                  <span>{e.mode || "off"}</span>
                  {e.lastRun ? <span>synced {when(e.lastRun)}</span> : null}
                  {e.error ? <span className="text-signal">{e.error.slice(0, 90)}</span> : null}
                </p>
              ))}
              {history.engine.length > 8 ? (
                <p className="text-[11.5px] text-muted">… {history.engine.length - 8} more</p>
              ) : null}
            </div>
          ) : null}

          {canBackup ? (
            <div className="border border-faint px-3 py-3 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Archive size={13} className="text-accent" />
                <span className="text-[12px] text-ink">Backup</span>
                <span className="label">admin only</span>
                <div className="flex-1" />
                <label className="label flex items-center gap-1.5">
                  import as
                  <select
                    value={mode}
                    onChange={(event) => setMode(event.target.value as "merge" | "replace")}
                    className="font-mono text-[11px] bg-paper border border-faint px-1 py-0.5"
                  >
                    <option value="merge">merge</option>
                    <option value="replace">replace</option>
                  </select>
                </label>
              </div>
              <p className="text-[11.5px] text-muted">
                Exact SQLite snapshots, streamed as <code className="font-mono">.db.gz</code>.
                Import merges by id; replace lets the file win for the ids it contains, and never
                deletes a row it does not mention. Memory vectors need the same embedding model.
              </p>
              <div className="grid sm:grid-cols-2 gap-2">
                <div className="border border-faint px-2.5 py-2 space-y-1.5">
                  <p className="font-mono text-[11px] text-ink">rag.db</p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => download(api.ragBackupUrl())}
                      title="Download a consistent snapshot of memory"
                    >
                      <Download size={13} />
                      Export
                    </Button>
                    <Button
                      variant="subtle"
                      size="sm"
                      disabled={busy === "rag"}
                      onClick={() => ragFile.current?.click()}
                    >
                      <Upload size={13} />
                      {busy === "rag" ? "Importing" : "Import"}
                    </Button>
                  </div>
                </div>
                <div className="border border-faint px-2.5 py-2 space-y-1.5">
                  <p className="font-mono text-[11px] text-ink">sessions.db</p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => download(api.historyBackupUrl())}
                      title="Download a consistent snapshot of the session archive"
                    >
                      <Download size={13} />
                      Export
                    </Button>
                    <Button
                      variant="subtle"
                      size="sm"
                      disabled={busy === "history"}
                      onClick={() => historyFile.current?.click()}
                    >
                      <Upload size={13} />
                      {busy === "history" ? "Importing" : "Import"}
                    </Button>
                  </div>
                </div>
              </div>
              <input
                ref={ragFile}
                type="file"
                className="hidden"
                accept=".db,.gz,.db.gz,application/gzip,application/vnd.sqlite3"
                onChange={(event) => upload("rag", event.target.files?.[0])}
              />
              <input
                ref={historyFile}
                type="file"
                className="hidden"
                accept=".db,.gz,.db.gz,application/gzip,application/vnd.sqlite3"
                onChange={(event) => upload("history", event.target.files?.[0])}
              />
            </div>
          ) : null}

          <p className="text-[11.5px] text-muted">
            Stats only, like everything on this page: transcripts are read on{" "}
            <code className="font-mono">/api/v1/history</code>, and the engine syncs on its own —
            an operator can nudge it with <code className="font-mono">POST /api/v1/history/sync</code>.
          </p>
        </div>
      </section>
    </div>
  );
}
