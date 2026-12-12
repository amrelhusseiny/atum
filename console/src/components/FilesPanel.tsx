import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronRight,
  Download,
  FileCode2,
  FileText,
  Folder,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { Button } from "./ui";

// The files of an instance.
//
// Not a browser: the console does not render what the agent builds any more.
// Each app gets a host of its own instead (see the card), which is a real
// browser. This is only "get a file out of the container".
type Entry = { path: string; type: string };

function isFile(entry: Entry) {
  return entry.type === "file";
}

function fileUrl(name: string, path: string) {
  const encoded = path
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return `/i/${encodeURIComponent(name)}/workspace/${encoded}?download=1`;
}

function TreeNode({
  name,
  path,
  depth,
  onToast,
}: {
  name: string;
  path: string;
  depth: number;
  onToast: (kind: "ok" | "err" | "info", message: string) => void;
}) {
  const [open, setOpen] = useState(depth === 0);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || entries) return;
    let cancelled = false;
    api
      .workspace(name, path)
      .then((res) => {
        if (!cancelled) setEntries(res.entries || []);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || "could not read the folder");
      });
    return () => {
      cancelled = true;
    };
  }, [open, entries, name, path, onToast]);

  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="file-row flex items-center gap-1.5 w-full text-left py-1 hover:text-ink text-muted transition-colors duration-100"
        style={{ paddingLeft: depth * 12 }}
      >
        <ChevronRight
          size={11}
          className={`shrink-0 transition-transform duration-100 ${open ? "rotate-90" : ""}`}
        />
        <Folder size={12} className="shrink-0" />
        <span className="font-mono text-[12px] truncate">{path || "workspace"}</span>
      </button>
      {open ? (
        <div>
          {error ? <p className="text-[11px] text-signal py-1">{error}</p> : null}
          {entries === null ? (
            <p className="text-[11px] text-muted py-1" style={{ paddingLeft: (depth + 1) * 12 }}>
              loading...
            </p>
          ) : null}
          {entries?.length === 0 ? (
            <p className="text-[11px] text-muted py-1" style={{ paddingLeft: (depth + 1) * 12 }}>
              empty
            </p>
          ) : null}
          {(entries || []).map((entry) => {
            // The file api names directories with a trailing slash; the path
            // is built without it, so the links stay clean.
            const child = [path.replace(/\/+$/, ""), entry.path.replace(/\/+$/, "")]
              .filter(Boolean)
              .join("/");
            if (isFile(entry)) {
              return (
                <a
                  key={entry.path}
                  href={fileUrl(name, child)}
                  download
                  title={`Download ${child}`}
                  className="file-row flex items-center gap-1.5 w-full text-left py-1 hover:text-ink text-muted transition-colors duration-100"
                  style={{ paddingLeft: (depth + 1) * 12 + 14 }}
                >
                  <FileCode2 size={12} className="shrink-0" />
                  <span className="font-mono text-[12px] truncate">{entry.path}</span>
                  <Download size={11} className="shrink-0 text-faint" />
                </a>
              );
            }
            return (
              <TreeNode
                key={entry.path}
                name={name}
                path={child}
                depth={depth + 1}
                onToast={onToast}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function FilesPanel({
  name,
  onClose,
  onToast,
}: {
  name: string | null;
  onClose: () => void;
  onToast: (kind: "ok" | "err" | "info", message: string) => void;
}) {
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
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", damping: 32, stiffness: 480 }}
            onClick={(e) => e.stopPropagation()}
            className="dialog-panel sheet w-full max-w-2xl flex flex-col"
          >
            <header className="flex items-center gap-2 px-4 min-h-11 py-1 border-b rule-faint shrink-0">
              <FileText size={14} className="text-accent" />
              <span className="text-[13px] text-ink">Files</span>
              <span className="label">in {name}</span>
              <div className="flex-1" />
              <span className="label hidden sm:inline">click a file to save it</span>
              <Button variant="subtle" size="sm" onClick={onClose} title="Close">
                <X size={14} />
              </Button>
            </header>
            <div className="flex-1 overflow-y-auto px-4 py-3 min-h-0">
              <TreeNode name={name} path="" depth={0} onToast={onToast} />
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
