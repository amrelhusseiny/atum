# Sandbox lifecycle

**Status:** generated from the source; do not edit by hand.

Create, inspect, restart, duplicate, sleep, wake, upgrade and destroy a sandbox; publish its ports.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `POST /api/instances`

**Surface:** console — `POST /api/instances`<br>**Capability:** `instances:write`<br>**Status:** Released

Create an instance

**Request body**

`provider` and `model` are what the picker sends and what a usable instance needs; the public API checks them and answers 400 without them, while the console route passes them through and starts an instance with no model configured if they are absent.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | a DNS label; becomes the hostname |
| `provider` | string | no | a provider id from GET /api/models |
| `model` | string | no | a model id under that provider |
| `memory` | string | no |  |
| `persistent` | boolean | no |  |
| `ssh` | boolean | no |  |
| `secrets` | array | no | named secrets the broker may use; omit for the instance's provider key plus all named secrets, or list names to narrow the grant |
| `password` | string | no |  |
| `memoryEnabled` | boolean | no |  |
| `archive` | boolean | no |  |
| `waitSeconds` | integer | no |  |

```json
{
  "name": "demo",
  "provider": "commandcode",
  "model": "deepseek/deepseek-v4-flash",
  "persistent": true
}
```

**Responses**

| Status | What it means |
|---|---|
| `201` | created |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |
| `504` | the wait for a ready replica timed out |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `ready` | boolean | no |  |
| `phase` | string | no |  |
| `host` | string | no |  |
| `url` | string | no |  |
| `password` | string | no | the instance's own credential; only on create and duplicate |
| `sshPort` | integer \\| null | no |  |
| `nodePort` | integer \\| null | no |  |
| `opencodeVersion` | string \\| null | no |  |
| `memoryLimit` | string \\| null | no |  |
| `memoryUsed` | integer | no | the last metrics sample; 0 until the first |
| `image` | string | no |  |
| `model` | string | no | the configured model, provider/model |
| `provider` | string | no |  |
| `modelID` | string | no | the model part after provider/ |
| `exposed` | boolean | no | deprecated alias of tunnel; the Pair tunnel, not published ports |
| `tunnel` | boolean | no | OpenCode's remote Pair tunnel |
| `published` | boolean | no | true when ports has a published app |
| `lastSession` | string | no |  |
| `persistent` | boolean | no |  |
| `keepsSessions` | boolean | no |  |
| `keepsFiles` | boolean | no |  |
| `hibernated` | boolean | no | scaled to zero; storage is kept until destroy |
| `hibernatedAt` | string | no |  |
| `memoryEnabled` | boolean | no |  |
| `archiveEnabled` | boolean | no |  |
| `exists` | boolean | no |  |
| `ports` | array | no |  |
| `created` | string | no |  |
| `wait` | object | no |  |

---

## `DELETE /api/instances/{name}`

**Surface:** console — `DELETE /api/instances/{name}`<br>**Capability:** `instances:write`<br>**Status:** Released

Destroy it, and everything it owns

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | destroyed |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `POST /api/instances/{name}/duplicate`

**Surface:** console — `POST /api/instances/{name}/duplicate`<br>**Capability:** `instances:write`<br>**Status:** Released

Copy an instance's configuration into a new name

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes |  |

```json
{
  "name": "demo-copy"
}
```

**Responses**

