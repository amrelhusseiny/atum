import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Download, KeyRound, TerminalSquare, X } from "lucide-react";
import { useState } from "react";
import { Button, ButtonLink } from "./ui";

// Connecting over SSH, with the safe path first.
//
// The console issues a certificate that expires in ten minutes; the key that
// goes with it is ephemeral and is deleted when ssh exits. The long-lived key
// is still offered, because ~/.ssh/config and scp need one - but it is named
// for what it is, and it is not the default.
export function SshPanel({
  name,
  host,
  port,
  onDownloadKey,
  onClose,
}: {
  name: string | null;
  host: string;
  port: number | null;
  onDownloadKey: (name: string) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (what: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      window.setTimeout(() => setCopied(null), 1200);
    } catch {
      // No clipboard permission: the line is on screen to select.
    }
  };

  const command = name ? `oc ssh ${name}` : "";
  const raw = name && port ? `ssh -i opencode-${name}.key -p ${port} root@${host}` : "";

  return (
    <AnimatePresence>
      {name ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.08 }}
          className="fixed inset-0 z-[65] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-scrim"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.99 }}
            transition={{ type: "spring", damping: 32, stiffness: 480 }}
            onClick={(e) => e.stopPropagation()}
            className="modal-sheet sheet sheet-shadow bg-paper w-full max-w-lg p-6"
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 text-accent">
                <TerminalSquare size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-[15px] font-bold text-ink">A shell in {name}</h3>
                <p className="text-[12px] text-muted mt-1 leading-relaxed">
                  The console issues a certificate that expires in ten minutes. Nothing
                  long-lived is written down, and the certificate is useless afterwards.
                </p>
              </div>
              <Button variant="subtle" size="sm" onClick={onClose} title="Close">
                <X size={14} />
              </Button>
            </div>

            <div className="mt-4 flex items-center gap-2 border border-ink bg-terminal px-3 py-2">
              <code className="font-mono text-[12px] text-paper flex-1 truncate">{command}</code>
              <button
                onClick={() => copy("cli", command)}
                title="Copy"
                className="text-paper/70 hover:text-paper"
              >
                {copied === "cli" ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
            <p className="text-[11px] text-muted mt-2">
              From the repository's <code className="font-mono">./oc</code> — it asks the console
              for the certificate, connects, and removes both when you log out.
            </p>

            <div className="mt-4 border-t rule-faint pt-4">
              <p className="text-[12px] text-ink">Or one file and no arguments</p>
              <p className="text-[11px] text-muted mt-1 leading-relaxed">
                A script with the key inside it: run it and you are in. The easier
                path, and the longer-lived one — the key is a credential for this one
                disposable container.
              </p>
              <div className="flex items-center gap-2 mt-2">
                <ButtonLink
                  href={name ? `/api/instances/${encodeURIComponent(name)}/connect` : "#"}
                  download={name ? `opencode-${name}.sh` : undefined}
                  variant="ghost"
                  size="sm"
                  className="whitespace-nowrap"
                >
                  <Download size={12} />
                  Download the script
                </ButtonLink>
                <code className="font-mono text-[11px] text-muted">sh opencode-{name}.sh</code>
              </div>

              <p className="text-[12px] text-ink mt-4">Or with your own ssh</p>
              <p className="text-[11px] text-muted mt-1 leading-relaxed">
                This one needs the key below — a long-lived credential for this one disposable
                container. Useful for <code className="font-mono">~/.ssh/config</code>, scp and
                editors; not the default for a reason.
              </p>
              <div className="mt-2 flex items-center gap-2 border border-faint px-3 py-2">
                <code className="font-mono text-[11px] text-muted flex-1 truncate">{raw}</code>
                <button
                  onClick={() => copy("raw", raw)}
                  title="Copy"
                  className="text-muted hover:text-ink"
                >
                  {copied === "raw" ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </div>
              <div className="flex items-center gap-2 mt-3">
                <Button variant="subtle" size="sm" onClick={() => onDownloadKey(name)}>
                  <KeyRound size={12} />
                  Download the key
                </Button>
                <span className="text-[11px] text-muted">
                  saved to your Downloads folder — delete it when you are done
                </span>
              </div>
            </div>

            <div className="flex mt-5">
              <Button variant="subtle" onClick={onClose} className="flex-1">
                Close
              </Button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
