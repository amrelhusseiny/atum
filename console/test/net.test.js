// The TCP probe, tested without a cluster: an open port answers true, a
// closed one false. This is also the test that would have caught the missing
// net import that made console_expose fail after it had already published.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { probeAddress } from "../lib/net.js";

test("probeAddress sees a listener and a closed port", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  assert.equal(await probeAddress("127.0.0.1", port, 1000), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await probeAddress("127.0.0.1", port, 500), false);
});
