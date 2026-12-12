// accounts.js - the cluster half: the user store and the token store.
//
// Both live in Secrets in the console's namespace, written whole. The user store
// is small (a handful of people) and the token store has always been this shape,
// so there is no reason for a second mechanism.
//
// Nothing here decides anything: `users.js` owns the rules, this owns the bytes.
import { k8s, NAMESPACE } from "./core.js";
import { hashPassword, newUser, publicUser, verifyPassword } from "./users.js";

export const USERS_SECRET = "opencode-users";
export const TOKENS_SECRET = "opencode-api-tokens";

// --- users ------------------------------------------------------------------

async function readSecretJson(name, key) {
  try {
    const secret = await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${name}`);
    const raw = Buffer.from(secret.data?.[key] || "", "base64").toString("utf8");
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

async function writeSecretJson(name, key, value) {
  const secret = {
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name, namespace: NAMESPACE },
    type: "Opaque",
    data: { [key]: Buffer.from(JSON.stringify(value), "utf8").toString("base64") },
  };
  await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets/${name}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(secret),
  }).catch(async (err) => {
    if (err.status !== 404) throw err;
    await k8s(`/api/v1/namespaces/${NAMESPACE}/secrets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(secret),
    });
  });
}

export async function readUsers() {
  return readSecretJson(USERS_SECRET, "users.json");
}

export async function writeUsers(users) {
  await writeSecretJson(USERS_SECRET, "users.json", users);
  return users;
}

export async function getUser(name) {
  const users = await readUsers();
  return users[String(name || "")] || null;
}

// Everyone, without the hashes, for the page.
export async function listUsers() {
  const users = await readUsers();
  return Object.values(users)
    .map(publicUser)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The user a session belongs to, by name. This is the `lookup` that
 * `sessionUser` needs, and it is deliberately a fresh read: a user disabled
 * since the session was minted must stop working immediately.
 */
export async function lookupUser(name) {
  return getUser(name);
}

export async function createUser({ name, password, role }) {
  const users = await readUsers();
  if (users[name]) {
    throw Object.assign(new Error(`'${name}' already exists`), { status: 409 });
  }
  const record = newUser({ name, password, role });
  users[name] = record;
  await writeUsers(users);
  return publicUser(record);
}

/**
 * Change a role, a password, or the disabled flag. Only the fields given are
 * touched, so "disable" cannot accidentally blank a role.
 */
export async function updateUser(name, { role, password, disabled } = {}) {
  const users = await readUsers();
  const existing = users[name];
  if (!existing) throw Object.assign(new Error("no such user"), { status: 404 });

  const next = { ...existing };
  if (role !== undefined) next.role = role;
  if (disabled !== undefined) next.disabled = Boolean(disabled);
  if (typeof password === "string" && password.length) {
    next.hash = hashPassword(password);
    // A password change must end that user's sessions: the session is signed
    // with the hash, so this does it without a session table.
    next.passwordChanged = new Date().toISOString();
  }
  users[name] = next;
  await writeUsers(users);
  return publicUser(next);
}

export async function deleteUser(name) {
  const users = await readUsers();
  if (!users[name]) throw Object.assign(new Error("no such user"), { status: 404 });
  delete users[name];
  await writeUsers(users);
  return { name, deleted: true };
}

/**
 * Sign a user in. Returns the record on success, null on failure.
 *
 * The comparison is on the stored hash, and a wrong username takes the same
 * path as a wrong password - so timing does not say which one was wrong.
 */
export async function authenticate(name, password) {
  const user = await getUser(name);
  if (!user || user.disabled) {
    // Spend comparable time so a missing user is not obviously faster.
    verifyPassword(String(password || ""), hashPassword("timing-equaliser"));
    return null;
  }
  return verifyPassword(String(password || ""), user.hash) ? user : null;
}

// --- tokens -----------------------------------------------------------------
// A token already had a name, scopes and an expiry. What it never had was an
// owner, which is why the audit trail could not say which agent acted - every
// v1 action was attributed to the console's own user.
//
// A token now carries:
//   owner       the username that minted it
//   role        the role it acts as (so a token is never more powerful than
//               the person who made it, unless an admin says so)
//   instances   an optional allowlist; empty means every instance
//   lastUsed    updated when it authenticates, so a stale token is visible

export async function readTokens() {
  const tokens = await readSecretJson(TOKENS_SECRET, "tokens.json");
  // An expired token must not keep working because nobody read it.
  const now = Date.now();
  let changed = false;
  for (const [name, entry] of Object.entries(tokens)) {
    const expires = entry?.expires ? Date.parse(entry.expires) : NaN;
    if (Number.isFinite(expires) && expires <= now) {
      delete tokens[name];
      changed = true;
    }
  }
  if (changed) await writeSecretJson(TOKENS_SECRET, "tokens.json", tokens).catch(() => {});
  return tokens;
}

export async function writeTokens(tokens) {
  await writeSecretJson(TOKENS_SECRET, "tokens.json", tokens);
  return tokens;
}

// The page's view: never the hash.
export function publicToken(name, entry) {
  return {
    name,
    owner: entry.owner || "",
    role: entry.role || "",
    scopes: entry.scopes || [],
    instances: entry.instances || [],
    created: entry.created || "",
    expires: entry.expires || "",
    lastUsed: entry.lastUsed || "",
  };
}

export async function listTokens() {
  const tokens = await readTokens();
  return Object.entries(tokens)
    .map(([name, entry]) => publicToken(name, entry))
    .sort((a, b) => (a.created < b.created ? 1 : -1));
}

// Record that a token was used, at most once a minute per token: this is a
// visibility nicety, not an audit trail, and it must not write on every request.
export async function touchToken(name) {
  const tokens = await readTokens();
  const entry = tokens[name];
  if (!entry) return;
  const last = entry.lastUsed ? Date.parse(entry.lastUsed) : 0;
  if (Number.isFinite(last) && Date.now() - last < 60_000) return;
  entry.lastUsed = new Date().toISOString();
  tokens[name] = entry;
  await writeTokens(tokens).catch(() => {});
}
