// sshca.js - short-lived SSH certificates, signed by this console.
//
// The console holds a CA key and never hands it out. When someone asks to
// connect, it makes an ephemeral key pair, signs a certificate for it that is
// good for ten minutes, and hands over the pair. The instance trusts the CA
// (TrustedUserCAKeys), so nothing long-lived ever leaves the server and an old
// certificate is worthless.
//
// This is the OpenSSH certificate format, a length-prefixed blob:
//   https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.certkeys
//
// Node generates and signs with ed25519, so no openssh binary is needed - which
// matters, because the console runs unprivileged and cannot install one.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";

const CERT_TYPE = "ssh-ed25519-cert-v01@openssh.com";
const KEY_TYPE = "ssh-ed25519";
const CERT_TYPE_USER = 1;
const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");

const len4 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const str = (value) => {
  const b = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  return Buffer.concat([len4(b.length), b]);
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
const strList = (items) => str(Buffer.concat(items.map((i) => str(i))));

// The 32 raw bytes of an ed25519 key, from either a KeyObject or an
// "ssh-ed25519 AAAA…" line.
function rawOf(key) {
  if (typeof key === "string") {
    const blob = Buffer.from(key.trim().split(/\s+/)[1] || "", "base64");
    // uint32 len, "ssh-ed25519", uint32 len, 32 bytes
    const typeLen = blob.readUInt32BE(0);
    const keyLen = blob.readUInt32BE(4 + typeLen);
    return blob.subarray(8 + typeLen, 8 + typeLen + keyLen);
  }
  return Buffer.from(key.export({ format: "jwk" }).x, "base64url");
}

function publicBlob(key) {
  return Buffer.concat([str(KEY_TYPE), str(rawOf(key))]);
}

export function publicLine(publicKey, comment = "") {
  return `${KEY_TYPE} ${publicBlob(publicKey).toString("base64")}${comment ? ` ${comment}` : ""}`;
}

// A new CA key pair. The private half stays in the cluster's Secret; only the
// public half is ever mounted into an instance.
export function newCa() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: publicLine(publicKey, "opencode-sandbox-ca"),
  };
}

// An ephemeral user key and a certificate for it.
export function issue(caPrivatePem, caPublicLine, { id, principals, seconds = 600 }) {
  const caKey = createPrivateKey(caPrivatePem);
  const caPublicKey = createPublicKey({
    key: Buffer.concat([SPKI_ED25519, rawOf(caPublicLine)]),
    format: "der",
    type: "spki",
  });

  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const now = Math.floor(Date.now() / 1000);

  const unsigned = Buffer.concat([
    str(CERT_TYPE),
    str(Buffer.alloc(32, 0)), // nonce: zero is allowed
    // The certificate carries the key material only - the type string is
    // already in the certificate type. A full key blob here is invalid.
    str(rawOf(publicKey)),
    u64(0), // serial
    len4(CERT_TYPE_USER),
    str(id),
    strList(principals),
    u64(now - 60), // valid after: a minute of clock skew is tolerated
    u64(now + seconds),
    str(""), // critical options
    str(""), // extensions
    str(""), // reserved
    str(publicBlob(caPublicKey)), // the signature key: a full public key blob
  ]);

  const signature = sign(null, unsigned, caKey);
  const signed = Buffer.concat([unsigned, str(Buffer.concat([str(KEY_TYPE), str(signature)]))]);

  return {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    certificate: `${CERT_TYPE} ${signed.toString("base64")}`,
    expires: new Date((now + seconds) * 1000).toISOString(),
    principals,
  };
}
