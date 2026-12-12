import { useState } from "react";
import { motion } from "framer-motion";
import {
  Copy,
  CopyCheck,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Globe,
  KeyRound,
  Moon,
  Play,
  QrCode,
  RotateCcw,
  Terminal,
  TerminalSquare,
  Trash2,
} from "lucide-react";
import type { Instance } from "../lib/api";
import { copyText } from "../lib/copy";
import { ArrowUpCircle } from "lucide-react";
import { Button, ButtonLink, Chip, MenuButton, StatusPill } from "./ui";

function age(iso: string) {
  if (!iso) return "-";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function CopyButton({
  value,
  label,
  onToast,
}: {
  value: string;
  label: string;
  onToast: (kind: "ok" | "err" | "info", message: string) => void;
}) {
  return (
    <button
      title={`Copy ${label}`}
      onClick={async () => {
        const ok = await copyText(value);
        onToast(ok ? "ok" : "err", ok ? `Copied ${label}` : `Could not copy the ${label}`);
      }}
      className="text-muted hover:text-ink transition-colors duration-100"
    >
      <Copy size={13} />
    </button>
  );
}

export function InstanceCard({
  instance,
  index,
  baseDomain,
  onLogs,
  onDestroy,
  onRestart,
  onHibernate,
  onWake,
  onDuplicate,
  onPair,
  onTerminal,
  onFiles,
  onDownloadKey,
  onSsh,
  onUpgrade,
  newestVersion,
  canWrite = true,
  canPrompt = true,
  onToast,
}: {
  instance: Instance;
  index: number;
  baseDomain: string;
  onLogs: (name: string) => void;
  onDestroy: (name: string) => void;
  onRestart: (name: string) => void;
  onHibernate: (name: string) => void;
  onWake: (name: string) => void;
  onDuplicate: (name: string) => void;
  onUpgrade: (name: string) => void;
  newestVersion?: string | null;
  /** Whether this session may change instances; the server decides, this hides. */
  canWrite?: boolean;
  canPrompt?: boolean;
  onPair: (name: string) => void;
  onTerminal: (name: string) => void;
  onFiles: (name: string) => void;
  onDownloadKey: (name: string) => void;
  onSsh: (name: string) => void;
  onToast: (kind: "ok" | "err" | "info", message: string) => void;
}) {
  // "Behind" means the node has a newer build than this instance pins. It is
  // a hint, not a fault: an upgrade restarts the pod.
  const behind =
    newestVersion && instance.opencodeVersion && newestVersion !== instance.opencodeVersion
      ? newestVersion
      : null;
  // A plain ssh command, no options, to the instance's own DNS name. The
  // name exists exactly as long as the instance does.
  const host = baseDomain || instance.host.replace(/^[^.]+\./, "");
  const sshCommand = instance.sshPort
    ? `ssh -i opencode-${instance.name}.key -p ${instance.sshPort} root@${host}`
    : "";

  // The password is hidden until it is asked for.
  const [shown, setShown] = useState(false);

  // The memory the agent is using, and the limit it has. A number close to
  // the limit is the next crash.
  const memoryLimit = instance.memoryLimit || "";
  const memoryUsedBytes = instance.memoryUsed || 0;
  const limitNumber = parseInt(memoryLimit.replace(/[^0-9]/g, ""), 10) || 0;
  const limitUnit = memoryLimit.includes("Gi") ? 1024 ** 3 : 1e9;
  const limitBytes = limitNumber * limitUnit;
  const memoryPercent = limitBytes
    ? Math.round((memoryUsedBytes / limitBytes) * 100)
    : 0;
  const memoryUsed = memoryUsedBytes
    ? `${(memoryUsedBytes / 1024 ** 3).toFixed(1)}Gi`
    : "";

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.14, delay: Math.min(index * 0.02, 0.12), ease: [0.22, 1, 0.36, 1] }}
      className="sheet sheet-shadow bg-paper min-w-0"
      data-instance={instance.name}
    >
      {/* header */}
      <div className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-2.5 w-2.5 bg-accent shrink-0" />
            <h3 className="font-mono text-[15px] font-bold text-ink truncate">{instance.name}</h3>
          </div>
          <p className="font-mono text-[11px] text-muted mt-1.5 truncate">{instance.url}</p>
        </div>
        <StatusPill
          ready={instance.ready}
          phase={instance.phase}
          hibernated={instance.hibernated}
          health={instance.health}
        />
      </div>

      {/* facts */}
      <div className="px-5 mt-4 flex flex-wrap gap-1.5">
        <Chip title="The OpenCode release this instance runs">
          opencode{instance.opencodeVersion ? ` ${instance.opencodeVersion}` : ""}
        </Chip>
        {behind ? (
          <Chip
            tone="chip"
            title={`This instance runs ${instance.opencodeVersion || "an unknown version"}; ${behind} is on the node. Open the instance to upgrade it - the pod is replaced, and the old version is restored if the new one will not start.`}
          >
            {behind} available
          </Chip>
        ) : null}
        {(instance.tunnel ?? instance.exposed) ? <Chip tone="accent">paired</Chip> : null}
        {instance.persistent ? (
          <Chip tone="accent" title="The sessions and the files live in volumes of their own, so they survive a replaced container.">
            persistent
          </Chip>
        ) : (
          <Chip
            title="The files and the sessions live in the pod. A replaced container takes them, and the instance cannot sleep: there would be nothing left to wake."
          >
            disposable
          </Chip>
        )}
        {instance.memory ? (
          <Chip
            tone="accent"
            title="This instance's agent can use the console's memory: rag_put, rag_get, rag_list, rag_search and rag_status. It holds its own token, which reaches nothing but the memory store, and is revoked when the instance is destroyed."
          >
            memory
          </Chip>
        ) : null}
        {instance.archive ? (
          <Chip
            tone="accent"
            title="The console keeps a copy of this instance's sessions, and it survives the instance being destroyed."
          >
            archived
          </Chip>
        ) : null}
        {instance.hibernated ? (
          <Chip title="The pod is stopped: RAM is back, storage is kept until destroy.">
            asleep
          </Chip>
        ) : null}
        {!instance.persistent && instance.keepsSessions ? (
          <Chip
            tone="chip"
            title="The session history is in a volume of its own, but the files are not: a replaced container takes the work with it."
          >
            sessions kept
          </Chip>
        ) : null}
        {instance.ports?.length ? (
          <Chip>{instance.ports.length} ports</Chip>
        ) : null}
        {instance.nodePort ? <Chip>:{instance.nodePort}</Chip> : null}
        <Chip>
          {instance.readyReplicas}/{instance.replicas} ready
        </Chip>
        {instance.restarts > 0 ? <Chip>{instance.restarts} restarts</Chip> : null}
        {instance.lastCrash?.oom ? (
          <Chip tone="signal" title="The container was killed for using too much memory. Raise the limit before the next call.">
            OOMKilled
          </Chip>
        ) : null}
        {memoryLimit ? (
          <Chip
            tone={memoryPercent >= 85 ? "signal" : "tint"}
            title="The memory the agent is using, and the limit it has"
          >
            {memoryUsed} / {memoryLimit}
          </Chip>
        ) : null}
        <Chip>{age(instance.created)}</Chip>
      </div>

      {/* the hosts of the ports, for a real browser */}
      {instance.ports?.length ? (
        <div className="nested-panel mx-5 mt-3 border border-faint overflow-hidden">
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-tint border-b border-faint">
            <Globe size={12} className="text-muted" />
            <span className="label">Hosts</span>
          </div>
          <div className="px-3 py-2 space-y-1">
            {instance.ports.map((p) => (
              <div key={p.port} className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] text-muted shrink-0">:{p.port}</span>
                {p.url ? (
                  <>
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      className="host-link flex flex-1 min-w-0 items-center font-mono text-[11px] text-link hover:underline truncate"
                      title={`Open ${p.url} in your own browser`}
                    >
                      {p.url.replace(/^https?:\/\//, "")}
                    </a>
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${p.url}`}
                      title={`Open ${p.url}`}
                      className="host-link-open shrink-0 grid place-items-center text-muted hover:text-ink transition-colors duration-100"
                    >
                      <ExternalLink size={12} />
                    </a>
                  </>
                ) : (
                  <span className="text-[11px] text-muted">no host yet</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* credentials */}
      <div className="nested-panel mx-5 mt-4 border border-faint overflow-hidden">
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-tint border-b border-faint">
          <KeyRound size={12} className="text-muted" />
          <span className="label">Credentials</span>
        </div>
        <div className="px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="label w-16 shrink-0">User</span>
            <span className="font-mono text-[12px] text-ink truncate">{instance.username}</span>
            <CopyButton
              value={instance.username}
              label="the username"
              onToast={onToast}
            />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <span className="label w-16 shrink-0">Pass</span>
            <span
              className="font-mono text-[12px] text-ink truncate flex-1 min-w-0"
              title={shown ? instance.password : undefined}
            >
              {shown ? instance.password || "-" : "••••••••••••••••"}
            </span>
            {instance.password ? (
              <>
                <button
                  onClick={() => setShown((v) => !v)}
                  title={shown ? "Hide the password" : "Show the password"}
                  aria-label={shown ? "Hide the password" : "Show the password"}
                  className="text-muted hover:text-ink transition-colors duration-100 shrink-0"
                >
                  {shown ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
                <CopyButton
                  value={instance.password}
                  label="the password"
                  onToast={onToast}
                />
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* ssh */}
      <div className="nested-panel mx-5 mt-3 border border-faint overflow-hidden">
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-tint border-b border-faint">
          <Terminal size={12} className="text-muted" />
          <span className="label">Over SSH</span>
        </div>
        {sshCommand ? (
          <div className="px-3 py-2 flex items-center gap-2 min-w-0">
            <code className="font-mono text-[11px] text-ink truncate">
              {sshCommand}
            </code>
            <CopyButton value={sshCommand} label="the ssh command" onToast={onToast} />
          </div>
        ) : null}
        <div className="px-3 pb-2.5 pt-0 flex items-center gap-2 flex-wrap">
          <Button variant="subtle" size="sm" onClick={() => onSsh(instance.name)} title="A ten-minute certificate, or the key for your own ssh">
            <TerminalSquare size={12} />
            Connect
          </Button>
          <span className="text-[11px] text-muted">
            a certificate that expires, or the key
          </span>
        </div>
      </div>


      {/* actions. Three stay visible and the rest collapse into one menu:
          nine buttons in a 2-4 column grid pushed the credentials and ssh
          panels off the card, which is what you actually read first. */}
      <div className="card-actions px-5 py-4 mt-4 border-t rule-faint">
        {/* An asleep instance has no pod: Open and Shell would only tell you
            that, so Wake takes their place. */}
        {!instance.hibernated ? (
          <>
            <ButtonLink
              href={`/i/${encodeURIComponent(instance.name)}/open`}
              target="_blank"
              rel="noreferrer"
              title="Open the web UI in a new tab, already signed in"
              variant="ink"
              size="sm"
            >
              <ExternalLink size={13} />
              Open
            </ButtonLink>
            <Button
              variant="subtle"
              size="sm"
              onClick={() => onTerminal(instance.name)}
              title="Open a shell inside the container"
            >
              <TerminalSquare size={13} />
              Shell
            </Button>
          </>
        ) : null}
        {instance.hibernated ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onWake(instance.name)}
            title="Start the pod again. Its files and sessions are on its volumes."
          >
            <Play size={13} />
            Wake
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onLogs(instance.name)}
              title="Show the container logs"
            >
              <FileText size={13} />
              Logs
            </Button>
            <Button
              variant="subtle"
              size="sm"
              onClick={() => onFiles(instance.name)}
              title="The files in the workspace - click one to save it"
            >
              <FolderOpen size={13} />
              Files
            </Button>
          </>
        )}
        <MenuButton
          label={`More actions for ${instance.name}`}
          items={[
            // The one worth surfacing inside the menu: it is not a thing you
            // do often, but when you do it is the reason you opened the menu.
            ...(behind && !instance.hibernated
              ? [
                  {
                    label: `Upgrade to ${behind}`,
                    icon: <ArrowUpCircle size={13} />,
                    title: `Move this instance to ${behind}. The pod is replaced, and the old version is put back if the new one will not start.`,
                    onSelect: () => onUpgrade(instance.name),
                  },
                ]
              : []),
            {
              label: "Files",
              icon: <FolderOpen size={13} />,
              title: "The files in the workspace - click one to save it",
              onSelect: () => onFiles(instance.name),
            },
            {
              label: "Pair a device",
              icon: <QrCode size={13} />,
              title: "Pair a device: expose this instance through a tunnel and show the QR",
              onSelect: () => onPair(instance.name),
            },
            ...(canWrite
              ? [
                  {
                    label: "Restart",
                    icon: <RotateCcw size={13} />,
                    title: "Restart the container. The sessions stay: the pod is not thrown away.",
                    onSelect: () => onRestart(instance.name),
                  },
                  {
                    label: "Duplicate",
                    icon: <CopyCheck size={13} />,
                    title: "Duplicate this instance",
                    onSelect: () => onDuplicate(instance.name),
                  },
                  // Sleep only means something for a persistent instance, and a
                  // disabled menu entry explains itself where a disabled grid
                  // button just looked broken.
                  ...(instance.hibernated
                    ? []
                    : [
                        {
                          label: "Sleep",
                          icon: <Moon size={13} />,
                          title: instance.persistent
                            ? "Stop the pod to free its RAM. Storage is kept until destroy."
                            : "Disposable: its files and sessions live in the pod, so sleeping would delete them.",
                          disabled: !instance.persistent,
                          onSelect: () => onHibernate(instance.name),
                        },
                      ]),
                  {
                    label: "Destroy",
                    icon: <Trash2 size={13} />,
                    title: "Destroy this instance and all of its state",
                    danger: true,
                    onSelect: () => onDestroy(instance.name),
                  },
                ]
              : []),
          ]}
        />
      </div>
    </motion.div>
  );
}