| Status | What it means |
|---|---|
| `201` | created |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `ready` | boolean | no |  |
| `phase` | string | no |  |
| `host` | string | no |  |
| `url` | string | no |  |
| `password` | string | no | the instance's own credential; only on create and duplicate |
| `sshPort` | integer \\| null | no |  |
| `nodePort` | integer \\| null | no |  |
| `opencodeVersion` | string \\| null | no |  |
| `memoryLimit` | string \\| null | no |  |
| `memoryUsed` | integer | no | the last metrics sample; 0 until the first |
| `image` | string | no |  |
| `model` | string | no | the configured model, provider/model |
| `provider` | string | no |  |
| `modelID` | string | no | the model part after provider/ |
| `exposed` | boolean | no | deprecated alias of tunnel; the Pair tunnel, not published ports |
| `tunnel` | boolean | no | OpenCode's remote Pair tunnel |
| `published` | boolean | no | true when ports has a published app |
| `lastSession` | string | no |  |
| `persistent` | boolean | no |  |
| `keepsSessions` | boolean | no |  |
| `keepsFiles` | boolean | no |  |
| `hibernated` | boolean | no | scaled to zero; storage is kept until destroy |
| `hibernatedAt` | string | no |  |
| `memoryEnabled` | boolean | no |  |
| `archiveEnabled` | boolean | no |  |
| `exists` | boolean | no |  |
| `ports` | array | no |  |
| `created` | string | no |  |
| `wait` | object | no |  |

---

## `POST /api/instances/{name}/hibernate`

**Surface:** console — `POST /api/instances/{name}/hibernate`<br>**Capability:** `instances:write`<br>**Status:** Released

