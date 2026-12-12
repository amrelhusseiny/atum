// backup-worker.js - the thread entry point for runBackupJob.
//
// Everything interesting is in backup-jobs.js; this file only moves the result
// or the error back to the console's event loop. Errors carry the same
// status/code a route would have thrown, so a 409 stays a 409 through the
// thread boundary.
import { parentPort, workerData } from "node:worker_threads";
import { runJob } from "./backup-jobs.js";

// Importing this file for the module sweep must be harmless: only a real
// worker has a parentPort. The job itself never runs on the main thread.
if (parentPort) {
  try {
    parentPort.postMessage({ ok: true, result: await runJob(workerData) });
  } catch (err) {
    parentPort.postMessage({
      ok: false,
      error: {
        message: String(err?.message || err),
        status: err?.status || 0,
        code: err?.code || "",
      },
    });
  } finally {
    parentPort.close();
  }
}
