#!/usr/bin/env node
// expose - give an app inside this container a hostname of its own.
//
//   expose 4321            -> app.<instance>.<domain>
//   expose 4321 blog       -> blog.<instance>.<domain>
//   expose list            what is published
//   expose rm 4321         stop publishing it
//
// The console does the work: it adds the port to this instance's service and
// creates the Ingress. The token below is this instance's own, and it can only
// publish this instance's ports.
//
// The app must listen on 0.0.0.0. A host reaches the pod's address, not the
// container's loopback, so an app on 127.0.0.1 or ::1 answers 502.
//
// Written in node because the stock image has no curl - and node is always
// there, for every instance.
const CONSOLE_URL = process.env.CONSOLE_URL || "";
const INSTANCE = process.env.INSTANCE_NAME || "";
const TOKEN = process.env.PUBLISH_TOKEN || "";

const USAGE = `usage: expose <port> [name]
       expose list
       expose rm <port>

  expose 4321 blog     publish port 4321 as blog.<instance>.<domain>
  expose 4321          publish it as app.<instance>.<domain>
  expose list          what is published
  expose rm 4321       stop publishing it

The app must listen on 0.0.0.0, not 127.0.0.1 - a host reaches the pod's
address, and an app on the loopback answers 502:
  npm run dev -- --host 0.0.0.0`;

function fail(message, code = 1) {
  console.error(`error: ${message}`);
  process.exit(code);
}

if (!CONSOLE_URL || !INSTANCE) fail("this container was not made by the console (CONSOLE_URL/INSTANCE_NAME)");
if (!TOKEN) fail("PUBLISH_TOKEN is not set - this container predates publishing, or the token is missing");

async function call(method, path, body) {
  const url = `${CONSOLE_URL}/api/instances/${encodeURIComponent(INSTANCE)}${path}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    fail(`the console is not reachable at ${CONSOLE_URL}: ${err.message}`);
  }
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    fail(`the console answered ${res.status}: ${text.slice(0, 120)}`);
  }
  if (!res.ok || data.error) fail(data.error || `the console answered ${res.status}`);
  return data;
}

function show(result) {
  if (result.url) console.log(`  ${result.url}`);
  else if (Array.isArray(result.ports)) {
    if (!result.ports.length) console.log("  nothing published");
    for (const p of result.ports) console.log(`  :${p.port}  ${p.url || ""}`);
  }
  if (result.probe) {
    if (result.probe.reachable) {
      console.log("  the app answers on the pod address");
    } else {
      console.log("  the app does NOT answer on the pod address:");
      console.log(`  ${result.probe.detail || "nothing is listening on that port"}`);
      console.log("");
      console.log("  start it on 0.0.0.0, not 127.0.0.1, for example:");
      console.log("    npm run dev -- --host 0.0.0.0");
    }
  }
}

const [first, second] = process.argv.slice(2);

if (!first || first === "-h" || first === "--help" || first === "help") {
  console.log(USAGE);
  process.exit(0);
}

if (first === "list" || first === "ls") {
  show(await call("GET", "/ports"));
} else if (first === "rm" || first === "unexpose") {
  if (!second || !/^\d+$/.test(second)) fail("which port?", 2);
  show(await call("DELETE", `/ports/${second}`));
} else {
  if (!/^\d+$/.test(first)) fail(`'${first}' is not a port`, 2);
  show(await call("POST", "/ports", { port: Number(first), ...(second ? { name: second } : {}) }));
}
