import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Activity, BookOpen, Boxes, CircleHelp, Cpu, Database, Download, History, KeyRound, LayoutGrid, Moon, MoreHorizontal, Plus, RefreshCw, Rows3, Search, ShieldCheck, Sun, X } from "lucide-react";
import { api, type State } from "./lib/api";
import { nextMode, useTheme } from "./lib/theme";
import { InstanceCard } from "./components/InstanceCard";
import { InstanceTable } from "./components/InstanceTable";
import { NewInstance } from "./components/NewInstance";
import { LogDrawer } from "./components/LogDrawer";
import { PairPanel } from "./components/PairPanel";
import { FilesPanel } from "./components/FilesPanel";
import { SshPanel } from "./components/SshPanel";
import { Secrets } from "./components/Secrets";
import { Providers } from "./components/Providers";
import { Help } from "./components/Help";
import { Usage } from "./components/Usage";
import { ActivityPanel } from "./components/ActivityPanel";
import { AccessPanel } from "./components/AccessPanel";
import { HistoryPanel } from "./components/HistoryPanel";
import { MemoryPanel } from "./components/MemoryPanel";
import { Login } from "./components/Login";
import { MobileMore } from "./components/MobileMore";
import { PHONE_LANDSCAPE, isPhoneLandscape } from "./lib/viewport";
import { parseShellRoute } from "../lib/shell-geometry.js";
import { Button, Mark, Toasts, type Toast } from "./components/ui";

