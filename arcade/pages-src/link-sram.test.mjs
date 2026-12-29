import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_CHANNEL_MESSAGE_CHARS,
  MAX_SRAM_BYTES,
  MAX_SRAM_CHUNKS,
  SRAM_CHUNK_CHARS,
  SramChunkReceiver,
  clearLocalSram,
  createMatchSramController,
  decodeSramBase64,
  encodeSramBase64,
  findMatchingCartIds,
  hasMeaningfulSram,
  loadLocalSram,
  loadMirroredLocalSram,
  saveLocalSram,
  saveMirroredLocalSram,
  sendSramPayload,
  sramFingerprint,
  sramStorageKey,
} from "../pages-preview/sram-store.js";

const arcadeDir = fileURLToPath(new URL("..", import.meta.url));
const validSignature = "1".repeat(63) + "2";
const validCollection = "1".repeat(31) + "2";
const shaA = "0123456789abcdef".repeat(4);
const shaB = "fedcba9876543210".repeat(4);

const missingRuntimePlaceholders = [
  "assets/portal-badge.webp",
  "assets/favicon.webp",
  "assets/iq_logo.svg",
  "assets/dmg-face.webp",
  "assets/skybg.webp",
  "binjgb.js",
  "binjgb.wasm",
  "chain-sdk.js",
  "gb_core-CDWzQp4a.js",
  "gb_core_bg-C_KBr6uC.wasm",
  "link-worker-CsCon2PA.js",
  "brotli/brotli_wasm.js",
  "brotli/brotli_wasm_bg.wasm",
];

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function makePatternBytes(size, seed) {
  const buf = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    buf[i] = (seed + i * 31) & 0xff;
  }
  buf[0] = seed & 0xff || 1;
  return buf;
}

function makeBaseConfig(extraCartridges = {}) {
  return {
    test: false,
    rpc: "https://api.mainnet-beta.solana.com/",
    gateway: "https://gateway.iqlabs.dev",
    collection: validCollection,
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
    cartridges: {
      marioland: {
        filename: "marioland.gb",
        signature: validSignature,
        sha256: "a".repeat(64),
        compression: "gzip",
        size: 65536,
      },
      pacman: {
        filename: "pacman.gb",
        signature: validSignature,
        sha256: "b".repeat(64),
        compression: "gzip",
        size: 65536,
      },
      deluxe: {
        filename: "deluxe.gbc",
        signature: validSignature,
        sha256: "c".repeat(64),
        compression: "gzip",
        size: 65536,
      },
      ...extraCartridges,
    },
  };
}

async function createIsolatedArcadeMirror() {
  const temp = await mkdtemp(join(tmpdir(), "nubbies-link-sram-"));
  const mirror = join(temp, "arcade");
  await cp(join(arcadeDir, "pages-src"), join(mirror, "pages-src"), {
    recursive: true,
    filter: (src) => !src.includes("node_modules"),
  });
  await cp(join(arcadeDir, "pages-preview"), join(mirror, "pages-preview"), { recursive: true });
  for (const rel of missingRuntimePlaceholders) {
    const dest = join(mirror, "pages-preview", rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, "placeholder", { flag: "wx" }).catch((err) => {
      if (err?.code !== "EEXIST") throw err;
    });
  }
  return { temp, mirror };
}

async function stagedSha12(dir, relPath) {
  const bytes = await readFile(join(dir, relPath));
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

function extractQueryHash(text, literalPath) {
  const escaped = literalPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...text.matchAll(new RegExp(`["']${escaped}\\?v=([a-f0-9]{12})["']`, "g"))];
  assert.equal(matches.length, 1, `Expected one versioned reference to ${literalPath}, found ${matches.length}`);
  return matches[0][1];
}

