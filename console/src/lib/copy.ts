// Copying text.
//
// The console is served over plain HTTP, so `navigator.clipboard` is not
// available (it needs a secure context). Fall back to the old
// document.execCommand("copy") with a throwaway textarea, and only then give
// up.

export async function copyText(value: string): Promise<boolean> {
  // 1. The modern API, when the page is in a secure context.
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }

  // 2. The legacy path: a hidden textarea, selected, then copied.
  try {
    // The throwaway textarea takes the focus, so remember where it came
    // from and put it back: copying a line in the terminal must not stop
    // the terminal from receiving keystrokes.
    const before = document.activeElement as HTMLElement | null;
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, area.value.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    if (before && before !== area) before.focus?.();
    return ok;
  } catch {
    return false;
  }
}
