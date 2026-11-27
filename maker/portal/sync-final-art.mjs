import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { gzipSync, gunzipSync } from "node:zlib";

const [release, basePacks, pixelOperators, artworkKit, ...extra] = process.argv.slice(2);
if (!release || !basePacks || !pixelOperators || !artworkKit || extra.length) {
  throw Error("Usage: node portal/sync-final-art.mjs <final-creator-release> <base-art-packs> <full-bleed-png> <artwork-kit>");
}
const final = path.resolve(release);
const creator = path.join(final, "creator-folder");
const maker = path.join(final, "maker");
const media = path.join(maker, "arweave-upload");
const oldMedia = path.resolve(basePacks);
const source = path.resolve(pixelOperators);
const kit = path.resolve(artworkKit);
const pages = path.join(maker, "iq-pages");
const sharp = createRequire(path.resolve(kit, "../../../pipeline/package.json"))("sharp");
sharp.concurrency(1);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const read = async file => JSON.parse(await fs.readFile(file, "utf8"));
const readCatalog = async name => JSON.parse(gunzipSync(await fs.readFile(path.join(oldMedia, "catalog", name + ".json.gz"))));
const packKey = (name, group) => "packs/" + name + "-" + group + ".bin";
const [receipt, editions, spec, layers, thumbs, traits, descriptor] = await Promise.all([
  read(path.join(final, "creator-folder-receipt.json")),
  read(path.join(final, "maker-editions.json")),
  read(path.join(pages, "art-source.json")),
  readCatalog("layers"),
  readCatalog("thumbs"),
  read(path.join(oldMedia, "catalog/traits.json")),
  read(path.join(kit, "pack-descriptor.json")),
]);
const id = "iq-pixel-operators-posted";
const asset = descriptor.model.library.groups.Background.find(asset => asset.id === id);
const record = traits.records.find(item => item.group === "Background" && item.id === id);
assert.ok(asset && record && layers[asset.file] && thumbs[record.thumb]);
const layerBytes = await fs.readFile(source);
assert.equal(hash(layerBytes), receipt.backgroundHash);
const fullBleed = await sharp(layerBytes).webp({ lossless: true }).toBuffer();
assert.deepEqual(await sharp(fullBleed).raw().toBuffer(), await sharp(layerBytes).raw().toBuffer());
const layerGroup = Math.max(...Object.values(layers).map(tuple => tuple[0])) + 1;
layers[asset.file] = [layerGroup, 0, fullBleed.length, 1, 0, 0, 1254, 1254, 1254, 1254, hash(fullBleed)];
const thumb = await sharp(path.join(creator, "1080.webp")).resize(288).webp({ quality: 86 }).toBuffer();
const thumbGroup = Math.max(...Object.values(thumbs).map(tuple => tuple[0])) + 1;
thumbs[record.thumb] = [thumbGroup, 0, thumb.length, 1, hash(thumb)];
record.revision = hash(thumb);
const webpFiles = await fs.readdir(creator, { withFileTypes: true });
assert.equal(webpFiles.filter(entry => entry.name.endsWith(".webp") && entry.isFile()).length, 6900);
for (const [i, row] of editions.entries()) {
  const pin = receipt.pins[i];
  assert.equal(pin.index, i + 1);
  row.push({
    sha256: pin.imageSha256,
    id: Buffer.from(pin.imageSha256, "hex").toString("base64url"),
    bytes: (await fs.stat(path.join(creator, pin.index + ".webp"))).size,
  });
}
assert.equal(editions.length, 6900);
const gzipJson = data => gzipSync(JSON.stringify(data), { level: 9 });
const replacements = new Map([
  ["catalog/editions.json.gz", gzipJson(editions)],
  ["catalog/layers.json.gz", gzipJson(layers)],
  ["catalog/thumbs.json.gz", gzipJson(thumbs)],
  ["catalog/traits.json", Buffer.from(JSON.stringify(traits))],
  [packKey("layers", layerGroup), fullBleed],
  [packKey("thumbs", thumbGroup), thumb],
]);
await fs.mkdir(media, { recursive: true });
for (const name of new Set([...Object.keys(spec.art), ...replacements.keys()])) {
  const destination = path.join(media, name);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  if (replacements.has(name)) {
    const bytes = replacements.get(name);
    spec.art[name] = {
      id: "~".repeat(43), bytes: bytes.length, sha256: hash(bytes),
      contentType: name.endsWith(".json") ? "application/json" :
        name.endsWith(".gz") ? "application/gzip" : "application/octet-stream",
    };
    await fs.writeFile(destination, bytes, { flag: "wx" });
  } else {
    const file = path.join(oldMedia, name);
    const bytes = await fs.readFile(file);
    assert.equal(bytes.length, spec.art[name].bytes, name);
    assert.equal(hash(bytes), spec.art[name].sha256, name);
    await fs.symlink(file, destination);
  }
}
await fs.writeFile(path.join(pages, "art-source.json"), JSON.stringify(spec));
const files = await read(path.join(pages, ".iqgit/index.json"));
const entries = await Promise.all(files.map(async name => [name, await fs.readFile(path.join(pages, name))]));
const pagesBytes = entries.reduce((size, [, bytes]) => size + bytes.length, 0);
await fs.writeFile(path.join(maker, "evidence/registered-bundle-pins.json"),
  JSON.stringify({ pagesBytes, sha256: Object.fromEntries(entries.map(([name, bytes]) => [name, hash(bytes)])) }, null, 2) + "\n");
const stage = await read(path.join(maker, "STAGING.json"));
await fs.writeFile(path.join(maker, "STAGING.json"), JSON.stringify({
  ...stage, pagesBytes, artworkFiles: Object.keys(spec.art).length, editions: editions.length, backgroundSha256: receipt.backgroundHash,
}, null, 2) + "\n");
console.log(JSON.stringify({ editions: editions.length, packedArtFiles: Object.keys(spec.art).length, background: id }));