test("sramStorageKey, hasMeaningfulSram, base64 codec, and sramFingerprint enforce 128 KiB cap and strict validation", async () => {
  assert.equal(MAX_SRAM_BYTES, 131072);
  assert.equal(sramStorageKey("quest-sram", shaA), "nubbies:sram:v1:quest-sram:0123456789ab");
  assert.equal(sramStorageKey("pokemon-red", shaB), "nubbies:sram:v1:pokemon-red:fedcba987654");

  for (const badId of ["", "BadUpper", "-leading", "has space", "../escape", "a".repeat(33), null, 123]) {
    assert.throws(() => sramStorageKey(badId, shaA), /Invalid cartridge identifier/);
  }
  for (const badSha of ["", "abc", "A".repeat(64), "g".repeat(64), "0".repeat(63), "0".repeat(65), null]) {
    assert.throws(() => sramStorageKey("quest-sram", badSha), /Invalid cartridge SHA-256/);
  }

  assert.equal(hasMeaningfulSram(new Uint8Array(0)), false);
  assert.equal(hasMeaningfulSram(new Uint8Array(8192)), false);
  assert.equal(hasMeaningfulSram(new Uint8Array(MAX_SRAM_BYTES + 1).fill(1)), false);
  assert.equal(hasMeaningfulSram([1, 2, 3]), false);
  assert.equal(hasMeaningfulSram(null), false);

  const tiny = new Uint8Array([0, 0, 0x42, 0]);
  assert.equal(hasMeaningfulSram(tiny), true);

  for (const size of [1, 512, 8192, 32768, MAX_SRAM_BYTES]) {
    const sample = makePatternBytes(size, (size % 251) + 1);
    assert.equal(hasMeaningfulSram(sample), true);
    const b64 = encodeSramBase64(sample);
    const decoded = decodeSramBase64(b64);
    assert.deepEqual(decoded, sample);
  }

  assert.throws(() => encodeSramBase64(new Uint8Array(0)), /1 to 131072 bytes/);
  assert.throws(() => encodeSramBase64(new Uint8Array(MAX_SRAM_BYTES + 1)), /1 to 131072 bytes/);
  assert.throws(() => encodeSramBase64("not-bytes"), /1 to 131072 bytes/);

  // Oversized base64 (131073 bytes shares the same 174764-char base64 length as 131072; 131074 exceeds char cap)
  const oversizedOne = Buffer.alloc(MAX_SRAM_BYTES + 1, 7).toString("base64");
  assert.throws(() => decodeSramBase64(oversizedOne), /exceeds supported size limits/);
  const oversizedTwo = Buffer.alloc(MAX_SRAM_BYTES + 2, 7).toString("base64");
  assert.throws(() => decodeSramBase64(oversizedTwo), /Invalid battery SRAM base64/);
  for (const badB64 of ["", null, 42, "!!!", "ABC", "AAAA\n", "AB==", "AAB=", "AA==BBBB"]) {
    assert.throws(() => decodeSramBase64(badB64), /Invalid battery SRAM base64/);
  }

  const sample8k = makePatternBytes(8192, 0x11);
  const fp = await sramFingerprint(sample8k);
  assert.equal(fp, createHash("sha256").update(sample8k).digest("hex"));
  const mutated = sample8k.slice();
  mutated[4096] ^= 0x01;
  assert.notEqual(await sramFingerprint(mutated), fp);
  await assert.rejects(() => sramFingerprint(new Uint8Array(0)), /1 to 131072 bytes/);
  await assert.rejects(() => sramFingerprint(new Uint8Array(MAX_SRAM_BYTES + 1)), /1 to 131072 bytes/);
});

