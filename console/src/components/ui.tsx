import { AnimatePresence, motion } from "framer-motion";
import { MoreHorizontal, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

type ButtonVariant = "primary" | "ghost" | "danger" | "subtle" | "ink";
type ButtonSize = "sm" | "md";

// One class builder for buttons and button-like links. An anchor that looks
// like a button must get the same radius, height and hover language.
function buttonClasses({
  variant = "primary",
  size = "md",
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}) {
  const base =
    "button-like inline-flex items-center justify-center gap-1.5 font-medium transition-all duration-100 disabled:opacity-35 disabled:pointer-events-none select-none shrink-0";
  const sizes = {
    sm: "h-8 px-2.5 text-[12px]",
    md: "h-10 px-4 text-[13px]",
  };
  const variants = {
    primary:
      "bg-accent text-paper border border-accent hover:bg-ink hover:border-ink",
    ink:
      "bg-solid text-solid-ink border border-ink hover:bg-accent hover:text-paper hover:border-accent",
    ghost:
      "bg-paper text-ink border border-ink hover:bg-tint",
    subtle:
      "bg-paper text-ink border border-faint hover:border-ink hover:bg-tint",
    danger:
      "bg-paper text-signal border border-signal hover:bg-signal hover:text-paper",
  };
  return `${base} ${sizes[size]} ${variants[variant]} ${className}`;
}

// --- primitives -------------------------------------------------------------
export function Button({
  children,
  onClick,
  variant = "primary",
  size = "md",
  disabled,
  type = "button",
  className = "",
  title,
  label,
  iconOnly = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  title?: string;
  /** The accessible name, for a button that shows an icon only. */
  label?: string;
  /** Keep just the icon, and use `label` for the accessible name. */
  iconOnly?: boolean;
}) {
  const accessible = label || title;
  return (
    <button
      type={type}
      title={accessible}
      aria-label={iconOnly ? accessible : undefined}
      disabled={disabled}
      onClick={onClick}
      className={buttonClasses({ variant, size, className })}
    >
      {children}
    </button>
  );
}

// A link that is a button. Use this for "Open", downloads and any other <a>
// that must not break the platform shape tokens.
export function ButtonLink({
  href,
  children,
  variant = "subtle",
  size = "sm",
  className = "",
  title,
  target,
  rel,
  download,
  onClick,
}: {
  href: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  title?: string;
  target?: string;
  rel?: string;
  download?: string | boolean;
  onClick?: () => void;
}) {
  return (
    <a
      href={href}
      title={title}
      target={target}
      rel={rel}
      download={download}
      onClick={onClick}
      className={buttonClasses({ variant, size, className })}
    >
      {children}
    </a>
  );
}

export function Input({
  value,
  onChange,
  placeholder,
  type = "text",
  mono,
  autoFocus,
  disabled,
  onKeyDown,
  id,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  mono?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  id?: string;
  "aria-label"?: string;
}) {
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      value={value}
      type={type}
      autoFocus={autoFocus}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      className={`w-full h-10 px-3 bg-paper text-ink placeholder:text-faint border border-ink outline-none transition-colors duration-100 focus:bg-chip disabled:opacity-50 ${
        mono ? "font-mono" : ""
      }`}
    />
  );
}

export function Label({
  children,
  htmlFor,
}: {
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <label htmlFor={htmlFor} className="label block mb-2">
      {children}
    </label>
  );
}

// A field wires its label to its control. `children` receives the id so an
// Input (or textarea) carries it: a label that is not associated with anything
// is a label a screen reader cannot read.
export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode | ((id: string) => ReactNode);
  htmlFor?: string;
}) {
  const generated = useId();
  const id = htmlFor || `field-${generated.replace(/:/g, "")}`;
  return (
    <div className="mb-5">
      <Label htmlFor={id}>{label}</Label>
      {typeof children === "function" ? children(id) : children}
      {hint ? <p className="mt-2 text-[12px] text-muted leading-relaxed">{hint}</p> : null}
    </div>
  );
}


