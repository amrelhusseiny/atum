import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ClipboardPaste,
  ExternalLink,
  Loader2,
  TerminalSquare,
  X,
} from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { copyText } from "../lib/copy";
import { Button } from "./ui";
import {
  DEFAULT_FONT,
  MARGIN,
  MIN_HEIGHT,
  MIN_WIDTH,
  clamp,
  clampFont,
  clampGeometry,
  defaultGeometry,
  parseGeometry,
} from "../../lib/shell-geometry.js";

// A real shell inside the instance, over the console's own relay.
//
// The output arrives as server sent events, the keystrokes are posted back.
// xterm does the rendering.
//
// On a desktop the panel is a window: drag the header, resize from any edge,
// and hand the live shell to a window of its own. A phone keeps the full-screen
// dialog, because a 320px sheet that can be dragged off the screen is worse than
// one that fills it.

type Geometry = { x: number; y: number; width: number; height: number };
type ResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const GEOMETRY_KEY = "atum.shell.geometry";
const FONT_KEY = "atum.shell.font";
const DESKTOP = "(min-width: 640px)";

// A pop-out is a real window with a name. Keeping the handle means a second
// press focuses it instead of navigating it (which would reload the page and
// drop the shell that is running in it).
const POPUPS = new Map<string, Window>();

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

function readGeometry(): Geometry {
  try {
    const stored = parseGeometry(localStorage.getItem(GEOMETRY_KEY), viewport());
    if (stored) return stored;
  } catch {}
  return defaultGeometry(viewport());
}

function saveGeometry(geometry: Geometry) {
  try {
    localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry));
  } catch {}
}

function readFont(): number {
  try {
    return clampFont(localStorage.getItem(FONT_KEY));
  } catch {
    return DEFAULT_FONT;
  }
}

const HANDLES: Array<[ResizeDir, string]> = [
  ["n", "top-0 left-3 right-3 h-1.5 cursor-ns-resize"],
  ["s", "bottom-0 left-3 right-3 h-1.5 cursor-ns-resize"],
  ["e", "right-0 top-3 bottom-3 w-1.5 cursor-ew-resize"],
  ["w", "left-0 top-3 bottom-3 w-1.5 cursor-ew-resize"],
  ["ne", "top-0 right-0 h-3 w-3 cursor-nesw-resize"],
  ["nw", "top-0 left-0 h-3 w-3 cursor-nwse-resize"],
  ["se", "bottom-0 right-0 h-3 w-3 cursor-nwse-resize"],
  ["sw", "bottom-0 left-0 h-3 w-3 cursor-nwse-resize"],
];

