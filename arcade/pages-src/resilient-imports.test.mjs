import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as cartridgeModule from "../pages-preview/cartridge.js";
import * as sramStoreModule from "../pages-preview/sram-store.js";
import * as libraryModule from "../pages-preview/poiqemon/library.js";

const { decodeCartridge, fetchJsonWithRetry } = cartridgeModule;
const arcadeDir = fileURLToPath(new URL("..", import.meta.url));
const playerJsPath = join(arcadeDir, "pages-preview", "poiqemon", "player.js");
const chainJsPath = join(arcadeDir, "pages-preview", "chain.js");
const validSignature = "1".repeat(63) + "2";
const validCollection = "1".repeat(31) + "2";
const MARIOLAND_REV1_SHA256 = "49fbd2f61f953d5ef28cab73e357e524c3009ad19fcf30f6a9ee0ae273be41dc";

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

function makeSyntheticGbRom({ title = "ZELDA DX", cartType = 0x1b, ramSizeCode = 0x03, cgbFlag = 0x80 } = {}) {
  const rom = new Uint8Array(32768);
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
  rom[0x0148] = 0x00;
  rom[0x0149] = ramSizeCode;
  let checksum = 0;
  for (let i = 0x0134; i <= 0x014c; i++) checksum = (checksum - rom[i] - 1) & 0xff;
  rom[0x014d] = checksum;
  return rom;
}

