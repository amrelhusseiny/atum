// health.js - the pure half of "is this instance okay, and since when".
//
// The console already collects readiness, restarts, the last crash and the pod
// phase. What it never did was turn those into an answer. A row of numbers is
// not a diagnosis: "3 restarts" is a different situation from "3 restarts and
// ready", and "not ready" is different when it has been that way for four hours.
//
// Nothing here talks to the cluster, so the rules are testable.

// The states, worst first, so a caller can sort or pick the worst with index 0.
export const STATES = ["down", "crashloop", "starting", "degraded", "asleep", "ok"];

export const SEVERITY = {
  down: "signal",
  crashloop: "signal",
  starting: "muted",
  degraded: "chip",
  asleep: "muted",
  ok: "accent",
};

// A pod restarted more than this in the window is looping, not flapping.
export const CRASHLOOP_RESTARTS = 3;

/**
 * The state of one instance.
 *
 * The order of the checks matters and is the whole point:
 *   1. asleep   - a hibernated instance is not broken, it is deliberate
 *   2. down     - no ready replica at all
 *   3. crashloop- ready, but restarting over and over
 *   4. degraded - ready, but with a recent crash or restarts worth noticing
 *   5. starting - a fresh pod that has not been ready yet
 *   6. ok
 *
 * `now` is a parameter so "how long" is testable and does not drift.
 */
export function instanceHealth(row, now = Date.now()) {
  const {
    hibernated = false,
    ready = false,
    readyReplicas = 0,
    replicas = 0,
    restarts = 0,
    phase = "",
    lastCrash = null,
    created = "",
  } = row || {};

  if (hibernated) {
    return { state: "asleep", since: "", reason: "asleep: the pod is stopped and the volumes are kept" };
  }

  const ageSeconds = (() => {
    const t = Date.parse(created);
    return Number.isFinite(t) ? Math.round((now - t) / 1000) : null;
  })();

  if (!ready) {
    // A pod created moments ago is starting, not down. Without this every
    // create would flash red for the first few seconds.
    const starting = phase === "Pending" || (ageSeconds !== null && ageSeconds < 90 && restarts === 0);
    if (starting) {
      return {
        state: "starting",
        since: "",
        reason: `starting: ${phase || "waiting for a ready replica"}`,
      };
    }
    return {
      state: "down",
      since: lastCrash?.finishedAt || "",
      reason: lastCrash
        ? `down: ${lastCrash.reason}${lastCrash.exitCode !== null && lastCrash.exitCode !== undefined ? ` (exit ${lastCrash.exitCode})` : ""}`
        : `down: no ready replica (${readyReplicas}/${replicas || 1}, phase ${phase || "unknown"})`,
    };
  }

  if (restarts >= CRASHLOOP_RESTARTS) {
    return {
      state: "crashloop",
      since: lastCrash?.finishedAt || "",
      reason: `crash looping: ${restarts} restarts, last ${lastCrash?.reason || "unknown"}`,
    };
  }

  // Ready, but something is worth saying. An OOM even once is worth saying:
  // the next one may not recover.
  if (lastCrash) {
    const when = lastCrash.finishedAt || "";
    return {
      state: "degraded",
      since: when,
      reason: `degraded: recovered from ${lastCrash.reason}${restarts ? `, ${restarts} restart${restarts === 1 ? "" : "s"}` : ""}`,
    };
  }

  return { state: "ok", since: "", reason: "ready" };
}

// A one line summary for a list: the worst state, with a count.
export function summarise(rows, now = Date.now()) {
  const counts = {};
  for (const row of rows || []) {
    const { state } = instanceHealth(row, now);
    counts[state] = (counts[state] || 0) + 1;
  }
  const worst = STATES.find((s) => counts[s]) || "ok";
  return { counts, worst, healthy: worst === "ok" || worst === "asleep" };
}

// Did an instance change state? Returns the transition, or null. The console
// records these, so "when did this break" is answerable from the trail rather
// than only from a screenshot someone happened to take.
export function transition(previous, next) {
  const was = previous?.state || null;
  const is = next?.state || null;
  if (!is || was === is) return null;
  return { from: was, to: is, reason: next.reason || "" };
}
