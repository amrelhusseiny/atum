// admin-auth.js - the credential that may manage tokens.
//
// A token cannot mint or revoke a token: that would let a leaked credential
// make itself permanent. Token management takes the console's own authority
// instead - the break-glass Basic account or a signed-in admin session.
//
// `CONSOLE_PASSWORD` unset used to mean "no password required", which made the
// token routes anonymous. It now means "the break-glass path is unavailable":
// only an admin in the user store may manage tokens, and an installation with
// neither has no token administrator until one is created. That is the safe
// failure; the installer always generates a password, and the bootstrap is
// documented in docs/guides/people-roles-tokens.md.
//
// The decision is here, not in server.js, so it can be tested without starting
// the console or touching the user store.

/**
 * The actor for a request that presents console-administrator credentials.
 *
 * Returns null for anything else, including a valid Bearer token: this door
 * answers to the console's password and its session cookie only.
 */
export function adminCaller({
  authorization = "",
  password = "",
  user = "",
  validCredentials,
  sessionActor = null,
} = {}) {
  const header = String(authorization || "");
  if (header.startsWith("Basic ")) {
    // No configured console password: there is no credential to match, so the
    // break-glass door is closed. It must not decide "nothing to check".
    if (!password) return null;
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    if (idx < 0) return null;
    const name = decoded.slice(0, idx);
    const secret = decoded.slice(idx + 1);
    if (!validCredentials(name, secret, user, password)) return null;
    return { kind: "user", name: user, role: "admin", via: "break-glass" };
  }
  // A signed-in admin is the same authority reached another way. Anyone else,
  // and anyone anonymous, is not.
  return sessionActor && sessionActor.role === "admin" ? sessionActor : null;
}

export function adminAuthorized(input) {
  return adminCaller(input) !== null;
}
