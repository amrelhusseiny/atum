import { motion } from "framer-motion";
import type { ReactNode } from "react";
import {
  ArrowUpCircle,
  Copy,
  CopyCheck,
  ExternalLink,
  FileText,
  KeyRound,
  Moon,
  Play,
  QrCode,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { Instance } from "../lib/api";
import { copyText } from "../lib/copy";
import { Chip, MenuButton, type MenuItem } from "./ui";

function age(iso: string) {
  if (!iso) return "-";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

// A small inline action for the compact row. One shape, so the row of them
// lines up whether it is a button or a link.
function IconAction({
  icon,
  label,
  title,
  onClick,
  href,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  onClick?: () => void;
  href?: string;
}) {
  const cls =
    "inline-flex items-center gap-1 px-1.5 py-1 text-[11px] text-muted hover:text-ink border border-transparent hover:border-faint";
  if (href) {
    return (
      <a href={href} target="_blank" rel="noreferrer" title={title} aria-label={label} className={cls}>
        {icon}
        {label}
      </a>
    );
  }
  return (
    <button type="button" onClick={onClick} title={title} aria-label={label} className={cls}>
      {icon}
      {label}
    </button>
  );
}

// What the compact row's overflow menu holds. Built once rather than inline,
// because the row already carries a dozen controls and the list was starting
// to push the table past the edge of the page.
function TABLE_MENU({
  instance,
  onPair,
  onRestart,
  onDuplicate,
  onHibernate,
  onDestroy,
  onUpgrade,
  newestVersion,
}: {
  instance: Instance;
  onPair: (name: string) => void;
  onRestart: (name: string) => void;
  onDuplicate: (name: string) => void;
  onHibernate: (name: string) => void;
  onDestroy: (name: string) => void;
  onUpgrade: (name: string) => void;
  newestVersion?: string | null;
}): MenuItem[] {
  const behind =
    newestVersion && instance.opencodeVersion && newestVersion !== instance.opencodeVersion
      ? newestVersion
      : null;
  return [
    ...(behind && !instance.hibernated
      ? [
          {
            label: `Upgrade to ${behind}`,
            icon: <ArrowUpCircle size={12} />,
            onSelect: () => onUpgrade(instance.name),
          },
        ]
      : []),
    {
      label: "Pair a device",
      icon: <QrCode size={12} />,
      title: "Expose this instance through a tunnel and show the QR",
      onSelect: () => onPair(instance.name),
    },
    {
      label: "Restart",
      icon: <RotateCcw size={12} />,
      title: "Restart the container. The sessions stay.",
      onSelect: () => onRestart(instance.name),
    },
    {
      label: "Duplicate",
      icon: <CopyCheck size={12} />,
      title: "Duplicate this instance",
      onSelect: () => onDuplicate(instance.name),
    },
    ...(instance.hibernated
      ? []
      : [
          {
            label: "Sleep",
            icon: <Moon size={12} />,
            title: instance.persistent
              ? "Stop the pod to free its RAM. Storage is kept until destroy."
              : "Disposable: its files and sessions live in the pod, so sleeping would delete them.",
            disabled: !instance.persistent,
            onSelect: () => onHibernate(instance.name),
          },
        ]),
    {
      label: "Destroy",
      icon: <Trash2 size={12} />,
      title: "Destroy this instance and all of its state",
      danger: true,
      onSelect: () => onDestroy(instance.name),
    },
  ];
}

export function InstanceTable({
  instances,
  sshUser,
  baseDomain,
  onLogs,
  onDestroy,
  onRestart,
  onHibernate,
  onWake,
  onDuplicate,
  onUpgrade,
  newestVersion,
  canWrite = true,
  canPrompt = true,
  onPair,
  onDownloadKey,
  onToast,
}: {
  instances: Instance[];
  sshUser: string;
  baseDomain: string;
  onLogs: (name: string) => void;
  onDestroy: (name: string) => void;
  onRestart: (name: string) => void;
  onHibernate: (name: string) => void;
  onWake: (name: string) => void;
  onDuplicate: (name: string) => void;
  onUpgrade: (name: string) => void;
  newestVersion?: string | null;
  canWrite?: boolean;
  canPrompt?: boolean;
  onPair: (name: string) => void;
  onDownloadKey: (name: string) => void;
  onToast: (kind: "ok" | "err" | "info", message: string) => void;
}) {
  const copyValue = async (value: string, label: string) => {
    const ok = await copyText(value);
    onToast(ok ? "ok" : "err", ok ? `Copied ${label}` : `Could not copy the ${label}`);
  };

  return (
    <div className="sheet bg-paper overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse">
          <thead>
            <tr className="border-b rule-faint">
              {["Instance", "OpenCode", "State", "Port", "User", "Password", "Age", ""].map((h) => (
                <th
                  key={h}
                  className="label text-left font-medium px-3 py-2 whitespace-nowrap"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {instances.map((instance, i) => {
              return (
                <motion.tr
                  key={instance.name}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.12, delay: Math.min(i * 0.015, 0.1) }}
                  className="border-b rule-faint last:border-b-0 hover:bg-tint"
                >
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    <span className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 ${instance.ready ? "bg-accent" : "bg-signal"}`}
                      />
                      <a
                        href={`/i/${encodeURIComponent(instance.name)}/open`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[12px] font-bold text-ink hover:underline"
                      >
                        {instance.name}
                      </a>
                      <ExternalLink size={11} className="text-muted" />
                    </span>
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    <span className="font-mono text-[11px] text-ink">
                      {instance.opencodeVersion || "-"}
                    </span>
                    {(instance.tunnel ?? instance.exposed) ? (
                      <span className="ml-1.5 inline-flex">
                        <Chip tone="chip">paired</Chip>
                      </span>
                    ) : null}
                    {instance.sshPort ? (
                      <span className="ml-1.5 inline-flex">
                        <Chip>ssh :{instance.sshPort}</Chip>
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    <span
                      className={`label ${instance.ready ? "text-accent" : "text-signal"}`}
                    >
                      {instance.ready ? "ready" : instance.phase}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-muted whitespace-nowrap">
                    {instance.nodePort || "-"}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px] whitespace-nowrap">
                    <span className="flex items-center gap-1.5">
                      {instance.username}
                      <button
                        onClick={() => copyValue(instance.username, "the username")}
                        className="text-muted hover:text-ink"
                        title="Copy"
                      >
                        <Copy size={11} />
                      </button>
                    </span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px] whitespace-nowrap max-w-[220px]">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{instance.password || "-"}</span>
                      {instance.password ? (
                        <button
                          onClick={() => copyValue(instance.password, "the password")}
                          className="text-muted hover:text-ink shrink-0"
                          title="Copy"
                        >
                          <Copy size={11} />
                        </button>
                      ) : null}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[11px] text-muted whitespace-nowrap">
                    {age(instance.created)}
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    <span className="flex items-center gap-1 justify-end">
                      {instance.hibernated ? (
                        <IconAction
                          icon={<Play size={12} />}
                          label="Wake"
                          title="Start the pod again. Its files and sessions are on its volumes."
                          onClick={() => onWake(instance.name)}
                        />
                      ) : (
                        <>
                          <IconAction
                            icon={<KeyRound size={12} />}
                            label="Key"
                            title="Download the private key for this instance"
                            onClick={() => onDownloadKey(instance.name)}
                          />
                          <IconAction
                            icon={<FileText size={12} />}
                            label="Logs"
                            title="Show the container logs"
                            onClick={() => onLogs(instance.name)}
                          />
                          <IconAction
                            icon={<ExternalLink size={12} />}
                            label="Open"
                            title="Open the web UI in a new tab, already signed in"
                            href={`/i/${encodeURIComponent(instance.name)}/open`}
                          />
                        </>
                      )}
                      <MenuButton
                        label={`More actions for ${instance.name}`}
                        items={TABLE_MENU({
                          instance,
                          onPair,
                          onRestart,
                          onDuplicate,
                          onHibernate,
                          onDestroy,
                          onUpgrade,
                          newestVersion,
                        })}
                      />
                    </span>
                  </td>
                </motion.tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {instances.length > 0 ? (
        <p className="px-3 py-2 border-t rule-faint font-mono text-[11px] text-muted break-all">
          tunnel: ssh -N -L 4096:127.0.0.1:&lt;port&gt; {sshUser || "<user>"}@{baseDomain}
        </p>
      ) : null}
    </div>
  );
}