Scale the pod to zero, keeping every volume

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | asleep |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/instances/{name}/logs`

**Surface:** console — `GET /api/instances/{name}/logs`<br>**Capability:** `instances:read`<br>**Status:** Released

The container log

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `tail` | query | no | integer | lines from the end |

**Responses**

| Status | What it means |
|---|---|
| `200` | the log |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `DELETE /api/instances/{name}/pair`

**Surface:** console — `DELETE /api/instances/{name}/pair`<br>**Capability:** `instances:write`<br>**Status:** Released

Turn the Pair tunnel off

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the state |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `exposed` | boolean | no |  |
| `state` | string | no |  |
| `url` | string | no |  |
| `output` | string | no |  |

---

## `GET /api/instances/{name}/pair`

**Surface:** console — `GET /api/instances/{name}/pair`<br>**Capability:** `instances:read`<br>**Status:** Released

The Pair link and QR as the instance printed them

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the state |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `exposed` | boolean | no |  |
| `state` | string | no |  |
| `url` | string | no |  |
| `output` | string | no |  |

---

## `POST /api/instances/{name}/pair`

**Surface:** console — `POST /api/instances/{name}/pair`<br>**Capability:** `instances:write`<br>**Status:** Released

Roll the pod and hand out a fresh Pair link

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the new state |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `exposed` | boolean | no |  |
| `state` | string | no |  |
| `url` | string | no |  |
| `output` | string | no |  |

---

## `GET /api/instances/{name}/ports`

**Surface:** console — `GET /api/instances/{name}/ports`<br>**Capability:** `instances:read`<br>**Status:** Released

The app ports this instance publishes

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the ports |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `ports` | array | no |  |

---

## `POST /api/instances/{name}/ports`

**Surface:** console — `POST /api/instances/{name}/ports`<br>**Capability:** `instances:write`<br>**Status:** Released

Publish a port under a host of its own

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `port` | integer | yes |  |
| `name` | string | no |  |

```json
{
  "port": 3000,
  "name": "blog"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | published |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `port` | integer | no |  |
| `label` | string | no |  |
| `url` | string | no |  |
| `created` | boolean | no |  |

---

## `DELETE /api/instances/{name}/ports/{port}`

**Surface:** console — `DELETE /api/instances/{name}/ports/{port}`<br>**Capability:** `instances:write`<br>**Status:** Released

Stop publishing it

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `port` | path | yes | integer | the port |

**Responses**

| Status | What it means |
|---|---|
| `200` | unpublished |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `POST /api/instances/{name}/restart`

**Surface:** console — `POST /api/instances/{name}/restart`<br>**Capability:** `instances:write`<br>**Status:** Released

Replace the pods, keeping or losing sessions by storage

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | restarted |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `restarted` | integer | no |  |
| `sessions` | string | no |  |

---

## `POST /api/instances/{name}/upgrade`

**Surface:** console — `POST /api/instances/{name}/upgrade`<br>**Capability:** `instances:write`<br>**Status:** Released

Move an instance to another OpenCode version

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `version` | string | no |  |
| `waitSeconds` | integer | no |  |

**Responses**

| Status | What it means |
|---|---|
| `200` | upgraded |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |
| `504` | the wait for readiness timed out after the rollback |

**Success fields**

object.

---

## `POST /api/instances/{name}/wake`

**Surface:** console — `POST /api/instances/{name}/wake`<br>**Capability:** `instances:write`<br>**Status:** Released

Scale a sleeping instance back to one replica

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | awake |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/instances/{name}/workspace`

**Surface:** console — `GET /api/instances/{name}/workspace`<br>**Capability:** `instances:files`<br>**Status:** Released

List a directory in the workspace

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | query | no | string | a directory inside the workspace |

**Responses**

| Status | What it means |
|---|---|
| `200` | the entries |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/models`

**Surface:** console — `GET /api/models`<br>**Capability:** `instances:read`<br>**Status:** Released

The configured providers and their models

The model ids configured for a new instance. The provider-aware catalog with keys and a search is `GET /api/v1/models`.

**Responses**

| Status | What it means |
|---|---|
| `200` | the catalog |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `models` | array | no |  |

---

## `GET /api/state`

**Surface:** console — `GET /api/state`<br>**Capability:** `instances:read`<br>**Status:** Released

The console's whole dashboard snapshot

The dashboard's whole snapshot in one call: the console reads it on a poll, so a state change shows up in the audit trail at the same moment it shows up in the UI. It carries the instance list, the secret metadata (never values), the provider catalog, the presets, the namespace and a metrics sample.

**Responses**

| Status | What it means |
|---|---|
| `200` | instances, secrets, providers, presets and system usage |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `newestVersion` | string \\| null | no | what a fresh instance would get |
| `instances` | array | no |  |
| `secrets` | array | no |  |
| `policy` | object | no | which secret may go to which host |
| `providers` | array | no |  |
| `presets` | array | no |  |
| `namespace` | string | no |  |
| `baseDomain` | string | no |  |
| `refreshedAt` | string | no | when this snapshot was read |
| `system` | object | no |  |
| `sshUser` | string | no |  |
| `models` | array | no |  |

---

## `GET /api/v1/instances`

**Surface:** public v1 — `GET /api/v1/instances`<br>**Capability:** `instances:read`<br>**Status:** Released

List instances

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `view` | query | no | string | summary (default) or the full record |
| `query` | query | no | string | filter by name, host, model, provider or last session |

**Responses**

| Status | What it means |
|---|---|
| `200` | the instances |
| `304` | the list has not changed |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

array.

---

## `POST /api/v1/instances`

**Surface:** public v1 — `POST /api/v1/instances`<br>**Capability:** `instances:write`<br>**Status:** Released

Create an instance

**Request body**

`provider` and `model` are what the picker sends and what a usable instance needs; the public API checks them and answers 400 without them, while the console route passes them through and starts an instance with no model configured if they are absent.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | a DNS label; becomes the hostname |
| `provider` | string | yes | a provider id from GET /api/models |
| `model` | string | yes | a model id under that provider |
| `memory` | string | no |  |
| `persistent` | boolean | no |  |
| `ssh` | boolean | no |  |
| `secrets` | array | no | named secrets the broker may use; omit for the instance's provider key plus all named secrets, or list names to narrow the grant |
| `password` | string | no |  |
| `memoryEnabled` | boolean | no |  |
| `archive` | boolean | no |  |
| `waitSeconds` | integer | no |  |

```json
{
  "name": "demo",
  "provider": "commandcode",
  "model": "deepseek/deepseek-v4-flash",
  "memory": "2Gi",
  "persistent": true,
  "waitSeconds": 10
}
```

**Responses**

| Status | What it means |
|---|---|
| `201` | created |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |
| `504` | the wait for a ready replica timed out |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `ready` | boolean | no |  |
| `phase` | string | no |  |
| `host` | string | no |  |
| `url` | string | no |  |
| `password` | string | no | the instance's own credential; only on create and duplicate |
| `sshPort` | integer \\| null | no |  |
| `nodePort` | integer \\| null | no |  |
| `opencodeVersion` | string \\| null | no |  |
| `memoryLimit` | string \\| null | no |  |
| `memoryUsed` | integer | no | the last metrics sample; 0 until the first |
| `image` | string | no |  |
| `model` | string | no | the configured model, provider/model |
| `provider` | string | no |  |
| `modelID` | string | no | the model part after provider/ |
| `exposed` | boolean | no | deprecated alias of tunnel; the Pair tunnel, not published ports |
| `tunnel` | boolean | no | OpenCode's remote Pair tunnel |
| `published` | boolean | no | true when ports has a published app |
| `lastSession` | string | no |  |
| `persistent` | boolean | no |  |
| `keepsSessions` | boolean | no |  |
| `keepsFiles` | boolean | no |  |
| `hibernated` | boolean | no | scaled to zero; storage is kept until destroy |
| `hibernatedAt` | string | no |  |
| `memoryEnabled` | boolean | no |  |
| `archiveEnabled` | boolean | no |  |
| `exists` | boolean | no |  |
| `ports` | array | no |  |
| `created` | string | no |  |
| `wait` | object | no |  |

---

## `DELETE /api/v1/instances/{name}`

**Surface:** public v1 — `DELETE /api/v1/instances/{name}`<br>**Capability:** `instances:write`<br>**Status:** Released

Destroy it, and everything it owns

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | destroyed |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/v1/instances/{name}`

**Surface:** public v1 — `GET /api/v1/instances/{name}`<br>**Capability:** `instances:read`<br>**Status:** Released

One instance; optionally wait for it to be ready

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `wait` | query | no | integer | seconds to wait for a ready replica |

**Responses**

| Status | What it means |
|---|---|
| `200` | the instance |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |
| `504` | the wait for a ready replica timed out |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `ready` | boolean | no |  |
| `phase` | string | no |  |
| `host` | string | no |  |
| `url` | string | no |  |
| `password` | string | no | the instance's own credential; only on create and duplicate |
| `sshPort` | integer \\| null | no |  |
| `nodePort` | integer \\| null | no |  |
| `opencodeVersion` | string \\| null | no |  |
| `memoryLimit` | string \\| null | no |  |
| `memoryUsed` | integer | no | the last metrics sample; 0 until the first |
| `image` | string | no |  |
| `model` | string | no | the configured model, provider/model |
| `provider` | string | no |  |
| `modelID` | string | no | the model part after provider/ |
| `exposed` | boolean | no | deprecated alias of tunnel; the Pair tunnel, not published ports |
| `tunnel` | boolean | no | OpenCode's remote Pair tunnel |
| `published` | boolean | no | true when ports has a published app |
| `lastSession` | string | no |  |
| `persistent` | boolean | no |  |
| `keepsSessions` | boolean | no |  |
| `keepsFiles` | boolean | no |  |
| `hibernated` | boolean | no | scaled to zero; storage is kept until destroy |
| `hibernatedAt` | string | no |  |
| `memoryEnabled` | boolean | no |  |
| `archiveEnabled` | boolean | no |  |
| `exists` | boolean | no |  |
| `ports` | array | no |  |
| `created` | string | no |  |
| `wait` | object | no |  |

---

## `POST /api/v1/instances/{name}/expose`

**Surface:** public v1 — `POST /api/v1/instances/{name}/expose`<br>**Capability:** `instances:prompt`<br>**Status:** Released

Give a port a host of its own

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `port` | integer | yes |  |
| `name` | string | no |  |

```json
{
  "port": 3000,
  "name": "app"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | updated |
| `201` | published |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `port` | integer | no |  |
| `label` | string | no |  |
| `url` | string | no |  |
| `created` | boolean | no |  |

---

## `DELETE /api/v1/instances/{name}/expose/{port}`

**Surface:** public v1 — `DELETE /api/v1/instances/{name}/expose/{port}`<br>**Capability:** `instances:write`<br>**Status:** Released

Stop publishing it

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `port` | path | yes | integer | the published port |

**Responses**

| Status | What it means |
|---|---|
| `200` | unpublished |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/v1/instances/{name}/files`

**Surface:** public v1 — `GET /api/v1/instances/{name}/files`<br>**Capability:** `instances:files`<br>**Status:** Released

List a directory in the workspace

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | query | no | string | a directory relative to /workspace |

**Responses**

| Status | What it means |
|---|---|
| `200` | the entries |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `path` | string | no |  |
| `entries` | array | no |  |

---

## `POST /api/v1/instances/{name}/hibernate`

**Surface:** public v1 — `POST /api/v1/instances/{name}/hibernate`<br>**Capability:** `instances:write`<br>**Status:** Released

Scale the pod to zero, keeping every volume

RAM is released and the Deployment stays. Only an instance whose workspace and session history are claims can sleep; anything still in the pod is refused with 409. The PVCs, secrets, service, ingress and node ports are kept until the instance is destroyed.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | asleep |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the instance has emptyDir storage |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/v1/instances/{name}/logs`

**Surface:** public v1 — `GET /api/v1/instances/{name}/logs`<br>**Capability:** `instances:read`<br>**Status:** Released

The container's log, from a cursor

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `tail` | query | no | integer | lines from the end |

**Responses**

| Status | What it means |
|---|---|
| `200` | the log |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `lines` | array | no |  |
| `cursor` | string | no |  |

---

## `GET /api/v1/instances/{name}/messages`

**Surface:** public v1 — `GET /api/v1/instances/{name}/messages`<br>**Capability:** `instances:read`<br>**Status:** Released

One page of a session's transcript, oldest first

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `session` | query | no | string | omit to use the newest session |
| `limit` | query | no | integer | messages in this page |
| `cursor` | query | no | integer | start index; use nextCursor from the previous page |

**Responses**

| Status | What it means |
|---|---|
| `200` | a page, with the resolved session |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `session` | string | no | the resolved session id |
| `data` | array | no |  |
| `total` | integer | no |  |
| `nextCursor` | integer \\| null | no |  |

---

## `DELETE /api/v1/instances/{name}/opencode/{path}`

**Surface:** public v1 — `DELETE /api/v1/instances/{name}/opencode/{path}`<br>**Capability:** `instances:write`<br>**Status:** Released

The same, for a delete

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | path | yes | string | the path after /opencode/ |

**Responses**

| Status | What it means |
|---|---|
| `200` | the instance's answer |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/v1/instances/{name}/opencode/{path}`

**Surface:** public v1 — `GET /api/v1/instances/{name}/opencode/{path}`<br>**Capability:** `instances:write`<br>**Status:** Released

The instance's own OpenCode API, through the console

Forwarded with the console's credentials, so a caller needs no SSH and no network route to the pod. JSON endpoints only.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | path | yes | string | the path after /opencode/ |

**Responses**

| Status | What it means |
|---|---|
| `200` | the instance's answer |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `PATCH /api/v1/instances/{name}/opencode/{path}`

**Surface:** public v1 — `PATCH /api/v1/instances/{name}/opencode/{path}`<br>**Capability:** `instances:write`<br>**Status:** Released

The same, for a partial update

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | path | yes | string | the path after /opencode/ |

**Request body**

object.

**Responses**

| Status | What it means |
|---|---|
| `200` | the instance's answer |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `POST /api/v1/instances/{name}/opencode/{path}`

**Surface:** public v1 — `POST /api/v1/instances/{name}/opencode/{path}`<br>**Capability:** `instances:write`<br>**Status:** Released

The same, for a write

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | path | yes | string | the path after /opencode/ |

**Request body**

object.

**Responses**

| Status | What it means |
|---|---|
| `200` | the instance's answer |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `PUT /api/v1/instances/{name}/opencode/{path}`

**Surface:** public v1 — `PUT /api/v1/instances/{name}/opencode/{path}`<br>**Capability:** `instances:write`<br>**Status:** Released

The same, for a replace

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | path | yes | string | the path after /opencode/ |

**Request body**

object.

**Responses**

| Status | What it means |
|---|---|
| `200` | the instance's answer |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `POST /api/v1/instances/{name}/prompt`

**Surface:** public v1 — `POST /api/v1/instances/{name}/prompt`<br>**Capability:** `instances:prompt`<br>**Status:** Released

Run a prompt, optionally waiting for the answer

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `text` | string | yes |  |
| `provider` | string | no |  |
| `model` | string | no |  |
| `agent` | string | no |  |
| `session` | string | no | continue an existing session instead of making one |
| `wait` | boolean | no |  |
| `timeoutSeconds` | integer | no |  |
| `format` | object | no | structured output: {type:'json_schema', schema} |

```json
{
  "text": "Summarise README.md",
  "provider": "commandcode",
  "model": "deepseek/deepseek-v4-flash",
  "agent": "plan",
  "wait": true
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | the completed answer |
| `202` | accepted; the answer is still running |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |
| `504` | the wait for the answer timed out; the session keeps running |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `session` | string | no |  |
| `status` | string | no |  |
| `output` | string | no |  |
| `structured` | object \\| null | no |  |
| `instance` | string | no |  |
| `provider` | string | no |  |
| `model` | string | no |  |
| `agent` | string | no |  |
| `finish` | string \\| null | no |  |
| `error` | string | no |  |
| `tokens` | object \\| null | no |  |
| `cost` | number \\| null | no |  |
| `elapsedMs` | integer | no |  |

---

## `POST /api/v1/instances/{name}/upgrade`

**Surface:** public v1 — `POST /api/v1/instances/{name}/upgrade`<br>**Capability:** `instances:write`<br>**Status:** Released

Move an instance to another OpenCode version

Seeds the version into the shared cache, moves the binary mount and OPENCODE_VERSION, and replaces the pod. If it does not become ready the previous version is restored and the call fails with 502. A downgrade is allowed: it is the rollback path. Omit `version` for the newest seeded one. Refused with 409 when the instance is asleep or already runs that version.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `version` | string | no |  |
| `waitSeconds` | integer | no |  |

```json
{
  "version": "2.2.7",
  "waitSeconds": 90
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | upgraded |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | asleep, already on that version, or not a seeded version |
| `500` | the console failed |
| `502` | it did not become ready and was rolled back |
| `504` | the wait for readiness timed out after the rollback |

**Success fields**

object.

---

## `POST /api/v1/instances/{name}/wake`

**Surface:** public v1 — `POST /api/v1/instances/{name}/wake`<br>**Capability:** `instances:write`<br>**Status:** Released

Scale a sleeping instance back to one replica

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | awake |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

object.

---

## `GET /api/v1/models`

**Surface:** public v1 — `GET /api/v1/models`<br>**Capability:** `instances:read`<br>**Status:** Released

Providers with a key on file, their models, and the agent modes

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `query` | query | no | string | filter provider names and model ids |
| `provider` | query | no | string | one provider id |
| `limit` | query | no | integer | models per provider |

**Responses**

| Status | What it means |
|---|---|
| `200` | the catalog |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `providers` | array | no |  |
| `agents` | array | no |  |
| `query` | string | no |  |
| `limit` | integer | no |  |

---

## `GET /i/{name}/open`

**Surface:** console — `GET /i/{name}/open`<br>**Capability:** `instances:files`<br>**Status:** Released

Open the instance in the browser, already signed in

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the session, when the caller asked for JSON |
| `302` | a browser is redirected to the instance's pairing URL |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

**Success fields**

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `url` | string | no |  |
| `host` | string | no |  |
| `token` | string | no |  |
| `username` | string | no |  |
| `password` | string | no |  |

---

## `GET /i/{name}/workspace/{path}`

**Surface:** console — `GET /i/{name}/workspace/{path}`<br>**Capability:** `instances:files`<br>**Status:** Released

Read a workspace file through the console

The instance's own file API reads the bytes; the console sets the security policy. `download=1` adds an attachment header.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `path` | path | yes | string | the file path inside the workspace |
| `download` | query | no | string | send as an attachment |

**Responses**

| Status | What it means |
|---|---|
| `200` | the file |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |
