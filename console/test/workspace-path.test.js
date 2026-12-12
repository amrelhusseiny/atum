// A workspace path from the browser must not leave /workspace.
import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKSPACE_ROOT,
  workspaceLocation,
  workspacePath,
} from "../lib/workspace-path.js";

test("ordinary nested paths are kept", () => {
  assert.equal(workspacePath(""), "");
  assert.equal(workspacePath("src"), "src");
  assert.equal(workspacePath("src/lib/a.js"), "src/lib/a.js");
  assert.equal(workspacePath("src//lib/./a.js"), "src/lib/a.js");
  assert.equal(workspacePath("/workspace/src/a.js"), "src/a.js");
  // The file proxy hands over a single leading slash for a workspace path.
  assert.equal(workspacePath("/AGENTS.md", { rooted: true }), "AGENTS.md");
  assert.equal(workspacePath("/src/a.js", { rooted: true }), "src/a.js");
  assert.equal(workspacePath("/", { rooted: true }), "");
  // A ?path= query is relative: a leading slash means the container's root.
  assert.throws(() => workspacePath("/etc"), /outside the workspace/);
  assert.equal(workspacePath("/workspace/src/a.js"), "src/a.js");
});

test("a path that climbs out is refused", () => {
  for (const bad of [
    "..",
    "../etc",
    "../../../etc/passwd",
    "a/../../b",
    "/workspace/../etc",
    "src/../../../etc",
    "/etc",
    "/etc/passwd",
  ]) {
    assert.throws(() => workspacePath(bad), /outside the workspace/, bad);
  }
});

test("a nested climb that stays inside is allowed", () => {
  assert.equal(workspacePath("a/../b"), "b");
  assert.equal(workspacePath("a/b/../../c"), "c");
});

test("the location is always under the workspace root", () => {
  assert.equal(workspaceLocation(""), WORKSPACE_ROOT);
  assert.equal(workspaceLocation("src/a.js"), "/workspace/src/a.js");
  assert.throws(() => workspaceLocation("../etc"), /outside the workspace/);
  assert.equal(workspaceLocation("/AGENTS.md", { rooted: true }), "/workspace/AGENTS.md");
});

test("an absolute path is refused only for the query form", () => {
  assert.throws(() => workspacePath("/etc"), /outside the workspace/);
  assert.equal(workspacePath("/etc", { rooted: true }), "etc");
  // The query form names a workspace-relative directory.
  assert.equal(workspacePath("src"), "src");
  assert.throws(() => workspacePath("/src"), /outside the workspace/);
});