// --- slide over -------------------------------------------------------------
export function SlideOver({
  open,
  onClose,
  title,
  subtitle,
  closeOnBackdrop = true,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** Read-only panels close on a backdrop click; forms should not. */
  closeOnBackdrop?: boolean;
  children: ReactNode;
}) {
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.08 }}
            onClick={closeOnBackdrop ? onClose : undefined}
            className="fixed inset-0 z-40 bg-scrim"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 34, stiffness: 480 }}
            className="slideover-sheet fixed right-0 top-0 z-50 w-full max-w-[480px] bg-paper border-l border-ink flex flex-col"
          >
            <header className="flex items-start justify-between px-6 py-5 border-b rule">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
                {subtitle ? (
                  <p className="text-[12px] text-muted mt-1 leading-relaxed">{subtitle}</p>
                ) : null}
              </div>
              <Button variant="subtle" size="sm" onClick={onClose} title="Close">
                <X size={15} />
              </Button>
            </header>
            <div className="flex-1 overflow-y-auto px-6 py-6">{children}</div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

// --- toasts -----------------------------------------------------------------
export type Toast = { id: number; kind: "ok" | "err" | "info"; message: string };

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toast-stack fixed left-5 right-5 sm:left-auto sm:right-5 z-[60] flex flex-col gap-2 sm:items-end pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 16, scale: 0.98 }}
            transition={{ type: "spring", damping: 28, stiffness: 420 }}
            className={`sheet sheet-shadow-sm px-4 py-3 text-[13px] w-full sm:w-auto sm:max-w-sm pointer-events-auto ${
              t.kind === "err"
                ? "text-signal border-signal"
                : t.kind === "ok"
                  ? "text-accent"
                  : "text-ink"
            }`}
          >
            {t.message}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

// The state of an instance, as the console computed it. `health` is the single
// source of truth: the server decides (ready vs. restarting vs. crash looping),
// and this only paints it. Without a health object it falls back to the raw
// readiness, so an older server still renders.
const HEALTH_TONE: Record<string, string> = {
  ok: "text-accent border-accent",
  asleep: "text-muted border-ink",
  starting: "text-muted border-faint",
  degraded: "text-ink border-ink",
  crashloop: "text-signal border-signal",
  down: "text-signal border-signal",
};

