import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { Button, SlideOver } from "./ui";

export function LogDrawer({
  name,
  onClose,
}: {
  name: string | null;
  onClose: () => void;
}) {
  const [logs, setLogs] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!name) return;
    let alive = true;
    const pull = async () => {
      try {
        const res = await api.logs(name);
        if (!alive) return;
        setLogs(res.logs || "(no output yet)");
        setError("");
      } catch (e: any) {
        if (alive) setError(e.message);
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

  return (
    <SlideOver
      open={!!name}
      onClose={onClose}
      title={name ? `Logs - ${name}` : "Logs"}
      subtitle="Container stdout/stderr, refreshed every 3s. The conversation is in the session."
    >
      <div className="flex items-center justify-between mb-3">
        <span className="label">stdout / stderr</span>
        <Button
          variant="subtle"
          size="sm"
          onClick={() => {
            if (!name) return;
            api.logs(name).then((r) => setLogs(r.logs || "(no output yet)"));
          }}
        >
          <RefreshCw size={12} />
          Refresh
        </Button>
      </div>
      {error ? (
        <p className="text-[13px] text-signal">{error}</p>
      ) : (
        <motion.pre
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="bg-terminal text-paper border border-ink p-4 text-[11.5px] leading-relaxed font-mono whitespace-pre-wrap break-all max-h-[70vh] overflow-y-auto"
        >
          {logs || "..."}
        </motion.pre>
      )}
    </SlideOver>
  );
}
