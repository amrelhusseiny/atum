// headers.js - the security headers every response carries.
//
// Kept apart from the router so the policy is one readable list and can be
// tested without a server. These are the defaults a control plane should ship
// with; none of them depend on the deployment.

// The page is served from the console's own origin and talks only to it: no
// third-party scripts, no CDN fonts. Two things are deliberately loosened:
//
//   * 'unsafe-inline' for scripts, because the shell has one inline block that
//     applies the stored theme before first paint (to avoid a flash). That
//     block is ours and fixed; everything else is /app.js.
//   * inline styles, because the UI sets a few style attributes.
//
// xterm renders into canvases, and the shell streams over EventSource, so
// connect-src stays 'self'.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  // Nothing in the console is framed, and nothing may frame it. A page an
  // agent wrote lives on its own host precisely so it cannot.
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

// The proxy half of the file route. A file is only ever downloaded, never
// rendered, so it gets its own deny-everything policy: if a Content-Type ever
// says HTML, this still refuses to run it on the console's origin.
export const FILE_POLICY = ["default-src 'none'", "sandbox"].join("; ");

export const SECURITY_HEADERS = {
  "content-security-policy": CSP,
  // The browser must not guess: a file served as text/plain stays text/plain.
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  // Nothing here needs a camera, a microphone or a location.
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  // A cross-origin opener must not get a handle on this window.
  "cross-origin-opener-policy": "same-origin",
};

export const CSP_VALUE = CSP;
