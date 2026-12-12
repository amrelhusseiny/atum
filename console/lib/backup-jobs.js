// backup-jobs.js - the synchronous work behind a backup or a restore.
//
// Kept separate from backup.js so the work can run in a worker thread: these
// functions open the store, do the long SQLite call, and close it again. The
// routes never call them directly; `runBackupJob` in backup.js puts them on a
// thread so a 2 GiB `VACUUM INTO` cannot stop the console answering /livez.
import { inspectDb } from "./backup.js";
import {
  RAG_SCHEMA_VERSION,
  checkRagBackup,
  closeRag,
  inspectRagBackup,
  mergeRagFrom,
  openRag,
  snapshotRag,
  writeRagMetaAt,
} from "./rag-store.js";
import {
  SCHEMA_VERSION,
  closeSessions,
  mergeSessionsFrom,
  openSessions,
  snapshotSessions,
} from "./history-store.js";

function ragExport({ store, dest, meta }) {
  openRag(store);
  try {
    snapshotRag(dest);
    // The snapshot says what made its vectors; the live store is not written
    // by a GET, and a worker has its own connection anyway.
    writeRagMetaAt(dest, meta);
    return { path: dest };
  } finally {
    closeRag();
  }
}

function ragImport({ store, upload, mode, model, provider, dimensions, allowModelMismatch }) {
  inspectDb(upload, {
    tables: ["documents", "chunks", "document_versions"],
    maxVersion: RAG_SCHEMA_VERSION,
  });
  const bag = inspectRagBackup(upload);
  checkRagBackup(bag, { model, provider, dimensions, allowModelMismatch });
  openRag(store);
  try {
    return {
      result: mergeRagFrom(upload, { mode }),
      source: {
        provider: String(bag.meta.embedding_provider || ""),
        model: String(bag.meta.embedding_model || ""),
        dimensions: bag.dimensions,
      },
    };
  } finally {
    closeRag();
  }
}

function historyExport({ store, dest }) {
  openSessions(store);
  try {
    snapshotSessions(dest);
    return { path: dest };
  } finally {
    closeSessions();
  }
}

function historyImport({ store, upload, mode }) {
  inspectDb(upload, {
    tables: ["instances", "sessions", "messages"],
    maxVersion: SCHEMA_VERSION,
  });
  openSessions(store);
  try {
    return { result: mergeSessionsFrom(upload, { mode }) };
  } finally {
    closeSessions();
  }
}

export function runJob(job) {
  switch (job?.kind) {
    case "rag-export":
      return ragExport(job);
    case "rag-import":
      return ragImport(job);
    case "history-export":
      return historyExport(job);
    case "history-import":
      return historyImport(job);
    default:
      throw Object.assign(new Error(`unknown backup job '${String(job?.kind)}'`), { status: 500 });
  }
}
