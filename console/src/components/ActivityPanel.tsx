import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, RefreshCw, Search, ShieldCheck, X } from "lucide-react";
import { api } from "../lib/api";
import { GROUPS, pageSizeFor, stamp, tone, view, when } from "../lib/audit-view";
import { Button, Chip } from "./ui";

// Who did what, and when.
//
// The trail is written by the console itself: every action that changes
// something, and every credential it hands out. It is kept in a Secret, so a
// rollout does not erase it, and this panel is the readable view of it.
//
// The same records are on /api/audit and /api/v1/audit; nothing here is a
// second implementation. The trail is read once and narrowed in the page
// (search, group, actor, page) because it is bounded by the console; there is
// no request per keystroke and none per page.

export type AuditRecord = {
  at: string;
  actor: string;
  action: string;
  detail: string;
  target?: string;
  status?: string;
  via?: string;
};

export function ActivityPanel({ onToast }: { onToast: (tone: "ok" | "err", text: string) => void }) {
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [limit, setLimit] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [group, setGroup] = useState("all");
  const [who, setWho] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  // A phone shows one event as a card, so a desktop page size is a very long
  // scroll there. Track the width and page by the screenful.
  const [pageSize, setPageSize] = useState(() => pageSizeFor(window.innerWidth));
  const search = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const body = await api.audit();
      // The console answers both shapes: `records` when it can, `events` when
      // it is too old to know better. Read the rich one, fall back to lines.
      const rows: AuditRecord[] =
        body.records ||
        (body.events || []).map((line) => {
          const [at, actor, ...rest] = String(line).split(/\s{2,}/);
          const detail = rest.join("  ");
          return { at, actor, action: detail.split(" ")[0] || "event", detail };
        });
      setRecords(rows);
      setLimit(body.limit || 0);
    } catch (e: any) {
      setError(e.message || "Could not read the activity log");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const onResize = () => setPageSize(pageSizeFor(window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const actors = useMemo(
    () => [...new Set(records.map((r) => r.actor).filter(Boolean))].sort(),
    [records],
  );

  // A filter change must not leave the reader on a page that no longer exists,
  // so narrowing starts again from the first page.
  const reset = () => setPage(1);

  const result = useMemo(
    () => view(records, { group, actor: who, query, page, pageSize }),
    [records, group, who, query, page, pageSize],
  );

  // If the search shrank the result past the current page, the view clamps the
  // page; keep the state in step so the arrows agree with what is shown.
  useEffect(() => {
    if (result.page !== page) setPage(result.page);
  }, [result.page, page]);

  const download = () => {
    // Export what the filter shows, so "export" and "what I am looking at" are
    // the same trail.
    const rows = view(records, { group, actor: who, query, page: 1, pageSize: records.length || 1 }).rows;
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `opencode-activity-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filtering = Boolean(query || who || group !== "all");

  return (
    <div className="space-y-4">
      <section className="sheet bg-paper">
        <header className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2 border-b rule-faint">
          <ShieldCheck size={14} className="text-accent" />
          <h2 className="text-[13px] text-ink">Activity</h2>
          <span className="label">
            {loading
              ? "reading"
              : filtering
                ? `${result.matched} match, showing ${result.rows.length}`
                : `${records.length} event${records.length === 1 ? "" : "s"}`}
            {limit ? ` (newest ${limit} kept)` : ""}
          </span>
          <div className="flex-1" />
          <Button variant="subtle" size="sm" onClick={load} disabled={loading} title="Read the log again">
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </Button>
          <Button
            variant="subtle"
            size="sm"
            onClick={download}
            disabled={!result.matched}
            title={filtering ? "Download what the filter shows" : "Download the whole trail as JSON"}
          >
            <Download size={13} />
            Export
          </Button>
        </header>

        <div className="px-4 py-3 space-y-3">
          <p className="text-[12px] text-muted leading-relaxed max-w-2xl">
            Everything the console changed, and every credential it handed out: who, what, and
            when. The trail is kept in the cluster rather than in this page, so a rollout does not
            erase it. The same records are on <code className="font-mono text-[11px]">/api/audit</code>{" "}
            and in <code className="font-mono text-[11px]">kubectl logs</code>.
          </p>

          {/* Search first: it is what a reader reaches for. Every word has to
              match, so "alex destroy" is alex's destroys and not every line. */}
          <div className="relative flex items-center border border-ink bg-paper focus-within:bg-chip transition-colors duration-100">
            <span className="pl-2.5 pr-1 text-muted">
              <Search size={13} />
            </span>
            <input
              ref={search}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                reset();
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  reset();
                  e.currentTarget.blur();
                }
              }}
              placeholder="Search who, what, instance or door"
              aria-label="Search the activity log"
              className="h-8 w-full min-w-0 bg-transparent pr-2 font-mono text-[12px] text-ink placeholder:text-faint outline-none"
            />
            {query ? (
              <button
                onClick={() => {
                  setQuery("");
                  reset();
                  search.current?.focus();
                }}
                aria-label="Clear the search"
                className="px-2 text-muted hover:text-ink"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {GROUPS.map((g) => {
              const active = group === g.id;
              return (
                <button
                  key={g.id}
                  onClick={() => {
                    setGroup(g.id);
                    reset();
                  }}
                  aria-pressed={active}
                  className={`h-7 px-2.5 text-[11.5px] border transition-colors duration-100 ${
                    active
                      ? "bg-solid text-solid-ink border-ink"
                      : "bg-paper text-ink border-faint hover:border-ink"
                  }`}
                >
                  {g.label}
                </button>
              );
            })}
            {actors.length > 1 ? (
              <select
                value={who}
                onChange={(e) => {
                  setWho(e.target.value);
                  reset();
                }}
                aria-label="Filter by who acted"
                className="h-7 px-1.5 text-[11.5px] border border-faint bg-paper text-ink outline-none hover:border-ink"
              >
                <option value="">everyone</option>
                {actors.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            ) : null}
            {filtering ? (
              <button
                onClick={() => {
                  setQuery("");
                  setWho("");
                  setGroup("all");
                  reset();
                }}
                className="h-7 px-2 text-[11.5px] text-muted hover:text-ink border border-transparent hover:border-faint"
              >
                clear filters
              </button>
            ) : null}
          </div>

          {error ? <p className="text-[12px] text-signal">{error}</p> : null}

          {!error && !loading && result.matched === 0 ? (
            <p className="text-[12px] text-muted">
              {records.length === 0
                ? "Nothing has been recorded yet. Create an instance, open a shell, or change a secret and it will appear here."
                : `Nothing matches${query ? ` “${query}”` : ""}${who ? ` for ${who}` : ""}.`}
            </p>
          ) : null}

          {result.rows.length > 0 ? (
            <>
              {/* Phone: one card per event. A table of five columns is unreadable at 390px. */}
              <ul className="sm:hidden space-y-1.5">
                {result.rows.map((r, i) => (
                  <li key={`${r.at}-${i}`} className="border border-faint px-2.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <Chip tone={tone(r.action)}>{r.action}</Chip>
                      <span className="font-mono text-[11px] text-muted" title={stamp(r.at)}>
                        {when(r.at)}
                      </span>
                    </div>
                    <p className="text-[12px] text-ink mt-1 break-words">{r.detail}</p>
                    <p className="font-mono text-[10.5px] text-muted mt-1">
                      {r.actor}
                      {r.target ? ` · ${r.target}` : ""}
                      {r.via ? ` · ${r.via}` : ""}
                    </p>
                  </li>
                ))}
              </ul>

              <div className="hidden sm:block overflow-x-auto border border-faint">
                <table className="w-full text-[12px]">
                  <thead className="bg-tint text-muted">
                    <tr>
                      <th className="text-left font-medium px-2.5 py-1.5">When</th>
                      <th className="text-left font-medium px-2.5 py-1.5">Who</th>
                      <th className="text-left font-medium px-2.5 py-1.5">Action</th>
                      <th className="text-left font-medium px-2.5 py-1.5">What</th>
                      <th className="text-left font-medium px-2.5 py-1.5">Via</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((r, i) => (
                      <tr key={`${r.at}-${i}`} className="border-t rule-faint">
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-muted whitespace-nowrap" title={stamp(r.at)}>
                          {when(r.at)}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-ink">{r.actor}</td>
                        <td className="px-2.5 py-1.5">
                          <Chip tone={tone(r.action)}>{r.action}</Chip>
                        </td>
                        <td className="px-2.5 py-1.5 text-ink">
                          {r.target ? (
                            <span className="font-mono text-[11px] text-muted">{r.target} · </span>
                          ) : null}
                          {r.detail}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-muted">{r.via || "console"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {result.pages > 1 ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="label">
                    page {result.page} of {result.pages} · {result.matched} events
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={result.page <= 1}
                      title="Newer events"
                    >
                      <ChevronLeft size={13} />
                      Newer
                    </Button>
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => setPage((p) => Math.min(result.pages, p + 1))}
                      disabled={result.page >= result.pages}
                      title="Older events"
                    >
                      Older
                      <ChevronRight size={13} />
                    </Button>
                  </div>
                </div>
              ) : (
                <span className="label">{result.pageSize} per page · {result.matched} events</span>
              )}
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}
