import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { assets, publicConfig } from "./public-config.mjs";
import {
  BATTERY_CART_TYPES,
  MAX_CARTRIDGE_IMAGE_BYTES,
  decodeCartridge,
  decodeCartridgeImage,
  decodeCartridgeImagePayload,
  formatCartridgeTitle,
  parseGbHeader,
  resolveSaveSlot,
  sniffImageMime,
} from "../pages-preview/cartridge.js";
import {
  cartridgeKeyPattern,
  isConfiguredLinkGame,
  isValidSignalMessage,
} from "../pages-preview/protocol.js";

const arcadeDir = fileURLToPath(new URL("..", import.meta.url));
const validSignature = "1".repeat(63) + "2";
const validCollection = "1".repeat(31) + "2";
const validPng160x144 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAKAAAACQAQAAAACnzl0tAAAAGklEQVR4nO3BAQ0AAADCoPdPbQ43oAAAgFcDC9AAAZhwEvoAAAAASUVORK5CYII=",
  "base64",
);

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

function makeSyntheticGbRom({ title = "SYNTH TEST", cartType = 0x00, ramSizeCode = 0x00, cgbFlag = 0x00, corruptChecksum = false } = {}) {
  const rom = new Uint8Array(32768);
  // Minimal entry point (NOP; JP 0x0150) and HALT loop at 0x0150
  rom[0x0100] = 0x00;
  rom[0x0101] = 0xc3;
  rom[0x0102] = 0x50;
  rom[0x0103] = 0x01;
  rom[0x0150] = 0x76;
  rom[0x0151] = 0x18;
  rom[0x0152] = 0xfd;
  const maxLen = cgbFlag === 0x80 || cgbFlag === 0xc0 ? 15 : 16;
  for (let i = 0; i < Math.min(title.length, maxLen); i++) {
    rom[0x0134 + i] = title.charCodeAt(i);
  }
  if (cgbFlag) rom[0x0143] = cgbFlag;
  rom[0x0147] = cartType;
  rom[0x0148] = 0x00; // 32 KiB ROM
  rom[0x0149] = ramSizeCode;
  let checksum = 0;
  for (let i = 0x0134; i <= 0x014c; i++) checksum = (checksum - rom[i] - 1) & 0xff;
  rom[0x014d] = corruptChecksum ? (checksum ^ 0xff) : checksum;
  return rom;
}

