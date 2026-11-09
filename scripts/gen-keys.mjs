// One-off Ed25519 key generation for ticket signing (Spike A2).
//
//   npm run keys:gen                 -> kid 1
//   npm run keys:gen -- --kid 2      -> another kid (rotation drill)
//   npm run keys:gen -- --force      -> replace an existing key for that kid
//
// Writes the PRIVATE key to .env.local (git-ignored) and prints only the PUBLIC
// key. The private key is never printed.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { ed25519 } from "@noble/curves/ed25519.js";

const args = process.argv.slice(2);
const force = args.includes("--force");
const kidFlag = args.indexOf("--kid");
const kid = kidFlag === -1 ? 1 : Number(args[kidFlag + 1]);

function die(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

if (!Number.isInteger(kid) || kid < 1 || kid > 255) {
  die("--kid must be an integer from 1 to 255.");
}

const envPath = resolve(process.cwd(), ".env.local");

// Refuse to write a secret into a file git would commit.
const ignore = spawnSync("git", ["check-ignore", "-q", ".env.local"], {
  cwd: process.cwd(),
});
if (ignore.status === 1) {
  die(
    ".env.local is NOT git-ignored. Add this line to .gitignore first:\n  .env.local",
  );
}
if (ignore.status !== 0) {
  console.warn(
    "Warning: could not confirm that .env.local is git-ignored (git unavailable?). Check it yourself.",
  );
}

const lines = existsSync(envPath)
  ? readFileSync(envPath, "utf8").split(/\r?\n/)
  : [];
while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

const get = (name) => {
  const line = lines.find((l) => l.startsWith(`${name}=`));
  return line === undefined ? undefined : line.slice(name.length + 1);
};
const set = (name, value) => {
  const index = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (index === -1) lines.push(`${name}=${value}`);
  else lines[index] = `${name}=${value}`;
};

if (get("SIGNING_PRIVATE_KEY") !== undefined && !force) {
  die(
    "A SIGNING_PRIVATE_KEY already exists in .env.local. Tickets signed with it would stop\n" +
      "verifying if you replaced it. Use --force if you really mean to (or use a new --kid).",
  );
}

const { secretKey, publicKey } = ed25519.keygen();
const secretText = Buffer.from(secretKey).toString("base64url");
const publicText = Buffer.from(publicKey).toString("base64url");

// Keep public keys of other kids so old tickets still verify after a rotation.
const ring = (get("NEXT_PUBLIC_SIGNING_PUBLIC_KEYS") ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter((entry) => entry !== "" && !entry.startsWith(`${kid}:`));
ring.push(`${kid}:${publicText}`);

set("SIGNING_KID", String(kid));
set("SIGNING_PRIVATE_KEY", secretText);
set("NEXT_PUBLIC_SIGNING_PUBLIC_KEYS", ring.join(","));
set("SPIKE_PAGES", "1");

writeFileSync(envPath, `${lines.join("\n")}\n`);

console.log(`
Key pair generated (kid ${kid}).

  Private key -> saved in .env.local as SIGNING_PRIVATE_KEY (never commit it, never print it)
  Public key  -> ${kid}:${publicText}

The public key is also in .env.local as NEXT_PUBLIC_SIGNING_PUBLIC_KEYS, which the
/spike/verify page uses. Restart "npm run dev" so Next picks up the new values.
`);
