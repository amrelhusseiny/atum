// Where the shell window sits, and how big it is.
//
// Pure arithmetic on purpose: the panel drags and resizes on every pointer
// move, and "clamp a rectangle to a viewport" is the one part of that worth
// testing without a browser. The component owns the pointer events; this owns
// the numbers they produce.

/** @typedef {{ x: number, y: number, width: number, height: number }} Geometry */
/** @typedef {{ width: number, height: number }} Viewport */

export const MIN_WIDTH = 420;
export const MIN_HEIGHT = 260;
// The dialog's own ceiling: wider than the content column and taller than the
// reading area would be a window pretending to be a page.
export const MAX_WIDTH = 896;
export const MAX_HEIGHT = 640;
// A window flush with the edge cannot be grabbed again on some window managers.
export const MARGIN = 8;

export const MIN_FONT = 10;
export const MAX_FONT = 18;
export const DEFAULT_FONT = 12;

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * A starting window: most of the viewport, never below the minimum, never
 * larger than the old dialog, centred in what is left.
 *
 * @param {Viewport} viewport
 * @returns {Geometry}
 */
export function defaultGeometry(viewport) {
  const vw = Math.max(1, Number(viewport?.width) || 0);
  const vh = Math.max(1, Number(viewport?.height) || 0);
  const roomW = Math.max(1, vw - 2 * MARGIN);
  const roomH = Math.max(1, vh - 2 * MARGIN);
  const width = Math.round(Math.min(Math.max(vw * 0.72, MIN_WIDTH), MAX_WIDTH, roomW));
  const height = Math.round(Math.min(Math.max(vh * 0.7, MIN_HEIGHT), MAX_HEIGHT, roomH));
  return {
    x: Math.round((vw - width) / 2),
    y: Math.round((vh - height) / 2),
    width,
    height,
  };
}

/**
 * Keep the whole window on screen. A shell dragged half off the display, or a
 * window restored on a monitor that no longer exists, is a lost shell.
 *
 * @param {Geometry} geometry
 * @param {Viewport} viewport
 * @returns {Geometry}
 */
export function clampGeometry(geometry, viewport) {
  const vw = Math.max(1, Number(viewport?.width) || 0);
  const vh = Math.max(1, Number(viewport?.height) || 0);
  const roomW = Math.max(1, vw - 2 * MARGIN);
  const roomH = Math.max(1, vh - 2 * MARGIN);
  const width = Math.round(clamp(Number(geometry?.width), Math.min(MIN_WIDTH, roomW), roomW));
  const height = Math.round(clamp(Number(geometry?.height), Math.min(MIN_HEIGHT, roomH), roomH));
  const x = Math.round(clamp(Number(geometry?.x), MARGIN, Math.max(MARGIN, vw - width - MARGIN)));
  const y = Math.round(clamp(Number(geometry?.y), MARGIN, Math.max(MARGIN, vh - height - MARGIN)));
  return { x, y, width, height };
}

/**
 * Read a stored window. Anything that is not four finite numbers is not a
 * window: `null`, so the caller starts from the default instead of guessing.
 *
 * @param {string | null | undefined} raw
 * @param {Viewport} viewport
 * @returns {Geometry | null}
 */
export function parseGeometry(raw, viewport) {
  if (!raw) return null;
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== "object") return null;
    if (!["x", "y", "width", "height"].every((key) => Number.isFinite(parsed[key]))) {
      return null;
    }
    return clampGeometry(parsed, viewport);
  } catch {
    return null;
  }
}

/**
 * The shell's own address: /shell/<name>?session=<id>.
 *
 * The pop-out needs a real route, not a query on the dashboard, so the window's
 * URL says what it is. A name is a DNS label (the API's rule); a session id is
 * the relay's `t_...` ticket, and anything else is dropped rather than sent to
 * the terminal route.
 *
 * @param {string} pathname
 * @param {string} [search]
 * @returns {{ name: string, session: string } | null}
 */
export function parseShellRoute(pathname, search = "") {
  const match = /^\/shell\/([^/]+)\/?$/.exec(String(pathname || ""));
  if (!match) return null;
  let name;
  try {
    name = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (name.length > 63 || !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name)) return null;
  let session = "";
  try {
    session = new URLSearchParams(search).get("session") || "";
  } catch {
    session = "";
  }
  if (!/^t_[A-Za-z0-9]{4,40}$/.test(session)) session = "";
  return { name, session };
}

/**
 * A font size the terminal can actually use.
 *
 * @param {number | string | null | undefined} value
 * @returns {number}
 */
export function clampFont(value) {
  // Number(null) and Number("") are 0, which would clamp to the floor - a
  // setting nobody chose. Missing means the default.
  if (value === null || value === undefined || value === "") return DEFAULT_FONT;
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? clamp(n, MIN_FONT, MAX_FONT) : DEFAULT_FONT;
}