test("loadLocalSram, saveLocalSram, clearLocalSram, and sibling solo/2P mirroring work safely", () => {
  const storage = createMemoryStorage();
  const key = sramStorageKey("quest-sram", shaA);
  const bytes = makePatternBytes(8192, 0x11);

  assert.equal(loadLocalSram("quest-sram", shaA, storage), null);
  assert.equal(saveLocalSram("quest-sram", shaA, new Uint8Array(0), storage), false);
  assert.equal(saveLocalSram("quest-sram", shaA, new Uint8Array(MAX_SRAM_BYTES + 1), storage), false);
  assert.equal(saveLocalSram("quest-sram", shaA, "bad", storage), false);
  assert.equal(storage.map.size, 0);

  assert.equal(saveLocalSram("quest-sram", shaA, bytes, storage), true);
  assert.equal(storage.map.has(key), true);
  assert.deepEqual(loadLocalSram("quest-sram", shaA, storage), bytes);

  // Corrupted storage entry returns null cleanly
  storage.setItem(key, "not-valid-base64!!!");
  assert.equal(loadLocalSram("quest-sram", shaA, storage), null);

  clearLocalSram("quest-sram", shaA, storage);
  assert.equal(storage.map.has(key), false);

  // Sibling solo <-> 2P cart IDs with identical SHA-256 mirror seamlessly without touching unrelated carts
  const cartridges = {
    marioland: { sha256: shaA },
    pacman: { sha256: shaA },
    deluxe: { sha256: shaA },
    "quest-solo": { sha256: shaA, mode: "solo" },
    "quest-link": { sha256: shaA, mode: "link" },
    "other-game": { sha256: shaB, mode: "solo" },
  };
  assert.deepEqual(findMatchingCartIds("quest-solo", shaA, cartridges), ["quest-solo", "quest-link"]);
  assert.deepEqual(findMatchingCartIds("quest-link", shaA, cartridges), ["quest-link", "quest-solo"]);

  assert.equal(saveMirroredLocalSram("quest-solo", shaA, bytes, cartridges, storage), true);
  assert.deepEqual(loadLocalSram("quest-solo", shaA, storage), bytes);
  assert.deepEqual(loadLocalSram("quest-link", shaA, storage), bytes);
  assert.equal(loadLocalSram("other-game", shaB, storage), null);
  assert.equal(storage.map.has(sramStorageKey("deluxe", shaA)), false);

  // Direct seed on quest-solo is discoverable via loadMirroredLocalSram on quest-link
  const storage2 = createMemoryStorage();
  saveLocalSram("quest-solo", shaA, bytes, storage2);
  assert.deepEqual(loadMirroredLocalSram("quest-link", shaA, cartridges, storage2), bytes);
});

