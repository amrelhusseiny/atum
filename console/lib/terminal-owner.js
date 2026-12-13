// terminal-owner.js - who may touch an open terminal.
//
// A terminal id is not a credential. It travels in a query string, a JSON body
// and the browser's own state, so anyone who learns it must still prove that
// the session is theirs and that it belongs to the instance in the URL.
//
// The registry itself lives in server.js because the pty and its websocket do.
// This module is the decision only, so the rules can be tested without a
// cluster and without starting the server.

// A stable label for an authenticated principal. The kind is part of it on
// purpose: a user and a token may share a name, and they are not the same
// caller.
export function actorKey(actor) {
  if (!actor || !actor.name) return "";
  return `${actor.kind || "user"}:${actor.name}`;
}

/**
 * May this guard use this session?
 *
 * `guard` is what an HTTP handler knows: the instance name from the path and
 * the authenticated actor. A guard with no usable actor is refused - an
 * unauthenticated request must not become a system call by passing `{}`.
 *
 * No guard at all is the internal path: the idle reaper, instance destruction
 * and shutdown close sessions by id after the instance is already gone. Those
 * callers are the server itself, not a request, and they are the only ones
 * allowed to look a session up without an owner.
 */
export function sessionOwnedBy(session, guard) {
  if (!session) return false;
  if (!guard) return true;
  if (guard.name != null && session.name !== guard.name) return false;
  const key = actorKey(guard.actor);
  return Boolean(key) && session.openedBy === key;
}
