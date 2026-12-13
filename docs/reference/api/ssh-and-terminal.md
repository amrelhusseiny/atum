# SSH and terminal

**Status:** generated from the source; do not edit by hand.

Open a shell in a sandbox, or reach it over SSH. The browser terminal's event stream is documented separately.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `GET /api/instances/{name}/connect`

**Surface:** console — `GET /api/instances/{name}/connect`<br>**Capability:** `instances:shell`<br>**Status:** Released

A shell script that connects over SSH

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | a self-deleting key and the ssh invocation |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

---

## `POST /api/instances/{name}/ssh-cert`

**Surface:** console — `POST /api/instances/{name}/ssh-cert`<br>**Capability:** `instances:shell`<br>**Status:** Released

Issue a ten-minute SSH certificate

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | the certificate and its ephemeral key |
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
| `user` | string | no |  |
| `host` | string | no |  |
| `port` | integer | no |  |
| `privateKey` | string | no |  |
| `certificate` | string | no |  |
| `expires` | string | no |  |

---

## `GET /api/instances/{name}/ssh-key`

**Surface:** console — `GET /api/instances/{name}/ssh-key`<br>**Capability:** `instances:shell`<br>**Status:** Released

Download the instance's static SSH key

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Responses**

| Status | What it means |
|---|---|
| `200` | a private key file |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

---

## `DELETE /api/instances/{name}/terminal`

**Surface:** console — `DELETE /api/instances/{name}/terminal`<br>**Capability:** `instances:shell`<br>**Status:** Released

Close a terminal and its pty

The session must have been opened by the caller, on this instance; a session id is not a credential. A mismatch is a plain 404 so a probe cannot tell it from an unknown id.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `session` | string | yes |  |

```json
{
  "session": "pty_123"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | stopped |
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
| `stopped` | boolean | no |  |

---

## `GET /api/instances/{name}/terminal`

**Surface:** console — `GET /api/instances/{name}/terminal`<br>**Capability:** `instances:shell`<br>**Status:** Released

The terminal's server-sent event stream

`text/event-stream`. Default events carry one output chunk as JSON; `event: control` carries state, and `event: close` ends the stream. The protocol is described in prose in the API reference, because OpenAPI cannot model it fully.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |
| `session` | query | yes | string | the id from POST |

**Responses**

| Status | What it means |
|---|---|
| `200` | the event stream |
| `400` | the request is malformed |
| `401` | no usable credential |
| `403` | the credential may not do this |
| `404` | no such resource |
| `405` | this method is not served here |
| `409` | the resource is in a conflicting state |
| `500` | the console failed |
| `502` | the instance or provider failed |

---

## `POST /api/instances/{name}/terminal`

**Surface:** console — `POST /api/instances/{name}/terminal`<br>**Capability:** `instances:shell`<br>**Status:** Released

Open a terminal inside the instance

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `cols` | integer | no |  |
| `rows` | integer | no |  |

```json
{
  "cols": 120,
  "rows": 32
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | the session |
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
| `session` | string | no |  |
| `ptyID` | string | no |  |
| `title` | string | no |  |

---

## `POST /api/instances/{name}/terminal/input`

**Surface:** console — `POST /api/instances/{name}/terminal/input`<br>**Capability:** `instances:shell`<br>**Status:** Released

Write input to the terminal

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `session` | string | yes |  |
| `data` | string | yes |  |

```json
{
  "session": "pty_123",
  "data": "ls\r"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | written |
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

## `POST /api/instances/{name}/terminal/resize`

**Surface:** console — `POST /api/instances/{name}/terminal/resize`<br>**Capability:** `instances:shell`<br>**Status:** Released

Tell the pty its new size

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the instance name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `session` | string | yes |  |
| `cols` | integer | yes |  |
| `rows` | integer | yes |  |

```json
{
  "session": "pty_123",
  "cols": 100,
  "rows": 30
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | resized |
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
