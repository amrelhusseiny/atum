# Security headers

**Status:** Released in v2.0.0. Applies to `main`.

## The headers, and what a proxied file may do

Every response carries a Content-Security-Policy, `X-Content-Type-Options:
nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a
`Permissions-Policy` that denies the camera, the microphone and geolocation, and
`Cross-Origin-Opener-Policy: same-origin`. The page policy is `'self'` for
everything, with two deliberate concessions: inline scripts (one boot block
applies the stored theme before first paint) and inline styles (the UI sets a
few style attributes). It is pinned by a test that fails if a second inline
script appears, so the concession cannot quietly grow.

The **file proxy is stricter, and for a reason.** `/i/:name/workspace/*` serves
a file out of an instance onto the console's origin — and the console is the
thing that runs that instance's code. So a proxied file is served with
`default-src 'none'; sandbox`, and the console's own security headers win over
whatever the instance sent. The instance still decides the `Content-Type` (a png
is a png); it does not decide the policy. The Files panel only lists and
downloads, never renders inline, so nothing depends on loosening it.
