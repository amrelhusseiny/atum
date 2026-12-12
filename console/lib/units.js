// units.js - the pure logic behind the console, kept away from the server.
//
// Everything here takes its inputs as arguments and returns a value or throws:
// no cluster, no files, no clock. That is what makes it testable in CI with
// nothing running, which is the point of the file.

// An app of an instance gets a host: <app>.<instance>.<domain>.
export function appHost(name, app, domain) {
  return `${app}.${name}.${domain}`;
}

export const APP_NAME = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
export const RESERVED_APPS = new Set(["code"]);

export function appName(value) {
  const raw = String(value || "").trim().toLowerCase();
  const name = raw || "app";
  if (!APP_NAME.test(name) || name.length > 40) {
    throw Object.assign(new Error("the app name must be a dns label: a-z, 0-9 and -"), {
      status: 400,
    });
  }
  if (RESERVED_APPS.has(name)) {
    throw Object.assign(new Error(`'${name}' is the console's own name for this instance`), {
      status: 400,
    });
  }
  return name;
}

// {{KEY}} substitution for the instance template.
export function render(template, values) {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.split(`{{${key}}}`).join(value);
  }
  return out;
}

// A memory limit: "4Gi", "512Mi", "2G". An empty value takes the default; a
// limit above the ceiling is refused rather than silently clamped.
export const DEFAULT_MEMORY = "4Gi";
export const MAX_MEMORY_BYTES = 24 * 1024 ** 3;

export function memoryLimit(value, fallback = DEFAULT_MEMORY) {
  const raw = String(value || "").trim();
  if (!raw) return fallback;
  const m = /^(\d+(?:\.\d+)?)([EPTGMK]i?)?$/.exec(raw);
  if (!m) {
    throw Object.assign(new Error(`'${raw}' is not a memory limit`), { status: 400 });
  }
  const units = { E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, K: 1e3 };
  // "Gi" is 1024^3, "G" is 1000^3.
  const binary = {
    Ki: 1024,
    Mi: 1024 ** 2,
    Gi: 1024 ** 3,
    Ti: 1024 ** 4,
    Pi: 1024 ** 5,
    Ei: 1024 ** 6,
  };
  let bytes = Number(m[1]);
  if (m[2]) {
    bytes *= m[2].endsWith("i") ? binary[m[2]] || 0 : units[m[2][0].toUpperCase()] || 0;
  }
  if (!Number.isFinite(bytes) || bytes <= 0) {
    throw Object.assign(new Error(`'${raw}' is not a memory limit`), { status: 400 });
  }
  if (bytes > MAX_MEMORY_BYTES) {
    throw Object.assign(new Error("the limit may not be more than 24Gi"), { status: 400 });
  }
  return raw;
}

// The instance name: a dns label, because it becomes a hostname.
export const INSTANCE_NAME = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

export function instanceName(value) {
  const name = String(value || "");
  if (!INSTANCE_NAME.test(name) || name.length > 40) {
    throw Object.assign(new Error("invalid instance name"), { status: 400 });
  }
  return name;
}

// The memory figure a metrics entry reports, in bytes. The api answers in Ki,
// Mi or Gi depending on the cluster.
export function usageBytes(raw) {
  const text = String(raw || "0");
  const n = parseInt(text.replace(/[^0-9]/g, ""), 10) || 0;
  if (text.endsWith("Ki")) return n * 1024;
  if (text.endsWith("Mi")) return n * 1024 ** 2;
  if (text.endsWith("Gi")) return n * 1024 ** 3;
  if (text.endsWith("Ti")) return n * 1024 ** 4;
  return n;
}

// The cpu figure a metrics entry reports, in millicores: "250m" or nanocores.
export function usageMillicores(raw) {
  const text = String(raw || "0");
  const n = parseInt(text.replace(/[^0-9]/g, ""), 10) || 0;
  return text.endsWith("n") ? n / 1e6 : n;
}

// A prompt that waited successfully is only "completed" if the agent stopped
// on its own. Any other finish reason is a failure the caller must see.
export function promptStatus(finish, current = "completed") {
  if (current !== "completed") return current;
  return finish && finish !== "stop" ? "error" : "completed";
}

// One page of messages, oldest first. The cursor is the index to start at,
// so a caller reads a session from the beginning and decides how far to go.
// MAX is a guard against a single call, not a limit on what exists.
export function pageMessages(list, limit = 50, cursor = 0) {
  const items = Array.isArray(list) ? list : [];
  const total = items.length;
  const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const start = Math.min(Math.max(Number(cursor) || 0, 0), total);
  const end = Math.min(start + size, total);
  return {
    data: items.slice(start, end),
    total,
    nextCursor: end < total ? end : null,
  };
}
