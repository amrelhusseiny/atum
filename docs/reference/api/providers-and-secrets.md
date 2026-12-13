# Providers and secrets

**Status:** generated from the source; do not edit by hand.

The provider catalog and the write-only secret store the broker injects.

This page is generated from the contract in
`console/lib/openapi.js`. The machine-readable form is
[`v1.json`](../openapi/v1.json) for the public API and
[`console.json`](../openapi/console.json) for the console's own.

Operations marked **Unreleased** are implemented on `main` and not in the
tagged release; see [feature status](../feature-status.md).

## `GET /api/providers`

**Surface:** console — `GET /api/providers`<br>**Capability:** `secrets:read`<br>**Status:** Released

The providers and the console's presets

**Responses**

| Status | What it means |
|---|---|
| `200` | the providers |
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
| `presets` | array | no |  |

---

## `DELETE /api/providers/{name}`

**Surface:** console — `DELETE /api/providers/{name}`<br>**Capability:** `providers:write`<br>**Status:** Released

Remove a provider

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the provider id |

**Responses**

| Status | What it means |
|---|---|
| `200` | removed |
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

## `PUT /api/providers/{name}`

**Surface:** console — `PUT /api/providers/{name}`<br>**Capability:** `providers:write`<br>**Status:** Released

Create or update a provider

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the provider id |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `label` | string | no |  |
| `baseURL` | string | no |  |
| `secret` | string | no |  |
| `header` | string | no |  |
| `prefix` | string | no |  |
| `models` | array | no |  |
| `inherit` | boolean | no |  |

```json
{
  "label": "Command Code",
  "baseURL": "https://api.example.com/v1",
  "secret": "COMMANDCODE_API_KEY"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | saved |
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

## `POST /api/providers/{name}/refresh`

**Surface:** console — `POST /api/providers/{name}/refresh`<br>**Capability:** `providers:write`<br>**Status:** Released

Refresh one provider's model list

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the provider id |

**Responses**

| Status | What it means |
|---|---|
| `200` | the models it found |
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

## `POST /api/providers/refresh`

**Surface:** console — `POST /api/providers/refresh`<br>**Capability:** `providers:write`<br>**Status:** Released

Refresh every provider's model list

**Responses**

| Status | What it means |
|---|---|
| `200` | one result per provider |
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
| `results` | array | no |  |

---

## `POST /api/providers/test`

**Surface:** console — `POST /api/providers/test`<br>**Capability:** `providers:write`<br>**Status:** Released

Test a provider without saving it

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | no |  |
| `baseURL` | string | no |  |
| `secret` | string | no |  |
| `header` | string | no |  |
| `prefix` | string | no |  |

```json
{
  "id": "commandcode",
  "baseURL": "https://api.example.com/v1"
}
```

**Responses**

| Status | What it means |
|---|---|
| `200` | reachable, and what it answered |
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

## `GET /api/secrets`

**Surface:** console — `GET /api/secrets`<br>**Capability:** `secrets:read`<br>**Status:** Released

Secret names and their host policy; never values

**Responses**

| Status | What it means |
|---|---|
| `200` | the secrets |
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
| `secrets` | array | no |  |
| `policy` | object | no |  |

---

## `DELETE /api/secrets/{name}`

**Surface:** console — `DELETE /api/secrets/{name}`<br>**Capability:** `secrets:write`<br>**Status:** Released

Delete a secret

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the secret name |

**Responses**

| Status | What it means |
|---|---|
| `200` | deleted |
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
| `hosts` | array | no |  |
| `header` | string \\| null | no |  |
| `prefix` | string \\| null | no |  |
| `description` | string | no |  |
| `provider` | string \\| null | no |  |
| `value` | string | no | write-only; never returned |
| `deleted` | boolean | no |  |

---

## `PUT /api/secrets/{name}`

**Surface:** console — `PUT /api/secrets/{name}`<br>**Capability:** `secrets:write`<br>**Status:** Released

Create or update a secret

The value is write-only. Omit it when editing to keep the current one. `hosts` is the only set of hosts the broker may send it to; empty blocks every host.

**Parameters**

| Name | In | Required | Type | Notes |
|---|---|---|---|---|
| `name` | path | yes | string | the secret name |

**Request body**

| Field | Type | Required | Notes |
|---|---|---|---|
| `value` | string | no |  |
| `hosts` | array | no |  |
| `header` | string | no |  |
| `prefix` | string | no |  |
| `description` | string | no |  |

```json
{
  "value": "ghp_example",
  "hosts": [
    "api.github.com",
    "github.com"
  ],
  "description": "GitHub personal access token"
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

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | no |  |
| `hosts` | array | no |  |
| `header` | string \\| null | no |  |
| `prefix` | string \\| null | no |  |
| `description` | string | no |  |
| `provider` | string \\| null | no |  |
| `value` | string | no | write-only; never returned |
| `deleted` | boolean | no |  |
