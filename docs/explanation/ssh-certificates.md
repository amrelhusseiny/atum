# SSH certificates

**Status:** released in v2.0.0. Derived from `console/lib/sshca.js` and the
instance template.

Every instance runs an SSH daemon. The question is what key opens it. A static
key per instance is a long-lived credential that has to be copied, stored and
remembered; the console uses a certificate authority instead, and keeps the
private half.

## The CA

On first use the console generates an ed25519 key pair and stores it in the
namespace as the Secret `opencode-ssh-ca`. The private key never leaves the
console. Every instance is configured with the public half as a
`TrustedUserCAKeys`, so any certificate signed by that CA is accepted.

Node's `crypto` generates and signs; there is no `openssh` binary involved. That
matters because the console runs unprivileged and read-only, and cannot install
one.

![SSH certificate issuance: the console reads or creates the CA Secret, issues a short-lived certificate for principal root with a fresh ephemeral key, reads the instance's node port and returns key, certificate, host and port; the client connects directly to sshd, which trusts the CA public key.](../assets/diagrams/runtime-ssh.svg)

*Figure 1 — Issuing a certificate and connecting. The CA private key stays in
the console; the certificate is never stored. The static key download is shown
as the fallback it is.*

## What a certificate contains

When you press **SSH** (or call the route), the console:

1. generates a fresh ed25519 key pair;
2. builds an OpenSSH user certificate for the public half, with principal
   `root`, serial `0`, no extensions, valid from one minute ago (clock skew) to
   ten minutes from now;
3. signs it with the CA key;
4. returns the private key and the certificate once.

The certificate is good for **ten minutes**. It is not stored anywhere. An old
certificate copied off a terminal is worthless after that, and revoking a person
does not require touching every instance.

## The static key, and why it still exists

Not every client speaks certificates — some editors, some CI steps, some
`scp` invocations. The card's **Connect** panel offers the instance's own
key pair behind a warning, because it is a long-lived credential:

- it opens the instance until the instance is destroyed or its key is rotated;
- downloading it is recorded in the audit trail (`credential.ssh-key`);
- the Connect script wraps it so a user does not have to `chmod` by hand.

Prefer the certificate. Use the static key when a tool leaves you no choice.

## Instances without SSH

`ssh: false` at creation means the instance runs no sshd. The key pair is still
generated, because the pod mounts the public half, but it opens nothing. This is
useful for an instance that should be reachable only through the console's
shell.

## What this does not protect

- The console's Secret store is base64, not encrypted at rest. An etcd reader
  can read the CA private key, and with it mint a certificate for any instance
  in the namespace.
- The certificate says `root` because the container's user is root. The
  container, not the Unix user, is the isolation boundary.
- A compromised console can issue a certificate for any instance. That is the
  same authority the console already has to open a shell.