export default function App() {
  // /shell/<name> is a window of its own: the pop-out the terminal hands a
  // live shell to. Parsed once - the route cannot change without a reload.
  const shellRoute = useMemo(
    () => parseShellRoute(window.location.pathname, window.location.search),
    [],
  );
  const [state, setState] = useState<State | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [booted, setBooted] = useState(false);
  // What this session may do. The server enforces it; this is so the page does
  // not show a button that would only come back as a 403.
  const [me, setMe] = useState<{ name: string; role: string; capabilities: string[] } | null>(
    null,
  );
  const can = (capability: string) => Boolean(me?.capabilities?.includes(capability));
  const isAdmin = can("users:manage");

  const [tab, setTab] = useState<
    | "instances"
    | "usage"
    | "activity"
    | "history"
    | "memory"
    | "secrets"
    | "providers"
    | "access"
    | "help"
  >("instances");

  // Every destination, in one list. The desktop row shows all of them and the
  // phone shows four plus a sheet, but both project *this* - two hand-written
  // lists had already drifted, and Memory was missing from the phone entirely.
  const allTabs = (
    [
      ["instances", Boxes, "Instances", null, "The sandboxes"],
      ["usage", Activity, "Usage", null, "Tokens and cost"],
      ["activity", History, "Activity", null, "What happened, and who"],
      ["history", BookOpen, "History", null, "Search every transcript"],
      ["memory", Database, "Memory", null, "Documents and vectors"],
      ["secrets", KeyRound, "Secrets", state?.secrets.length ?? null, "Keys and grants"],
      ["providers", Cpu, "Providers", state?.providers.length ?? null, "Models and endpoints"],
      ["access", ShieldCheck, "Access", null, "People, roles and tokens"],
      ["help", CircleHelp, "Help", null, "How it works"],
    ] as const
  ).filter(([key]) => (key === "access" ? isAdmin : true));

  // The phone's bar: the four a person opens daily. Everything else is
  // configuration and lives one tap away in the sheet - seven icons across
  // 320px gave each 53px and a 10px label.
  const PRIMARY = ["instances", "usage", "activity"] as const;
  const mobilePrimary = allTabs.filter(([key]) => (PRIMARY as readonly string[]).includes(key));
  const mobileMore = allTabs.filter(([key]) => !(PRIMARY as readonly string[]).includes(key));
  const moreActive = mobileMore.some(([key]) => key === tab);
  const [moreOpen, setMoreOpen] = useState(false);
  // A phone held sideways is still a phone: the bottom bar, not the desktop
  // row. Width alone said otherwise and cost the terminal half its height.
  const [phoneLandscape, setPhoneLandscape] = useState(isPhoneLandscape);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(PHONE_LANDSCAPE);
    const sync = () => setPhoneLandscape(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const [view, setView] = useState<"cards" | "compact">(() => {
    try {
      return (localStorage.getItem("oc-sandbox-view") as any) || "cards";
    } catch {
      return "cards";
    }
  });
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [logsFor, setLogsFor] = useState<string | null>(null);
  const [pairFor, setPairFor] = useState<string | null>(null);
  const [shellFor, setShellFor] = useState<string | null>(() => shellRoute?.name ?? null);
  const [filesFor, setFilesFor] = useState<string | null>(null);
  const [sshFor, setSshFor] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [installEvent, setInstallEvent] = useState<any>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [Terminal, setTerminal] = useState<ComponentType<{
    name: string | null;
    onClose: () => void;
    session?: string;
    standalone?: boolean;
  }> | null>(null);
  const toastId = useRef(0);
  // The header button cycles light -> dark -> system. System is a real choice
  // (follow the OS, live), not the absence of one, so it needs a way in.
  const { theme, mode, choose: chooseTheme } = useTheme();
  // A two-way switch: follow the system, or pin the colour you are not looking
  // at. So a press is always visible. The rule lives in theme.js, where it is
  // tested.
  const cycleTheme = () => chooseTheme(nextMode(mode, theme));
  const other = theme === "dark" ? "light" : "dark";
  const themeTitle =
    mode === "system"
      ? `Following your system theme (${theme}). Click to keep the ${other} theme instead.`
      : `Keeping the ${mode} theme. Click to follow your system again.`;

  // The compact table is a desktop tool. On a phone, cards are the only
  // readable listing; the table's horizontal scroll is a last resort.
  useEffect(() => {
    if (window.matchMedia("(max-width: 639px)").matches) setView("cards");
  }, []);

  const toast = useCallback((kind: Toast["kind"], message: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  // The console is not a live view: it reads the cluster when it is opened
  // and when you ask it to. A dashboard that polls every few seconds spends
  // the api server's time on a page nobody is looking at.
  const [refreshing, setRefreshing] = useState(false);
  // cpu and ram on their own, refreshed on a timer. The page is still a
  // snapshot: this is the one number that is meant to move.
  const [live, setLive] = useState<State["system"] | null>(null);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      // Identity and state come from the same authenticated moment. Asking for
      // /api/me in a separate effect raced the login: on a cold load it ran
      // first, got a 401, and never tried again.
      const [next, who] = await Promise.all([api.state(), api.me().catch(() => null)]);
      setState(next);
      if (who) setMe({ name: who.name, role: who.role, capabilities: who.capabilities });
      setAuthRequired(false);
    } catch (e: any) {
      if (e?.status === 401) setAuthRequired(true);
      else toast("err", e.message || "Could not reach the console API");
    } finally {
      setRefreshing(false);
      setBooted(true);
    }
  }, [toast]);

  // Identity is loaded by refresh(), not by an effect of its own. It used to run
  // once on mount, before the password was accepted - so a fresh login left it
  // null, and an admin's Access tab only appeared after a manual reload.
  // Nothing to do here: a page that needs a login has no identity to show.
  useEffect(() => {
    if (authRequired) setMe(null);
  }, [authRequired]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const auth = () => setAuthRequired(true);
    window.addEventListener("oc-auth-required", auth);
    return () => window.removeEventListener("oc-auth-required", auth);
  }, []);

  useEffect(() => {
    const available = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event);
    };
    window.addEventListener("beforeinstallprompt", available);
    return () => window.removeEventListener("beforeinstallprompt", available);
  }, []);

  useEffect(() => {
    const updated = () => setUpdateReady(true);
    window.addEventListener("oc-console-update", updated);
    return () => window.removeEventListener("oc-console-update", updated);
  }, []);

  // Load xterm only when a shell is actually requested.
  useEffect(() => {
    if (!shellFor || Terminal) return;
    let cancelled = false;
    import("./components/TerminalPanel").then((module) => {
      if (!cancelled) setTerminal(() => module.TerminalPanel);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [shellFor, Terminal]);

  const install = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    setInstallEvent(null);
  };

  const login = async (username: string, password: string) => {
    await api.login(username, password);
    // Keep the login surface up until the first authenticated state arrives.
    await refresh();
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      setState(null);
      setAuthRequired(true);
    }
  };

  useEffect(() => {
    let timer = 0;
    const read = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        setLive((await api.system()).system);
      } catch {
        // A console that cannot read metrics keeps the last number.
      }
    };
    const start = () => {
      window.clearInterval(timer);
      if (!document.hidden) timer = window.setInterval(read, 15000);
    };
    const onVisibility = () => {
      if (document.hidden) {
        window.clearInterval(timer);
      } else {
        read();
        start();
      }
    };
    read();
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // "updated 14:32" - when the console last read the cluster. The clock
  // only moves when the console does.
  const updatedAt = (iso: string) => {
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return "";
    const today = new Date();
    const sameDay = then.toDateString() === today.toDateString();
    return sameDay
      ? then.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
      : then.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };

  const create = async (v: {
    name: string;
    model: string;
    password: string;
    provider: string;
    memory: string;
    persistent: boolean;
    memoryTools: boolean;
    archive: boolean;
  }) => {
    setBusy(true);
    try {
      const res = await api.createInstance({
        name: v.name,
        model: v.model || undefined,
        password: v.password || undefined,
        provider: v.provider || undefined,
        memory: v.memory || undefined,
        persistent: v.persistent || undefined,
        // Sent explicitly, not only when true: a false is a decision, and an
        // omitted field would silently mean yes.
        memoryTools: v.memoryTools,
        archive: v.archive,
      });
      toast("ok", `${res.name} is live - password ${res.password}`);
      setCreating(false);
      await refresh();
    } catch (e: any) {
      toast("err", e.message || "Could not create the instance");
    } finally {
      setBusy(false);
    }
  };

  const destroy = async (name: string) => {
    if (!confirm(`Destroy '${name}'? Everything it stores is deleted with it.`)) return;
    try {
      await api.destroyInstance(name);
      toast("ok", `${name} destroyed`);
      await refresh();
    } catch (e: any) {
      toast("err", e.message || "Could not destroy the instance");
    }
  };

  const hibernate = async (name: string) => {
    try {
      await api.hibernateInstance(name);
      toast("ok", `${name} is asleep - its storage is kept until destroy`);
      await refresh();
    } catch (e: any) {
      toast("err", e.message || "Could not hibernate the instance");
    }
  };

  // Upgrading restarts the pod, so it asks first - and says which way the
  // version is moving, because a major bump is the one worth a second look.
  const upgrade = async (name: string) => {
    const row = instances.find((i) => i.name === name);
    const from = row?.opencodeVersion || "unknown";
    const to = state?.newestVersion || "the newest version";
    if (
      !window.confirm(
        `Move ${name} from OpenCode ${from} to ${to}?\n\n` +
          "The pod is replaced, so anything running in it stops and open shells close. " +
          "The old version is put back automatically if the new one does not start.",
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const r = await api.upgradeInstance(name);
      toast("ok", `${name} is on OpenCode ${r.to} (was ${r.from})`);
      await refresh();
    } catch (e: any) {
      // A failed upgrade was rolled back; say so rather than a bare error.
      toast("err", e.message || `Could not upgrade ${name}`);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const wake = async (name: string) => {
    try {
      await api.wakeInstance(name);
      toast("ok", `${name} is waking up`);
      setTimeout(refresh, 2000);
    } catch (e: any) {
      toast("err", e.message || "Could not wake the instance");
    }
  };

  const restart = async (name: string) => {
    try {
      const res = await fetch(`/api/instances/${encodeURIComponent(name)}/restart`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      toast(
        body?.sessions === "lost" ? "info" : "ok",
        body?.sessions === "lost"
          ? `${name} restarting - the session history goes with the pod`
          : `${name} restarting - the sessions stay`,
      );
      setTimeout(refresh, 2500);
    } catch (e: any) {
      toast("err", e.message || "Could not restart the instance");
    }
  };

  const duplicate = async (source: string) => {
    const suggestion = `${source}-copy`;
    const name = prompt(
      `Duplicate '${source}' as which instance?`,
      suggestion,
    );
    if (!name) return;
    try {
      const res = await api.duplicateInstance(source, name.trim());
      toast("ok", `${res.name} duplicated - password ${res.password}`);
      await refresh();
    } catch (e: any) {
      toast("err", e.message || "Could not duplicate the instance");
    }
  };

  const downloadKey = async (name: string) => {
    try {
      await api.downloadKey(name);
      toast("ok", `The key for ${name} is downloading - keep it safe`);
    } catch (e: any) {
      toast("err", e.message || "Could not download the key");
    }
  };

  const saveSecret = async (name: string, body: any) => {
    try {
      await api.saveSecret(name, body);
      toast("ok", `Secret ${name} saved`);
      await refresh();
    } catch (e: any) {
      toast("err", e.message || "Could not save the secret");
      throw e;
    }
  };

  const saveProvider = async (id: string, body: any) => {
    try {
      const result = await api.saveProvider(id, body);
      if (result.refresh && !result.refresh.ok) {
        toast(
          "err",
          `Provider ${id} saved, but its models could not be read: ${
            result.refresh.error || "unknown error"
          }`,
        );
      } else {
        const count = result.refresh?.count;
        toast(
          "ok",
          `Provider ${id} saved${typeof count === "number" ? ` - ${count} models` : ""}`,
        );
      }
      await refresh();
      return result;
    } catch (e: any) {
      toast("err", e.message || "Could not save the provider");
      throw e;
    }
  };

  const testProvider = async (body: any) => {
    // A test is read-only: do not refresh the whole state (which can trigger
    // discovery and write models) just to show the result in the form.
    return api.testProvider(body);
  };

  const refreshProvider = async (id: string) => {
    try {
      const result = await api.refreshProvider(id);
      if (result.ok) {
        toast("ok", `${id}: ${result.count ?? 0} models`);
      } else {
        toast("err", `${id}: ${result.error || "models could not be read"}`);
      }
      await refresh();
      return result;
    } catch (e: any) {
      toast("err", e.message || "Could not refresh the provider models");
      throw e;
    }
  };

  const refreshProviders = async () => {
    try {
      const { results } = await api.refreshProviders();
      const failed = results.filter((r) => !r.ok);
      const total = results.reduce((n, r) => n + (r.count || 0), 0);
      if (failed.length) {
        toast(
          "err",
          `${results.length - failed.length}/${results.length} providers refreshed; ${
            failed[0].id
          }: ${failed[0].error || "failed"}`,
        );
      } else {
        toast("ok", `All ${results.length} providers refreshed - ${total} models`);
      }
      await refresh();
      return results;
    } catch (e: any) {
      toast("err", e.message || "Could not refresh the provider models");
      throw e;
    }
  };

  const deleteProvider = async (id: string) => {
    if (!confirm(`Remove the provider '${id}'?`)) return;
    try {
      await api.deleteProvider(id);
      toast("ok", `Provider ${id} removed`);
      await refresh();
    } catch (e: any) {
      toast("err", e.message || "Could not remove the provider");
    }
  };

  const deleteSecret = async (name: string) => {
    if (!confirm(`Remove the secret '${name}'?`)) return;
    try {
      await api.deleteSecret(name);
      toast("ok", `Secret ${name} removed`);
      await refresh();
    } catch (e: any) {
      toast("err", e.message || "Could not remove the secret");
    }
  };

  const instances = state?.instances || [];

  // With a dozen instances the list is a wall of names. The filter is local:
  // it narrows what is already on the page, and never asks the cluster again.
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);
  const shown = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return instances;
    return instances.filter((instance) => {
      const hay = [
        instance.name,
        instance.phase,
        instance.username,
        instance.opencodeVersion,
        instance.version,
        instance.model,
        instance.provider,
        instance.lastSession,
        instance.memoryLimit,
        instance.nodePort,
        instance.sshPort,
        ...instance.ports.map((p) => `${p.label} ${p.port}`),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [instances, query]);
  const filtering = query.trim().length > 0;

  const focusSearch = () => {
    if (window.matchMedia("(max-width: 639px)").matches) {
      mobileSearchRef.current?.focus();
    } else {
      setSearchOpen(true);
      searchRef.current?.focus();
    }
  };

  // "/" jumps to the filter, Escape clears it. Both are ignored while typing
  // somewhere else, so the shortcut never steals a slash from a real field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing =
        !!el &&
        (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        focusSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The field exists only while it is open; the focus follows the opening.
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  const switchView = (next: "cards" | "compact") => {
    setView(next);
    try {
      localStorage.setItem("oc-sandbox-view", next);
    } catch {
      // private mode, never mind
    }
  };

  // The PWA shortcut "New instance" opens with ?new=1.
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get("new") === "1") {
        setCreating(true);
      }
    } catch {}
  }, []);

  if (authRequired) {
    return <Login onLogin={login} />;
  }

  if (!booted) {
    return (
      <div className="min-h-[100dvh] bg-desk p-3 flex items-center justify-center">
        <div className="sheet sheet-shadow bg-paper p-6 text-center">
          <div className="flex justify-center">
            <Mark size={22} />
          </div>
          <p className="label mt-3 animate-pulse">Loading console</p>
        </div>
      </div>
    );
  }

  // A shell window is the terminal and nothing else. It still went through the
  // login and boot above, so the cookie is real; what it skips is the dashboard.
  if (shellRoute) {
    return Terminal ? (
      <Terminal
        name={shellRoute.name}
        session={shellRoute.session || undefined}
        standalone
        onClose={() => window.close()}
      />
    ) : (
      <div className="min-h-[100dvh] bg-terminal" />
    );
  }

  return (
    <div className="app-shell min-h-full bg-desk p-3 pb-24 sm:p-5">
      <div className="mx-auto max-w-6xl bg-paper border border-ink">
        {/* masthead */}
        <header
          className={`px-4 sm:px-6 flex flex-col ${
            phoneLandscape ? "py-1.5 gap-1.5" : "py-4 gap-3"
          }`}
        >
          <div className="flex items-center gap-3 min-w-0 w-full">
            <div className="flex items-center gap-3 min-w-0">
              <Mark size={26} />
              <div className="leading-tight min-w-0">
                <h1
                  className={`font-bold text-ink tracking-tight truncate ${
                    phoneLandscape ? "text-[13px]" : "text-[16px]"
                  }`}
                >
                  OpenCode Sandbox
                </h1>
                <p
                  className={`font-mono text-[10px] text-muted tracking-wide truncate ${
                    phoneLandscape ? "hidden" : ""
                  }`}
                >
                  {state?.namespace || "..."}
                  {state?.refreshedAt ? (
                    <span title={new Date(state.refreshedAt).toLocaleString()}>
                      {" "}
                      · updated {updatedAt(state.refreshedAt)}
                    </span>
                  ) : null}
                </p>
              </div>
            </div>

            <div className={`${phoneLandscape ? "hidden" : "hidden sm:flex"} flex-1 min-w-0 items-center justify-end gap-2`}>
              {tab === "instances" && instances.length > 0 ? (
                <>
                  <motion.div
                    initial={false}
                    animate={{ width: searchOpen ? 236 : 36 }}
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                    className="search-shell relative flex items-center h-9 shrink-0 overflow-hidden border border-ink bg-paper focus-within:bg-chip transition-colors duration-100"
                  >
                    <button
                      onClick={() => {
                        if (searchOpen) searchRef.current?.focus();
                        else setSearchOpen(true);
                      }}
                      title="Filter instances (/)"
                      aria-label="Filter instances"
                      aria-expanded={searchOpen}
                      className="h-full w-9 shrink-0 grid place-items-center text-ink hover:bg-tint transition-colors duration-100"
                    >
                      <Search size={13} />
                    </button>
                    <input
                      ref={searchRef}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setQuery("");
                          setSearchOpen(false);
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={() => {
                        if (!query.trim()) setSearchOpen(false);
                      }}
                      tabIndex={searchOpen ? 0 : -1}
                      aria-hidden={!searchOpen}
                      placeholder="Filter by name, state or port"
                      aria-label="Filter instances"
                      className="h-full w-full min-w-0 bg-transparent pr-7 font-mono text-[12px] text-ink placeholder:text-faint outline-none"
                    />
                    {filtering ? (
                      <button
                        onClick={() => {
                          setQuery("");
                          searchRef.current?.focus();
                        }}
                        title="Clear the filter"
                        aria-label="Clear the filter"
                        className="absolute right-0 top-0 h-full w-7 grid place-items-center bg-chip text-muted hover:text-ink"
                      >
                        <X size={12} />
                      </button>
                    ) : null}
                  </motion.div>
                  {filtering ? (
                    <motion.span
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="font-mono text-[11px] text-muted whitespace-nowrap"
                      aria-live="polite"
                    >
                      {shown.length} of {instances.length}
                    </motion.span>
                  ) : null}
                  <button
                    onClick={() => switchView(view === "cards" ? "compact" : "cards")}
                    title={view === "cards" ? "Compact view" : "Card view"}
                    aria-label={view === "cards" ? "Switch to the compact view" : "Switch to cards"}
                    className="hidden sm:grid px-2.5 h-9 place-items-center border border-ink bg-paper text-ink hover:bg-tint transition-colors duration-100"
                  >
                    {view === "cards" ? <Rows3 size={13} /> : <LayoutGrid size={13} />}
                  </button>
                </>
              ) : null}

              <button
                onClick={refresh}
                title="Read the cluster again"
                aria-label="Refresh"
                className="relative px-2.5 h-9 grid place-items-center border border-ink bg-paper text-ink hover:bg-tint transition-colors duration-100"
              >
                <RefreshCw
                  size={13}
                  className={refreshing ? "animate-spin" : undefined}
                />
              </button>
              {state?.system ? (
                <span
                  className="hidden md:inline font-mono text-[11px] text-muted whitespace-nowrap"
                  title={`${(live || state.system).pods} pods in this namespace, read every fifteen seconds\nThe node's own totals are cluster scoped, and the console is not allowed to read those.`}
                >
                  cpu {(((live || state.system).cpuMillicores || 0) / 1000).toFixed(2)} · ram{" "}
                  {(((live || state.system).memoryBytes || 0) / 1024 ** 3).toFixed(1)}G
                </span>
              ) : null}
              <button
                onClick={cycleTheme}
                title={themeTitle}
                aria-label={`Theme: ${mode === "system" ? "system" : mode}`}
                className="px-2.5 h-9 grid place-items-center border border-ink bg-paper text-ink hover:bg-tint transition-colors duration-100"
              >
                {theme === "dark" ? <Moon size={13} /> : <Sun size={13} />}
                {mode === "system" ? (
                  <span aria-hidden className="absolute -bottom-0.5 -right-0.5 h-1.5 w-1.5 bg-accent" />
                ) : null}
              </button>
              {installEvent ? (
                <Button variant="subtle" size="sm" onClick={install} className="hidden lg:inline-flex">
                  <Download size={13} />
                  Install app
                </Button>
              ) : null}
              <button
                onClick={() => setCreating(true)}
                className="flex items-center gap-2 bg-accent text-paper border border-accent px-3.5 h-9 text-[13px] font-medium hover:bg-ink hover:border-ink transition-colors duration-100"
              >
                <Plus size={13} />
                New instance
              </button>
            </div>
          </div>

          {/* The same list the phone projects: allTab's order is the order of
              the row, so a destination added once appears everywhere. */}
          <nav className={`nav-desktop ${phoneLandscape ? "hidden" : "hidden sm:flex"} flex-wrap items-stretch`}>
            {allTabs.map(([key, Icon, label, count]) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={`flex items-center gap-2 border border-ink px-3.5 h-9 text-[13px] font-medium transition-colors duration-100 -ml-px first:ml-0 ${
                    active
                      ? "bg-solid text-solid-ink relative z-10"
                      : "bg-paper text-ink hover:bg-tint"
                  }`}
                >
                  <Icon size={13} />
                  {label}
                  {count !== null ? (
                    <span
                      className={`font-mono text-[11px] ${active ? "text-paper/70" : "text-muted"}`}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div
            className={`${phoneLandscape ? "" : "sm:hidden"} w-full ${
              phoneLandscape
                ? "flex items-center gap-1.5 [&>div:first-child]:flex-1 [&>div:first-child]:min-w-0"
                : "space-y-2"
            }`}
          >
            {tab === "instances" && instances.length > 0 ? (
              <div className="search-shell relative flex items-center overflow-hidden border border-ink bg-paper focus-within:bg-chip transition-colors duration-100">
                <span className="pl-3 pr-1 text-muted">
                  <Search size={14} />
                </span>
                <input
                  ref={mobileSearchRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuery("");
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="Filter by name, state or port"
                  aria-label="Filter instances"
                  className="h-full min-h-9 w-full min-w-0 bg-transparent pr-2 font-mono text-[12px] text-ink placeholder:text-faint outline-none"
                />
                {filtering ? (
                  <button
                    onClick={() => {
                      setQuery("");
                      mobileSearchRef.current?.focus();
                    }}
                    title="Clear the filter"
                    aria-label="Clear the filter"
                    className="h-full w-11 shrink-0 grid place-items-center bg-chip text-muted hover:text-ink"
                  >
                    <X size={13} />
                  </button>
                ) : null}
              </div>
            ) : null}
            <div
              className={`grid gap-1.5 ${
                phoneLandscape ? "grid-cols-[auto_auto_auto]" : "grid-cols-[auto_auto_1fr]"
              }`}
            >
              <Button
                variant="subtle"
                size="sm"
                onClick={refresh}
                title="Refresh"
                label="Refresh"
                iconOnly
              >
                <RefreshCw size={14} className={refreshing ? "animate-spin" : undefined} />
              </Button>
              <Button
                variant="subtle"
                size="sm"
                onClick={cycleTheme}
                title={themeTitle}
                label={`Theme: ${mode === "system" ? "system" : mode}`}
                iconOnly
              >
                {theme === "dark" ? <Moon size={14} /> : <Sun size={14} />}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setCreating(true)}
                className={phoneLandscape ? "" : "w-full"}
                iconOnly={phoneLandscape}
                label="New instance"
                title="New instance"
              >
                <Plus size={14} />
                {phoneLandscape ? null : "New instance"}
              </Button>
            </div>
          </div>
        </header>

        {/* the dotted rule */}
        <div className="border-t border-dashed border-faint" />

        <main className="px-4 sm:px-6 py-6">
        <AnimatePresence mode="wait">
          {tab === "instances" ? (
            <motion.div
              key="instances"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.08 }}
            >
              {instances.length === 0 ? (
                <div className="sheet sheet-shadow bg-paper p-16 text-center">
                  <div className="mx-auto mb-5 w-12 h-12 grid place-items-center">
                    <Mark size={48} />
                  </div>
                  <h2 className="text-lg font-bold text-ink mb-1">No instances yet</h2>
                  <p className="text-[13px] text-muted mb-6 max-w-md mx-auto leading-relaxed">
                    Launch a disposable OpenCode agent server. It is up in a few seconds and
                    keeps nothing once the pod is gone.
                  </p>
                  <Button onClick={() => setCreating(true)}>
                    <Plus size={14} />
                    New instance
                  </Button>
                </div>
              ) : (
                <>
                  {shown.length === 0 ? (
                    <div className="sheet bg-paper p-12 text-center">
                      <p className="text-[13px] text-muted mb-4">
                        No instance matches "{query.trim()}".
                      </p>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setQuery("");
                          focusSearch();
                        }}
                      >
                        Clear the filter
                      </Button>
                    </div>
                  ) : view === "compact" ? (
                    <InstanceTable
                      instances={shown}
                      sshUser={state?.sshUser || ""}
                      baseDomain={state?.baseDomain || ""}
                      onLogs={setLogsFor}
                      onDestroy={destroy}
                      onRestart={restart}
                      onHibernate={hibernate}
                      onWake={wake}
                      onDuplicate={duplicate}
                      onUpgrade={upgrade}
                      newestVersion={state?.newestVersion}
                      canWrite={can("instances:write")}
                      canPrompt={can("instances:prompt")}
                      onPair={setPairFor}
                      onDownloadKey={downloadKey}
                      onToast={toast}
                    />
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                      <AnimatePresence>
                        {shown.map((instance, i) => (
                          <InstanceCard
                            key={instance.name}
                            instance={instance}
                            index={i}
                            baseDomain={state?.baseDomain || ""}
                            onLogs={setLogsFor}
                            onDestroy={destroy}
                            onRestart={restart}
                            onHibernate={hibernate}
                            onWake={wake}
                            onDuplicate={duplicate}
                            onUpgrade={upgrade}
                            newestVersion={state?.newestVersion}
                            onPair={setPairFor}
                            onTerminal={setShellFor}
                            onFiles={setFilesFor}
                            onSsh={setSshFor}
                            onDownloadKey={downloadKey}
                            onToast={toast}
                          />
                        ))}
                      </AnimatePresence>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          ) : (
            <motion.div
              key={tab}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.08 }}
            >
              {tab === "secrets" ? (
                <Secrets
                  secrets={state?.secrets || []}
                  onSave={saveSecret}
                  onDelete={deleteSecret}
                />
              ) : tab === "usage" ? (
                <Usage />
              ) : tab === "activity" ? (
                <ActivityPanel onToast={toast} />
              ) : tab === "history" ? (
                <HistoryPanel onToast={toast} />
              ) : tab === "memory" ? (
                <MemoryPanel onToast={toast} me={me} />
              ) : tab === "access" ? (
                <AccessPanel onToast={toast} />
              ) : tab === "help" ? (
                <Help
                  baseDomain={state?.baseDomain}
                  namespace={state?.namespace}
                  version={state?.version}
                  onLogout={logout}
                />
              ) : (
                <Providers
                  providers={state?.providers || []}
                  presets={state?.presets || {}}
                  onSave={saveProvider}
                  onDelete={deleteProvider}
                  onTest={testProvider}
                  onRefresh={refreshProvider}
                  onRefreshAll={refreshProviders}
                />
              )}
            </motion.div>
          )}
        </AnimatePresence>
        </main>
      </div>

      <nav
        className={`${phoneLandscape ? "flex" : "sm:hidden"} fixed inset-x-0 bottom-0 z-40 bg-paper border-t border-ink pb-[env(safe-area-inset-bottom)]`}
        aria-label="Sections"
      >
        <div className="grid grid-cols-4">
          {mobilePrimary.map(([key, Icon, label]) => {
            const active = tab === key;
            return (
              <button
                key={key}
                onClick={() => setTab(key)}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center justify-center gap-1 border-t-2 py-2.5 text-[11px] font-medium transition-colors duration-100 ${
                  active
                    ? "border-accent text-accent bg-tint"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                <Icon size={19} />
                {label}
              </button>
            );
          })}
          {/* Everything else, one tap away, with a dot when the view behind the
              sheet is the one you are looking at - otherwise the bar would
              claim you are on Instances while reading Secrets. */}
          <button
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            className={`relative flex flex-col items-center justify-center gap-1 border-t-2 py-2.5 text-[11px] font-medium transition-colors duration-100 ${
              moreActive
                ? "border-accent text-accent bg-tint"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            <MoreHorizontal size={19} />
            More
            {moreActive ? (
              <span className="absolute top-1.5 right-1/2 translate-x-4 h-1.5 w-1.5 rounded-full bg-accent" />
            ) : null}
          </button>
        </div>
      </nav>

      <MobileMore
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        current={tab}
        onPick={(key) => setTab(key as typeof tab)}
        items={mobileMore.map(([key, icon, label, count, hint]) => ({
          key,
          icon,
          label,
          count,
          hint,
        }))}
      />

      <NewInstance
        open={creating}
        onClose={() => !busy && setCreating(false)}
        models={state?.models || []}
        providers={state?.providers || []}
        onCreate={create}
        busy={busy}
      />
      <LogDrawer name={logsFor} onClose={() => setLogsFor(null)} />
      {shellFor && Terminal ? (
        <Terminal name={shellFor} onClose={() => setShellFor(null)} />
      ) : null}
      <SshPanel
        name={sshFor}
        host={state?.baseDomain || ""}
        port={instances.find((i) => i.name === sshFor)?.sshPort ?? null}
        onDownloadKey={downloadKey}
        onClose={() => setSshFor(null)}
      />

      <FilesPanel
        name={filesFor}
        onClose={() => setFilesFor(null)}
        onToast={toast}
      />
      <PairPanel
        name={pairFor}
        onClose={() => setPairFor(null)}
        onToast={toast}
      />
      {updateReady ? (
        <div className="fixed left-3 right-3 bottom-20 sm:left-auto sm:right-5 sm:bottom-5 z-[70] sheet sheet-shadow bg-paper p-3 flex items-center gap-3">
          <span className="text-[12px] text-ink flex-1">A new console version is ready.</span>
          <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
            <RefreshCw size={13} />
            Reload
          </Button>
        </div>
      ) : null}
      <Toasts toasts={toasts} />
    </div>
  );
}
