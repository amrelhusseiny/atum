// users.js - who may use the console, and what each of them may do.
//
// The console shipped with one credential: a username and password in a Secret,
// compared with a constant-time check. That is fine for one operator and wrong
// for sharing, because every credential is equally powerful - an agent that
// only needs to prompt can also destroy every instance.
//
// This file is the model: a password hash, a small set of roles, and a flat list
// of capabilities they are made of. It has no cluster and no HTTP, so the rules
// can be tested directly.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// What a permission is. Flat strings, because a role assembled from them can be
// read at a glance and a matrix of booleans cannot.
export const CAPABILITIES = [
  "instances:read",
  "instances:write",
  "instances:prompt",
  "instances:shell",
  "instances:files",
  "secrets:read",
  "secrets:write",
  "providers:write",
  "tokens:manage",
  "users:manage",
  "audit:read",
  "usage:read",
  // Memory: read is searching and reading a document, write is putting one.
  // Delete is separate, and only an operator or above holds it - an agent may
  // add and overwrite but not erase.
  "rag:read",
  "rag:write",
  "rag:delete",
  // The session archive: reading it, and asking the engine to sync now.
  "history:read",
  "history:write",
  // A whole store in or out. Not the same permission as reading one document:
  // a backup contains every document and every transcript, and an import can
  // replace what is there. Admin only.
  "backup:read",
  "backup:write",
];

// Four roles, and no way to compose a fifth in the UI. A role is a label a
// person recognises; a per-user set of twelve checkboxes is a thing they get
// wrong and nobody notices.
//
//   admin     everything, including the other users
//   operator  runs instances; never sees a key or another person's account
//   viewer    looks, and cannot change anything
//   agent     an MCP client: reads and prompts, and nothing else
//
// `agent` deliberately has no instances:write, shell or files. It exists to say
// "this token may talk to the agent, not to the cluster".
export const ROLES = {
  admin: {
    label: "Admin",
    hint: "Everything: instances, secrets, providers, tokens and users.",
    capabilities: [...CAPABILITIES],
  },
  operator: {
    label: "Operator",
    hint: "Runs instances - create, destroy, prompt, shell. No secrets, no users.",
    capabilities: [
      "instances:read",
      "instances:write",
      "instances:prompt",
      "instances:shell",
      "instances:files",
      "audit:read",
      "usage:read",
      "rag:read",
      "rag:write",
      "rag:delete",
      "history:read",
      "history:write",
    ],
  },
  viewer: {
    label: "Viewer",
    hint: "Reads the console: instances, usage and the audit trail. Searches memory, changes nothing.",
    capabilities: ["instances:read", "audit:read", "usage:read", "rag:read", "history:read"],
  },
  agent: {
    label: "Agent",
    hint: "An MCP client: reads instances and runs prompts. Cannot change or shell into anything.",
    // An agent may search memory and write to it, but not delete: that keeps
    // one agent from erasing another's work, without getting in the way.
    capabilities: ["instances:read", "instances:prompt", "rag:read", "rag:write", "history:read"],
  },
  // The token handed to a sandbox so its agent can reach the console's memory.
  // Deliberately the narrowest role there is: no `instances:*` at all, so a
  // prompt injected into one sandbox cannot drive, shell into or destroy
  // another - and no `history:*` either, because the archive spans every
  // instance and one sandbox reading its siblings' transcripts is exactly the
  // isolation this console builds. A sandbox reads its own sessions through
  // OpenCode itself, as it always has.
  sandbox: {
    label: "Sandbox",
    hint: "A sandbox's own token: reads and writes the memory store. Cannot reach any instance.",
    capabilities: ["rag:read", "rag:write"],
  },
};

export const ROLE_NAMES = Object.keys(ROLES);

export function isRole(name) {
  return Object.prototype.hasOwnProperty.call(ROLES, String(name));
}

