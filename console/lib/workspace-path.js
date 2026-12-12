// workspace-path.js - keep a user-supplied workspace path inside /workspace.
//
// The console hands the path to the instance's own file api. That api resolves
// it relative to the workspace, so "../../etc" walked out of the container's
// workspace and listed /etc. The console must refuse it before it is sent.
//
// Pure, so the rule is testable without a cluster.
export const WORKSPACE_ROOT = "/workspace";

// Normalize a relative path and reject anything that climbs out. Returns the
// cleaned relative path ("" for the root), or throws a 400.
export function workspacePath(value, { rooted = false } = {}) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  // Two callers, two shapes:
  //   - a ?path= query is a relative workspace path, so "/etc" means the
  //     container's /etc and is refused;
  //   - the file proxy matches "/i/<name>/workspace(/...)?" and hands over
  //     "/AGENTS.md" for a file directly in the workspace, so a single leading
  //     slash there is the workspace root.
  // "/workspace/x" is accepted by both, and anything that climbs out is
  // refused by both.
  let relative;
  if (raw === WORKSPACE_ROOT || raw.startsWith(`${WORKSPACE_ROOT}/`)) {
    relative = raw.slice(WORKSPACE_ROOT.length).replace(/^\/+/, "");
  } else if (rooted) {
    relative = raw.replace(/^\/+/, "");
  } else {
    if (raw.startsWith("/")) throw badPath(value);
    relative = raw;
  }
  const parts = [];
  for (const segment of relative.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!parts.length) throw badPath(value);
      parts.pop();
      continue;
    }
    if (segment.includes("\0")) throw badPath(value);
    parts.push(segment);
  }
  return parts.join("/");
}

// The absolute path inside the instance, always under the workspace root.
export function workspaceLocation(value, options = {}) {
  const relative = workspacePath(value, options);
  return relative ? `${WORKSPACE_ROOT}/${relative}` : WORKSPACE_ROOT;
}

function badPath(value) {
  return Object.assign(
    new Error(`'${String(value).slice(0, 80)}' is outside the workspace`),
    { status: 400 },
  );
}