export function TerminalPanel({
  name,
  session: attach,
  standalone = false,
  onClose,
}: {
  name: string | null;
  /** Attach to a relay session that is already open (the pop-out handoff). */
  session?: string;
  /** Fill a window of its own: no scrim, no drag; closing closes the tab. */
  standalone?: boolean;
  onClose: () => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const session = useRef<string | null>(null);
  const source = useRef<EventSource | null>(null);
  // Set while a pop-out is taking the live session over: the opener must not
  // send the DELETE its unmount would otherwise send.
  const handoff = useRef(false);
  const resizeTimer = useRef<number | null>(null);
  const [state, setState] = useState<"starting" | "ready" | "error">("starting");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [hint, setHint] = useState("");
  const helper = useRef<HTMLTextAreaElement | null>(null);

  const [desktop, setDesktop] = useState(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia(DESKTOP).matches
      : false,
  );
  const [geometry, setGeometry] = useState<Geometry>(readGeometry);
  const [dragging, setDragging] = useState<null | "move" | ResizeDir>(null);
  const geometryRef = useRef(geometry);
  geometryRef.current = geometry;

  const [fontSize, setFontSize] = useState(readFont);
  const fontRef = useRef(fontSize);
  fontRef.current = fontSize;

  const floating = desktop && !standalone;

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(DESKTOP);
    const sync = () => setDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // A window restored onto a smaller display must come back inside it.
  useEffect(() => {
    const onResize = () => setGeometry((current) => clampGeometry(current, viewport()));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Right click paste, on plain HTTP.
  //
  // A page served over http:// may not read the clipboard: the clipboard api
  // needs a secure context and document.execCommand("paste") is blocked. The
  // browser itself may still paste, but only into a real text field and only
  // when the user picks "Paste" from its own menu.
  //
  // So the right click is pointed at a tiny textarea that sits under the
  // cursor: the browser's menu then belongs to that field, and its "Paste"
  // hands us the text in a paste event, which goes straight into the shell.
  // The same field carries the terminal's selection, so "Copy" works too.
  const showHelper = (x: number, y: number, fill: boolean) => {
    let el = helper.current;
    if (!el) {
      el = document.createElement("textarea");
      el.setAttribute("aria-hidden", "true");
      el.setAttribute("autocomplete", "off");
      el.style.cssText =
        "position:fixed;width:2px;height:2px;padding:0;border:0;outline:0;" +
        "opacity:0;z-index:9999;resize:none;overflow:hidden;";
      el.addEventListener("paste", (e) => {
        e.preventDefault();
        const text = e.clipboardData?.getData("text") ?? "";
        if (text) term.current?.paste(text);
        el!.value = "";
        // The helper took the focus, so give it back to the terminal.
        term.current?.focus();
      });
      document.body.appendChild(el);
      helper.current = el;
    }
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    el.style.pointerEvents = "auto";
    if (fill) {
      // The browser's "Copy" copies what is selected in this field, so put
      // the terminal's selection in it.
      el.value = term.current?.getSelection() ?? "";
      el.focus();
      el.select();
    }
  };

  useEffect(() => {
    const el = helper.current;
    return () => el?.remove();
  }, []);

  const flashCopied = () => {
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // The clipboard is only readable by a page in a secure context. Over https
  // the paste can be done in one go, over http the browser's own menu does
  // it.
  const paste = async () => {
    if (!window.isSecureContext || !navigator.clipboard?.readText) {
      setHint("Right click in the terminal and choose Paste");
      setTimeout(() => setHint(""), 4000);
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text) term.current?.paste(text);
    } catch {
      setHint("Right click in the terminal and choose Paste");
      setTimeout(() => setHint(""), 4000);
    }
  };

  const send = (data: string) => {
    term.current?.input(data);
  };

  const zoom = (delta: number) => {
    const next = clampFont(fontSize + delta);
    if (next === fontSize) return;
    setFontSize(next);
    try {
      localStorage.setItem(FONT_KEY, String(next));
    } catch {}
    if (term.current) {
      term.current.options.fontSize = next;
      try {
        fit.current?.fit();
      } catch {}
    }
  };

  const close = useCallback(() => {
    if (!standalone) {
      onClose();
      return;
    }
    // A window the console opened can close itself. One opened from the
    // address bar cannot, so say what to do instead of doing nothing.
    window.close();
    window.setTimeout(() => {
      if (document.hidden) return;
      setHint("This tab was opened directly - close it to end the shell");
      window.setTimeout(() => setHint(""), 6000);
    }, 250);
  }, [standalone, onClose]);

  useEffect(() => {
    if (!name) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [name, close]);

  useEffect(() => {
    if (!standalone || !name) return;
    const previous = document.title;
    document.title = `Shell in ${name}`;
    return () => {
      document.title = previous;
    };
  }, [standalone, name]);

  useEffect(() => {
    if (!name) return;
    let cancelled = false;
    let opening = 0;

    const start = async () => {
      setState("starting");
      setError("");
      // Measure first, then open the shell at that size.
      //
      // The other order - guess a size, open the pty, then correct it - draws
      // the TUI's first frame for the guess, which on a phone is a very wrong
      // width. xterm can be laid out before any pty exists, so the real
      // geometry is known before the shell is ever created.
      const el = holder.current;
      if (!el) return;
      const t = new Terminal({
        // A full-screen TUI positions the cursor itself. Converting every
        // line feed to carriage-return line feed moves the cursor to column
        // zero mid-row and smears the layout; xterm knows what a bare line
        // feed means for a terminal.
        convertEol: false,
        cursorBlink: true,
        fontSize: fontRef.current,
        fontFamily:
          '"Berkeley Mono", "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace',
        theme: {
          background: "#000000",
          foreground: "#e7eaf2",
          cursor: "#3ddc97",
          selectionBackground: "#3ddc9733",
          black: "#12141b",
          red: "#fb7185",
          green: "#3ddc97",
          yellow: "#fde68a",
          blue: "#7aa2f7",
          magenta: "#c4a7f7",
          cyan: "#67d5e8",
          white: "#e7eaf2",
        },
      });
      const f = new FitAddon();
      t.loadAddon(f);
      t.open(el);
      term.current = t;
      fit.current = f;
      try {
        f.fit();
      } catch {}

      let id = attach || "";
      if (!id) {
        const res = await fetch(`/api/instances/${encodeURIComponent(name)}/terminal`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cols: t.cols, rows: t.rows }),
        });
        const body = await res.json();
        if (cancelled) {
          // The panel closed while the shell was opening: close it again.
          term.current?.dispose();
          term.current = null;
          fit.current = null;
          if (body.session) {
            fetch(`/api/instances/${encodeURIComponent(name)}/terminal`, {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ session: body.session }),
            }).catch(() => {});
          }
          return;
        }
        if (!res.ok) {
          setError(body.error || "could not open a terminal");
          setState("error");
          return;
        }
        id = body.session;
      }
      session.current = id;

      // xterm reports its own geometry changes, which is the accurate source:
      // the fit addon rounds and the font metrics are its. A drag fires this
      // on every frame; one request per pause is enough for the pty.
      t.onResize(({ cols, rows }) => {
        const sid = session.current;
        if (!sid) return;
        if (resizeTimer.current) window.clearTimeout(resizeTimer.current);
        resizeTimer.current = window.setTimeout(() => {
          resizeTimer.current = null;
          fetch(`/api/instances/${encodeURIComponent(name)}/terminal/resize`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ session: sid, cols, rows }),
          }).catch(() => {});
        }, 120);
      });

      t.onData((data) => {
        const sid = session.current;
        if (!sid) return;
        fetch(`/api/instances/${encodeURIComponent(name)}/terminal/input`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: sid, data }),
        }).catch(() => {});
      });

      // Copy as soon as something is selected.
      t.onSelectionChange(() => {
        const selected = t.getSelection();
        if (!selected) return;
        copyText(selected).then((ok) => {
          if (ok) flashCopied();
        });
      });

      const events = new EventSource(
        `/api/instances/${encodeURIComponent(name)}/terminal?session=${encodeURIComponent(id)}`,
      );
      source.current = events;
      opening = window.setTimeout(() => {
        if (cancelled || events.readyState === EventSource.OPEN) return;
        setState("error");
        setError(
          attach
            ? "the shell this window was carrying has closed"
            : "the shell did not connect",
        );
      }, 8000);
      events.onopen = () => {
        if (cancelled) return;
        window.clearTimeout(opening);
        setState("ready");
      };
      events.onmessage = (e) => {
        try {
          t.write(JSON.parse(e.data));
        } catch {}
      };
      events.addEventListener("close", () => {
        t.write("\r\n\x1b[90m[the terminal closed]\x1b[0m\r\n");
      });
      // A dropped stream reconnects on its own; only a closed one is an error.
      events.onerror = () => {
        if (!cancelled && events.readyState === EventSource.CLOSED) {
          setState("error");
          setError("the shell closed");
        }
      };
    };

    start();

    // Fit, then tell the shell. xterm's own onResize reports the size, so the
    // relay lives in one place: fit here, and let onResize do the telling.
    const onResize = () => {
      try {
        fit.current?.fit();
      } catch {}
    };
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    // The window is not the only thing that changes the box: a dialog that
    // grows, a rotation, a mobile keyboard, or the user dragging a corner all
    // resize the element itself.
    const observer = new ResizeObserver(onResize);
    observer.observe(holder.current?.parentElement || holder.current!);

    return () => {
      cancelled = true;
      window.clearTimeout(opening);
      if (resizeTimer.current) {
        window.clearTimeout(resizeTimer.current);
        resizeTimer.current = null;
      }
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
      observer.disconnect();
      source.current?.close();
      try {
        term.current?.dispose();
      } catch {}
      const s = session.current;
      session.current = null;
      // A handoff is the one unmount that must leave the pty alive: the new
      // window is about to attach to it. If the pop-out never comes up, the
      // idle reaper closes it within a minute.
      if (s && !handoff.current) {
        fetch(`/api/instances/${encodeURIComponent(name)}/terminal`, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: s }),
        }).catch(() => {});
      }
    };
  }, [name, attach]);

  const beginMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!floating || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-no-drag]")) return;
    event.preventDefault();
    const el = event.currentTarget;
    const start = { ...geometryRef.current };
    const px = event.clientX;
    const py = event.clientY;
    let latest = start;
    el.setPointerCapture(event.pointerId);
    setDragging("move");
    const move = (ev: PointerEvent) => {
      latest = clampGeometry(
        {
          ...start,
          x: start.x + ev.clientX - px,
          y: start.y + ev.clientY - py,
        },
        viewport(),
      );
      setGeometry(latest);
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      setDragging(null);
      saveGeometry(latest);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const beginResize = (dir: ResizeDir, event: React.PointerEvent<HTMLElement>) => {
    if (!floating || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const el = event.currentTarget;
    const start = { ...geometryRef.current };
    const px = event.clientX;
    const py = event.clientY;
    const right = start.x + start.width;
    const bottom = start.y + start.height;
    const room = viewport();
    let latest = start;
    el.setPointerCapture(event.pointerId);
    setDragging(dir);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - px;
      const dy = ev.clientY - py;
      let x = start.x;
      let y = start.y;
      let r = right;
      let b = bottom;
      // Clamp the edges, not the rectangle: dragging the left edge past the
      // minimum must stop the edge, not jump the whole window.
      if (dir.includes("e")) r = clamp(right + dx, start.x + MIN_WIDTH, room.width - MARGIN);
      if (dir.includes("s")) b = clamp(bottom + dy, start.y + MIN_HEIGHT, room.height - MARGIN);
      if (dir.includes("w")) x = clamp(start.x + dx, MARGIN, right - MIN_WIDTH);
      if (dir.includes("n")) y = clamp(start.y + dy, MARGIN, bottom - MIN_HEIGHT);
      latest = { x, y, width: r - x, height: b - y };
      setGeometry(latest);
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      setDragging(null);
      saveGeometry(latest);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const recenter = () => {
    if (!floating) return;
    const next = defaultGeometry(viewport());
    setGeometry(next);
    saveGeometry(next);
  };

  const popOut = () => {
    if (!name) return;
    const sid = session.current;
    // The key includes the session: a second shell for the same instance is a
    // different pty, and focusing the first window would strand it. The same
    // session (a repeated click) still focuses its own window.
    const key = `${name}:${sid || "new"}`;
    const existing = POPUPS.get(key);
    if (existing && !existing.closed) {
      existing.focus();
      return;
    }
    if (existing) POPUPS.delete(key);
    const screenW = window.screen?.availWidth || 1280;
    const screenH = window.screen?.availHeight || 900;
    const width = Math.min(1100, Math.max(720, Math.round(screenW * 0.66)));
    const height = Math.min(760, Math.max(480, Math.round(screenH * 0.72)));
    const left = Math.max(0, Math.round((screenW - width) / 2));
    const top = Math.max(0, Math.round((screenH - height) / 2));
    const url = `/shell/${encodeURIComponent(name)}${
      sid ? `?session=${encodeURIComponent(sid)}` : ""
    }`;
    const win = window.open(
      url,
      `atum-shell-${name}-${sid || "new"}`,
      `popup=yes,width=${width},height=${height},left=${left},top=${top}`,
    );
    if (!win) {
      setHint("The browser blocked the window");
      setTimeout(() => setHint(""), 4000);
      return;
    }
    POPUPS.set(key, win);
    if (sid) handoff.current = true;
    onClose();
  };

  const header = (
    <header
      onPointerDown={floating ? beginMove : undefined}
      onDoubleClick={
        floating
          ? (event) => {
              if ((event.target as HTMLElement).closest("[data-no-drag]")) return;
              recenter();
            }
          : undefined
      }
      className={`flex items-center gap-2 px-3 min-h-11 py-1 border-b rule-faint shrink-0 ${
        floating ? "cursor-move touch-none" : ""
      }`}
    >
      <TerminalSquare size={14} className="text-accent shrink-0" />
      <span className="text-[13px] text-ink truncate">Shell in {name}</span>
      {state === "starting" ? (
        <Loader2 size={13} className="text-muted animate-spin shrink-0" />
      ) : null}
      {copied ? <span className="label text-accent shrink-0">copied</span> : null}
      <div className="flex-1" />
      {hint ? <span className="label text-signal truncate">{hint}</span> : null}
      <span className="label hidden lg:inline shrink-0">select to copy - right click to paste</span>
      <span className="flex items-center gap-1 shrink-0" data-no-drag>
        <Button
          variant="subtle"
          size="sm"
          onClick={() => zoom(-1)}
          disabled={fontSize <= 10}
          title="Smaller text"
        >
          A−
        </Button>
        <Button
          variant="subtle"
          size="sm"
          onClick={() => zoom(1)}
          disabled={fontSize >= 18}
          title="Larger text"
        >
          A+
        </Button>
        <Button variant="subtle" size="sm" onClick={paste} title="Paste">
          <ClipboardPaste size={14} />
        </Button>
        {standalone ? null : (
          <Button
            variant="subtle"
            size="sm"
            onClick={popOut}
            title="Open this shell in a window of its own"
          >
            <ExternalLink size={14} />
          </Button>
        )}
        <Button
          variant="subtle"
          size="sm"
          onClick={close}
          title={standalone ? "Close this window" : "Close"}
        >
          <X size={14} />
        </Button>
      </span>
    </header>
  );

  const keyBar = (
    <div className="sm:hidden flex gap-1 overflow-x-auto px-2 py-1.5 border-b rule-faint bg-paper shrink-0">
      {[
        ["Esc", "\x1b"],
        ["Tab", "\t"],
        ["Ctrl+C", "\x03"],
        ["←", "\x1b[D"],
        ["↑", "\x1b[A"],
        ["↓", "\x1b[B"],
        ["→", "\x1b[C"],
      ].map(([label, data]) => (
        <Button
          key={label}
          variant="subtle"
          size="sm"
          onClick={() => send(data)}
          title={label}
        >
          {label}
        </Button>
      ))}
      <Button variant="subtle" size="sm" onClick={paste} title="Paste">
        <ClipboardPaste size={14} />
        Paste
      </Button>
    </div>
  );

  const terminal = (
    <div
      className="flex-1 min-h-0 bg-terminal p-2"
      onMouseDown={(e) => {
        if (e.button !== 2) return;
        // Put the browser's own context menu on a real text field, so that
        // "Paste" is on it. See showHelper.
        showHelper(e.clientX, e.clientY, true);
      }}
      onMouseMove={(e) => {
        if (e.buttons & 2) showHelper(e.clientX, e.clientY, false);
      }}
      onContextMenu={() => {
        // The browser shows its menu for the helper now. Let it go back out of
        // the way once the menu is on screen, so it does not swallow clicks
        // later on.
        window.setTimeout(() => {
          if (helper.current) helper.current.style.pointerEvents = "none";
        }, 250);
      }}
    >
      {error ? <p className="text-[13px] text-signal p-4">{error}</p> : null}
      <div ref={holder} className="h-full w-full" />
    </div>
  );

  const handles = floating ? (
    <>
      {HANDLES.map(([dir, classes]) => (
        <div
          key={dir}
          aria-hidden="true"
          className={`absolute z-20 touch-none ${classes}`}
          onPointerDown={(event) => beginResize(dir, event)}
        />
      ))}
    </>
  ) : null;

  if (standalone) {
    return (
      <div className="fixed inset-0 z-[65] flex flex-col bg-paper">
        {header}
        {keyBar}
        {terminal}
      </div>
    );
  }

  return (
    <AnimatePresence>
      {name ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.08 }}
          className="fixed inset-0 z-[65] flex items-center justify-center p-0 sm:p-4 bg-scrim"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.1 }}
            onClick={(e) => e.stopPropagation()}
            style={
              floating
                ? {
                    position: "fixed",
                    left: geometry.x,
                    top: geometry.y,
                    width: geometry.width,
                    height: geometry.height,
                  }
                : undefined
            }
            className={`sheet relative flex flex-col overflow-hidden ${
              floating ? "" : "dialog-panel w-full max-w-4xl"
            } ${dragging ? "select-none" : ""}`}
          >
            {handles}
            {header}
            {keyBar}
            {terminal}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
