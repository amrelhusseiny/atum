import { useEffect } from "react";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import type { LucideIcon } from "lucide-react";

// The phone's overflow menu.
//
// A bottom bar holds four destinations that are opened daily; everything else
// is configuration, and seven icons across a 320px screen left each one 53px
// wide with a 10px label. Material and iOS both solve this the same way - a
// fixed row plus a "More" area - so this is that sheet, from the bottom where a
// thumb already is.
//
// It is a sheet rather than a drawer because the page is a scroll of cards, not
// a navigation hierarchy: a drawer implies somewhere to go back to.

export type MobileMoreItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  count?: number | null;
  hint?: string;
};

export function MobileMore({
  open,
  items,
  current,
  onPick,
  onClose,
}: {
  open: boolean;
  items: MobileMoreItem[];
  current: string;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  // Escape closes, and the page behind must not scroll while it is up.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="More">
      <button
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-ink/40"
      />
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        transition={{ type: "spring", stiffness: 420, damping: 40 }}
        className="absolute inset-x-0 bottom-0 sheet bg-paper border-t border-ink pb-[env(safe-area-inset-bottom)]"
      >
        <header className="flex items-center gap-2 px-4 pt-3 pb-2 border-b rule-faint">
          <span className="label flex-1">More</span>
          <button
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 grid place-items-center text-muted hover:text-ink"
          >
            <X size={15} />
          </button>
        </header>
        <ul className="py-1 max-h-[60vh] overflow-y-auto">
          {items.map(({ key, label, icon: Icon, count, hint }) => {
            const active = current === key;
            return (
              <li key={key}>
                <button
                  onClick={() => {
                    onPick(key);
                    onClose();
                  }}
                  aria-current={active ? "page" : undefined}
                  className={`w-full flex items-center gap-3 px-4 py-3 text-left text-[13px] ${
                    active ? "bg-tint text-ink" : "text-ink hover:bg-chip"
                  }`}
                >
                  <Icon size={16} className={active ? "text-accent" : "text-muted"} />
                  <span className="flex-1 min-w-0">
                    <span className="block">{label}</span>
                    {hint ? (
                      <span className="block text-[11px] text-muted truncate">{hint}</span>
                    ) : null}
                  </span>
                  {count ? (
                    <span className="font-mono text-[11px] text-muted tabular-nums">{count}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      </motion.div>
    </div>
  );
}
