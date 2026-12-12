// The SSH certificate this console signs, checked by decoding it again.
//
// Format: https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.certkeys
import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { issue, newCa, publicLine } from "../lib/sshca.js";

const SPKI = Buffer.from("302a300506032b6570032100", "hex");

// Read the length-prefixed fields the certificate is made of.
function reader(buf) {
  let at = 0;
  return {
    str: () => {
      const n = buf.readUInt32BE(at);
      at += 4;
      const value = buf.subarray(at, at + n);
      at += n;
      return value;
    },
    u64: () => {
      const value = buf.readBigUInt64BE(at);
      at += 8;
      return value;
    },
    u32: () => {
      const value = buf.readUInt32BE(at);
      at += 4;
      return value;
    },
    rest: () => buf.subarray(at),
  };
}

function decode(certLine) {
  const blob = Buffer.from(certLine.trim().split(/\s+/)[1], "base64");
  const r = reader(blob);
  const type = r.str().toString();
  r.str(); // nonce
  const key = r.str(); // the key material only: the type is in the cert type
  const serial = r.u64();
  const certType = r.u32();
  const id = r.str().toString();
  const principals = [];
  const principalsBlob = r.str();
  const pr = reader(principalsBlob);
  while (pr.rest().length) principals.push(pr.str().toString());
  const validAfter = r.u64();
  const validBefore = r.u64();
  r.str(); // critical options
  r.str(); // extensions
  r.str(); // reserved
  // The signature key is a whole public key blob of its own.
  const caBlob = reader(r.str());
  const caType = caBlob.str().toString();
  const caKey = caBlob.str();
  // The signature is the last field: everything before it is what was signed.
  const signatureStart = blob.length - r.rest().length;
  const signatureBlob = r.str();
  const sigReader = reader(signatureBlob);
  const sigType = sigReader.str().toString();
  const signature = sigReader.str();
  return {
    type, key, serial, certType, id, principals, validAfter, validBefore,
    caType, caKey, sigType, signature, blob, signatureStart,
  };
}

test("a certificate is well formed and signed by the CA", () => {
  const ca = newCa();
  const { privateKey, certificate, expires } = issue(ca.privateKey, ca.publicKey, {
    id: "demo-123",
    principals: ["root"],
    seconds: 600,
  });

  const cert = decode(certificate);
  assert.equal(cert.type, "ssh-ed25519-cert-v01@openssh.com");
  assert.equal(cert.key.length, 32, "an ed25519 user key");
  assert.equal(cert.serial, 0n);
  assert.equal(cert.certType, 1, "a user certificate");
  assert.equal(cert.id, "demo-123");
  assert.deepEqual(cert.principals, ["root"]);
  assert.ok(cert.validBefore > cert.validAfter);
  assert.equal(
    Number(cert.validBefore - cert.validAfter),
    660,
    "ten minutes, with a minute of skew",
  );
  assert.ok(new Date(expires).getTime() > Date.now(), "it expires in the future");
  assert.equal(cert.caType, "ssh-ed25519", "signed by an ed25519 CA");

  // The CA public key in the certificate is the CA that signed it.
  const caLine = publicLine(
    createPublicKey({ key: Buffer.concat([SPKI, cert.caKey]), format: "der", type: "spki" }),
  );
  assert.equal(caLine.split(" ")[1], ca.publicKey.split(" ")[1]);

  // And the signature over the certificate verifies with that CA.
  const signedPart = cert.blob.subarray(0, cert.signatureStart);
  const caKeyObject = createPublicKey({
    key: Buffer.concat([SPKI, cert.caKey]),
    format: "der",
    type: "spki",
  });
  assert.ok(verify(null, signedPart, caKeyObject, cert.signature), "the signature holds");
});

test("two certificates never share a key", () => {
  const ca = newCa();
  const a = issue(ca.privateKey, ca.publicKey, { id: "a", principals: ["root"] });
  const b = issue(ca.privateKey, ca.publicKey, { id: "b", principals: ["root"] });
  assert.notEqual(a.privateKey, b.privateKey);
  assert.notDeepEqual(decode(a.certificate).key, decode(b.certificate).key);
});

test("the private key is in a form ssh reads", () => {
  const ca = newCa();
  const { privateKey } = issue(ca.privateKey, ca.publicKey, { id: "x", principals: ["root"] });
  assert.match(privateKey, /BEGIN PRIVATE KEY/, "pkcs8, which node writes and ssh accepts for ed25519");
});
