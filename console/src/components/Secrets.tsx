import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { KeyRound, Plus, ShieldCheck, Trash2 } from "lucide-react";
import type { SecretInfo } from "../lib/api";
import { Button, Chip, Field, Input } from "./ui";

type SecretForm = {
  name: string;
  value: string;
  hosts: string;
  header: string;
  prefix: string;
  description: string;
};

const blankSecretForm = (): SecretForm => ({
  name: "",
  value: "",
  hosts: "",
  header: "Authorization",
  prefix: "Bearer ",
  description: "",
});

export function Secrets({
  secrets,
  onSave,
  onDelete,
}: {
  secrets: SecretInfo[];
  onSave: (name: string, body: any) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<SecretInfo | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [hosts, setHosts] = useState("");
  const [header, setHeader] = useState("Authorization");
  const [prefix, setPrefix] = useState("Bearer ");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [initial, setInitial] = useState<SecretForm>(blankSecretForm);

  const reset = () => {
    setEditing(null);
    setCreating(false);
    setName("");
    setValue("");
    setHosts("");
    setHeader("Authorization");
    setPrefix("Bearer ");
    setDescription("");
    setInitial(blankSecretForm());
  };

  const open = (s: SecretInfo | null) => {
    const next = s
      ? {
          name: s.name,
          value: "",
          hosts: (s.hosts || []).join(", "),
          header: s.header || "Authorization",
          prefix: s.prefix ?? "Bearer ",
          description: s.description || "",
        }
      : blankSecretForm();
    setValue(next.value);
    if (s) {
      setEditing(s);
      setCreating(false);
    } else {
      setEditing(null);
      setCreating(true);
    }
    setName(next.name);
    setHosts(next.hosts);
    setHeader(next.header);
    setPrefix(next.prefix);
    setDescription(next.description);
    setInitial(next);
  };

  const dirty =
    name !== initial.name ||
    value !== initial.value ||
    hosts !== initial.hosts ||
    header !== initial.header ||
    prefix !== initial.prefix ||
    description !== initial.description;

  const requestClose = () => {
    if (busy) return;
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    reset();
  };

  const save = async () => {
    setBusy(true);
    try {
      await onSave(name, {
        // An empty value keeps the existing one - values are never read back.
        ...(value ? { value } : {}),
        hosts: hosts
          .split(",")
          .map((h) => h.trim())
          .filter(Boolean),
        header,
        prefix,
        description,
      });
      reset();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="sheet sheet-shadow-sm bg-paper p-4 mb-6 flex items-start gap-3">
        <div className="mt-0.5 text-accent">
          <ShieldCheck size={16} />
        </div>
        <div className="text-[12px] text-muted leading-relaxed">
          Every value the console holds lives here: the names the agents read, and the api
          keys of the providers. A key is written into the containers made with its provider,
          so <span className="text-ink">replacing it here is what the next container gets</span>.
          Values are write-only - once saved they are never returned.
        </div>
      </div>

      <div className="flex items-center justify-between mb-3">
        <span className="label">
          {secrets.length} secret{secrets.length === 1 ? "" : "s"}
        </span>
        <Button size="sm" onClick={() => open(null)}>
          <Plus size={13} />
          Add secret
        </Button>
      </div>

      {secrets.length === 0 ? (
        <div className="sheet bg-paper p-12 text-center text-[13px] text-muted">
          <KeyRound size={20} className="mx-auto mb-3 text-shade" />
          No secrets yet. Add one to give the agents a credential to use.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <AnimatePresence>
            {secrets.map((s, i) => (
              <motion.div
                key={s.name}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.14, delay: Math.min(i * 0.02, 0.12) }}
                className="sheet bg-paper"
              >
                <div className="flex items-start justify-between gap-2 px-4 pt-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[13px] font-bold text-ink truncate">{s.name}</p>
                    {s.description ? (
                      <p className="text-[11px] text-muted mt-1 truncate">{s.description}</p>
                    ) : null}
                  </div>
                  <div className="flex gap-1.5">
                    <Button variant="subtle" size="sm" onClick={() => open(s)}>
                      Edit
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => onDelete(s.name)}
                      title="Delete"
                    >
                      <Trash2 size={12} />
                    </Button>
                  </div>
                </div>
                <div className="px-4 py-3 mt-2 flex flex-wrap gap-1.5 border-t rule-faint">
                  {s.provider ? (
                    <Chip tone="accent">provider: {s.provider}</Chip>
                  ) : null}
                  <Chip tone="tint">{s.header || "Authorization"}</Chip>
                  {(s.hosts || []).length === 0 ? (
                    <span className="font-mono text-[11px] text-signal">no hosts allowed</span>
                  ) : (
                    (s.hosts || []).map((h) => <Chip key={h} tone="chip">{h}</Chip>)
                  )}
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence>
        {(creating || editing) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.08 }}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-scrim"
          >
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ type: "spring", damping: 32, stiffness: 480 }}
              onClick={(e) => e.stopPropagation()}
              className="modal-sheet sheet sheet-shadow bg-paper w-full max-w-lg p-6"
            >
              <h3 className="text-[15px] font-bold text-ink mb-5">
                {editing ? `Edit ${editing.name}` : "New secret"}
              </h3>

              <Field label="Name" hint="An environment style name, e.g. GITHUB_TOKEN">
                {(fieldId) => (
                <Input
                  id={fieldId}
                  value={name}
                  onChange={setName}
                  placeholder="GITHUB_TOKEN"
                  mono
                  disabled={!!editing}
                />
                )}
              </Field>

              <Field
                label="Value"
                hint="Never shown again after saving. Leave empty while editing to keep the current value."
              >
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    value={value}
                    onChange={setValue}
                    placeholder="••••••••••••"
                    type="password"
                    mono
                  />
                )}
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Header">
                  {(fieldId) => <Input id={fieldId} value={header} onChange={setHeader} mono />}
                </Field>
                <Field label="Prefix">
                  {(fieldId) => <Input id={fieldId} value={prefix} onChange={setPrefix} mono />}
                </Field>
              </div>

              <Field
                label="Allowed hosts"
                hint="Comma separated. The broker refuses to send this secret anywhere else."
              >
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    value={hosts}
                    onChange={setHosts}
                    placeholder="api.github.com, gitlab.com"
                    mono
                  />
                )}
              </Field>

              <Field label="Description">
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    value={description}
                    onChange={setDescription}
                    placeholder="GitHub personal access token"
                  />
                )}
              </Field>

              <div className="flex gap-2 mt-2">
                <Button variant="subtle" onClick={requestClose} disabled={busy}>
                  Cancel
                </Button>
                <Button onClick={save} disabled={busy || !name} className="flex-1">
                  {busy ? "Saving" : "Save"}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