test("sendSramPayload and SramChunkReceiver round-trip up to 128 KiB and reject invalid/oversized/out-of-order frames", () => {
  // Null SRAM handshake
  const nullFrames = [];
  const nullSent = sendSramPayload((frame) => { nullFrames.push(frame); return true; }, "guestSram", null, 1);
  assert.deepEqual(nullSent, { messages: 1, sent: true });
  assert.deepEqual(JSON.parse(nullFrames[0]), { type: "guestSram", sram: null });
  const nullRx = new SramChunkReceiver("guestSram");
  const nullRes = nullRx.accept(JSON.parse(nullFrames[0]));
  assert.equal(nullRes.handled, true);
  assert.equal(nullRes.complete, true);
  assert.equal(nullRes.bytes, null);

  // Full 128 KiB chunked transfer stays strictly <= 16 KiB per DataChannel message
  const full128k = makePatternBytes(MAX_SRAM_BYTES, 0x5a);
  const frames = [];
  const sent = sendSramPayload((frame) => { frames.push(frame); return true; }, "peerSram", full128k, 1);
  assert.equal(sent.sent, true);
  assert.equal(sent.messages, 15);
  for (const frame of frames) {
    assert(frame.length <= MAX_CHANNEL_MESSAGE_CHARS, `Chunk exceeded channel limit: ${frame.length}`);
  }

  // Wrong-kind receiver ignores peerSram chunks
  const wrongRx = new SramChunkReceiver("guestSram");
  assert.equal(wrongRx.accept(JSON.parse(frames[0])).handled, false);

  // Valid receiver assembles exact 128 KiB bytes
  const rx = new SramChunkReceiver("peerSram");
  let finalResult = null;
  for (let i = 0; i < frames.length; i++) {
    const res = rx.accept(JSON.parse(frames[i]));
    assert.equal(res.handled, true);
    if (i < frames.length - 1) {
      assert.equal(res.complete, false);
    } else {
      finalResult = res;
    }
  }
  assert.equal(finalResult.complete, true);
  assert.deepEqual(finalResult.bytes, full128k);

  // Replay of completed transferId must be rejected
  assert.equal(rx.accept(JSON.parse(frames[0])).complete, false);
  assert.match(rx.accept(JSON.parse(frames[0])).error, /Malformed/);

  // Out-of-order idx start (idx: 1 before idx: 0) rejected
  const rxOrder = new SramChunkReceiver("peerSram");
  const badStart = rxOrder.accept({ type: "peerSramChunk", transferId: 1, idx: 1, total: 2, data: "AAAA" });
  assert.equal(badStart.complete, false);
  assert.match(badStart.error, /Out-of-order/);

  // Out-of-order second chunk rejected
  assert.equal(rxOrder.accept({ type: "peerSramChunk", transferId: 2, idx: 0, total: 3, data: "AAAA" }).complete, false);
  const badSeq = rxOrder.accept({ type: "peerSramChunk", transferId: 2, idx: 2, total: 3, data: "BBBB" });
  assert.equal(badSeq.complete, false);
  assert.match(badSeq.error, /Out-of-order/);

  // Oversized single chunk rejected
  const badChunk = rxOrder.accept({
    type: "peerSramChunk",
    transferId: 3,
    idx: 0,
    total: 1,
    data: "A".repeat(SRAM_CHUNK_CHARS + 4),
  });
  assert.equal(badChunk.complete, false);
  assert.match(badChunk.error, /Malformed/);

  // Oversized total chunk count rejected
  const badTotal = rxOrder.accept({
    type: "peerSramChunk",
    transferId: 4,
    idx: 0,
    total: MAX_SRAM_CHUNKS + 1,
    data: "AAAA",
  });
  assert.equal(badTotal.complete, false);

  // Cumulative assembled length > 128 KiB cap rejected across valid-sized chunks
  const rxCap = new SramChunkReceiver("peerSram");
  const chunkBody = "A".repeat(SRAM_CHUNK_CHARS);
  let capHit = null;
  for (let i = 0; i < 16; i++) {
    const res = rxCap.accept({ type: "peerSramChunk", transferId: 1, idx: i, total: 16, data: chunkBody });
    if (res.error) {
      capHit = res;
      break;
    }
  }
  assert(capHit, "Expected cumulative size cap rejection");
  assert.match(capHit.error, /exceeds 128 KiB cap/);

  // Interrupted transfer is cleanly superseded by a newer transferId starting at idx 0
  const rxRecover = new SramChunkReceiver("peerSram");
  rxRecover.accept({ type: "peerSramChunk", transferId: 1, idx: 0, total: 3, data: "AAAA" });
  const freshPayload = makePatternBytes(64, 0x33);
  const freshFrames = [];
  sendSramPayload((frame) => { freshFrames.push(frame); return true; }, "peerSram", freshPayload, 2);
  const recovered = rxRecover.accept(JSON.parse(freshFrames[0]));
  assert.equal(recovered.complete, true);
  assert.deepEqual(recovered.bytes, freshPayload);
});

test("createMatchSramController enforces strict P1 vs P2 ownership isolation across handshake, sync, throttle, and flush", async () => {
  const hostStorage = createMemoryStorage();
  const guestStorage = createMemoryStorage();
  const cartridges = {
    "duel-solo": { sha256: shaA, mode: "solo" },
    "duel-link": { sha256: shaA, mode: "link" },
  };

  const p1Initial = makePatternBytes(8192, 0x11);
  const p2Initial = makePatternBytes(8192, 0x22);
  saveLocalSram("duel-solo", shaA, p1Initial, hostStorage);
  saveLocalSram("duel-solo", shaA, p2Initial, guestStorage);

  let clock = 10_000;
  const hostToGuest = [];
  const guestToHost = [];

  const host = createMatchSramController({
    role: "host",
    cartId: "duel-link",
    romSha256: shaA,
    cartridges,
    storage: hostStorage,
    sendMessage: (msg) => { hostToGuest.push(msg); return true; },
    minSyncIntervalMs: 1500,
    now: () => clock,
  });

  const guest = createMatchSramController({
    role: "guest",
    cartId: "duel-link",
    romSha256: shaA,
    cartridges,
    storage: guestStorage,
    sendMessage: (msg) => { guestToHost.push(msg); return true; },
    minSyncIntervalMs: 1500,
    now: () => clock,
  });

  // 1. Handshake: Guest sends ONLY Guest SRAM; Host loads ONLY Host SRAM and NEVER writes Guest SRAM to hostStorage
  const loadedP1 = host.loadOwnSram();
  assert.deepEqual(loadedP1, p1Initial);
  await host.seedInitialP1(loadedP1);

  const waitP2 = host.waitForGuestSram(5000);
  const initSend = guest.sendInitialSram();
  assert.equal(initSend.sent, true);
  assert.equal(guestToHost.length, 1);
  for (const frame of guestToHost.splice(0)) {
    host.handlePeerMessage(frame);
  }
  const receivedP2 = await waitP2;
  assert.deepEqual(receivedP2, p2Initial);
  await host.seedInitialP2(receivedP2);

  // Verify zero cross-contamination after handshake
  assert.deepEqual(loadLocalSram("duel-solo", shaA, hostStorage), p1Initial);
  assert.equal(loadLocalSram("duel-link", shaA, hostStorage), null);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, guestStorage), p2Initial);
  assert.equal(hostToGuest.length, 0);

  // 2. Unchanged frame emits zero writes and zero WebRTC messages
  const idle = await host.handleWorkerSram([p1Initial.slice().buffer, p2Initial.slice().buffer]);
  assert.deepEqual(idle, { p1Saved: false, p2Sent: false });
  assert.equal(hostToGuest.length, 0);

  // 3. P1 mutates only -> Host persists ONLY P1 (mirrored to solo & link keys), sends ZERO messages to Guest
  const p1Updated = p1Initial.slice();
  p1Updated[0] = 0x19;
  p1Updated[1] = 0xa1;
  const p1Res = await host.handleWorkerSram([p1Updated.slice().buffer, p2Initial.slice().buffer]);
  assert.deepEqual(p1Res, { p1Saved: true, p2Sent: false });
  assert.equal(hostToGuest.length, 0);
  assert.deepEqual(loadLocalSram("duel-link", shaA, hostStorage), p1Updated);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, hostStorage), p1Updated);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, guestStorage), p2Initial);

  // 4. P2 mutates only -> Host sends ONLY P2 to Guest and NEVER writes P2 into hostStorage
  const p2Updated = p2Initial.slice();
  p2Updated[0] = 0x29;
  p2Updated[1] = 0xb2;
  const p2Res = await host.handleWorkerSram([p1Updated.slice().buffer, p2Updated.slice().buffer]);
  assert.deepEqual(p2Res, { p1Saved: false, p2Sent: true });
  assert.equal(hostToGuest.length, 1);
  // Host storage STILL has ONLY P1 (never P2!)
  assert.deepEqual(loadLocalSram("duel-link", shaA, hostStorage), p1Updated);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, hostStorage), p1Updated);

  // Guest receives peerSram and synchronously saves ONLY P2 (mirrored to solo & link keys)
  for (const frame of hostToGuest.splice(0)) {
    const rxRes = guest.handlePeerMessage(frame);
    assert.equal(rxRes.handled, true);
    assert.equal(rxRes.complete, true);
  }
  assert.deepEqual(loadLocalSram("duel-link", shaA, guestStorage), p2Updated);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, guestStorage), p2Updated);

  // 5. Throttle prevents redundant writes within minSyncIntervalMs, while force=true flushes immediately
  clock += 500;
  const p1Final = p1Updated.slice();
  p1Final[2] = 0x77;
  const p2Final = p2Updated.slice();
  p2Final[2] = 0x88;
  const throttled = await host.handleWorkerSram([p1Final.slice().buffer, p2Final.slice().buffer]);
  assert.deepEqual(throttled, { p1Saved: false, p2Sent: false });
  assert.equal(hostToGuest.length, 0);

  const forced = await host.flushCached({ sendToPeer: true });
  assert.deepEqual(forced, { p1Saved: true, p2Sent: true });
  for (const frame of hostToGuest.splice(0)) {
    guest.handlePeerMessage(frame);
  }
  assert.deepEqual(loadLocalSram("duel-solo", shaA, hostStorage), p1Final);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, guestStorage), p2Final);

  // 6. Security: Host ignores late guestSram injection mid-match, Guest ignores guestSram messages
  const forged = makePatternBytes(8192, 0xee);
  const forgedFrames = [];
  sendSramPayload((f) => { forgedFrames.push(f); return true; }, "guestSram", forged, 99);
  assert.equal(host.handlePeerMessage(forgedFrames[0]).ignored, true);
  assert.equal(guest.handlePeerMessage(forgedFrames[0]).handled, false);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, hostStorage), p1Final);
  assert.deepEqual(loadLocalSram("duel-solo", shaA, guestStorage), p2Final);

  // 7. Synchronous pagehide fallback flushes cached dirty P1 without async delay
  clock += 100;
  const p1Sync = p1Final.slice();
  p1Sync[3] = 0xcc;
  await host.handleWorkerSram([p1Sync.slice().buffer, p2Final.slice().buffer]); // throttled, cached
  assert.deepEqual(loadLocalSram("duel-solo", shaA, hostStorage), p1Final);
  const syncRes = host.flushCachedSync({ sendToPeer: false });
  assert.deepEqual(syncRes, { p1Saved: true, p2Sent: false });
  assert.deepEqual(loadLocalSram("duel-solo", shaA, hostStorage), p1Sync);
});

