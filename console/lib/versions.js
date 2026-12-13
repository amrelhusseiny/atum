// versions.js - one answer to "which OpenCode versions can this console run".
//
// The console's own page and the public API ask the same question. The shape
// is part of both contracts, so it is built once here rather than copied into
// each handler. The caller supplies the two lookups, because server.js and
// v1.js each receive them from the shared context.
export async function versionInfo({ cachedVersions, listInstances }) {
  const versions = await cachedVersions();
  const instances = await listInstances();
  const inUse = {};
  for (const instance of instances) {
    if (instance.opencodeVersion) {
      inUse[instance.opencodeVersion] = (inUse[instance.opencodeVersion] || 0) + 1;
    }
  }
  return {
    versions,
    newest: versions[versions.length - 1] || null,
    inUse,
  };
}
