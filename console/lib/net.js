// net.js - the one TCP probe. It lives apart from instances.js so the probe
// can be tested without a cluster, and so the import it needs cannot be
// forgotten in the module that happens to call it.
import { connect } from "node:net";

// Does something accept a connection on host:port? A refused connection, a
// timeout and a bad address all answer false; the caller only wants to know
// whether an Ingress could reach it.
export function probeAddress(host, port, timeout = 2500) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = connect({ host, port, timeout });
    const done = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.on("connect", () => done(true));
    socket.on("timeout", () => done(false));
    socket.on("error", () => done(false));
  });
}
