import { useEffect, useState } from "react";
import { Loader2, QrCode, ShieldAlert, X } from "lucide-react";
import { Button, SlideOver } from "./ui";

// Strip the ANSI colour codes the terminal output carries.
function clean(text: string) {
  return (text || "").replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "");
}

export function PairPanel({
  name,
  onClose,
  onToast,
}: {
  name: string | null;
  onClose: () => void;
  onToast: (kind: "ok" | "err" | "info", message: string) => void;
}) {
  const [output, setOutput] = useState("");
  const [state, setState] = useState("starting");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!name) return;
    let alive = true;
    const pull = async () => {
      try {
        const res = await fetch(`/api/instances/${encodeURIComponent(name!)}/pair`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        if (!alive) return;
        // Only the part of the log that belongs to the tunnel.
        const text = body.output || "";
        const start = text.indexOf("==> exposing");
        setOutput(clean(start >= 0 ? text.slice(start) : text));
        setState(body.state || "starting");
      } catch {
        if (alive) setState("starting");
      }
    };
    pull();
    const tick = () => {
      if (!document.hidden) pull();
    };
    const timer = setInterval(tick, 3000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [name]);

  const enable = async () => {
    if (!name) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/instances/${encodeURIComponent(name)}/pair`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      onToast("info", `Pairing ${name} - the pod restarts and hands out a new link`);
    } catch (e: any) {
      onToast("err", e.message || "Could not enable pairing");
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (!name) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/instances/${encodeURIComponent(name)}/pair`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      onToast("ok", `Pairing disabled for ${name} - the tunnel goes with the pod`);
      setOutput("");
      setState("off");
    } catch (e: any) {
      onToast("err", e.message || "Could not disable pairing");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SlideOver
      open={!!name}
      onClose={onClose}
      title={name ? `Pair - ${name}` : "Pair"}
      subtitle="The instance exposes itself through a remote tunnel for as long as it runs."
    >
      <div className="sheet sheet-shadow-sm bg-paper p-4 mb-5 flex items-start gap-3">
        <div className="mt-0.5 text-signal shrink-0">
          <ShieldAlert size={16} />
        </div>
        <div className="text-[12px] text-muted leading-relaxed">
          <span className="text-ink">This exposes the instance to the internet.</span> The
          traffic is end-to-end encrypted and access still requires the instance
          password, but the server is reachable from anywhere while the container
          runs. The tunnel lives in the pod, so destroying the instance takes it
          away.
        </div>
      </div>

      <div className="flex gap-2 mb-5">
        <Button
          onClick={enable}
          disabled={busy}
          className="flex-1"
          title="Roll the pod to hand out a fresh pairing link"
        >
          {busy ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <QrCode size={14} />
          )}
          {state === "off" ? "Turn pairing on" : "New pairing link"}
        </Button>
        <Button
          variant="danger"
          onClick={disable}
          disabled={busy || state === "off"}
          title="Stop exposing this instance"
        >
          <X size={14} />
          Turn off
        </Button>
      </div>

      {state === "off" ? (
        <p className="text-[13px] text-muted">
          Pairing is off for this instance. Turn it on to expose it.
        </p>
      ) : state === "starting" ? (
        <p className="text-[13px] text-muted">
          The tunnel is being set up. It takes a minute or so, and the link and
          the QR appear here as soon as they are printed.
        </p>
      ) : (
        <pre className="bg-terminal text-paper border border-ink p-4 text-[11px] leading-tight font-mono whitespace-pre-wrap break-all max-h-[60vh] overflow-auto">
          {output}
        </pre>
      )}
    </SlideOver>
  );
}