async function createIsolatedArcadeMirror() {
  const temp = await mkdtemp(join(tmpdir(), "nubbies-config-carts-"));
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

test("publicConfig keeps default 3-cartridge output backward-compatible", () => {
  const result = publicConfig(makeBaseConfig());
  assert.deepEqual(Object.keys(result.cartridges), ["marioland", "pacman", "deluxe"]);
  for (const id of ["marioland", "pacman", "deluxe"]) {
    assert.deepEqual(Object.keys(result.cartridges[id]).sort(), [
      "compression",
      "filename",
      "sha256",
      "signature",
      "size",
    ]);
  }
  assert.equal(result.wsEndpoint, "wss://api.mainnet-beta.solana.com/");
  assert.equal(result.access, "holders");
  assert.equal(result.collection, validCollection);
});

test("publicConfig validates extra solo battery-SRAM, solo non-battery, and link cartridges", () => {
  const input = makeBaseConfig({
    "quest-sram": {
      filename: "quest-sram.gbc",
      signature: validSignature,
      sha256: "1".repeat(64),
      compression: "gzip",
      size: 131072,
      title: "  Quest DX  ",
      mode: "solo",
      saveMode: "sram",
      image: "quest-sram-title.png",
    },
    "runner-delta": {
      filename: "runner-delta.gb",
      signature: validSignature,
      sha256: "2".repeat(64),
      compression: "brotli",
      size: 32768,
      title: "Runner 89",
    },
    "duel-link": {
      filename: "duel-link.gb",
      signature: validSignature,
      sha256: "3".repeat(64),
      compression: "gzip",
      size: 65536,
      title: "Duel Link",
      mode: "link",
      image: "duel-link-art",
    },
  });
  const result = publicConfig(input);
  assert.deepEqual(Object.keys(result.cartridges), [
    "marioland",
    "pacman",
    "deluxe",
    "quest-sram",
    "runner-delta",
    "duel-link",
  ]);
  assert.deepEqual(result.cartridges["quest-sram"], {
    filename: "quest-sram.gbc",
    signature: validSignature,
    sha256: "1".repeat(64),
    size: 131072,
    compression: "gzip",
    mode: "solo",
    saveMode: "sram",
    title: "Quest DX",
    image: "quest-sram-title",
  });
  assert.deepEqual(result.cartridges["runner-delta"], {
    filename: "runner-delta.gb",
    signature: validSignature,
    sha256: "2".repeat(64),
    size: 32768,
    compression: "brotli",
    mode: "solo",
    saveMode: "auto",
    title: "Runner 89",
  });
  assert.deepEqual(result.cartridges["duel-link"], {
    filename: "duel-link.gb",
    signature: validSignature,
    sha256: "3".repeat(64),
    size: 65536,
    compression: "gzip",
    mode: "link",
    title: "Duel Link",
    image: "duel-link-art",
  });

  // Reject invalid keys, reserved keys, and malformed metadata
  const badEntry = {
    filename: "ok.gb",
    signature: validSignature,
    sha256: "4".repeat(64),
    compression: "gzip",
    size: 32768,
  };
  for (const badId of ["BadUpper", "-leading", "a".repeat(33), "marioland-rev1", "pokemon-red", "lsdj", "personal", "personal-abc"]) {
    assert.throws(() => publicConfig(makeBaseConfig({ [badId]: badEntry })), /Invalid cartridge key/);
  }
  assert.throws(() => publicConfig(makeBaseConfig({ extra: { ...badEntry, mode: "coop" } })), /Set mode to solo, link, or solo-and-link/);
  for (const badMode of ["", "solo-link", "2p", 123, null]) {
    assert.throws(
      () => publicConfig(makeBaseConfig({ extra: { ...badEntry, mode: badMode } })),
      /Set mode to solo, link, or solo-and-link/,
    );
  }
  assert.throws(() => publicConfig(makeBaseConfig({ extra: { ...badEntry, saveMode: "cloud" } })), /Set saveMode/);
  assert.throws(() => publicConfig(makeBaseConfig({ extra: { ...badEntry, title: "   " } })), /Set a valid title/);
  assert.throws(() => publicConfig(makeBaseConfig({ extra: { ...badEntry, image: "../escape" } })), /Set a valid image name/);
  assert.throws(() => publicConfig(makeBaseConfig({ extra: { ...badEntry, filename: "bad.nes" } })), /approved inscription/);
  assert.throws(() => publicConfig(makeBaseConfig({ extra: { ...badEntry, filename: "a..gb" } })), /approved inscription/);
  assert.throws(() => publicConfig(makeBaseConfig({ extra: { ...badEntry, size: 8 * 1024 * 1024 + 1 } })), /approved inscription/);
});

test("stage-public.mjs stages extra configured cartridges with optional 160x144 PNG and label fallback", async () => {
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    const stageScript = join(mirror, "pages-src", "stage-public.mjs");
    const cfgPath = join(temp, "extra-config.json");
    const extraConfig = makeBaseConfig({
      "quest-sram": {
        filename: "quest-sram.gb",
        signature: validSignature,
        sha256: "1".repeat(64),
        compression: "gzip",
        size: 32768,
        title: "Quest SRAM",
        mode: "solo",
        saveMode: "auto",
        image: "quest-sram-title",
      },
      "duel-link": {
        filename: "duel-link.gbc",
        signature: validSignature,
        sha256: "2".repeat(64),
        compression: "brotli",
        size: 32768,
        title: "Duel Link",
        mode: "link",
        image: "duel-missing-art",
      },
    });
    await writeFile(cfgPath, JSON.stringify(extraConfig));

    // 1. Stage without artwork directory: strips image field so tray uses .cart-label-title fallback
    const noArtOut = join(temp, "out-no-art");
    execFileSync(process.execPath, [stageScript, cfgPath, noArtOut], { stdio: "pipe" });
    const noArtConfig = JSON.parse(await readFile(join(noArtOut, "config.json"), "utf8"));
    assert.equal(Object.hasOwn(noArtConfig.cartridges["quest-sram"], "image"), false);
    assert.equal(Object.hasOwn(noArtConfig.cartridges["duel-link"], "image"), false);
    const noArtFiles = await readdir(noArtOut, { recursive: true });
    assert(noArtFiles.includes("brotli/brotli_wasm_bg.wasm"), "brotli extra cart should stage brotli wasm");
    const stagedHtml = await readFile(join(noArtOut, "index.html"), "utf8");
    assert.doesNotMatch(stagedHtml, /type="file"|solo-rom-file|byo-rom/i, "staged index.html must contain zero BYO-ROM file inputs");

    // 2. Stage with artwork directory containing 3 defaults + quest-sram PNG (duel-link PNG intentionally absent -> graceful fallback)
    const artDir = join(temp, "artwork");
    await mkdir(artDir);
    for (const { image } of Object.values(assets)) {
      await writeFile(join(artDir, image + ".png"), validPng160x144);
    }
    await writeFile(join(artDir, "quest-sram-title.png"), validPng160x144);

    const withArtOut = join(temp, "out-with-art");
    execFileSync(process.execPath, [stageScript, cfgPath, withArtOut, artDir], { stdio: "pipe" });
    const withArtConfig = JSON.parse(await readFile(join(withArtOut, "config.json"), "utf8"));
    assert.equal(withArtConfig.cartridges["quest-sram"].image, "quest-sram-title");
    assert.equal(Object.hasOwn(withArtConfig.cartridges["duel-link"], "image"), false);
    assert.deepEqual(await readFile(join(withArtOut, "assets", "quest-sram-title.png")), validPng160x144);

    // 3. Reject invalid PNG supplied for an extra cartridge
    await writeFile(join(artDir, "duel-missing-art.png"), "not-a-valid-png");
    const badArtOut = join(temp, "out-bad-art");
    assert.throws(
      () => execFileSync(process.execPath, [stageScript, cfgPath, badArtOut, artDir], { stdio: "pipe" }),
      /Expected a 160 × 144 PNG for duel-missing-art\.png/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("parseGbHeader detects titles, checksums, and all battery SRAM cartridge types", async () => {
  const sramRom = makeSyntheticGbRom({ title: "QUEST TEST", cartType: 0x03, ramSizeCode: 0x02 });
  const sramHeader = parseGbHeader(sramRom);
  assert.equal(sramHeader.title, "QUEST TEST");
  assert.equal(sramHeader.cartType, 0x03);
  assert.equal(sramHeader.hasBattery, true);
  assert.equal(sramHeader.ramBytes, 8192);
  assert.equal(sramHeader.hasBatterySram, true);
  assert.equal(sramHeader.isCgb, false);
  assert.equal(sramHeader.checksumValid, true);

  const cgbRom = makeSyntheticGbRom({ title: "COLOR QUEST", cartType: 0x1b, ramSizeCode: 0x03, cgbFlag: 0xc0 });
  const cgbHeader = parseGbHeader(cgbRom);
  assert.equal(cgbHeader.title, "COLOR QUEST");
  assert.equal(cgbHeader.isCgb, true);
  assert.equal(cgbHeader.hasBattery, true);
  assert.equal(cgbHeader.ramBytes, 32768);
  assert.equal(cgbHeader.hasBatterySram, true);
  assert.equal(cgbHeader.checksumValid, true);

  // Verify every single battery cartridge type byte in the spec
  for (const typeByte of [0x03, 0x06, 0x09, 0x0d, 0x0f, 0x10, 0x13, 0x1b, 0x1e, 0xff]) {
    assert.equal(BATTERY_CART_TYPES.has(typeByte), true);
    const ramCode = typeByte === 0x06 || typeByte === 0x0f ? 0x00 : 0x02;
    const parsed = parseGbHeader(makeSyntheticGbRom({ title: "BAT", cartType: typeByte, ramSizeCode: ramCode }));
    assert.equal(parsed.hasBattery, true);
    if (typeByte === 0x06) {
      assert.equal(parsed.ramBytes, 512);
      assert.equal(parsed.hasBatterySram, true);
    } else if (typeByte === 0x0f) {
      assert.equal(parsed.ramBytes, 0);
      assert.equal(parsed.hasBatterySram, false);
    } else {
      assert.equal(parsed.ramBytes, 8192);
      assert.equal(parsed.hasBatterySram, true);
    }
  }

  // Non-battery ROM and non-battery scratchpad RAM must report hasBattery = false
  for (const nonBatteryType of [0x00, 0x01, 0x02, 0x08, 0x11, 0x12, 0x19, 0x1a]) {
    const parsed = parseGbHeader(makeSyntheticGbRom({ title: "NOBAT", cartType: nonBatteryType, ramSizeCode: 0x02 }));
    assert.equal(parsed.hasBattery, false);
    assert.equal(parsed.hasBatterySram, false);
  }

  const badChecksum = parseGbHeader(makeSyntheticGbRom({ title: "BAD", corruptChecksum: true }));
  assert.equal(badChecksum.checksumValid, false);

  // Also verify decodeCartridge round-trips a gzip-encoded synthetic ROM and validates SHA-256
  const sha256 = createHash("sha256").update(sramRom).digest("hex");
  const encoded = gzipSync(sramRom).toString("base64");
  const decoded = await decodeCartridge({ compression: "gzip", size: sramRom.length, sha256 }, encoded);
  assert.deepEqual(decoded, sramRom);
  assert.equal(formatCartridgeTitle("quest-sram", { title: "Quest DX" }, "QUEST TEST"), "Quest DX");
  assert.equal(formatCartridgeTitle("quest-sram", {}, "QUEST TEST"), "QUEST TEST");
  assert.equal(formatCartridgeTitle("quest-sram", {}, ""), "Quest Sram");
});

test("resolveSaveSlot preserves all 3 legacy slots and routes configured solo carts to sram-v1 vs binjgb-v1", () => {
  // Legacy slots remain 100% byte-compatible
  assert.deepEqual(resolveSaveSlot("marioland-rev1"), {
    path: "binjgb-v1/49fbd2f61f953d5ef28cab73e357e524c3009ad19fcf30f6a9ee0ae273be41dc.delta-state.gz",
    kind: "delta",
    legacyGbSaves: false,
  });
  assert.deepEqual(resolveSaveSlot("pokemon-red"), {
    path: "pokemon-red.sav.gz",
    kind: "sram",
    legacyGbSaves: true,
  });
  assert.deepEqual(resolveSaveSlot("lsdj"), {
    path: "lsdj-v940.sav.gz",
    kind: "sram",
    legacyGbSaves: true,
  });

  const sha = "0123456789abcdef" + "f".repeat(48);
  const sha12 = "0123456789ab";

  // auto + battery SRAM > 0 -> sram-v1/<cartId>-<sha256_12>.sav.gz
  assert.deepEqual(
    resolveSaveSlot("quest-sram", { sha256: sha, saveMode: "auto", hasBattery: true, sramBytes: 8192 }),
    { path: `sram-v1/quest-sram-${sha12}.sav.gz`, kind: "sram", legacyGbSaves: false },
  );

  // auto + no battery -> binjgb-v1/<cartId>-<sha256_12>.delta-state.gz (even if scratchpad RAM > 0)
  assert.deepEqual(
    resolveSaveSlot("runner-delta", { sha256: sha, saveMode: "auto", hasBattery: false, sramBytes: 8192 }),
    { path: `binjgb-v1/runner-delta-${sha12}.delta-state.gz`, kind: "delta", legacyGbSaves: false },
  );

  // auto + battery timer without RAM (sramBytes = 0) -> binjgb-v1 delta
  assert.deepEqual(
    resolveSaveSlot("clock-only", { sha256: sha, saveMode: "auto", hasBattery: true, sramBytes: 0 }),
    { path: `binjgb-v1/clock-only-${sha12}.delta-state.gz`, kind: "delta", legacyGbSaves: false },
  );

  // explicit overrides
  assert.deepEqual(
    resolveSaveSlot("forced-sram", { sha256: sha, saveMode: "sram", hasBattery: false, sramBytes: 0 }),
    { path: `sram-v1/forced-sram-${sha12}.sav.gz`, kind: "sram", legacyGbSaves: false },
  );
  assert.deepEqual(
    resolveSaveSlot("forced-delta", { sha256: sha, saveMode: "delta", hasBattery: true, sramBytes: 32768 }),
    { path: `binjgb-v1/forced-delta-${sha12}.delta-state.gz`, kind: "delta", legacyGbSaves: false },
  );

  // Reject invalid keys or missing hashes
  assert.throws(() => resolveSaveSlot("personal-abc", { sha256: "bad" }), /hash is missing/);
  assert.throws(() => resolveSaveSlot("BadKey", { sha256: sha }), /not available/);
  assert.throws(() => resolveSaveSlot("quest-sram", { sha256: sha, saveMode: "weird" }), /Unsupported save mode/);
});

test("isValidSignalMessage and isConfiguredLinkGame validate default and configured 2P link cartridges", () => {
  const cfg = publicConfig(makeBaseConfig({
    "quest-sram": {
      filename: "quest-sram.gb",
      signature: validSignature,
      sha256: "1".repeat(64),
      compression: "gzip",
      size: 32768,
      mode: "solo",
    },
    "duel-link": {
      filename: "duel-link.gb",
      signature: validSignature,
      sha256: "2".repeat(64),
      compression: "gzip",
      size: 32768,
      mode: "link",
    },
    "tetris-dx": {
      filename: "tetris-dx.gbc",
      signature: validSignature,
      sha256: "3".repeat(64),
      compression: "gzip",
      size: 65536,
      mode: "solo-and-link",
      title: "Tetris DX",
    },
  }));
  assert.equal(cfg.cartridges["tetris-dx"].mode, "solo-and-link");
  assert.equal(cfg.cartridges["tetris-dx"].saveMode, "auto");
  const now = 1_700_000_000_000;
  const baseMsg = (game, kind = "offer") => ({
    kind,
    game,
    description: { type: kind, sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n" },
    expires: now + 10 * 60 * 1000,
  });

  // Accepts default link games and configured mode="link" / mode="solo-and-link" cartridges
  assert.equal(isConfiguredLinkGame("pacman", cfg.cartridges), true);
  assert.equal(isConfiguredLinkGame("deluxe", cfg.cartridges), true);
  assert.equal(isConfiguredLinkGame("duel-link", cfg.cartridges), true);
  assert.equal(isConfiguredLinkGame("tetris-dx", cfg.cartridges), true);
  assert.equal(isValidSignalMessage(baseMsg("pacman", "offer"), "offer", cfg, now), true);
  assert.equal(isValidSignalMessage(baseMsg("deluxe", "answer"), "answer", cfg, now), true);
  assert.equal(isValidSignalMessage(baseMsg("duel-link", "offer"), "offer", cfg, now), true);
  assert.equal(isValidSignalMessage(baseMsg("duel-link", "answer"), "answer", cfg, now), true);
  assert.equal(isValidSignalMessage(baseMsg("tetris-dx", "offer"), "offer", cfg, now), true);
  assert.equal(isValidSignalMessage(baseMsg("tetris-dx", "answer"), "answer", cfg, now), true);

  // Rejects solo cartridges, unconfigured games, invalid keys, bad kinds, expired signals, oversized SDP
  assert.equal(isConfiguredLinkGame("marioland", cfg.cartridges), false);
  assert.equal(isConfiguredLinkGame("quest-sram", cfg.cartridges), false);
  assert.equal(isConfiguredLinkGame("unconfigured", cfg.cartridges), false);
  assert.equal(isValidSignalMessage(baseMsg("marioland"), "offer", cfg, now), false);
  assert.equal(isValidSignalMessage(baseMsg("quest-sram"), "offer", cfg, now), false);
  assert.equal(isValidSignalMessage(baseMsg("unconfigured"), "offer", cfg, now), false);
  assert.equal(isValidSignalMessage(baseMsg("BAD_KEY"), "offer", cfg, now), false);
  assert.equal(isValidSignalMessage(baseMsg("a".repeat(33)), "offer", cfg, now), false);
  assert.equal(cartridgeKeyPattern.test("a".repeat(32)), true);
  assert.equal(cartridgeKeyPattern.test("a".repeat(33)), false);
  assert.equal(isValidSignalMessage(baseMsg("duel-link", "offer"), "answer", cfg, now), false);
  assert.equal(isValidSignalMessage({ ...baseMsg("duel-link"), expires: now - 1 }, "offer", cfg, now), false);
  assert.equal(isValidSignalMessage({ ...baseMsg("duel-link"), expires: now + 31 * 60 * 1000 }, "offer", cfg, now), false);
  assert.equal(
    isValidSignalMessage(
      { ...baseMsg("duel-link"), description: { type: "offer", sdp: "x".repeat(65537) } },
      "offer",
      cfg,
      now,
    ),
    false,
  );
});

async function stagedSha12(dir, relPath) {
  const bytes = await readFile(join(dir, relPath));
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

function extractQueryHash(text, literalPath) {
  const escaped = literalPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...text.matchAll(new RegExp(`["']${escaped}\\?v=([a-f0-9]{12})["']`, "g"))];
  assert.equal(matches.length, 1, `Expected exactly one versioned reference to ${literalPath}, found ${matches.length}`);
  return matches[0][1];
}

test("stage-public.mjs stamps topological ?v=<sha12> across all JS/CSS/config.json refs and preserves ES module singletons", async () => {
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    const stageScript = join(mirror, "pages-src", "stage-public.mjs");
    const cfgPath = join(temp, "versioned-config.json");
    const cfg = makeBaseConfig({
      "quest-brotli": {
        filename: "quest-brotli.gb",
        signature: validSignature,
        sha256: "9".repeat(64),
        compression: "brotli",
        size: 32768,
        title: "Quest Brotli",
      },
    });
    await writeFile(cfgPath, JSON.stringify(cfg));

    const artDir = join(temp, "artwork");
    await mkdir(artDir);
    for (const { image } of Object.values(assets)) {
      await writeFile(join(artDir, image + ".png"), validPng160x144);
    }

    const out = join(temp, "staged-v1");
    execFileSync(process.execPath, [stageScript, cfgPath, out, artDir], { stdio: "pipe" });

    // 1. Zero ?v=holders-1 anywhere in staged output (.js or .html)
    const stagedFiles = await readdir(out, { recursive: true });
    for (const rel of stagedFiles) {
      if (!rel.endsWith(".js") && !rel.endsWith(".html")) continue;
      const body = await readFile(join(out, rel), "utf8");
      assert.equal(body.includes("?v=holders-1"), false, `Stale ?v=holders-1 found in ${rel}`);
    }

    // 2. Verify every stylesheet and script tag in index.html has exact ?v=<sha12>, while imgs & favicon stay unversioned
    const html = await readFile(join(out, "index.html"), "utf8");
    const expectedHtmlRefs = [
      ["assets/style.css", "assets/style.css"],
      ["poiqemon/local.css", "poiqemon/local.css"],
      ["assets/interface-audio.css", "assets/interface-audio.css"],
      ["assets/portal-footer.css", "assets/portal-footer.css"],
      ["assets/portal-header.css", "assets/portal-header.css"],
      ["./match.css", "match.css"],
      ["assets/portal-theme.css", "assets/portal-theme.css"],
      ["assets/portal-header.js", "assets/portal-header.js"],
      ["assets/portal-footer.js", "assets/portal-footer.js"],
      ["./match.js", "match.js"],
      ["binjgb.js", "binjgb.js"],
      ["poiqemon/player.js", "poiqemon/player.js"],
      ["poiqemon/app.js", "poiqemon/app.js"],
      ["poiqemon/cart.js", "poiqemon/cart.js"],
      ["assets/interface-audio.js", "assets/interface-audio.js"],
    ];
    for (const [spec, target] of expectedHtmlRefs) {
      assert.equal(extractQueryHash(html, spec), await stagedSha12(out, target), `index.html hash mismatch for ${spec}`);
    }
    assert.equal(html.includes('href="assets/favicon.webp"'), true);
    for (const { image } of Object.values(assets)) {
      assert.equal(html.includes(`src="assets/${image}.png"`), true, `cartridge img must stay unversioned: ${image}`);
    }

    // 3. Verify chain.js config.json fetch has ?v=<sha12> and cache: "no-cache"
    const chainJs = await readFile(join(out, "chain.js"), "utf8");
    const configHash = await stagedSha12(out, "config.json");
    assert.equal(extractQueryHash(chainJs, "./config.json"), configHash);
    assert.match(chainJs, /fetch\(new URL\("\.\/config\.json\?v=[a-f0-9]{12}",import\.meta\.url\),\{cache:"no-cache"\}\)/);

    // 4. Verify brotli_wasm.js is versioned when staged, and link-worker-CsCon2PA.js stays untouched
    const cartridgeJs = await readFile(join(out, "cartridge.js"), "utf8");
    assert.equal(extractQueryHash(cartridgeJs, "./brotli/brotli_wasm.js"), await stagedSha12(out, "brotli/brotli_wasm.js"));
    const matchJs = await readFile(join(out, "match.js"), "utf8");
    assert.equal(matchJs.includes('new URL("./link-worker-CsCon2PA.js",import.meta.url)'), true);

    // 5. Verify Tier 5 dependency: poiqemon/app.js gets finalized post-rewrite hash of poiqemon/chain-save.js
    const appJs = await readFile(join(out, "poiqemon/app.js"), "utf8");
    assert.equal(extractQueryHash(appJs, "./chain-save.js"), await stagedSha12(out, "poiqemon/chain-save.js"));

    // 6. ES module singleton identity check across all importers of shared modules
    const chainSaveJs = await readFile(join(out, "poiqemon/chain-save.js"), "utf8");
    const playerJs = await readFile(join(out, "poiqemon/player.js"), "utf8");
    const cartJs = await readFile(join(out, "poiqemon/cart.js"), "utf8");
    const repliesJs = await readFile(join(out, "replies.js"), "utf8");
    const connSettingsJs = await readFile(join(out, "connection-settings.js"), "utf8");
    const mpModeJs = await readFile(join(out, "multiplayer-mode.js"), "utf8");

    const chainHash = await stagedSha12(out, "chain.js");
    assert.equal(extractQueryHash(matchJs, "./chain.js"), chainHash);
    assert.equal(extractQueryHash(chainSaveJs, "../chain.js"), chainHash);
    assert.equal(extractQueryHash(playerJs, "../chain.js"), chainHash);

    const cartridgeHash = await stagedSha12(out, "cartridge.js");
    assert.equal(extractQueryHash(chainJs, "./cartridge.js"), cartridgeHash);
    assert.equal(extractQueryHash(matchJs, "./cartridge.js"), cartridgeHash);
    assert.equal(extractQueryHash(chainSaveJs, "../cartridge.js"), cartridgeHash);
    assert.equal(extractQueryHash(playerJs, "../cartridge.js"), cartridgeHash);

    const protocolHash = await stagedSha12(out, "protocol.js");
    assert.equal(extractQueryHash(cartridgeJs, "./protocol.js"), protocolHash);
    assert.equal(extractQueryHash(repliesJs, "./protocol.js"), protocolHash);
    assert.equal(extractQueryHash(chainJs, "./protocol.js"), protocolHash);
    assert.equal(extractQueryHash(matchJs, "./protocol.js"), protocolHash);

    const gatewayHash = await stagedSha12(out, "gateway.js");
    assert.equal(extractQueryHash(connSettingsJs, "./gateway.js"), gatewayHash);
    assert.equal(extractQueryHash(chainJs, "./gateway.js"), gatewayHash);
    assert.equal(extractQueryHash(chainSaveJs, "../gateway.js"), gatewayHash);

    const sdkHash = await stagedSha12(out, "chain-sdk.js");
    assert.equal(extractQueryHash(chainJs, "./chain-sdk.js"), sdkHash);
    assert.equal(extractQueryHash(chainSaveJs, "../chain-sdk.js"), sdkHash);

    const libraryHash = await stagedSha12(out, "poiqemon/library.js");
    assert.equal(extractQueryHash(cartJs, "./library.js"), libraryHash);
    assert.equal(extractQueryHash(playerJs, "./library.js"), libraryHash);

    const controlsHash = await stagedSha12(out, "controls.js");
    assert.equal(extractQueryHash(mpModeJs, "./controls.js"), controlsHash);
    assert.equal(extractQueryHash(matchJs, "./controls.js"), controlsHash);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("stage-public.mjs cascades 1-byte config.json change through chain.js, dependents, and index.html", async () => {
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    const stageScript = join(mirror, "pages-src", "stage-public.mjs");
    const cfgA = makeBaseConfig();
    const cfgB = structuredClone(cfgA);
    // Mutate a single hex character (1 byte) in config.json
    cfgB.cartridges.marioland.sha256 = "a".repeat(63) + "b";

    const cfgPathA = join(temp, "config-a.json");
    const cfgPathB = join(temp, "config-b.json");
    await writeFile(cfgPathA, JSON.stringify(cfgA));
    await writeFile(cfgPathB, JSON.stringify(cfgB));

    const outA = join(temp, "out-a");
    const outB = join(temp, "out-b");
    execFileSync(process.execPath, [stageScript, cfgPathA, outA], { stdio: "pipe" });
    execFileSync(process.execPath, [stageScript, cfgPathB, outB], { stdio: "pipe" });

    // Cascade targets must all change hashes
    for (const rel of ["config.json", "chain.js", "match.js", "poiqemon/chain-save.js", "poiqemon/player.js", "poiqemon/app.js"]) {
      const hA = await stagedSha12(outA, rel);
      const hB = await stagedSha12(outB, rel);
      assert.notEqual(hA, hB, `Expected 1-byte config.json change to cascade hash of ${rel}`);
    }

    const htmlA = await readFile(join(outA, "index.html"), "utf8");
    const htmlB = await readFile(join(outB, "index.html"), "utf8");
    assert.notEqual(extractQueryHash(htmlA, "./match.js"), extractQueryHash(htmlB, "./match.js"));
    assert.notEqual(extractQueryHash(htmlA, "poiqemon/player.js"), extractQueryHash(htmlB, "poiqemon/player.js"));
    assert.notEqual(extractQueryHash(htmlA, "poiqemon/app.js"), extractQueryHash(htmlB, "poiqemon/app.js"));
    assert.equal(extractQueryHash(htmlB, "./match.js"), await stagedSha12(outB, "match.js"));
    assert.equal(extractQueryHash(htmlB, "poiqemon/player.js"), await stagedSha12(outB, "poiqemon/player.js"));
    assert.equal(extractQueryHash(htmlB, "poiqemon/app.js"), await stagedSha12(outB, "poiqemon/app.js"));

    // Unrelated leaves and modules must keep identical hashes
    for (const unchanged of ["protocol.js", "gateway.js", "cartridge.js", "poiqemon/cart.js", "poiqemon/local.css"]) {
      assert.equal(await stagedSha12(outA, unchanged), await stagedSha12(outB, unchanged), `Unrelated file hash should stay stable: ${unchanged}`);
    }
    assert.equal(extractQueryHash(htmlA, "poiqemon/local.css"), extractQueryHash(htmlB, "poiqemon/local.css"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("stage-public.mjs rejects unversioned local references and stale ?v=holders-1 in staged files", async () => {
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    const stageScript = join(mirror, "pages-src", "stage-public.mjs");
    const cfgPath = join(temp, "cfg.json");
    await writeFile(cfgPath, JSON.stringify(makeBaseConfig()));

    // 1. Inject an unversioned local import into a leaf file not in topologicalRewriteOrder -> must throw
    const protocolPath = join(mirror, "pages-preview", "protocol.js");
    const origProtocol = await readFile(protocolPath, "utf8");
    await writeFile(protocolPath, origProtocol + '\nimport "./gateway.js";\n');
    const badOut1 = join(temp, "out-unversioned");
    assert.throws(
      () => execFileSync(process.execPath, [stageScript, cfgPath, badOut1], { stdio: "pipe" }),
      /Unversioned or mismatched asset reference/,
    );

    // 2. Inject stale ?v=holders-1 into a leaf file -> must throw
    await writeFile(protocolPath, origProtocol + '\nconst stale = "./chain.js?v=holders-1";\n');
    const badOut2 = join(temp, "out-stale");
    assert.throws(
      () => execFileSync(process.execPath, [stageScript, cfgPath, badOut2], { stdio: "pipe" }),
      /Stale \?v=holders-1/,
    );

    // 3. Restore protocol.js and verify pre-existing ?v=old query on rewritten files is cleanly replaced
    await writeFile(protocolPath, origProtocol);
    const matchPath = join(mirror, "pages-preview", "match.js");
    const origMatch = await readFile(matchPath, "utf8");
    await writeFile(matchPath, origMatch.replace('from "./chain.js";', 'from "./chain.js?v=legacy-99";'));
    const cleanOut = join(temp, "out-stripped");
    execFileSync(process.execPath, [stageScript, cfgPath, cleanOut], { stdio: "pipe" });
    const stagedMatch = await readFile(join(cleanOut, "match.js"), "utf8");
    assert.equal(stagedMatch.includes("legacy-99"), false);
    assert.equal(extractQueryHash(stagedMatch, "./chain.js"), await stagedSha12(cleanOut, "chain.js"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("publicConfig validates optional imageSignature and imageSha256 and stage-public preserves them", async () => {
  const validPngSha = createHash("sha256").update(validPng160x144).digest("hex");
  const cfg = publicConfig(makeBaseConfig({
    "feed-art-cart": {
      filename: "feed-art.gbc",
      signature: validSignature,
      sha256: "3".repeat(64),
      compression: "gzip",
      size: 65536,
      title: "Feed Art Cart",
      imageSignature: validSignature,
      imageSha256: validPngSha,
    },
  }));
  assert.equal(cfg.cartridges["feed-art-cart"].imageSignature, validSignature);
  assert.equal(cfg.cartridges["feed-art-cart"].imageSha256, validPngSha);

  // Reject malformed imageSignature
  assert.throws(() => publicConfig(makeBaseConfig({
    "bad-sig": {
      filename: "bad.gb",
      signature: validSignature,
      sha256: "4".repeat(64),
      compression: "gzip",
      size: 32768,
      imageSignature: "not-a-valid-sig",
    },
  })), /imageSignature/);

  // Reject imageSha256 without imageSignature
  assert.throws(() => publicConfig(makeBaseConfig({
    "orphan-sha": {
      filename: "orphan.gb",
      signature: validSignature,
      sha256: "5".repeat(64),
      compression: "gzip",
      size: 32768,
      imageSha256: validPngSha,
    },
  })), /imageSignature alongside imageSha256/);

  // Reject non-hex imageSha256
  assert.throws(() => publicConfig(makeBaseConfig({
    "bad-sha": {
      filename: "badsha.gb",
      signature: validSignature,
      sha256: "6".repeat(64),
      compression: "gzip",
      size: 32768,
      imageSignature: validSignature,
      imageSha256: "zzzz",
    },
  })), /imageSha256/);

  // stage-public.mjs without artworkDirectory must preserve imageSignature and imageSha256
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    const cfgPath = join(temp, "cfg.json");
    const outDir = join(temp, "staged");
    await writeFile(cfgPath, JSON.stringify(makeBaseConfig({
      "feed-art-cart": {
        filename: "feed-art.gbc",
        signature: validSignature,
        sha256: "3".repeat(64),
        compression: "gzip",
        size: 65536,
        title: "Feed Art Cart",
        imageSignature: validSignature,
        imageSha256: validPngSha,
      },
    })));
    execFileSync(process.execPath, [join(mirror, "pages-src", "stage-public.mjs"), cfgPath, outDir], { stdio: "pipe" });
    const stagedCfg = JSON.parse(await readFile(join(outDir, "config.json"), "utf8"));
    assert.equal(stagedCfg.cartridges["feed-art-cart"].imageSignature, validSignature);
    assert.equal(stagedCfg.cartridges["feed-art-cart"].imageSha256, validPngSha);
    assert.equal(stagedCfg.cartridges["feed-art-cart"].image, undefined);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("decodeCartridgeImage and decodeCartridgeImagePayload verify raster magic bytes, global-feed JSON, sha256, and reject SVG/oversized", async () => {
  const validPngSha = createHash("sha256").update(validPng160x144).digest("hex");
  assert.equal(sniffImageMime(validPng160x144), "image/png");

  // Direct binary PNG with SHA-256 verification
  const dataUrl = await decodeCartridgeImage(validPng160x144, validPngSha);
  assert.ok(dataUrl.startsWith("data:image/png;base64,"));
  assert.deepEqual(Buffer.from(dataUrl.split(",")[1], "base64"), validPng160x144);

  // iqlabs.dev / inscribe.codes global-feed JSON row unwrapping
  const feedRow = JSON.stringify({
    kind: "image",
    body: "data:image/png;base64," + validPng160x144.toString("base64"),
    who: validCollection,
  });
  const fromFeed = await decodeCartridgeImagePayload(feedRow, validPngSha);
  assert.equal(fromFeed, dataUrl);

  // Reject SHA-256 mismatch
  await assert.rejects(
    () => decodeCartridgeImage(validPng160x144, "0".repeat(64)),
    /hash failed verification/,
  );

  // Reject SVG XSS payload even when disguised inside a data:image/png URL or feed row
  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
  assert.equal(sniffImageMime(svgBytes), null);
  await assert.rejects(() => decodeCartridgeImage(svgBytes), /Unsupported cartridge artwork format/);
  const maliciousFeed = JSON.stringify({
    kind: "image",
    body: "data:image/png;base64," + svgBytes.toString("base64"),
    who: validCollection,
  });
  await assert.rejects(() => decodeCartridgeImagePayload(maliciousFeed), /Unsupported cartridge artwork format/);

  // Reject non-image feed row kind
  await assert.rejects(
    () => decodeCartridgeImagePayload(JSON.stringify({ kind: "text", body: "hello" })),
    /not an image/,
  );

  // Reject oversized image (> 256 KiB)
  const huge = new Uint8Array(MAX_CARTRIDGE_IMAGE_BYTES + 16);
  huge.set(validPng160x144.subarray(0, 12), 0);
  await assert.rejects(() => decodeCartridgeImage(huge), /out of bounds/);
});

test("publicConfig accepts solo-and-link mode with default and explicit saveMode", () => {
  const cfg = publicConfig(makeBaseConfig({
    "mortal-kombat": {
      filename: "mortal-kombat.gb",
      signature: validSignature,
      sha256: "4".repeat(64),
      compression: "gzip",
      size: 65536,
      mode: "solo-and-link",
      title: "Mortal Kombat",
    },
    "pokemon-silver-kr": {
      filename: "pokemon-silver-kr.gbc",
      signature: validSignature,
      sha256: "5".repeat(64),
      compression: "brotli",
      size: 131072,
      mode: "solo-and-link",
      saveMode: "sram",
      title: "Pokemon Silver (Korea)",
    },
  }));
  assert.equal(cfg.cartridges["mortal-kombat"].mode, "solo-and-link");
  assert.equal(cfg.cartridges["mortal-kombat"].saveMode, "auto");
  assert.equal(cfg.cartridges["pokemon-silver-kr"].mode, "solo-and-link");
  assert.equal(cfg.cartridges["pokemon-silver-kr"].saveMode, "sram");
  assert.equal(isConfiguredLinkGame("mortal-kombat", cfg.cartridges), true);
  assert.equal(isConfiguredLinkGame("pokemon-silver-kr", cfg.cartridges), true);
});

test("publicConfig validates optional imageSignature and imageSha256 on default cartridges", async () => {
  const validPngSha = createHash("sha256").update(validPng160x144).digest("hex");
  const baseWithImages = makeBaseConfig();
  for (const id of ["marioland", "pacman", "deluxe"]) {
    baseWithImages.cartridges[id].imageSignature = validSignature;
    baseWithImages.cartridges[id].imageSha256 = validPngSha;
  }
  const parsed = publicConfig(baseWithImages);
  for (const id of ["marioland", "pacman", "deluxe"]) {
    assert.equal(parsed.cartridges[id].imageSignature, validSignature);
    assert.equal(parsed.cartridges[id].imageSha256, validPngSha);
  }

  // imageSignature alone (without imageSha256) is allowed on default cartridges
  const sigOnly = makeBaseConfig();
  sigOnly.cartridges.marioland.imageSignature = validSignature;
  const parsedSigOnly = publicConfig(sigOnly);
  assert.equal(parsedSigOnly.cartridges.marioland.imageSignature, validSignature);
  assert.equal(Object.hasOwn(parsedSigOnly.cartridges.marioland, "imageSha256"), false);

  // Reject malformed imageSignature, orphan imageSha256, and malformed imageSha256 on every default cartridge
  for (const id of ["marioland", "pacman", "deluxe"]) {
    const badSig = makeBaseConfig();
    badSig.cartridges[id].imageSignature = "not-a-valid-sig";
    assert.throws(() => publicConfig(badSig), new RegExp(`Set a valid imageSignature for ${id}\\.`));

    const orphanSha = makeBaseConfig();
    orphanSha.cartridges[id].imageSha256 = validPngSha;
    assert.throws(() => publicConfig(orphanSha), new RegExp(`Set imageSignature alongside imageSha256 for ${id}\\.`));

    const badSha = makeBaseConfig();
    badSha.cartridges[id].imageSignature = validSignature;
    badSha.cartridges[id].imageSha256 = "A".repeat(64);
    assert.throws(() => publicConfig(badSha), new RegExp(`Set a valid imageSha256 for ${id}\\.`));
  }

  // stage-public.mjs preserves default cartridge imageSignature + imageSha256 in staged config.json
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    const cfgPath = join(temp, "default-img-cfg.json");
    const outDir = join(temp, "staged-default-img");
    await writeFile(cfgPath, JSON.stringify(baseWithImages));
    execFileSync(process.execPath, [join(mirror, "pages-src", "stage-public.mjs"), cfgPath, outDir], { stdio: "pipe" });
    const stagedCfg = JSON.parse(await readFile(join(outDir, "config.json"), "utf8"));
    for (const id of ["marioland", "pacman", "deluxe"]) {
      assert.equal(stagedCfg.cartridges[id].imageSignature, validSignature);
      assert.equal(stagedCfg.cartridges[id].imageSha256, validPngSha);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("publicConfig validates optional HTTPS holderLookup and strips trailing slashes", () => {
  const withoutLookup = publicConfig(makeBaseConfig());
  assert.equal(Object.hasOwn(withoutLookup, "holderLookup"), false);

  const withRootSlash = publicConfig({
    ...makeBaseConfig(),
    holderLookup: "https://nubbies-holder-lookup.nubs-28b.workers.dev/",
  });
  assert.equal(withRootSlash.holderLookup, "https://nubbies-holder-lookup.nubs-28b.workers.dev");

  const withPathSlashes = publicConfig({
    ...makeBaseConfig(),
    holderLookup: "https://lookup.nubbies.site/api///",
  });
  assert.equal(withPathSlashes.holderLookup, "https://lookup.nubbies.site/api");

  for (const badUrl of [
    "http://nubbies-holder-lookup.nubs-28b.workers.dev",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://user:pass@lookup.nubbies.site/",
    "https://lookup.nubbies.site/?token=secret",
    "https://lookup.nubbies.site/#frag",
    "https://lookup.local/",
  ]) {
    assert.throws(
      () => publicConfig({ ...makeBaseConfig(), holderLookup: badUrl }),
      /public https: endpoint/,
    );
  }
});
