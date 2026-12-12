// Is this a phone held sideways?
//
// The layout used to switch on width alone, so a landscape phone (640-932px
// wide, ~390px tall) got the desktop row: the nav wrapped to a second line and
// the header took 116px, leaving a terminal less than half the screen. A phone
// is identified by a coarse pointer plus a short viewport, which a desktop
// never satisfies and a touchscreen laptop does not either (it is tall).
export const PHONE_LANDSCAPE = "(max-height: 500px) and (orientation: landscape) and (pointer: coarse)";

/** True when a phone is held sideways. Reads matchMedia; no resize listener needed. */
export function isPhoneLandscape(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(PHONE_LANDSCAPE).matches;
}