test("Host waitForGuestSram resolves null cleanly for fresh Guest, timeout, and AbortSignal", async () => {
  const hostStorage = createMemoryStorage();
  const guestStorage = createMemoryStorage();
  const wire = [];

  const host1 = createMatchSramController({
    role: "host",
    cartId: "duel-link",
    romSha256: shaA,
    storage: hostStorage,
  });
  const guest1 = createMatchSramController({
    role: "guest",
    cartId: "duel-link",
    romSha256: shaA,
    storage: guestStorage,
    sendMessage: (msg) => { wire.push(msg); return true; },
  });
  guest1.sendInitialSram();
  assert.equal(wire.length, 1);
  host1.handlePeerMessage(wire[0]);
  assert.equal(await host1.waitForGuestSram(5000), null);

  // Timeout case
  const host2 = createMatchSramController({
    role: "host",
    cartId: "duel-link",
    romSha256: shaA,
    storage: hostStorage,
  });
  assert.equal(await host2.waitForGuestSram(25), null);

  // Abort case
  const host3 = createMatchSramController({
    role: "host",
    cartId: "duel-link",
    romSha256: shaA,
    storage: hostStorage,
  });
  const ac = new AbortController();
  const pending = host3.waitForGuestSram(5000, ac.signal);
  ac.abort(new Error("cancelled"));
  assert.equal(await pending, null);
});