function makeRomFile(bytes, name = "rom.gb") {
  return {
    name,
    size: bytes.byteLength,
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function createFakeBinjgbModule(sramSize = 8192) {
  const heap = new Uint8Array(2 * 1024 * 1024);
  let nextPtr = 4096;
  const fileData = new Map();
  let nextHandle = 1;
  const alloc = (size) => {
    const ptr = nextPtr;
    nextPtr += (size + 15) & ~15;
    return ptr;
  };
  const audioPtr = alloc(4096 * 2);
  const framePtr = alloc(160 * 144 * 4);
  const sramPtr = alloc(Math.max(sramSize, 1));
  return {
    HEAP8: { buffer: heap.buffer },
    _malloc: alloc,
    _free() {},
    _emulator_new_simple() { return 1; },
    _emulator_delete() {},
    _emulator_set_builtin_palette() {},
    _emulator_set_default_joypad_callback() {},
    _emulator_run_until_f64() { return 4; },
    _emulator_get_ticks_f64() { return 0; },
    _emulator_was_ext_ram_updated() { return 0; },
    _emulator_read_ext_ram() {},
    _emulator_write_ext_ram() {},
    _ext_ram_file_data_new() {
      const h = nextHandle++;
      fileData.set(h, { ptr: sramPtr, size: sramSize });
      return h;
    },
    _state_file_data_new() {
      const h = nextHandle++;
      fileData.set(h, { ptr: alloc(64), size: 64 });
      return h;
    },
    _get_file_data_ptr(h) { return fileData.get(h).ptr; },
    _get_file_data_size(h) { return fileData.get(h).size; },
    _file_data_delete(h) { fileData.delete(h); },
    _get_audio_buffer_ptr() { return audioPtr; },
    _get_audio_buffer_capacity() { return 4096 * 2; },
    _get_frame_buffer_ptr() { return framePtr; },
    _get_frame_buffer_size() { return 160 * 144 * 4; },
    _joypad_new() { return 1; },
    _rewind_new_simple() { return 1; },
    _rewind_delete() {},
    _joypad_delete() {},
    _rewind_append() {},
  };
}

function createPlayerHarness({
  source,
  scriptUrl = "https://nubbies.sol.site/arcade/poiqemon/player.js?v=aaaaaaaaaaaa",
  arcadeConfig,
  importHandler,
  digestOverride,
  sramSize = 8192,
}) {
  const storage = new Map();
  const canvas = {
    id: "lcd",
    width: 160,
    height: 144,
    getContext() {
      return {
        createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
        putImageData() {},
      };
    },
    cloneNode() { return canvas; },
    replaceWith() {},
  };
  const intervals = [];
  const win = {
    arcadeConfig,
    addEventListener() {},
    removeEventListener() {},
  };
  const doc = {
    currentScript: { src: scriptUrl },
    querySelector(sel) {
      if (sel === "canvas") return canvas;
      if (sel.includes("poiqemon/player.js")) return { src: scriptUrl };
      return null;
    },
    getElementById(id) {
      if (id === "lcd") return canvas;
      if (id === "save-center") return { open: false };
      return null;
    },
  };
  const sleepDelays = [];
  const subtle = {
    async digest(algo, data) {
      if (digestOverride) {
        const overridden = digestOverride(data);
        if (overridden) return overridden;
      }
      return globalThis.crypto.subtle.digest(algo, data);
    },
  };
  const instrumentedSource = source.replace(
    "importer = (url) => import(url)",
    "importer = (url) => __hostImport(url)",
  );
  assert.notEqual(instrumentedSource, source, "player.js must define default dynamic importer");
  const context = vm.createContext({
    __hostImport: async (specifier) => importHandler(specifier),
    window: win,
    self: win,
    document: doc,
    location: { href: "https://nubbies.sol.site/arcade/index.html", origin: "https://nubbies.sol.site" },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    crypto: { subtle },
    AudioContext: class FakeAudioContext {
      constructor() { this.sampleRate = 44100; this.currentTime = 0; }
      resume() {}
      suspend() {}
    },
    Binjgb: async () => createFakeBinjgbModule(sramSize),
    URL,
    URLSearchParams,
    Uint8Array,
    Uint8ClampedArray,
    Float32Array,
    ArrayBuffer,
    Map,
    Set,
    Promise,
    Error,
    TypeError,
    SyntaxError,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Math,
    JSON,
    console,
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setInterval: (fn, ms) => {
      intervals.push({ fn, ms });
      return intervals.length;
    },
    clearInterval: () => {},
    setTimeout: (fn, ms) => {
      sleepDelays.push(ms);
      fn();
      return 1;
    },
    clearTimeout: () => {},
    fetch: async () => { throw new Error("unexpected fetch"); },
  });
  const script = new vm.Script(instrumentedSource, { filename: scriptUrl });
  script.runInContext(context);
  return { window: win, context, sleepDelays };
}

async function createIsolatedArcadeMirror() {
  const temp = await mkdtemp(join(tmpdir(), "nubbies-resilient-imports-"));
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

test("player.js insertCart skips library.js completely for configured solo carts and marioland-rev1 even when library.js throws", async () => {
  const source = await readFile(playerJsPath, "utf8");
  const zeldaRom = makeSyntheticGbRom({ title: "ZELDA", cartType: 0x1b, ramSizeCode: 0x03, cgbFlag: 0x80 });
  const zeldaSha = sha256Hex(zeldaRom);
  const tetrisRom = makeSyntheticGbRom({ title: "TETRIS DX", cartType: 0x1b, ramSizeCode: 0x02, cgbFlag: 0x80 });
  const tetrisSha = sha256Hex(tetrisRom);
  const mariolandRom = makeSyntheticGbRom({ title: "SUPER MARIOLAND", cartType: 0x01, ramSizeCode: 0x00, cgbFlag: 0x00 });
  const linkRom = makeSyntheticGbRom({ title: "DUEL", cartType: 0x00, ramSizeCode: 0x00, cgbFlag: 0x00 });
  const linkSha = sha256Hex(linkRom);

  let libraryCalls = 0;
  let chainCalls = 0;
  const importedUrls = [];

  const { window: win } = createPlayerHarness({
    source,
    arcadeConfig: {
      cartridges: {
        marioland: { filename: "marioland.gb", sha256: MARIOLAND_REV1_SHA256 },
        pacman: { filename: "pacman.gb", sha256: "b".repeat(64) },
        deluxe: { filename: "deluxe.gbc", sha256: "c".repeat(64) },
        "links-awakening-dx": {
          filename: "links-awakening-dx.gbc",
          sha256: zeldaSha,
          mode: "solo",
          saveMode: "auto",
          title: "Link's Awakening DX",
        },
        "tetris-dx": {
          filename: "tetris-dx.gbc",
          sha256: tetrisSha,
          mode: "solo-and-link",
          saveMode: "auto",
          title: "Tetris DX",
        },
        "duel-link": {
          filename: "duel-link.gb",
          sha256: linkSha,
          mode: "link",
          title: "Duel Link",
        },
      },
    },
    digestOverride(data) {
      const bytes = new Uint8Array(data);
      if (bytes[0x0134] === "S".charCodeAt(0) && bytes[0x0135] === "U".charCodeAt(0)) {
        return Buffer.from(MARIOLAND_REV1_SHA256, "hex");
      }
      return null;
    },
    importHandler(specifier) {
      importedUrls.push(specifier);
      const pathname = new URL(specifier).pathname;
      if (pathname.endsWith("/poiqemon/library.js")) {
        libraryCalls++;
        throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
      }
      if (pathname.endsWith("/chain.js")) {
        chainCalls++;
        throw new Error("chain.js should not be imported when window.arcadeConfig is loaded");
      }
      if (pathname.endsWith("/cartridge.js")) return cartridgeModule;
      if (pathname.endsWith("/sram-store.js")) return sramStoreModule;
      throw new Error("Unexpected import: " + specifier);
    },
  });

  // 1. Configured solo cartridge (Link's Awakening DX) inserts with 0 library.js calls
  await win.GB.insertCart("links-awakening-dx", makeRomFile(zeldaRom, "links-awakening-dx.gbc"));
  assert.equal(libraryCalls, 0);
  assert.equal(chainCalls, 0);
  assert.equal(win.GB.currentCart(), "links-awakening-dx");
  assert.equal(win.GB.cartMeta().title, "Link's Awakening DX");
  assert.equal(win.GB.cartMeta().configured, true);
  assert.equal(win.GB.cartMeta().slot.kind, "sram");

  // 2. Built-in Super Mario Land (marioland-rev1) inserts with 0 library.js calls
  await win.GB.insertCart("marioland-rev1", makeRomFile(mariolandRom, "marioland.gb"));
  assert.equal(libraryCalls, 0);
  assert.equal(chainCalls, 0);
  assert.equal(win.GB.currentCart(), "marioland-rev1");
  assert.equal(
    win.GB.cartMeta().slot.path,
    `binjgb-v1/${MARIOLAND_REV1_SHA256}.delta-state.gz`,
  );

  // 3. Configured solo-and-link cartridge (Tetris DX) inserts with 0 library.js calls
  await win.GB.insertCart("tetris-dx", makeRomFile(tetrisRom, "tetris-dx.gbc"));
  assert.equal(libraryCalls, 0);
  assert.equal(chainCalls, 0);
  assert.equal(win.GB.currentCart(), "tetris-dx");

  // 4. Link-only, reserved default keys, and unknown cart IDs reject without touching library.js
  for (const invalidId of ["duel-link", "pacman", "deluxe", "marioland", "not-a-cart"]) {
    await assert.rejects(
      () => win.GB.insertCart(invalidId, makeRomFile(linkRom)),
      /Unknown cartridge/,
    );
  }
  assert.equal(libraryCalls, 0);
  assert.equal(chainCalls, 0);
  assert.equal(importedUrls.some((url) => url.includes("library.js")), false);
});

test("player.js insertCart falls back to chain.js when window.arcadeConfig is absent and still skips library.js", async () => {
  const source = await readFile(playerJsPath, "utf8");
  const zeldaRom = makeSyntheticGbRom({ title: "ZELDA", cartType: 0x1b, ramSizeCode: 0x03, cgbFlag: 0x80 });
  const zeldaSha = sha256Hex(zeldaRom);
  let libraryCalls = 0;
  let chainCalls = 0;

  const { window: win } = createPlayerHarness({
    source,
    arcadeConfig: undefined,
    importHandler(specifier) {
      const pathname = new URL(specifier).pathname;
      if (pathname.endsWith("/poiqemon/library.js")) {
        libraryCalls++;
        throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
      }
      if (pathname.endsWith("/chain.js")) {
        chainCalls++;
        return {
          config: {
            cartridges: {
              "links-awakening-dx": {
                filename: "links-awakening-dx.gbc",
                sha256: zeldaSha,
                mode: "solo",
                saveMode: "auto",
                title: "Link's Awakening DX",
              },
            },
          },
        };
      }
      if (pathname.endsWith("/cartridge.js")) return cartridgeModule;
      if (pathname.endsWith("/sram-store.js")) return sramStoreModule;
      throw new Error("Unexpected import: " + specifier);
    },
  });

  await win.GB.insertCart("links-awakening-dx", makeRomFile(zeldaRom, "links-awakening-dx.gbc"));
  assert.equal(chainCalls, 1);
  assert.equal(libraryCalls, 0);
  assert.equal(win.GB.currentCart(), "links-awakening-dx");
});

test("player.js auto-recovers from poisoned ES module rejection cache via unique retry query params", async () => {
  const source = await readFile(playerJsPath, "utf8");
  const zeldaRom = makeSyntheticGbRom({ title: "ZELDA", cartType: 0x1b, ramSizeCode: 0x03, cgbFlag: 0x80 });
  const zeldaSha = sha256Hex(zeldaRom);
  const pokeRom = makeSyntheticGbRom({ title: "POKEMON RED", cartType: 0x13, ramSizeCode: 0x03, cgbFlag: 0x00 });
  const pokeExpectedHash = libraryModule.guestCarts["pokemon-red"].hash;

  // Simulate Chromium's permanent ES module rejection cache per exact URL string.
  const poisonedUrls = new Set();
  const attemptsByFile = new Map();
  const seenUrls = [];
  const failBudget = new Map([
    ["/arcade/cartridge.js", 1],
    ["/arcade/sram-store.js", 2],
    ["/arcade/poiqemon/library.js", 5], // Fails all 4 attempts on first click, then recovers on second click!
  ]);

  const { window: win, sleepDelays } = createPlayerHarness({
    source,
    arcadeConfig: {
      cartridges: {
        "links-awakening-dx": {
          filename: "links-awakening-dx.gbc",
          sha256: zeldaSha,
          mode: "solo",
          saveMode: "auto",
          title: "Link's Awakening DX",
        },
      },
    },
    digestOverride(data) {
      const bytes = new Uint8Array(data);
      if (bytes[0x0134] === "P".charCodeAt(0) && bytes[0x0135] === "O".charCodeAt(0)) {
        return Buffer.from(pokeExpectedHash, "hex");
      }
      return null;
    },
    importHandler(specifier) {
      seenUrls.push(specifier);
      if (poisonedUrls.has(specifier)) {
        throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
      }
      const parsed = new URL(specifier);
      const count = (attemptsByFile.get(parsed.pathname) ?? 0) + 1;
      attemptsByFile.set(parsed.pathname, count);
      const remainingFailures = failBudget.get(parsed.pathname) ?? 0;
      if (count <= remainingFailures) {
        poisonedUrls.add(specifier);
        throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
      }
      if (parsed.pathname === "/arcade/cartridge.js") return cartridgeModule;
      if (parsed.pathname === "/arcade/sram-store.js") return sramStoreModule;
      if (parsed.pathname === "/arcade/poiqemon/library.js") return libraryModule;
      throw new Error("Unexpected import: " + specifier);
    },
  });

  // 1. Transient status:0 drops on cartridge.js (1 drop) and sram-store.js (2 drops) auto-recover
  await win.GB.insertCart("links-awakening-dx", makeRomFile(zeldaRom, "links-awakening-dx.gbc"));
  assert.equal(win.GB.currentCart(), "links-awakening-dx");
  assert.equal(attemptsByFile.get("/arcade/cartridge.js"), 2);
  assert.equal(attemptsByFile.get("/arcade/sram-store.js"), 3);
  assert.equal(attemptsByFile.get("/arcade/poiqemon/library.js") ?? 0, 0);
  const cartRetryUrls = seenUrls.filter((u) => u.includes("/arcade/cartridge.js"));
  assert.equal(new URL(cartRetryUrls[0]).searchParams.has("retry"), false);
  assert.equal(new URL(cartRetryUrls[1]).searchParams.has("retry"), true);
  assert.ok(sleepDelays.includes(150));
  assert.ok(sleepDelays.includes(300));

  // 2. Subsequent insert of configured cart reuses recovered cached modules with 0 new imports
  const importsBeforeSecondClick = seenUrls.length;
  await win.GB.insertCart("links-awakening-dx", makeRomFile(zeldaRom, "links-awakening-dx.gbc"));
  assert.equal(seenUrls.length, importsBeforeSecondClick);

  // 3. Guest cart fails when library.js drops 4 consecutive times, does NOT brick Zelda,
  //    and recovers on a later user click with fresh monotonic retry IDs past poisoned URLs!
  await assert.rejects(
    () => win.GB.insertCart("pokemon-red", makeRomFile(pokeRom, "pokemon-red.gb")),
    /Failed to fetch dynamically imported module/,
  );
  assert.equal(attemptsByFile.get("/arcade/poiqemon/library.js"), 4);

  // Configured cart still succeeds immediately with 0 library.js calls
  await win.GB.insertCart("links-awakening-dx", makeRomFile(zeldaRom, "links-awakening-dx.gbc"));
  assert.equal(attemptsByFile.get("/arcade/poiqemon/library.js"), 4);
  assert.equal(win.GB.currentCart(), "links-awakening-dx");

  // Second user click on guest cart gets fresh retry IDs (bypassing poisoned primary + first 3 retries)
  // On click 2: attempt 0 hits poisoned primary (doesn't increment attemptsByFile),
  // retry 1 hits fresh URL (count becomes 5 -> still fails & poisons),
  // retry 2 hits fresh URL (count becomes 6 -> succeeds!).
  await win.GB.insertCart("pokemon-red", makeRomFile(pokeRom, "pokemon-red.gb"));
  assert.equal(win.GB.currentCart(), "pokemon-red");
  const libUrls = seenUrls.filter((u) => u.includes("/arcade/poiqemon/library.js"));
  const retryIds = libUrls.map((u) => new URL(u).searchParams.get("retry")).filter(Boolean);
  assert.equal(new Set(retryIds).size, retryIds.length, "Every retry attempt must use a unique retry query param");
});

test("window._arcadeModuleLoader handles Chromium, Safari, and Firefox fetch errors, preserves ?v= hashes, fails fast on non-network errors, and backs cartridge.js brotli decode", async () => {
  const source = await readFile(playerJsPath, "utf8");
  const { window: win } = createPlayerHarness({
    source,
    arcadeConfig: undefined,
    importHandler: () => { throw new Error("unexpected default import"); },
  });
  const importModuleWithRetry = win._arcadeModuleLoader.import;
  const delays = [];
  const urls = [];
  const poisoned = new Set();
  const errors = [
    new TypeError("Failed to fetch dynamically imported module: https://nubbies.sol.site/arcade/brotli/brotli_wasm.js?v=abcdef012345"),
    new TypeError("Importing a module script failed."),
    new TypeError("error loading dynamically imported module: https://nubbies.sol.site/arcade/brotli/brotli_wasm.js?v=abcdef012345"),
  ];
  const fakeBrotli = { default: async () => {}, DecompressStream: class {} };
  const cache = new Map();
  let calls = 0;

  const mod = await importModuleWithRetry("./brotli/brotli_wasm.js?v=abcdef012345", {
    baseUrl: "https://nubbies.sol.site/arcade/cartridge.js?v=1234567890ab",
    retries: 3,
    baseDelayMs: 100,
    cache,
    sleep: async (ms) => { delays.push(ms); },
    importer: async (url) => {
      urls.push(url);
      if (poisoned.has(url)) throw new TypeError("Failed to fetch dynamically imported module: " + url);
      if (calls < errors.length) {
        poisoned.add(url);
        throw errors[calls++];
      }
      return fakeBrotli;
    },
  });

  assert.equal(mod, fakeBrotli);
  assert.equal(urls.length, 4);
  assert.equal(urls[0], "https://nubbies.sol.site/arcade/brotli/brotli_wasm.js?v=abcdef012345");
  for (let i = 1; i < urls.length; i++) {
    const parsed = new URL(urls[i]);
    assert.equal(parsed.searchParams.get("v"), "abcdef012345", "Retry URL must preserve ?v= content hash");
    assert.ok(parsed.searchParams.get("retry"), "Retry URL must carry unique retry param");
  }
  assert.deepEqual(delays, [100, 200, 400]);

  // Second call returns cached recovered singleton with 0 importer calls
  const mod2 = await importModuleWithRetry("./brotli/brotli_wasm.js?v=abcdef012345", {
    baseUrl: "https://nubbies.sol.site/arcade/cartridge.js?v=1234567890ab",
    cache,
    importer: async () => { throw new Error("Should hit cache"); },
  });
  assert.equal(mod2, fakeBrotli);

  // SyntaxError and unrelated runtime TypeError fail fast without retrying
  for (const fatalError of [new SyntaxError("Unexpected token"), new TypeError("Cannot read properties of undefined")]) {
    let fatalCalls = 0;
    await assert.rejects(
      () => importModuleWithRetry("https://nubbies.sol.site/arcade/bad.js", {
        cache: new Map(),
        sleep: async () => {},
        importer: async () => {
          fatalCalls++;
          throw fatalError;
        },
      }),
      (err) => err === fatalError,
    );
    assert.equal(fatalCalls, 1);
  }

  // Default shared cache deduplicates concurrent calls, never caches rejections, and recovers on a later click
  const sharedUrl = "https://nubbies.sol.site/arcade/concurrent-test.js?v=1234567890ab";
  const sharedPoisoned = new Set();
  const sharedSeen = [];
  let sharedAttempts = 0;
  const makeImporter = (failCount) => async (url) => {
    sharedSeen.push(url);
    if (sharedPoisoned.has(url)) {
      throw new TypeError("Failed to fetch dynamically imported module: " + url);
    }
    sharedAttempts++;
    if (sharedAttempts <= failCount) {
      sharedPoisoned.add(url);
      throw new TypeError("Failed to fetch dynamically imported module: " + url);
    }
    return { ok: true, url };
  };
  // First click: all 4 attempts fail (must not poison cache)
  await assert.rejects(
    () => importModuleWithRetry(sharedUrl, {
      retries: 3,
      baseDelayMs: 1,
      sleep: async () => {},
      importer: makeImporter(4),
    }),
    /Failed to fetch dynamically imported module/,
  );
  assert.equal(sharedAttempts, 4);

  // Second click: two concurrent callers share ONE retry sequence and get the exact same singleton
  const [firstMod, secondMod] = await Promise.all([
    importModuleWithRetry(sharedUrl, {
      retries: 3,
      baseDelayMs: 1,
      sleep: async () => {},
      importer: makeImporter(5),
    }),
    importModuleWithRetry(sharedUrl, {
      retries: 3,
      baseDelayMs: 1,
      sleep: async () => {},
      importer: makeImporter(5),
    }),
  ]);
  assert.equal(firstMod, secondMod);
  assert.equal(firstMod.ok, true);
  assert.equal(sharedAttempts, 6);
  const sharedRetryIds = sharedSeen.map((u) => new URL(u).searchParams.get("retry")).filter(Boolean);
  assert.equal(new Set(sharedRetryIds).size, sharedRetryIds.length);

  // Verify cartridge.js::decodeCartridge delegates brotli module loading and WASM retry checks to globalThis._arcadeModuleLoader
  const rawPayload = Uint8Array.from([1, 2, 3, 4]);
  let delegatedUrl = null;
  let wasmInitAttempts = 0;
  const prevLoader = globalThis._arcadeModuleLoader;
  globalThis._arcadeModuleLoader = {
    async import(url) {
      delegatedUrl = url;
      return {
        async default() {
          if (++wasmInitAttempts === 1) throw new TypeError("Failed to fetch");
        },
        BrotliStreamResultCode: { ResultSuccess: 1 },
        DecompressStream: class {
          decompress() { return { code: 1, buf: rawPayload, free() {} }; }
          free() {}
        },
      };
    },
    isRetryableError: win._arcadeModuleLoader.isRetryableError,
  };
  try {
    const out = await decodeCartridge(
      { compression: "brotli", size: rawPayload.length, sha256: sha256Hex(rawPayload) },
      Buffer.from(rawPayload).toString("base64"),
    );
    assert.deepEqual(out, rawPayload);
    assert.match(delegatedUrl, /\/brotli\/brotli_wasm\.js$/);
    assert.equal(wasmInitAttempts, 2);
  } finally {
    if (prevLoader === undefined) delete globalThis._arcadeModuleLoader;
    else globalThis._arcadeModuleLoader = prevLoader;
  }
});

test("fetchJsonWithRetry recovers config.json from status:0 network drops, 5xx, and truncated JSON, while failing fast on 404", async () => {
  const delays = [];
  let attempts = 0;
  const result = await fetchJsonWithRetry(async () => {
    attempts++;
    if (attempts === 1) throw new TypeError("Failed to fetch");
    if (attempts === 2) return { ok: false, status: 0, json: async () => ({}) };
    if (attempts === 3) return { ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } };
    return { ok: true, status: 200, json: async () => ({ rpc: "https://api.mainnet-beta.solana.com/", access: "holders" }) };
  }, {
    retries: 3,
    baseDelayMs: 50,
    sleep: async (ms) => { delays.push(ms); },
  });

  assert.equal(attempts, 4);
  assert.deepEqual(delays, [50, 100, 200]);
  assert.equal(result.access, "holders");

  // Permanent 404 fails fast on attempt 1 without retries
  let notFoundAttempts = 0;
  await assert.rejects(
    () => fetchJsonWithRetry(async () => {
      notFoundAttempts++;
      return { ok: false, status: 404, json: async () => ({}) };
    }, {
      retries: 3,
      sleep: async () => {},
    }),
    /Could not load JSON \(404\)/,
  );
  assert.equal(notFoundAttempts, 1);

  // Verify chain.js wires config.json through fetchJsonWithRetry with cache: "no-cache"
  const chainSource = await readFile(chainJsPath, "utf8");
  assert.match(chainSource, /fetchJsonWithRetry\(\(\)=>fetch\(new URL\("\.\/config\.json",import\.meta\.url\),\{cache:"no-cache"\}\)\)/);
});

test("stage-public.mjs stamps ?v=<sha12> across all lazy retry imports and staged player.js recovers with versioned retry URLs", async () => {
  const { temp, mirror } = await createIsolatedArcadeMirror();
  try {
    // 1. Run the existing stage-public.test.mjs inside the isolated mirror (which has placeholder binaries)
    execFileSync(process.execPath, [join(mirror, "pages-src", "stage-public.test.mjs")], { stdio: "pipe" });

    // 2. Stage a build with brotli + solo cartridge and verify every staged lazy import preserves ?v=<sha12>
    const zeldaRom = makeSyntheticGbRom({ title: "ZELDA", cartType: 0x1b, ramSizeCode: 0x03, cgbFlag: 0x80 });
    const zeldaSha = sha256Hex(zeldaRom);
    const cfgPath = join(temp, "staged-config.json");
    const outDir = join(temp, "staged-out");
    await writeFile(cfgPath, JSON.stringify(makeBaseConfig({
      "links-awakening-dx": {
        filename: "links-awakening-dx.gbc",
        signature: validSignature,
        sha256: zeldaSha,
        compression: "brotli",
        size: zeldaRom.byteLength,
        title: "Link's Awakening DX",
        mode: "solo",
        saveMode: "auto",
      },
    })));
    execFileSync(process.execPath, [join(mirror, "pages-src", "stage-public.mjs"), cfgPath, outDir], { stdio: "pipe" });

    const stagedSha12 = async (rel) => createHash("sha256").update(await readFile(join(outDir, rel))).digest("hex").slice(0, 12);
    const stagedPlayer = await readFile(join(outDir, "poiqemon/player.js"), "utf8");
    const stagedCart = await readFile(join(outDir, "poiqemon/cart.js"), "utf8");
    const stagedApp = await readFile(join(outDir, "poiqemon/app.js"), "utf8");
    const stagedCartridge = await readFile(join(outDir, "cartridge.js"), "utf8");
    const stagedChain = await readFile(join(outDir, "chain.js"), "utf8");

    const cartridgeHash = await stagedSha12("cartridge.js");
    const sramHash = await stagedSha12("sram-store.js");
    const chainHash = await stagedSha12("chain.js");
    const libraryHash = await stagedSha12("poiqemon/library.js");
    const chainSaveHash = await stagedSha12("poiqemon/chain-save.js");
    const brotliHash = await stagedSha12("brotli/brotli_wasm.js");
    const configHash = await stagedSha12("config.json");

    assert.ok(stagedPlayer.includes(`arcadeModuleLoader.import("../cartridge.js?v=${cartridgeHash}")`));
    assert.ok(stagedPlayer.includes(`arcadeModuleLoader.import("../sram-store.js?v=${sramHash}")`));
    assert.ok(stagedPlayer.includes(`arcadeModuleLoader.import("../chain.js?v=${chainHash}")`));
    assert.ok(stagedPlayer.includes(`arcadeModuleLoader.import("./library.js?v=${libraryHash}")`));
    assert.ok(stagedCart.includes(`loader.import("./library.js?v=${libraryHash}")`));
    assert.ok(stagedApp.includes(`loader.import("./chain-save.js?v=${chainSaveHash}")`));
    assert.ok(stagedCartridge.includes(`new URL("./brotli/brotli_wasm.js?v=${brotliHash}",import.meta.url)`));
    assert.ok(stagedChain.includes(`fetch(new URL("./config.json?v=${configHash}",import.meta.url),{cache:"no-cache"})`));

    // 3. Execute the actual STAGED poiqemon/player.js in VM: drop cartridge.js?v=<hash> once,
    //    verify retry URL preserves ?v=<cartridgeHash>&retry=... and library.js is never called!
    const seenUrls = [];
    const poisoned = new Set();
    let droppedCartridge = false;
    let libraryCalls = 0;

    const { window: win } = createPlayerHarness({
      source: stagedPlayer,
      scriptUrl: `https://nubbies.sol.site/arcade/poiqemon/player.js?v=${await stagedSha12("poiqemon/player.js")}`,
      arcadeConfig: JSON.parse(await readFile(join(outDir, "config.json"), "utf8")),
      importHandler(specifier) {
        seenUrls.push(specifier);
        if (poisoned.has(specifier)) {
          throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
        }
        const parsed = new URL(specifier);
        if (parsed.pathname.endsWith("/poiqemon/library.js")) {
          libraryCalls++;
          throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
        }
        if (parsed.pathname.endsWith("/cartridge.js")) {
          assert.equal(parsed.searchParams.get("v"), cartridgeHash);
          if (!droppedCartridge) {
            droppedCartridge = true;
            poisoned.add(specifier);
            throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
          }
          return cartridgeModule;
        }
        if (parsed.pathname.endsWith("/sram-store.js")) {
          assert.equal(parsed.searchParams.get("v"), sramHash);
          return sramStoreModule;
        }
        if (parsed.pathname.endsWith("/poiqemon/chain-save.js")) {
          assert.equal(parsed.searchParams.get("v"), chainSaveHash);
          if (!parsed.searchParams.has("retry")) {
            poisoned.add(specifier);
            throw new TypeError("Failed to fetch dynamically imported module: " + specifier);
          }
          return { openSaveWallet: async () => ({}) };
        }
        throw new Error("Unexpected staged import: " + specifier);
      },
    });

    await win.GB.insertCart("links-awakening-dx", makeRomFile(zeldaRom, "links-awakening-dx.gbc"));
    assert.equal(libraryCalls, 0);
    assert.equal(win.GB.currentCart(), "links-awakening-dx");
    const cartUrls = seenUrls.filter((u) => u.includes("/cartridge.js"));
    assert.equal(cartUrls.length, 2);
    assert.equal(cartUrls[0], `https://nubbies.sol.site/arcade/cartridge.js?v=${cartridgeHash}`);
    assert.match(cartUrls[1], new RegExp(`^https://nubbies\\.sol\\.site/arcade/cartridge\\.js\\?v=${cartridgeHash}&retry=\\d+$`));

    // Verify app.js Save Center lazy import via window._arcadeModuleLoader recovers with ?v=<chainSaveHash>&retry=N
    const saveApi = await win._arcadeModuleLoader.import(`./chain-save.js?v=${chainSaveHash}`);
    assert.equal(typeof saveApi.openSaveWallet, "function");
    const saveUrls = seenUrls.filter((u) => u.includes("/poiqemon/chain-save.js"));
    assert.equal(saveUrls.length, 2);
    assert.equal(saveUrls[0], `https://nubbies.sol.site/arcade/poiqemon/chain-save.js?v=${chainSaveHash}`);
    assert.match(saveUrls[1], new RegExp(`^https://nubbies\\.sol\\.site/arcade/poiqemon/chain-save\\.js\\?v=${chainSaveHash}&retry=\\d+$`));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
