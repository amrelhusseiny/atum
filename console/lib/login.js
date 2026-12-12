// login.js - the decision half of the browser login, kept away from the
// router so the throttle, the cookie and the audit can be tested.
import {
  clearSessionCookie,
  sessionCookie,
  sessionValue,
  validCredentials,
} from "./auth.js";

export function loginAttempt({
  body = {},
  client = "unknown",
  user,
  password,
  secure = false,
  throttle,
  audit = () => {},
}) {
  if (!throttle.allowed(client)) {
    return { status: 429, body: { error: "too many login attempts; try again in a minute" } };
  }
  if (!password || validCredentials(body.username, body.password, user, password)) {
    throttle.clear(client);
    if (!password) return { status: 200, body: { ok: true } };
    audit("auth.login", "signed in", { via: "console" });
    return {
      status: 200,
      body: { ok: true },
      cookie: sessionCookie(sessionValue(user, password), { secure }),
    };
  }
  throttle.fail(client);
  audit("auth.login.failed", `refused a sign in from ${client}`, { status: "denied" });
  return { status: 401, body: { error: "invalid username or password" } };
}

export function logoutAttempt({ secure = false, audit = () => {} } = {}) {
  audit("auth.logout", "signed out", { via: "console" });
  return { status: 200, body: { ok: true }, cookie: clearSessionCookie({ secure }) };
}
