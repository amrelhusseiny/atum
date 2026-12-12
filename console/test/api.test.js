// The route table behind 405/OPTIONS. It has to agree with the router; the
// eval performs the real HTTP checks.
import test from "node:test";
import assert from "node:assert/strict";
import { allowedV1 } from "../lib/v1.js";

test("allowedV1 names the methods for each public resource", () => {
  assert.deepEqual(allowedV1("/api/v1/instances"), ["GET", "HEAD", "POST", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/instances/demo"), ["GET", "HEAD", "DELETE", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/instances/demo/prompt"), ["POST", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/instances/demo/messages"), ["GET", "HEAD", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/instances/demo/expose"), ["POST", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/instances/demo/expose/8080"), ["DELETE", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/tokens"), ["GET", "HEAD", "POST", "OPTIONS"]);
  assert.deepEqual(allowedV1("/api/v1/tokens/ci"), ["GET", "HEAD", "DELETE", "OPTIONS"]);
  assert.equal(allowedV1("/api/v1/nope"), null);
});
