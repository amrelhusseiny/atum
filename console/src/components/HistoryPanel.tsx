import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ChevronLeft, Download, RefreshCw, Search, X } from "lucide-react";
import {
  api,
  type HistoryHit,
  type HistoryInstance,
  type HistoryMessage,
  type HistorySession,
} from "../lib/api";
import { Button, Chip } from "./ui";

// The archive, readable.
//
// Until this panel existed the console could tell you how many sessions it had
// kept and not one word of what they said: reading a transcript meant a curl.
// The same routes are on /api/history/* and /api/v1/history/*; the search is
// FTS5 over the archived messages, not a scan in the browser.
//
// Two questions, one surface: "what is in the archive" (the index, browsable by
// instance) and "where did I write that" (search, which returns the sentence).

type Props = { onToast: (kind: "ok" | "err", message: string) => void };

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

function stamp(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleString() : iso;
}

function sizes(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString();
}

// The server marks the matched words; a result without a highlight makes you
// read the whole snippet to find out why it matched.
function Snippet({ text }: { text: string }) {
  const parts = useMemo(() => text.split(/(\[[^\]]*\])/g), [text]);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith("[") && part.endsWith("]") ? (
          <mark key={index} className="bg-accent-soft text-ink px-0.5">
            {part.slice(1, -1)}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

export function HistoryPanel({ onToast }: Props) {
  const [instances, setInstances] = useState<HistoryInstance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [query, setQuery] = useState("");
  const [instance, setInstance] = useState("");
  const [hits, setHits] = useState<HistoryHit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);

  const [browse, setBrowse] = useState<{ name: string; sessions: HistorySession[] } | null>(null);

  const [selected, setSelected] = useState<{ instance: string; id: string } | null>(null);
  const [session, setSession] = useState<HistorySession | null>(null);
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [opening, setOpening] = useState(false);
  const searchBox = useRef<HTMLInputElement>(null);

  const loadInstances = useCallback(async () => {
    setLoading(true);
    try {
      const body = await api.historyInstances();
      setInstances(body.instances);
      setError("");
    } catch (e: any) {
      setError(e.message || "could not read the archive");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInstances();
  }, [loadInstances]);

  // Search as you type, but once per pause. The archive is local to the
  // console, so this is milliseconds; the delay is for the typist, not the
  // disk.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits(null);
      setTotal(0);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const body = await api.historySearch({ q, instance });
        setHits(body.results);
        setTotal(body.total);
        setError("");
      } catch (e: any) {
        setError(e.message || "the search failed");
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [query, instance]);

  const loadSessions = async (name: string) => {
    try {
      const body = await api.historySessions(name);
      setBrowse({ name, sessions: body.sessions });
    } catch (e: any) {
      onToast("err", e.message || "could not read that instance's sessions");
    }
  };

  const openInstance = async (name: string) => {
    // A second press on the open instance closes it; a refresh must not.
    if (browse?.name === name) {
      setBrowse(null);
      return;
    }
    await loadSessions(name);
  };

  const openSession = useCallback(
    async (name: string, id: string) => {
      setSelected({ instance: name, id });
      setSession(null);
      setMessages([]);
      setCursor(null);
      setOpening(true);
      try {
        const meta = await api.historySession(name, id);
        setSession(meta.session);
        const page = await api.historyMessages(name, id, { limit: 50 });
        setMessages(page.data);
        setCursor(page.nextCursor);
      } catch (e: any) {
        onToast("err", e.message || "could not read that session");
      } finally {
        setOpening(false);
      }
    },
    [onToast],
  );

  const loadMore = async () => {
    if (!selected || cursor === null) return;
    try {
      const page = await api.historyMessages(selected.instance, selected.id, {
        limit: 50,
        cursor,
      });
      setMessages((current) => [...current, ...page.data]);
      setCursor(page.nextCursor);
    } catch (e: any) {
      onToast("err", e.message || "could not load more");
    }
  };

  const download = async (format: "md" | "json") => {
    if (!selected) return;
    try {
      const res = await fetch(api.historyExportUrl(selected.instance, selected.id, format));
      if (!res.ok) throw new Error(`the export answered ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${selected.instance}-${selected.id}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      onToast("err", e.message || "could not export the transcript");
    }
  };

  const clear = () => {
    setQuery("");
    setInstance("");
    setHits(null);
    searchBox.current?.focus();
  };

  const showingSearch = query.trim().length > 0;

  return (
    <div>
      <div className="sheet sheet-shadow-sm bg-paper p-4 mb-5 flex items-start gap-3">
        <div className="mt-0.5 text-accent">
          <Archive size={16} />
        </div>
        <div className="text-[12px] text-muted leading-relaxed flex-1">
          Every transcript the console kept —{" "}
          <span className="text-ink">including the sandboxes that are gone</span>. Search the words,
          open the session, export it as Markdown or JSON. The archive is a replica pulled over each
          instance&apos;s own API; nothing here writes to a sandbox.
        </div>
        <Button
          variant="subtle"
          size="sm"
          onClick={() => {
            loadInstances();
            if (browse) loadSessions(browse.name);
          }}
          disabled={loading}
          title="Read the archive again"
        >
          <RefreshCw size={13} className={loading ? "animate-spin" : undefined} />
        </Button>
      </div>

      <div className="flex flex-col md:flex-row gap-2 mb-4">
        <div className="sheet bg-paper flex items-center gap-2 px-3 py-2 flex-1">
          <Search size={14} className="text-muted" />
          <input
            ref={searchBox}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search every transcript — a phrase, an id, a command"
            className="bg-transparent outline-none flex-1 text-[13px] text-ink placeholder:text-muted"
            aria-label="Search the archive"
          />
          {searching ? <span className="label">searching…</span> : null}
          {query ? (
            <button type="button" onClick={clear} title="Clear the search" className="text-muted hover:text-ink">
              <X size={14} />
            </button>
          ) : null}
        </div>
        <select
          value={instance}
          onChange={(e) => setInstance(e.target.value)}
          className="sheet bg-paper px-3 py-2 font-mono text-[12px] text-ink outline-none"
          aria-label="Filter by instance"
        >
          <option value="">every instance</option>
          {instances.map((row) => (
            <option key={row.name} value={row.name}>
              {row.name}
              {row.destroyed ? " (gone)" : ""}
            </option>
          ))}
        </select>
      </div>

      {error ? <p className="text-[12px] text-signal mb-4">{error}</p> : null}

      <div className="grid gap-4 md:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* the index: search results, or the archive's instances and sessions */}
        <div className={`${selected ? "hidden md:block" : ""}`}>
          <div className="sheet bg-paper">
            <div className="px-4 pt-3 pb-2 border-b rule-faint flex items-baseline gap-2">
              <h3 className="text-[13px] font-bold text-ink">
                {showingSearch ? "Matches" : browse ? browse.name : "Instances"}
              </h3>
              <span className="label">
                {showingSearch
                  ? `${total} message${total === 1 ? "" : "s"}`
                  : browse
                    ? `${browse.sessions.length} session${browse.sessions.length === 1 ? "" : "s"}`
                    : `${instances.length} in the archive`}
              </span>
              {browse && !showingSearch ? (
                <button
                  type="button"
                  onClick={() => setBrowse(null)}
                  className="ml-auto label inline-flex items-center gap-1 hover:text-ink"
                >
                  <ChevronLeft size={11} /> instances
                </button>
              ) : null}
            </div>

            <div className="max-h-[62vh] overflow-y-auto">
              {showingSearch ? (
                hits === null ? (
                  <p className="px-4 py-6 text-center text-muted text-[12px]">searching…</p>
                ) : hits.length === 0 ? (
                  <p className="px-4 py-6 text-center text-muted text-[12px]">
                    nothing in the archive matches that
                  </p>
                ) : (
                  hits.map((hit) => (
                    <button
                      key={`${hit.instance}/${hit.session}/${hit.message}`}
                      type="button"
                      onClick={() => openSession(hit.instance, hit.session)}
                      className="w-full text-left px-4 py-2.5 border-b rule-faint last:border-b-0 hover:bg-tint"
                    >
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-[11px] text-ink truncate">
                          {hit.title || hit.session}
                        </span>
                        {hit.destroyed ? <Chip>gone</Chip> : null}
                        <span className="ml-auto font-mono text-[10px] text-muted shrink-0">
                          {when(hit.time)}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-muted mt-1 leading-relaxed line-clamp-2">
                        <Snippet text={hit.snippet} />
                      </p>
                      <p className="font-mono text-[10px] text-muted mt-1">
                        {hit.instance} · {hit.type || "message"}
                      </p>
                    </button>
                  ))
                )
              ) : browse ? (
                browse.sessions.length === 0 ? (
                  <p className="px-4 py-6 text-center text-muted text-[12px]">
                    this instance has no sessions in the archive
                  </p>
                ) : (
                  browse.sessions.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => openSession(browse.name, row.id)}
                      className={`w-full text-left px-4 py-2.5 border-b rule-faint last:border-b-0 hover:bg-tint ${
                        selected?.id === row.id && selected.instance === browse.name ? "bg-tint" : ""
                      }`}
                    >
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-[11px] text-ink truncate">
                          {row.title || row.id}
                        </span>
                        {row.sourceDeleted ? <Chip>kept</Chip> : null}
                        <span className="ml-auto font-mono text-[10px] text-muted shrink-0">
                          {when(row.updated)}
                        </span>
                      </div>
                      <p className="font-mono text-[10px] text-muted mt-1">
                        {row.messages} message{row.messages === 1 ? "" : "s"}
                        {row.agent ? ` · ${row.agent}` : ""}
                        {row.cost ? ` · $${row.cost.toFixed(2)}` : ""}
                      </p>
                    </button>
                  ))
                )
              ) : loading ? (
                <p className="px-4 py-6 text-center text-muted text-[12px]">reading the archive…</p>
              ) : instances.length === 0 ? (
                <p className="px-4 py-6 text-center text-muted text-[12px]">
                  the archive is empty — create an instance with session history kept
                </p>
              ) : (
                instances.map((row) => (
                  <button
                    key={row.name}
                    type="button"
                    onClick={() => openInstance(row.name)}
                    className="w-full text-left px-4 py-2.5 border-b rule-faint last:border-b-0 hover:bg-tint"
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-[11px] text-ink truncate">{row.name}</span>
                      {row.destroyed ? <Chip>gone</Chip> : null}
                      <span className="ml-auto font-mono text-[10px] text-muted shrink-0">
                        {when(row.lastUpdated)}
                      </span>
                    </div>
                    <p className="font-mono text-[10px] text-muted mt-1">
                      {row.sessions} session{row.sessions === 1 ? "" : "s"} ·{" "}
                      {sizes(row.messages)} message{sizes(row.messages) === "1" ? "" : "s"}
                      {row.cost ? ` · $${row.cost.toFixed(2)}` : ""}
                      {row.keptSessions ? ` · ${row.keptSessions} kept` : ""}
                    </p>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {/* the transcript */}
        <div className={`${selected ? "" : "hidden md:block"}`}>
          <div className="sheet bg-paper min-h-[300px]">
            {!selected ? (
              <div className="px-6 py-16 text-center text-muted text-[12px] leading-relaxed">
                <Archive size={20} className="mx-auto mb-3 text-muted" />
                Pick an instance to browse its sessions, or search for a phrase.
                <br />
                A transcript opened here is the archived copy; exporting it gives you a file you can
                hand to a fresh agent.
              </div>
            ) : (
              <>
                <div className="px-4 pt-3 pb-2 border-b rule-faint flex flex-wrap items-baseline gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="md:hidden label inline-flex items-center gap-1 hover:text-ink"
                    title="Back"
                  >
                    <ChevronLeft size={13} />
                  </button>
                  <h3 className="text-[13px] font-bold text-ink truncate">
                    {session?.title || selected.id}
                  </h3>
                  {session?.sourceDeleted ? <Chip>source gone</Chip> : null}
                  {session?.agent ? <span className="label">{session.agent}</span> : null}
                  <span className="ml-auto flex items-center gap-1.5">
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => download("md")}
                      title="Download this transcript as Markdown"
                    >
                      <Download size={13} /> md
                    </Button>
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => download("json")}
                      title="Download this transcript as JSON"
                    >
                      <Download size={13} /> json
                    </Button>
                  </span>
                </div>

                {session ? (
                  <div className="px-4 py-2 border-b rule-faint font-mono text-[10px] text-muted flex flex-wrap gap-x-4 gap-y-1">
                    <span>{selected.instance}</span>
                    <span>{selected.id}</span>
                    <span>{session.messages} messages</span>
                    {session.cost ? <span>${session.cost.toFixed(4)}</span> : null}
                    {session.tokensIn || session.tokensOut ? (
                      <span>
                        {sizes(session.tokensIn)} in / {sizes(session.tokensOut)} out
                      </span>
                    ) : null}
                    <span>updated {stamp(session.updated)}</span>
                  </div>
                ) : null}

                <div className="max-h-[62vh] overflow-y-auto px-4 py-3">
                  {opening && messages.length === 0 ? (
                    <p className="py-8 text-center text-muted text-[12px]">opening…</p>
                  ) : null}
                  {messages.map((message) => (
                    <div key={message.id} className="mb-4 last:mb-0">
                      <div className="flex items-baseline gap-2 mb-1">
                        <span
                          className={`font-mono text-[10px] uppercase tracking-wide ${
                            message.type === "user"
                              ? "text-accent"
                              : message.type === "assistant"
                                ? "text-ink"
                                : "text-muted"
                          }`}
                        >
                          {message.type || "message"}
                        </span>
                        <span className="font-mono text-[10px] text-muted">{stamp(message.time)}</span>
                      </div>
                      <p className="text-[12px] text-ink leading-relaxed whitespace-pre-wrap break-words">
                        {message.text || <span className="text-muted italic">(no text)</span>}
                      </p>
                    </div>
                  ))}
                  {cursor !== null ? (
                    <div className="pt-3 text-center">
                      <Button variant="subtle" size="sm" onClick={loadMore}>
                        load more
                      </Button>
                    </div>
                  ) : null}
                  {!opening && messages.length === 0 && session ? (
                    <p className="py-8 text-center text-muted text-[12px]">
                      this session has no messages in the archive
                    </p>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