test("stage-public.mjs stages and topologically versions sram-store.js across all importers with cascade", async () => {
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    const stageScript = join(mirror, "pages-src", "stage-public.mjs");
    const cfgPath = join(temp, "config.json");
    await writeFile(cfgPath, JSON.stringify(makeBaseConfig({
      "duel-link": {
        filename: "duel-link.gb",
        signature: validSignature,
        sha256: shaA,
        compression: "gzip",
        size: 32768,
        title: "Duel Link",
        mode: "link",
      },
    })));

    const outA = join(temp, "staged-a");
    execFileSync(process.execPath, [stageScript, cfgPath, outA], { stdio: "pipe" });

    const stagedFiles = await readdir(outA, { recursive: true });
    assert(stagedFiles.includes("sram-store.js"), "sram-store.js must be staged");

    const sramHashA = await stagedSha12(outA, "sram-store.js");
    const matchJsA = await readFile(join(outA, "match.js"), "utf8");
    const chainSaveJsA = await readFile(join(outA, "poiqemon/chain-save.js"), "utf8");
    const playerJsA = await readFile(join(outA, "poiqemon/player.js"), "utf8");
    const htmlA = await readFile(join(outA, "index.html"), "utf8");

    // ES module singleton parity: all importers reference exact sram-store.js?v=<sha12>
    assert.equal(extractQueryHash(matchJsA, "./sram-store.js"), sramHashA);
    assert.equal(extractQueryHash(chainSaveJsA, "../sram-store.js"), sramHashA);
    assert.equal(extractQueryHash(playerJsA, "../sram-store.js"), sramHashA);
    assert.doesNotMatch(htmlA, /type="file"|solo-rom-file|byo-rom|\?v=holders-1/i);

    // Mutating 1 byte of sram-store.js cascades through match.js, chain-save.js, player.js, app.js, and index.html
    const sramSrcPath = join(mirror, "pages-preview", "sram-store.js");
    const origSram = await readFile(sramSrcPath, "utf8");
    await writeFile(sramSrcPath, origSram + "\n// bump\n");

    const outB = join(temp, "staged-b");
    execFileSync(process.execPath, [stageScript, cfgPath, outB], { stdio: "pipe" });

    const sramHashB = await stagedSha12(outB, "sram-store.js");
    assert.notEqual(sramHashA, sramHashB);

    for (const rel of ["sram-store.js", "match.js", "poiqemon/chain-save.js", "poiqemon/player.js", "poiqemon/app.js", "index.html"]) {
      assert.notEqual(await stagedSha12(outA, rel), await stagedSha12(outB, rel), `Expected cascade in ${rel}`);
    }
    for (const stable of ["protocol.js", "gateway.js", "cartridge.js", "chain.js", "poiqemon/cart.js"]) {
      assert.equal(await stagedSha12(outA, stable), await stagedSha12(outB, stable), `Unrelated file should stay stable: ${stable}`);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("a match never replaces Guest's battery save with a blank one, and still saves real progress", async () => {
  const link = (guestSave) => {
    const storage = createMemoryStorage();
    if (guestSave) saveLocalSram("duel-link", shaA, guestSave, storage);
    const toHost = [];
    const toGuest = [];
    const options = { cartId: "duel-link", romSha256: shaA };
    const host = createMatchSramController({
      ...options, role: "host", storage: createMemoryStorage(),
      sendMessage: (msg) => { toGuest.push(msg); return true; },
    });
    const guest = createMatchSramController({
      ...options, role: "guest", storage,
      sendMessage: (msg) => { toHost.push(msg); return true; },
    });
    guest.sendInitialSram();
    return {
      host, guest,
      deliverToHost: () => toHost.splice(0).forEach((msg) => host.handlePeerMessage(msg)),
      deliverToGuest: () => toGuest.splice(0).forEach((msg) => guest.handlePeerMessage(msg)),
      saved: () => loadLocalSram("duel-link", shaA, storage),
    };
  };
  const p1 = makePatternBytes(8192, 0x11);
  const realSave = makePatternBytes(8192, 0x22);
  const newGame = new Uint8Array(8192);
  newGame[100] = 1;

  const slow = link(realSave);
  const received = await slow.host.waitForGuestSram(20);
  assert.equal(received, null);
  await slow.host.seedInitialP2(received);
  slow.deliverToHost();
  await slow.host.handleWorkerSram([p1, newGame]);
  await slow.host.flushCached({ sendToPeer: true });
  slow.host.flushCachedSync({ sendToPeer: true });
  slow.deliverToGuest();
  assert.deepEqual(slow.saved(), realSave);

  const blank = link(realSave);
  blank.guest.handlePeerEvent({ type: "peerSram", sram: "AA==" });
  sendSramPayload((msg) => blank.guest.handlePeerMessage(msg), "peerSram", new Uint8Array(8192));
  assert.deepEqual(blank.saved(), realSave);

  for (const guestSave of [realSave, null]) {
    const match = link(guestSave);
    match.deliverToHost();
    await match.host.seedInitialP2(await match.host.waitForGuestSram(5000));
    const traded = (guestSave ?? newGame).slice();
    traded[500] ^= 0xff;
    await match.host.handleWorkerSram([p1, traded]);
    match.deliverToGuest();
    assert.deepEqual(match.saved(), traded);
  }
});
