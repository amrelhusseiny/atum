import { useCallback, useEffect, useState } from "react";
import { Activity, Archive, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { Button } from "./ui";

// Token consumption: what the agents spent.
//
// Two sources, one answer. Cost, input, output and the session count come from
// the archive as well as from running instances, so they survive a restart or
// a destroy. Reasoning, cache, steps, prompts and the per-model split are only
// reported by a live OpenCode server; the archive does not store them, and the
// note under the totals says so rather than showing a confident zero.

type Tokens = { input: number; output: number; reasoning: number; cache: { read: number; write: number } };
type Row = {
  name: string;
  available: boolean;
  ready?: boolean;
  source: "live" | "archive" | "none";
  sessions: number;
  prompts: number;
  steps: number;
  tokens: Tokens;
  cost: number;
  tools: { calls?: number; succeeded?: number; failed?: number; unfinished?: number };
  models: { id: string; provider: string; steps: number; tokens: Tokens; cost: number }[];
  activity?: { date: string; steps: number }[];
};
type ModelRow = {
  id: string;
  provider: string;
  steps: number;
  tokens: Tokens;
  cost: number;
  instances: number;
};
type Day = { date: string; cost: number; tokens: { input: number; output: number }; sessions: number };
type Usage = {
  at: string;
  range: { since: string; until: string; all: boolean };
  partial: boolean;
  totals: Omit<Row, "models" | "source"> & { instances: number; models: ModelRow[] };
  instances: Row[];
  series: Day[];
  undated: { cost: number; tokensIn: number; tokensOut: number; sessions: number };
};

type Preset = "all" | "30d" | "7d" | "24h";

const PRESETS: { id: Preset; label: string }[] = [
  { id: "all", label: "all time" },
  { id: "30d", label: "30 days" },
  { id: "7d", label: "7 days" },
  { id: "24h", label: "24 hours" },
];

// The API takes an exclusive `until`; leaving it out means "through now", which
// is what every preset wants.
function windowFor(preset: Preset): { since?: string } {
  if (preset === "all") return {};
  const hours = preset === "24h" ? 24 : preset === "7d" ? 24 * 7 : 24 * 30;
  return { since: new Date(Date.now() - hours * 3_600_000).toISOString() };
}

// 1,234,567 is unreadable in a table; 1.2M is enough to compare runs.
function n(value: number): string {
  if (!value) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${Math.round(value / 1000)}k`;
  return value.toLocaleString();
}

function money(value: number): string {
  if (!value) return "—";
  return `$${value < 0.01 ? value.toFixed(4) : value.toFixed(2)}`;
}

function Figure({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="sheet bg-paper px-3 py-2.5" title={title}>
      <p className="label">{label}</p>
      <p className="font-mono text-[15px] text-ink mt-1 tabular-nums">{value}</p>
    </div>
  );
}

// Cost by day. A bar per day is enough to see a spike; the tooltip carries the
// number, because a chart should not be the only way to read a value.
function Series({ days }: { days: Day[] }) {
  const peak = Math.max(...days.map((day) => day.cost), 0);
  if (!days.length) {
    return <p className="px-4 py-6 text-center text-muted text-[12px]">nothing spent in this window</p>;
  }
  return (
    <div className="px-4 py-3">
      <div className="flex items-end gap-[3px] h-24">
        {days.map((day) => {
          const height = peak ? Math.max(3, (day.cost / peak) * 100) : 3;
          return (
            <div
              key={day.date}
              className="flex-1 bg-accent/70 hover:bg-accent rounded-t-[2px] min-w-[2px]"
              style={{ height: `${height}%` }}
              title={`${day.date}: ${money(day.cost)} · ${n(day.sessions)} session${day.sessions === 1 ? "" : "s"}`}
            />
          );
        })}
      </div>
      <div className="flex justify-between mt-2 font-mono text-[10px] text-muted">
        <span>{days[0].date}</span>
        <span>{days[days.length - 1].date}</span>
      </div>
    </div>
  );
}

export function Usage() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preset, setPreset] = useState<Preset>("all");

  const load = useCallback(
    async (force = false) => {
      setBusy(true);
      try {
        setUsage(await api.usage({ ...windowFor(preset), force }));
        setError("");
      } catch (e: any) {
        setError(e.message || "could not read the usage");
      } finally {
        setBusy(false);
      }
    },
    [preset],
  );

  useEffect(() => {
    load();
  }, [load]);

  const t = usage?.totals;
  const archived = usage?.instances.filter((row) => row.source === "archive").length || 0;
  const live = usage?.instances.filter((row) => row.source === "live").length || 0;

  return (
    <div>
      <div className="sheet sheet-shadow-sm bg-paper p-4 mb-5 flex items-start gap-3">
        <div className="mt-0.5 text-accent">
          <Activity size={16} />
        </div>
        <div className="text-[12px] text-muted leading-relaxed flex-1">
          Tokens <span className="text-ink">each agent spent</span>, read from the archive and from
          the agents themselves. Cost, input, output and sessions are kept after an instance is
          destroyed; reasoning, cache, steps and models are only reported by a running one.
        </div>
        <Button
          variant="subtle"
          size="sm"
          onClick={() => load(true)}
          disabled={busy}
          title="Read again"
        >
          <RefreshCw size={13} className={busy ? "animate-spin" : undefined} />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 mb-4">
        <span className="label mr-1">window</span>
        {PRESETS.map((option) => (
          <button
            key={option.id}
            type="button"
            onClick={() => setPreset(option.id)}
            className={`font-mono text-[11px] px-2.5 py-1 border rule-faint ${
              preset === option.id ? "bg-ink text-paper border-ink" : "bg-paper text-muted hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        ))}
        {usage ? (
          <span className="ml-auto font-mono text-[10px] text-muted">
            {usage.range.all
              ? "all recorded time"
              : `${usage.range.since ? usage.range.since.slice(0, 10) : "beginning"} → ${
                  usage.range.until ? usage.range.until.slice(0, 10) : "now"
                }`}
          </span>
        ) : null}
      </div>

      {error ? <p className="text-[12px] text-signal mb-4">{error}</p> : null}

      {t ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3 mb-6">
            <Figure label="input" value={n(t.tokens.input)} title={t.tokens.input.toLocaleString()} />
            <Figure label="output" value={n(t.tokens.output)} title={t.tokens.output.toLocaleString()} />
            <Figure label="reasoning" value={n(t.tokens.reasoning)} title={`${t.tokens.reasoning.toLocaleString()} (running instances only)`} />
            <Figure
              label="cache read"
              value={n(t.tokens.cache.read)}
              title={`${t.tokens.cache.read.toLocaleString()} (running instances only)`}
            />
            <Figure label="cost" value={money(t.cost)} title={String(t.cost)} />
            <Figure label="steps" value={n(t.steps)} title={`${t.steps.toLocaleString()} (running instances only)`} />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
            <Figure label="instances" value={String(t.instances)} />
            <Figure label="sessions" value={n(t.sessions)} title={t.sessions.toLocaleString()} />
            <Figure label="prompts" value={n(t.prompts)} title={`${t.prompts.toLocaleString()} (running instances only)`} />
            <Figure
              label="tool calls"
              value={n(t.tools.calls || 0)}
              title={`${t.tools.succeeded || 0} succeeded, ${t.tools.failed || 0} failed (running instances only)`}
            />
          </div>

          <p className="mb-4 font-mono text-[10px] text-muted">
            {live} live · {archived} archived
            {usage?.partial ? " · live readings are folded into the archive on the next sync" : ""}
            {usage?.undated.sessions
              ? ` · ${n(usage.undated.sessions)} session(s) carry no timestamp and count only in all time`
              : ""}
          </p>

          <div className="sheet bg-paper mb-6">
            <div className="px-4 pt-3 pb-2 border-b rule-faint flex items-baseline gap-2">
              <h3 className="text-[13px] font-bold text-ink flex items-center gap-1.5">
                <Archive size={12} /> Spend by day
              </h3>
              <span className="label">cost, attributed to a session's last activity</span>
            </div>
            <Series days={usage?.series || []} />
          </div>

          <div className="sheet bg-paper mb-6">
            <div className="px-4 pt-3 pb-2 border-b rule-faint flex items-baseline gap-2">
              <h3 className="text-[13px] font-bold text-ink">Per instance</h3>
              <span className="label">where the tokens went</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-left label">
                    <th className="px-4 py-2 font-normal">instance</th>
                    <th className="px-3 py-2 font-normal text-right">input</th>
                    <th className="px-3 py-2 font-normal text-right">output</th>
                    <th className="px-3 py-2 font-normal text-right">reasoning</th>
                    <th className="px-3 py-2 font-normal text-right">cache read</th>
                    <th className="px-3 py-2 font-normal text-right">steps</th>
                    <th className="px-3 py-2 font-normal text-right">sessions</th>
                    <th className="px-4 py-2 font-normal text-right">cost</th>
                  </tr>
                </thead>
                <tbody>
                  {usage?.instances.map((row) => (
                    <tr key={row.name} className="border-t rule-faint">
                      <td className="px-4 py-2 font-mono text-ink">
                        {row.name}
                        {row.source === "archive" ? (
                          <span className="ml-2 text-[10px] text-muted">archived</span>
                        ) : row.source === "none" ? (
                          <span className="ml-2 text-[10px] text-muted">no stats</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(row.tokens.input)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(row.tokens.output)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(row.tokens.reasoning)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(row.tokens.cache.read)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(row.steps)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(row.sessions)}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{money(row.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="sheet bg-paper">
            <div className="px-4 pt-3 pb-2 border-b rule-faint flex items-baseline gap-2">
              <h3 className="text-[13px] font-bold text-ink">Per model</h3>
              <span className="label">what each one cost you · running instances only</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-left label">
                    <th className="px-4 py-2 font-normal">model</th>
                    <th className="px-3 py-2 font-normal text-right">instances</th>
                    <th className="px-3 py-2 font-normal text-right">input</th>
                    <th className="px-3 py-2 font-normal text-right">output</th>
                    <th className="px-3 py-2 font-normal text-right">cache read</th>
                    <th className="px-4 py-2 font-normal text-right">cost</th>
                  </tr>
                </thead>
                <tbody>
                  {(t.models || []).map((m) => (
                    <tr key={`${m.provider}/${m.id}`} className="border-t rule-faint">
                      <td className="px-4 py-2 font-mono text-ink">
                        {m.provider}/{m.id}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{m.instances}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(m.tokens.input)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(m.tokens.output)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{n(m.tokens.cache.read)}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">{money(m.cost)}</td>
                    </tr>
                  ))}
                  {(t.models || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-muted">
                        nothing has run in this window
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          <p className="mt-4 font-mono text-[11px] text-muted">
            read at {new Date(usage.at).toLocaleTimeString()}
          </p>
        </>
      ) : null}
    </div>
  );
}
