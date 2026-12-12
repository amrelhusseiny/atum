// The light / dark theme.
//
// Two things decide it, and the order between them is the whole design:
//
//   1. If the user has picked a theme, that wins. Forever, even if the system
//      changes underneath them.
//   2. Otherwise it follows the system, live. Switching the OS theme must
//      change the console without a reload.
//
// The previous version stored a choice on first load, which quietly turned
// "follow the system" into "frozen at whatever the system was when you first
// visited". Nothing then adapted, and the setting looked deliberate.

import { useCallback, useEffect, useState } from "react";

const KEY = "oc-sandbox-theme";

// How the console decides. "system" means "whatever the OS says right now".

const QUERY = "(prefers-color-scheme: dark)";

export function systemTheme() {
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia(QUERY).matches ? "dark" : "light";
  }
  return "light";
}

// Only a real choice is stored. Nothing is written on load, so an untouched
// console keeps following the system for as long as it is untouched.
export function stored() {
  try {
    const v = localStorage.getItem(KEY);
    return v === "dark" || v === "light" ? v : null;
  } catch {
    return null;
  }
}

export function mode() {
  return stored() ?? "system";
}

export function resolve() {
  return stored() ?? systemTheme();
}

// Keep the browser chrome in step: the address bar on mobile, the title bar on
// a desktop install. These are the actual page colours, not a near-miss.
const CHROME = { light: "#00704a", dark: "#000000" };

function paint(theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.removeAttribute("media");
    meta.setAttribute("content", CHROME[theme]);
  });
}

// What one click on the theme button should do.
//
// The rule: never pick the colour that is already on screen. Following the
// system while it is light and then choosing "light" changes nothing visible,
// and a button that appears to do nothing is a button people stop pressing.
//
//   system, showing light -> pin dark
//   system, showing dark  -> pin light
//   pinned light          -> pinned dark
//   pinned dark           -> system
// What one press of the theme button does.
//
// The button is a two-way switch, not a three-stop dial:
//
//     follow the system  <->  pinned to one colour
//
// and the pinned colour is always the one you are *not* looking at. So:
//
//     system, showing light  ->  pinned dark
//     pinned dark            ->  system   (which is light)
//     system, showing dark   ->  pinned light
//     pinned light           ->  system   (which is dark)
//
// A three-stop ring was the obvious design and it does not work: "system" and
// the pinned colour can look identical, so one of the three stops is a press
// that changes nothing. Two states, where the pinned colour is defined as the
// opposite of the system's, means every press is visible and both pinned
// colours are reachable.
export function nextMode(mode, theme) {
  if (mode === "system") return theme === "dark" ? "light" : "dark";
  return "system";
}

export function useTheme() {
  // The resolved colour, and the user's mode. They differ when following the
  // system, and the page needs both: one to paint, one to show in the UI.
  const [theme, setTheme] = useState(resolve);
  const [current, setCurrent] = useState(mode);

  const apply = useCallback((next) => {
    setTheme(next);
    paint(next);
  }, []);

  useEffect(() => {
    paint(theme);
  }, [theme]);

  // Follow the system for as long as the user has not chosen. A listener, not
  // a one-off read: this is what makes it adapt while the page is open.
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(QUERY);
    const onChange = () => {
      // A choice already on disk still wins; only an untouched console moves.
      if (stored()) return;
      setTheme(mq.matches ? "dark" : "light");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // A choice in another tab reaches this one.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== KEY) return;
      const next = stored();
      setCurrent(next ?? "system");
      setTheme(next ?? systemTheme());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Explicit choice: remember it.
  const choose = useCallback((next) => {
    setCurrent(next);
    try {
      if (next === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      // private mode: the choice lasts for this page only
    }
    apply(next === "system" ? systemTheme() : next);
  }, [apply]);

  // The header button: one click always changes what you see.
  const toggle = useCallback(() => {
    choose(nextMode(current, theme));
  }, [current, theme, choose]);

  return { theme, mode: current, choose, toggle };
}
