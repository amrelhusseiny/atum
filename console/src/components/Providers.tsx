import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Cpu, Loader2, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import type { Provider, ProviderPreset, ProviderProbe } from "../lib/api";
import { Button, Chip, Field, Input } from "./ui";

const OPENAI_COMPATIBLE = "@opencode/ai/providers/openai-compatible";

type ProviderForm = {
  id: string;
  label: string;
  secret: string;
  apiKey: string;
  baseURL: string;
  header: string;
  prefix: string;
  models: string;
  providerPackage: string;
};

const blankProviderForm = (): ProviderForm => ({
  id: "",
  label: "",
  secret: "",
  apiKey: "",
  baseURL: "",
  header: "Authorization",
  prefix: "Bearer ",
  models: "",
  providerPackage: OPENAI_COMPATIBLE,
});

export function Providers({
  providers,
  presets,
  onSave,
  onDelete,
  onTest,
  onRefresh,
  onRefreshAll,
}: {
  providers: Provider[];
  presets: Record<string, ProviderPreset>;
  onSave: (id: string, body: any) => Promise<any>;
  onDelete: (id: string) => Promise<void>;
  onTest: (body: any) => Promise<ProviderProbe>;
  onRefresh: (id: string) => Promise<any>;
  onRefreshAll: () => Promise<any>;
}) {
  const [editing, setEditing] = useState<Provider | null>(null);
  const [creating, setCreating] = useState(false);
  const [id, setId] = useState("");
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseURL, setBaseURL] = useState("");
  const [header, setHeader] = useState("Authorization");
  const [prefix, setPrefix] = useState("Bearer ");
  const [models, setModels] = useState("");
  const [providerPackage, setProviderPackage] = useState(OPENAI_COMPATIBLE);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProviderProbe | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [initial, setInitial] = useState<ProviderForm>(blankProviderForm);

  const reset = () => {
    setEditing(null);
    setCreating(false);
    setId("");
    setLabel("");
    setSecret("");
    setApiKey("");
    setBaseURL("");
    setHeader("Authorization");
    setPrefix("Bearer ");
    setModels("");
    setProviderPackage(OPENAI_COMPATIBLE);
    setInitial(blankProviderForm());
    setTestResult(null);
    setTesting(false);
  };

  const applyPreset = (presetId: string) => {
    const p = presets[presetId];
    if (!p) return;
    const next = {
      id: presetId,
      label: p.label,
      // The preset does not touch the secret or the key field. Leave both
      // blank in the baseline so anything the user already typed still counts
      // as an unsaved change.
      secret: "",
      apiKey: "",
      baseURL: p.baseURL,
      header: p.header,
      prefix: p.prefix,
      models: p.models.join(", "),
      providerPackage: p.package || OPENAI_COMPATIBLE,
    };
    setId(next.id);
    setLabel(next.label);
    setBaseURL(next.baseURL);
    setHeader(next.header);
    setPrefix(next.prefix);
    setModels(next.models);
    setProviderPackage(next.providerPackage);
    setInitial(next);
    setTestResult(null);
  };

  const applyCustom = () => {
    reset();
    const next = { ...blankProviderForm(), label: "Custom provider" };
    setCreating(true);
    setLabel(next.label);
    setProviderPackage(next.providerPackage);
    setInitial(next);
  };

  const open = (p: Provider | null) => {
    if (p) {
      const next = {
        id: p.id,
        label: p.label,
        secret: p.secret,
        apiKey: "",
        baseURL: p.baseURL,
        header: p.header,
        prefix: p.prefix,
        models: (p.models || []).join(", "),
        providerPackage: p.package || OPENAI_COMPATIBLE,
      };
      setEditing(p);
      setCreating(false);
      setId(next.id);
      setLabel(next.label);
      setSecret(next.secret);
      setApiKey(next.apiKey);
      setBaseURL(next.baseURL);
      setHeader(next.header);
      setPrefix(next.prefix);
      setModels(next.models);
      setProviderPackage(next.providerPackage);
      setInitial(next);
      setTestResult(null);
    } else {
      // reset() clears creating too, so it runs first.
      reset();
      setCreating(true);
    }
  };

  const dirty =
    id !== initial.id ||
    label !== initial.label ||
    secret !== initial.secret ||
    apiKey !== initial.apiKey ||
    baseURL !== initial.baseURL ||
    header !== initial.header ||
    prefix !== initial.prefix ||
    models !== initial.models ||
    providerPackage !== initial.providerPackage;

  const requestClose = () => {
    if (busy || testing) return;
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    reset();
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await onTest({
        id,
        baseURL,
        header,
        prefix,
        secret,
        // An empty key means the server should use the stored one.
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      setTestResult(result);
      if (result.ok && result.models?.length) {
        // The provider is the source of truth. The field stays editable for
        // unusual endpoints, but nobody has to type the list.
        setModels(result.models.join(", "));
      }
    } catch (e: any) {
      setTestResult({
        ok: false,
        status: 0,
        error: e.message || "the provider could not be reached",
        hint: "Check the base URL, the key, the header and the prefix.",
      });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const result = await onSave(id, {
        label,
        secret,
        baseURL,
        header,
        prefix,
        package: providerPackage,
        // An empty key keeps the one already stored.
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        models: models
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean),
      });
      if (result?.refresh && !result.refresh.ok) {
        setTestResult(result.refresh);
        return;
      }
      reset();
    } catch {
      // The App already showed the error toast; keep the form open.
    } finally {
      setBusy(false);
    }
  };

  const refreshOne = async (providerId: string) => {
    setRefreshingId(providerId);
    try {
      await onRefresh(providerId);
    } catch {
      // The App already showed the error toast.
    } finally {
      setRefreshingId(null);
    }
  };

  const refreshAll = async () => {
    setRefreshingAll(true);
    try {
      await onRefreshAll();
    } catch {
      // The App already showed the error toast.
    } finally {
      setRefreshingAll(false);
    }
  };

  return (
    <div>
      <div className="sheet sheet-shadow-sm bg-paper p-4 mb-6 flex items-start gap-3">
        <div className="mt-0.5 text-accent">
          <ShieldCheck size={16} />
        </div>
        <div className="text-[12px] text-muted leading-relaxed">
          A provider pairs an endpoint with a key. The key lives{" "}
          <span className="text-ink">in this console</span> and is written into every
          container made with the provider, so the agent is configured from the first
          prompt. Replace the key here and the next container carries the new one.
        </div>
      </div>

      <div className="flex items-center justify-between mb-3 gap-2">
        <span className="label">
          {providers.length} provider{providers.length === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="subtle"
            size="sm"
            onClick={refreshAll}
            disabled={refreshingAll || providers.length === 0}
            title="Read the model list from every provider"
          >
            {refreshingAll ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <RefreshCw size={13} />
            )}
            Refresh models
          </Button>
          <Button size="sm" onClick={() => open(null)}>
            <Plus size={13} />
            Add provider
          </Button>
        </div>
      </div>

      {providers.length === 0 ? (
        <div className="sheet bg-paper p-12 text-center text-[13px] text-muted">
          <Cpu size={20} className="mx-auto mb-3 text-shade" />
          No providers yet. Add one to use a paid model.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <AnimatePresence>
            {providers.map((p, i) => (
              <motion.div
                key={p.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.14, delay: Math.min(i * 0.02, 0.12) }}
                className="sheet bg-paper"
              >
                <div className="flex items-start justify-between gap-2 px-4 pt-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[13px] font-bold text-ink truncate">{p.id}</p>
                    <p className="text-[11px] text-muted mt-1 truncate">
                      {p.label} - {p.baseURL}
                    </p>
                    <p className="text-[11px] text-muted mt-1">
                      {(p.models || []).length} models
                      {p.modelsAt
                        ? `, read from the endpoint at ${new Date(p.modelsAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => refreshOne(p.id)}
                      disabled={refreshingId === p.id}
                      title="Refresh models"
                      label="Refresh models"
                      iconOnly
                    >
                      {refreshingId === p.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <RefreshCw size={12} />
                      )}
                    </Button>
                    <Button variant="subtle" size="sm" onClick={() => open(p)}>
                      Edit
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => onDelete(p.id)}
                      title="Delete"
                    >
                      <Trash2 size={12} />
                    </Button>
                  </div>
                </div>
                <div className="px-4 py-3 mt-2 flex flex-wrap gap-1.5 border-t rule-faint">
                  <Chip tone={p.hasKey ? "tint" : "signal"}>
                    {p.hasKey ? "key set" : "no key yet"}
                  </Chip>
                  <Chip tone="tint">{p.secret}</Chip>
                  {!p.modelsAt ? <Chip tone="signal">models not read</Chip> : null}
                  {(p.models || []).slice(0, 3).map((m) => (
                    <Chip key={m} tone="chip">
                      {m}
                    </Chip>
                  ))}
                  {(p.models || []).length > 3 ? (
                    <span className="font-mono text-[11px] text-muted">
                      +{p.models.length - 3} more
                    </span>
                  ) : null}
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
              <h3 className="text-[15px] font-bold text-ink mb-4">
                {editing ? `Edit ${editing.id}` : "New provider"}
              </h3>

              {!editing ? (
                <Field
                  label="Preset"
                  hint="Pick one to fill the form, or use Custom for any OpenAI-compatible endpoint."
                >
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      onClick={applyCustom}
                      className="border border-accent bg-accent px-2 py-1 font-mono text-[11px] text-paper hover:bg-ink hover:border-ink transition-colors duration-100"
                    >
                      custom (openai-compatible)
                    </button>
                    {Object.keys(presets).map((k) => (
                      <button
                        key={k}
                        onClick={() => applyPreset(k)}
                        className="border border-ink bg-paper px-2 py-1 font-mono text-[11px] hover:bg-chip transition-colors duration-100"
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </Field>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Id">
                  {(fieldId) => (
                    <Input
                      id={fieldId}
                      value={id}
                      onChange={setId}
                      placeholder="anthropic"
                      mono
                      disabled={!!editing}
                    />
                  )}
                </Field>
                <Field label="Label">
                  {(fieldId) => (
                    <Input id={fieldId} value={label} onChange={setLabel} placeholder="Anthropic" />
                  )}
                </Field>
              </div>

              <Field
                label="API key"
                hint={
                  editing?.hasKey
                    ? "A key is stored. Leave this empty to keep it, or paste a new one to replace it."
                    : "Stored in the console, written into every container made with this provider."
                }
              >
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    value={apiKey}
                    onChange={setApiKey}
                    placeholder={editing?.hasKey ? "stored - paste to replace" : "paste the key"}
                    mono
                  />
                )}
              </Field>

              <Field
                label="Secret name"
                hint="Where the key is kept on the Secrets tab. Defaults to the provider id in capitals."
              >
                {(fieldId) => (
                <Input
                  id={fieldId}
                  value={secret}
                  onChange={setSecret}
                  placeholder={`${(id || "provider").toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`}
                  mono
                />
                )}
              </Field>

              <Field
                label="Base URL"
                hint="Use the API base, usually ending in /v1. Do not paste /chat/completions; the console strips that suffix."
              >
                {(fieldId) => (
                  <Input
                    id={fieldId}
                    value={baseURL}
                    onChange={setBaseURL}
                    placeholder="https://api.example.com/v1"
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
                label="Models"
                hint="Leave blank and use Test connection; the provider's list is filled in automatically. Saving and Refresh models also reread it."
              >
                {(fieldId) => (
                <textarea
                  id={fieldId}
                  value={models}
                  onChange={(e) => setModels(e.target.value)}
                  placeholder="leave blank to read them from the provider"
                  rows={3}
                  className="w-full px-3 py-2 bg-paper text-ink placeholder:text-faint border border-ink outline-none transition-colors duration-100 focus:bg-chip font-mono text-[12px]"
                />
                )}
              </Field>

              {testResult ? (
                <div
                  className={`mb-4 border p-3 text-[12px] leading-relaxed ${
                    testResult.ok
                      ? "border-accent text-accent"
                      : "border-signal text-signal"
                  }`}
                >
                  {testResult.ok ? (
                    <>
                      Connected - found {testResult.count ?? testResult.models?.length ?? 0} models
                      {testResult.elapsedMs ? ` in ${testResult.elapsedMs} ms` : ""}. The Models
                      field was filled from the provider.
                    </>
                  ) : (
                    <>
                      {testResult.status ? `HTTP ${testResult.status}: ` : ""}
                      {testResult.error || "the provider could not be reached"}
                      {testResult.hint ? ` ${testResult.hint}` : ""}
                    </>
                  )}
                </div>
              ) : null}

              <div className="flex gap-2 mt-2">
                <Button variant="subtle" onClick={requestClose} disabled={busy || testing}>
                  Cancel
                </Button>
                <Button
                  variant="ghost"
                  onClick={test}
                  disabled={testing || !baseURL}
                  title="Read the model list from the provider without saving"
                >
                  {testing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  {testing ? "Testing" : "Test connection"}
                </Button>
                <Button
                  onClick={save}
                  disabled={busy || testing || !id || !baseURL}
                  className="flex-1"
                >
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
