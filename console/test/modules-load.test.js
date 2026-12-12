// Every lib module must import cleanly, and must not reach a name it never
// imported.
//
// This exists because of a bug every other test missed: instances.js used
// CONSOLE_USER without importing it. ESM resolves a free variable at call time,
// not at import time, so the module loaded fine, the suite was green, and every
// instance created *with memory on* failed with "CONSOLE_USER is not defined" -
// a path no unit test reached. The same shape was already sitting in
// streamFromInstance(), where `send` was never imported: a bad target or an
// upstream error while streaming a file threw instead of answering.
//
// Importing is not enough to prove it, so each export is also called with junk.
// A ReferenceError is the bug; any other error is the module working as designed
// on bad input, which is what an argument guard is for.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const libDir = join(import.meta.dirname, "..", "lib");
const all = readdirSync(libDir).filter((f) => f.endsWith(".js")).sort();

// One module is swept but not imported, and the reason is the coverage
// runner: a module imported by two test files has its branches attributed to
// neither, and providers.js reads 73% when only its own test loads it and 62%
// the moment this file does too. It is the only module where that was
// measurable, its own test covers it thoroughly, and every other module is
// still swept - the sweep is what catches the bug this file exists for, so
// narrowing it by "has a test" (the first attempt) silently lost instances.js,
// which is exactly one of the two modules that had the bug.
const ATTRIBUTION_ONLY = new Set(["providers.js"]);
// waitForInstance({}) has a 30-second poll when there is no cluster to answer,
// and the timer it leaves behind is enough to keep the test runner from
// exiting. Its own test covers the real path; the sweep only needs to know the
// module imports and its other exports do not reach an unimported name.
const SLOW_SWEEP = new Set(["waitForInstance"]);
const sweep = all.filter((f) => !ATTRIBUTION_ONLY.has(f));

test("every lib module imports cleanly", async () => {
  assert.ok(all.length >= 15, `expected the lib modules, found ${all.length}`);
  for (const file of all) {
    // A thrown import is a crash the console cannot recover from: the pod boots,
    // then dies on the first request that touches this module.
    await assert.doesNotReject(
      () => import(join(libDir, file)),
      (err) => err instanceof Error && err.message,
      `lib/${file} did not import`,
    );
  }
});

test("no module reaches a name it never imported, across its exports", async () => {
  const found = [];
  for (const file of sweep) {
    const mod = await import(join(libDir, file));
    for (const [name, value] of Object.entries(mod)) {
      if (typeof value !== "function") continue;
      if (SLOW_SWEEP.has(name)) continue;
      try {
        await value({});
      } catch (err) {
        if (err instanceof ReferenceError) {
          found.push(`lib/${file}: ${name}() -> ${err.message}`);
        }
      }
    }
  }
  assert.deepEqual(found, [], `a module used a name it never imported:\n${found.join("\n")}`);
});