export function StatusPill({
  ready,
  phase,
  hibernated = false,
  health,
}: {
  ready: boolean;
  phase: string;
  hibernated?: boolean;
  health?: { state: string; reason: string; since: string };
}) {
  const state = health?.state || (hibernated ? "asleep" : ready ? "ok" : "down");
  const label =
    state === "ok"
      ? "Ready"
      : state === "asleep"
        ? "Asleep"
        : state === "starting"
          ? "Starting"
          : state === "crashloop"
            ? "Crash looping"
            : state === "degraded"
              ? "Degraded"
              : phase === "Running"
                ? "Starting"
                : phase || "Down";

  const animated = state === "ok";
  const dot =
    state === "ok"
      ? "bg-accent"
      : state === "asleep"
        ? "bg-shade"
        : state === "starting" || state === "degraded"
          ? "bg-shade"
          : "bg-signal";

  return (
    <span
      className={`chip inline-flex items-center gap-2 border px-2 py-1 label ${HEALTH_TONE[state] || "text-muted border-faint"}`}
      title={health?.reason || undefined}
    >
      <span className="relative flex h-1.5 w-1.5">
        {animated && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-70" />
        )}
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dot}`} />
      </span>
      {label}
    </span>
  );
}

// A chip. There are three kinds, and they mean three different things:
// a state worth noticing (yellow), a state that is simply true (green),
// and metadata (the quiet grey).
export function Chip({
  children,
  tone,
  title,
}: {
  children: ReactNode;
  tone?: "chip" | "tint" | "signal" | "accent";
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`chip inline-flex items-center border px-1.5 py-0.5 font-mono text-[11px] ${
        tone === "chip"
          ? "bg-chip text-chip-ink border-ink"
          : tone === "signal"
            ? "bg-signal text-signal-ink border-signal"
            : tone === "accent"
              ? "bg-accent-soft text-accent border-accent"
              : "bg-tint text-muted border-faint"
      }`}
    >
      {children}
    </span>
  );
}

// The mark: Atum in profile wearing the Double Crown, simplified from
// docs/assets/brand/icon.svg for inline use. The silhouette follows the
// theme ink and the negative-space details follow the theme paper, so it
// stays legible on both backgrounds.
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      role="img"
      aria-label="Atum"
    >
      <path fill="var(--ink)" d="M98 104 C94 66 104 30 128 18 C150 7 174 16 182 44 C190 72 186 100 180 118 C190 150 192 185 188 214 L214 256 L46 256 L66 214 L84 214 L84 196 L96 188 Q88 182 90 174 L80 166 Q66 160 66 148 L82 128 Q88 112 98 104 Z" />
      <path fill="var(--paper)" d="M112 98 C110 58 120 30 140 28 C160 26 170 52 168 98 Z" />
      <path d="M104 114 C84 118 68 106 72 90 C75 79 88 78 92 88 C94 95 89 101 83 99" fill="none" stroke="var(--ink)" strokeWidth="9" strokeLinecap="round" />
      <path d="M92 118 L148 118 Q166 118 166 136 L166 150" fill="none" stroke="var(--paper)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
      <path fill="var(--paper)" d="M102 152 L118 139 L119 156 Z" />
      <path fill="var(--paper)" d="M126 146 Q142 137 158 146 Q143 157 126 146 Z" />
      <path d="M94 198 Q132 210 164 178" fill="none" stroke="var(--paper)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="88" y="208" width="20" height="7" fill="var(--paper)" />
      <path d="M58 224 A86 86 0 0 0 202 224" fill="none" stroke="var(--paper)" strokeWidth="13" strokeLinecap="round" />
    </svg>
  );
}

// --- the overflow menu -------------------------------------------------------
// A card has more actions than it should show at once. The primary ones stay
// visible; the rest live behind one button. This is that button and its panel.
//
// It is a real menu rather than a styled div: the trigger reports its state to
// assistive technology, Escape closes it, a click outside closes it, and focus
// goes back to the trigger afterwards. Without those it is a trap for anyone
// not using a mouse.
export type MenuItem = {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  title?: string;
  disabled?: boolean;
  /** A destructive action is set apart and coloured like one. */
  danger?: boolean;
};

export function MenuButton({
  items,
  label = "More actions",
}: {
  items: MenuItem[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  // Where to put the panel, in viewport coordinates. The trigger usually sits
  // in a narrow grid cell, so anchoring the panel to that cell pushes it off
  // the card; anchored to the viewport and clamped, it always fits.
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; up: boolean }>({
    left: 0,
    top: 0,
    up: false,
  });

  const place = () => {
    const el = trigger.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = 192; // w-48
    const margin = 8;
    // Keep the panel inside the viewport horizontally.
    const left = Math.min(
      Math.max(margin, r.right - width),
      Math.max(margin, window.innerWidth - width - margin),
    );
    const below = window.innerHeight - r.bottom;
    // Open upward when there is no room below, or more room above.
    const up = below < 280 && r.top > below;
    setPos(
      up
        ? { left, top: undefined, bottom: window.innerHeight - r.top + 4, up }
        : { left, top: r.bottom + 4, bottom: undefined, up },
    );
  };

  const toggle = () => {
    if (!open) place();
    setOpen((v) => !v);
  };

  // A rotated phone or a scrolled page moves the trigger out from under the
  // panel: keep it attached while it is open.
  useEffect(() => {
    if (!open) return;
    const onMove = () => place();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open]);

  // Escape, and a click anywhere else. The listener is only attached while the
  // menu is open, so a page full of cards costs nothing.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    const onClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panel.current?.contains(target) || trigger.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  const enabled = items.filter((i) => !i.disabled);
  if (!enabled.length) return null;

  return (
    // `relative` on the cell is what the panel anchors to, and the cells in a
    // card's action grid are narrow - so the panel is positioned against the
    // card's right edge instead of the 90px cell, or it hangs off the card.
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={label}
        title={label}
        className={buttonClasses({ variant: "subtle", size: "sm", className: "w-full" })}
      >
        <MoreHorizontal size={14} />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            ref={panel}
            id={id}
            role="menu"
            aria-label={label}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.08 }}
            style={{ left: pos.left, top: pos.top, bottom: pos.bottom }}
            className="fixed z-[60] w-48 border border-ink bg-paper shadow-[var(--shadow-sm)]"
          >
            {items.map((item) => (
              <button
                key={item.label}
                role="menuitem"
                type="button"
                disabled={item.disabled}
                title={item.title || item.label}
                onClick={() => {
                  setOpen(false);
                  trigger.current?.focus();
                  item.onSelect();
                }}
                className={`flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12px] transition-colors duration-100 disabled:opacity-35 disabled:pointer-events-none hover:bg-tint ${
                  item.danger ? "text-signal" : "text-ink"
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
