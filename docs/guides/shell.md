# Open a shell in an instance

**Status:** the terminal itself is released in v2.0.0. The draggable window and
the `/shell/<name>` pop-out are implemented on `main` and **not in a tagged
release** — see [feature status](../reference/feature-status.md).

## A shell in the container
The **Shell** button opens a real terminal **inside** the instance, over the
OpenCode server's own PTY. The console holds the websocket to the instance
and relays it to the browser over server sent events, with the keystrokes
posted back. You get a root shell in `/workspace` without leaving the
console.

![Terminal session establishment and ownership: the console reads the instance password, opens a PTY and websocket in the instance, registers the session with the opener's actor key, then bridges input and output; a different actor or instance gets 404.](../assets/diagrams/runtime-terminal.svg)

*Figure 1 — Opening and owning a terminal. Ownership is bound to the actor and
the instance, so a session identifier alone is not enough to attach.*

The terminal behaves like a terminal:

- **It is the right size.** The pty is opened at the size of the panel and told
  every time that changes — a rotation, a resized window, a dialog that grows —
  so a full-screen TUI works. `stty size` in the shell reports the real rows and
  columns, and the TUI redraws for them instead of drawing an 80x24 layout.
- **Select text and it is copied.** The selection is on the clipboard the
  moment you drag over it, and the header says `copied`.
- **Right click for the menu.** The browser's own menu opens, with **Copy**
  and **Paste** on it, exactly like a terminal emulator. Paste puts the
  clipboard into the shell.
- **The paste button** in the header pastes without a menu.
- **It is a window on a desktop.** Drag the header to move it, any edge or
  corner to resize it, and `A−`/`A+` to change the text size. Its geometry and
  zoom are remembered; double-click the header to recentre, `Escape` closes.
- **It can leave the tab.** The arrow in the header opens the same live shell
  in a window of its own (`/shell/<name>`), carrying the session id with it.
  The PTY, its scrollback and whatever is running stay in place, because the
  relay already replays its buffer and accepts more than one listener. The
  opener hands the shell over and closes its own panel; closing the pop-out
  ends the shell.

The right click paste works on a console served over plain `http://`, which
needs a little work: a page may only read the clipboard in a [secure
context](https://developer.mozilla.org/docs/Web/Security/Secure_Contexts), and
`document.execCommand("paste")` is blocked, so over `http://` the page cannot
take the clipboard by itself. The browser may — but only on a real user
gesture, and only into a text field. So the right click is pointed at a tiny
field that sits under the cursor, carrying the terminal's selection: the
menu belongs to that field, its **Copy** copies the selection and its
**Paste** hands the clipboard over in a paste event, which goes straight into
the shell.

Serve the console over `https://` and the page can read the clipboard
itself, so the paste button in the header becomes a single click with no
menu at all.
