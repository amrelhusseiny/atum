import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Dices, Loader2, Sparkles } from "lucide-react";
import type { Provider } from "../lib/api";
import { Button, Field, Input, SlideOver } from "./ui";

export function NewInstance({
  open,
  onClose,
  models,
  providers,
  onCreate,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  models: string[];
  providers: Provider[];
  onCreate: (v: {
    name: string;
    model: string;
    password: string;
    provider: string;
    memory: string;
    persistent: boolean;
    memoryTools: boolean;
    archive: boolean;
  }) => void;
  busy: boolean;
}) {
  const [name, setName] = useState("");
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState(models[0] || "");
  const [paidModel, setPaidModel] = useState("");
  const [modelFilter, setModelFilter] = useState("");
  const [password, setPassword] = useState("");
  const [memory, setMemory] = useState("4Gi");
  const [persistent, setPersistent] = useState(false);
  // Both on by default: a new sandbox can use the console's memory, and its
  // sessions are kept after it is gone. Either can be turned off here, and the
  // answer is recorded on the instance.
  const [memoryTools, setMemoryTools] = useState(true);
  const [archive, setArchive] = useState(true);
  const [touched, setTouched] = useState(false);

  const reset = () => {
    setName("");
    setProvider("");
    setModel(models[0] || "");
    setPaidModel("");
    setModelFilter("");
    setPassword("");
    setMemoryTools(true);
    setArchive(true);
    setMemory("4Gi");
    setPersistent(false);
    setTouched(false);
  };

  // Start from a clean form each time the drawer opens. The component stays
  // mounted while closed, so without this the previous entry would reappear.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) reset();
    wasOpen.current = open;
  }, [open]);

  const dirty =
    name !== "" ||
    provider !== "" ||
    model !== (models[0] || "") ||
    paidModel !== "" ||
    modelFilter !== "" ||
    password !== "" ||
    memory !== "4Gi" ||
    persistent;

  const requestClose = () => {
    if (busy) return;
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    onClose();
  };

  const valid = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name);
  const selected = providers.find((p) => p.id === provider);
  const modelOptions = provider ? selected?.models || [] : models;
  // A provider can offer hundreds of models; the filter is how a person finds
  // one of them without scrolling.
  const shownModels = modelFilter.trim()
    ? modelOptions.filter((m) => m.toLowerCase().includes(modelFilter.trim().toLowerCase()))
    : modelOptions;

  const random = () => {
    const bytes = new Uint8Array(18);
    crypto.getRandomValues(bytes);
    setPassword(Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));
  };

  const submit = () => {
    setTouched(true);
    if (!valid) return;
    if (provider && !paidModel) return;
    onCreate({
      name,
      model: provider ? paidModel : model,
      password,
      provider,
      memory,
      persistent,
      memoryTools,
      archive,
    });
  };

  return (
    <SlideOver
      open={open}
      onClose={requestClose}
      closeOnBackdrop={false}
      title="New OpenCode instance"
      subtitle="A disposable agent server. Nothing it stores survives the pod."
    >
      <Field
        label="Name"
        hint={
          touched && !valid ? (
            <span className="text-signal">Use lowercase letters, digits and dashes.</span>
          ) : (
            "Lowercase letters, digits and dashes. This becomes the hostname."
          )
        }
      >
        {(fieldId) => (
          <Input
            id={fieldId}
            value={name}
            onChange={setName}
            placeholder="my-agent"
            mono
            autoFocus
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        )}
      </Field>

      <Field
        label="Provider"
        hint="The provider's key is written into the container, so the agent is configured from the first prompt."
      >
        <div className="nested-panel grid grid-cols-1 gap-px bg-faint border border-ink max-h-52 overflow-y-auto">
          {true ? (
            <button
              onClick={() => {
                setProvider("");
                setModelFilter("");
              }}
              className={`flex items-center gap-2.5 px-3 py-2 text-left font-mono text-[12px] transition-colors duration-100 ${
                !provider ? "bg-solid text-solid-ink" : "bg-paper text-ink hover:bg-chip"
              }`}
            >
              <span className={`h-2 w-2 shrink-0 ${!provider ? "bg-accent" : "bg-faint"}`} />
              <span className="truncate">free - opencode/*</span>
            </button>
          ) : null}
          {providers.map((p) => {
            const active = provider === p.id;
            return (
              <button
                key={p.id}
                onClick={() => {
                  setProvider(p.id);
                  setPaidModel(p.models?.[0] || "");
                  setModelFilter("");
                }}
                className={`flex items-center gap-2.5 px-3 py-2 text-left font-mono text-[12px] transition-colors duration-100 ${
                  active ? "bg-solid text-solid-ink" : "bg-paper text-ink hover:bg-chip"
                }`}
              >
                <span className={`h-2 w-2 shrink-0 ${active ? "bg-accent" : "bg-faint"}`} />
                <span className="truncate">{p.label || p.id}</span>
                {p.label && p.label !== p.id ? (
                  <span
                    className={`shrink-0 font-mono text-[10px] ${
                      active ? "text-paper/60" : "text-shade"
                    }`}
                  >
                    {p.id}
                  </span>
                ) : null}
                <span className={`ml-auto shrink-0 text-[11px] ${active ? "text-paper/70" : "text-muted"}`}>
                  {p.models?.length || 0} models
                  {p.hasKey ? "" : " - no key"}
                </span>
              </button>
            );
          })}
        </div>
        {providers.length === 0 ? (
          <p className="mt-2 text-[11px] text-muted">
            No paid providers yet - add one on the Providers tab.
          </p>
        ) : null}
      </Field>

      <Field
        label="Model"
        hint={
          provider
            ? `Sent as "${provider}/${paidModel || "<model>"}", with the key from this console.`
            : "The free opencode/* models need no credentials."
        }
      >
        {modelOptions.length > 24 ? (
          <div className="flex items-center gap-2 mb-2">
            <Input
              value={modelFilter}
              onChange={setModelFilter}
              placeholder={`filter ${modelOptions.length} models`}
              mono
            />
            <span className="font-mono text-[11px] text-muted shrink-0">
              {shownModels.length}
            </span>
          </div>
        ) : null}
        <div className="nested-panel grid grid-cols-1 gap-px bg-faint border border-ink max-h-56 overflow-y-auto">
          {modelOptions.length === 0 ? (
            <p className="bg-paper text-ink px-3 py-2 text-[12px] text-muted">
              No models configured for this provider.
            </p>
          ) : null}
          {shownModels.length === 0 ? (
            <p className="bg-paper text-ink px-3 py-2 text-[12px] text-muted">
              Nothing matches that filter.
            </p>
          ) : null}
          {shownModels.map((m) => {
            const active = provider ? paidModel === m : model === m;
            return (
              <button
                key={m}
                onClick={() => (provider ? setPaidModel(m) : setModel(m))}
                className={`flex items-center gap-2.5 px-3 py-2 text-left font-mono text-[12px] transition-colors duration-100 ${
                  active ? "bg-solid text-solid-ink" : "bg-paper text-ink hover:bg-chip"
                }`}
              >
                <span
                  className={`h-2 w-2 shrink-0 ${active ? "bg-accent" : "bg-faint"}`}
                />
                <span className="truncate">{m}</span>
              </button>
            );
          })}
        </div>
      </Field>

      <Field
        label="Password"
        hint="Leave empty to generate one. It is shown once and never stored in the browser."
      >
        {(fieldId) => (
          <div className="flex gap-2">
            <Input
              id={fieldId}
              value={password}
              onChange={setPassword}
              placeholder="generated automatically"
              mono
            />
            <Button variant="subtle" onClick={random} title="Generate">
              <Dices size={14} />
            </Button>
          </div>
        )}
      </Field>

      <Field
        label="Memory"
        hint="The container holds the server and the agent's own tooling - an install, a build, a test suite. Too low a limit kills the server in the middle of a request."
      >
        {(fieldId) => (
        <div className="flex gap-2">
          <Input id={fieldId} value={memory} onChange={setMemory} placeholder="4Gi" mono />
          <div className="flex items-center gap-1">
            {["2Gi", "4Gi", "8Gi", "16Gi"].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMemory(m)}
                className={`h-8 px-2 text-[12px] font-mono border transition-colors duration-100 ${
                  memory === m
                    ? "bg-solid text-solid-ink border-ink"
                    : "bg-paper text-muted border-faint hover:border-ink"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        )}
      </Field>

      <Field
        label="Sessions"
        hint="A persistent instance keeps its session history and its files in volumes of their own, so they survive the pod being replaced - a memory change, an eviction, a restart. Everything else about an instance is still disposable."
      >
        {(fieldId) => (
        <button
          id={fieldId}
          type="button"
          aria-pressed={persistent}
          onClick={() => setPersistent((p) => !p)}
          className="flex items-center gap-2 h-8 px-2 text-[12px] border border-faint hover:border-ink transition-colors duration-100"
        >
          <span
            className={`h-3 w-3 border shrink-0 ${
              persistent ? "bg-accent border-accent" : "bg-paper border-faint"
            }`}
          />
          <span className={persistent ? "text-ink" : "text-muted"}>
            {persistent ? "Persistent" : "Disposable"}
          </span>
        </button>
        )}
      </Field>

      <Field
        label="Console"
        hint="What this instance may do with the console, and what the console keeps of it. Both are independent of the sandbox and can be turned on later only by re-creating it."
      >
        {() => (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={memoryTools}
              onClick={() => setMemoryTools((v) => !v)}
              className="flex items-center gap-2 h-8 px-2 text-[12px] border border-faint hover:border-ink transition-colors duration-100"
            >
              <span
                className={`h-3 w-3 border shrink-0 ${
                  memoryTools ? "bg-accent border-accent" : "bg-paper border-faint"
                }`}
              />
              <span className={memoryTools ? "text-ink" : "text-muted"}>
                {memoryTools ? "Memory tools on" : "No memory tools"}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={archive}
              onClick={() => setArchive((v) => !v)}
              className="flex items-center gap-2 h-8 px-2 text-[12px] border border-faint hover:border-ink transition-colors duration-100"
            >
              <span
                className={`h-3 w-3 border shrink-0 ${
                  archive ? "bg-accent border-accent" : "bg-paper border-faint"
                }`}
              />
              <span className={archive ? "text-ink" : "text-muted"}>
                {archive ? "Session history kept" : "Session history stays here"}
              </span>
            </button>
          </div>
        )}
      </Field>

      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-8 flex gap-2">
        <Button variant="subtle" onClick={requestClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          onClick={submit}
          disabled={busy || !valid || (!!provider && !paidModel)}
          className="flex-1"
        >
          {busy ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Launching
            </>
          ) : (
            <>
              <Sparkles size={14} />
              Launch
            </>
          )}
        </Button>
      </motion.div>

      {busy && (
        <p className="mt-4 text-[12px] text-muted leading-relaxed">
          Fetching the OpenCode binary into the shared cache if needed, then creating the
          workload. This usually takes a few seconds.
        </p>
      )}
    </SlideOver>
  );
}