// The capabilities a role grants. An unknown role grants nothing, which is the
// safe direction to fail.
export function capabilitiesOf(role) {
  return isRole(role) ? [...ROLES[role].capabilities] : [];
}

export function roleCan(role, capability) {
  return capabilitiesOf(role).includes(capability);
}

// --- passwords --------------------------------------------------------------
// scrypt, from node's own crypto: no dependency, and the parameters travel with
// the hash so they can be raised later without knowing what the old ones were.
//
// The format is `scrypt$N$r$p$salt$key`, base64url for the binary parts. A
// string that does not parse, or a parameter set outside the accepted range,
// simply does not verify - it never falls back to a comparison.

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 32;
// Refuse a stored hash that asks for absurd work: a corrupted or hostile record
// must not become a denial of service when someone logs in.
const MAX_N = 1 << 20;

export function hashPassword(password, { salt = randomBytes(16), n = N, r = R, p = P } = {}) {
  const text = String(password || "");
  if (!text) throw new Error("a password is required");
  const key = scryptSync(text, salt, KEYLEN, { N: n, r, p, maxmem: 128 * 1024 * 1024 });
  return ["scrypt", n, r, p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

export function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, rawN, rawR, rawP, rawSalt, rawKey] = parts;
  const n = Number(rawN);
  const r = Number(rawR);
  const p = Number(rawP);
  if (![n, r, p].every((v) => Number.isInteger(v) && v > 0) || n > MAX_N) return false;
  let expected;
  try {
    expected = Buffer.from(rawKey, "base64url");
  } catch {
    return false;
  }
  if (!expected.length) return false;
  let actual;
  try {
    actual = scryptSync(String(password || ""), Buffer.from(rawSalt, "base64url"), expected.length, {
      N: n,
      r,
      p,
      maxmem: 128 * 1024 * 1024,
    });
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// --- records -----------------------------------------------------------------

// A username is what appears in the audit trail and in a URL, so it is a dns
// label: lowercase, short, no surprises.
export const USER_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

export function validUserName(name) {
  return USER_RE.test(String(name || ""));
}

// The record as it is stored. `hash` never leaves the server.
export function newUser({ name, password, role = "operator", now = new Date() } = {}) {
  if (!validUserName(name)) {
    throw Object.assign(new Error("a username is 2-32 lowercase letters, digits or dashes"), {
      status: 400,
    });
  }
  if (!isRole(role)) {
    throw Object.assign(new Error(`role must be one of: ${ROLE_NAMES.join(", ")}`), {
      status: 400,
    });
  }
  if (!String(password || "").length) {
    throw Object.assign(new Error("a password is required"), { status: 400 });
  }
  return {
    name,
    role,
    hash: hashPassword(password),
    created: now.toISOString(),
    disabled: false,
  };
}

// What the page is allowed to see. The hash is dropped here rather than at each
// call site, so there is one place that has to remember.
export function publicUser(user) {
  if (!user) return null;
  return {
    name: user.name,
    role: user.role,
    created: user.created || "",
    disabled: Boolean(user.disabled),
    capabilities: capabilitiesOf(user.role),
  };
}

// Is this user allowed to sign in and act?
export function userCan(user, capability) {
  if (!user || user.disabled) return false;
  return roleCan(user.role, capability);
}

// --- the guard rail ----------------------------------------------------------
// The account that owns the console must not be able to delete every admin and
// lock everybody out. Called before a change is written, so the refusal names
// what would break.
export function lastAdminProblem(users, { removing, demoting, disabling } = {}) {
  const admins = Object.values(users || {}).filter(
    (u) => u && !u.disabled && u.role === "admin",
  );
  const target = removing || demoting || disabling;
  if (!target) return null;
  const remains = admins.filter((u) => u.name !== target);
  if (admins.length && !remains.length) {
    return `'${target}' is the last admin; promote someone else first, or you will lock yourself out`;
  }
  return null;
}
