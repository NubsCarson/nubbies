import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const [approved, manifestFile, output, mode, ...extra] = process.argv.slice(2);
if (!approved || !manifestFile || !output || (mode && mode !== "--local-fixture") || extra.length) {
  throw Error("Usage: node build-numbered-portraits.mjs <approved-release> <staged-manifest.json> <new-index.json.gz> [--local-fixture]");
}

const readJson = async path => JSON.parse(await readFile(path, "utf8"));
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const [approval, { pins, digest }, manifest] = await Promise.all([
  readJson(join(approved, "verification.json")),
  readJson(join(approved, "pins.json")),
  readJson(manifestFile),
]);
assert.equal(digest, approval.itemDigest, "The image pins must belong to the approved release.");
assert.equal(manifest.std, "iqnft-0.1");
assert.equal(manifest.slug, "nubbies");
assert.equal(Boolean(manifest.localFixture), mode === "--local-fixture", "Fixture IDs require explicit local fixture mode.");
assert.equal(manifest.items.length, approval.images);
assert.equal(pins.length, approval.images);
const entries = [];
const ids = new Map();
for (const [offset, pin] of pins.entries()) {
  const row = manifest.items[offset];
  const number = offset + 1;
  assert.equal(pin.index, number);
  assert.equal(row.index, number);
  assert.equal(row.name, "Nubbies #" + number);
  assert.equal(row.image_mime, "image/webp");
  assert.equal(row.image_sha256, pin.imageSha256, "Image hash mismatch at #" + number);
  const id = row.arweave_id;
  assert(/^[A-Za-z0-9_-]{43}$/.test(id) && Buffer.from(id, "base64url").toString("base64url") === id);
  if (ids.has(id)) assert.equal(ids.get(id), pin.imageSha256, "Conflicting hash for a shared Irys receipt.");
  ids.set(id, pin.imageSha256);
  const image = await readFile(join(approval.creatorFolder, number + ".webp"));
  assert.equal(sha256(image), pin.imageSha256, "The local WebP changed at #" + number);
  entries.push({ id, bytes: image.length, sha256: pin.imageSha256 });
}
const index = gzipSync(JSON.stringify(entries), { level: 9 });
await writeFile(output, index, { flag: "wx" });
console.log(JSON.stringify({
  file: output, images: entries.length, bytes: index.length, sha256: sha256(index),
  reviewHash: approval.reviewHash,
}));
