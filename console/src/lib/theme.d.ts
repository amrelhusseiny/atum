// Types for theme.js, which stays plain JavaScript so the unit tests can import
// it in node without a build step.

export type Theme = "light" | "dark";

/** The user's choice: follow the OS, or pin a colour. */
export type Mode = "system" | "light" | "dark";

export function systemTheme(): Theme;
/** The stored choice, or null when the console is following the system. */
export function stored(): Theme | null;
export function mode(): Mode;
/** The colour to paint right now. */
export function resolve(): Theme;

/** What one click on the theme button should do. */
export function nextMode(mode: Mode, theme: Theme): Mode;

export function useTheme(): {
  theme: Theme;
  mode: Mode;
  choose: (next: Mode) => void;
  toggle: () => void;
};
