// Generate an SSH key pair the OpenCode console can hand out.
//
// Node can generate the key, but it cannot write OpenSSH's private key
// format, so the private key is exported as PKCS#1 PEM - the one form
// OpenSSH reads for an RSA key - and the public key is assembled into the
// "ssh-rsa AAAA..." form that authorized_keys needs.
//
//   node sshkeygen.mjs <private-out> <public-out> [comment]

import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";

const [privOut, pubOut, comment = "opencode-sandbox"] = process.argv.slice(2);
if (!privOut || !pubOut) {
  console.error("usage: node sshkeygen.mjs <private-out> <public-out> [comment]");
  process.exit(2);
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });

// PKCS#1 PEM - the form OpenSSH reads for an RSA key. PKCS#8 ("BEGIN PRIVATE
// KEY") is refused by ssh, so a key in that form is a key nobody can use.
writeFileSync(privOut, privateKey.export({ type: "pkcs1", format: "pem" }), { mode: 0o600 });

// The public key, in the one-line format authorized_keys expects.
const jwk = publicKey.export({ format: "jwk" });

const len4 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const sshString = (s) => {
  const b = Buffer.from(s);
  return Buffer.concat([len4(b.length), b]);
};
const mpint = (value) => {
  let raw = Buffer.from(value, "base64url");
  if (raw[0] & 0x80) raw = Buffer.concat([Buffer.from([0]), raw]);
  return Buffer.concat([len4(raw.length), raw]);
};

const blob = Buffer.concat([
  sshString("ssh-rsa"),
  mpint(jwk.e),
  mpint(jwk.n),
]);

writeFileSync(pubOut, `ssh-rsa ${blob.toString("base64")} ${comment}\n`);
console.log("ok");
