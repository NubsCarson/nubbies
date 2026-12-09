/*
 * Copyright (C) 2020 Ben Smith
 *
 * This software may be modified and distributed under the terms
 * of the MIT license.  See the LICENSE file for details.
 *
 *
 * Some code from GB-Studio, see LICENSE.gbstudio
 */
"use strict";

// User configurable.
const ENABLE_FAST_FORWARD = true;
const ENABLE_REWIND = true;
const ENABLE_PAUSE = false;
const ENABLE_SWITCH_PALETTES = true;
const CGB_COLOR_CURVE = 2;    // 0: none, 1: Sameboy "Emulate Hardware" 2: Gambatte/Gameboy Online

// List of DMG palettes to switch between. By default it includes all 84
// built-in palettes. If you want to restrict this, change it to an array of
// the palettes you want to use and change DEFAULT_PALETTE_IDX to the index of the
// default palette in that list.
//
// Example: (only allow one palette with index 16):
//   const DEFAULT_PALETTE_IDX = 0;
//   const PALETTES = [16];
//
// Example: (allow three palettes, 16, 32, 64, with default 32):
//   const DEFAULT_PALETTE_IDX = 1;
//   const PALETTES = [16, 32, 64];
//
const DEFAULT_PALETTE_IDX = 79;
const PALETTES = [
  0,  1,  2,  3,  4,  5,  6,  7,  8,  9,  10, 11, 12, 13, 14, 15, 16,
  17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33,
  34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
  51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67,
  68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83,
];

// It's probably OK to leave these alone. But you can tweak them to get better
// rewind performance.
const REWIND_FRAMES_PER_BASE_STATE = 45;  // How many delta frames until keyframe
const REWIND_BUFFER_CAPACITY = 4 * 1024 * 1024;  // Total rewind capacity
const REWIND_FACTOR = 1.5;    // How fast is rewind compared to normal speed
const REWIND_UPDATE_MS = 16;  // Rewind setInterval rate

// Probably OK to leave these alone too.
const AUDIO_FRAMES = 4096;      // Number of audio frames pushed per buffer
const AUDIO_LATENCY_SEC = 0.1;
const MAX_UPDATE_SEC = 5 / 60;  // Max. time to run emulator per step (== 5 frames)

// Constants
const RESULT_OK = 0;
const RESULT_ERROR = 1;
const SCREEN_WIDTH = 160;
const SCREEN_HEIGHT = 144;
const CPU_TICKS_PER_SECOND = 4194304;
const EVENT_NEW_FRAME = 1;
const EVENT_AUDIO_BUFFER_FULL = 2;
const EVENT_UNTIL_TICKS = 4;

const $ = document.querySelector.bind(document);
let emulator = null;

// Touch controller disabled — device has no #controller HTML.
const controllerEl = null;
const dpadEl = null;
const selectEl = null;
const startEl = null;
const bEl = null;
const aEl = null;

const binjgbPromise = Binjgb();

// Extract stuff from the vue.js implementation in demo.js.
class VM {
  constructor() {
    this.ticks = 0;
    this.extRamUpdated = false;
    this.paused_ = false;
    this.volume = 0.5;
    this.palIdx = DEFAULT_PALETTE_IDX;
    this.rewind = {
      minTicks: 0,
      maxTicks: 0,
    };
    setInterval(() => {
      if (this.extRamUpdated) {
        this.updateExtRam();
        this.extRamUpdated = false;
      }
    }, 1000);
  }

  get paused() { return this.paused_; }
  set paused(newPaused) {
    let oldPaused = this.paused_;
    this.paused_ = newPaused;
    if (!emulator) return;
    if (newPaused == oldPaused) return;
    if (newPaused) {
      emulator.pause();
      this.ticks = emulator.ticks;
      this.rewind.minTicks = emulator.rewind.oldestTicks;
      this.rewind.maxTicks = emulator.rewind.newestTicks;
    } else {
      emulator.resume();
    }
  }

  togglePause() {
    this.paused = !this.paused;
  }

  // Mark cartridge SRAM dirty for Save Center and mirror portable battery SRAM locally.
  updateExtRam() {
    window._gbExtRamDirty = true;
    persistActiveSram();
  }
};

const vm = new VM();

let _romBuffer = null;
let _binjgbModule = null;
let _currentCartId = null;
let _currentCartMeta = null;
let _sramStore = null;

function persistActiveSram({ force = false } = {}) {
  if (!_sramStore || !emulator || !_currentCartId || !_currentCartMeta?.hasBatterySram) {
    return false;
  }
  const sha256 = _currentCartMeta.sha256;
  if (!sha256) return false;
  const ram = emulator.getExtRam();
  if (!ram || !ram.length) return false;
  if (!force && !_sramStore.hasMeaningfulSram(ram)) return false;
  return _sramStore.saveMirroredLocalSram(_currentCartId, sha256, ram, window.arcadeConfig?.cartridges);
}

window.addEventListener("pagehide", () => {
  persistActiveSram();
});

(async function ready() {
  _binjgbModule = await binjgbPromise;
  window._gbReady = true;
})();

let bootVersion = 0;

async function startCartridge(romBuffer, extRam) {
  const version = ++bootVersion;
  // binjgb keeps video and audio state in the module between boots.
  const module = version === 1 ? await binjgbPromise : await Binjgb();
  if (version !== bootVersion) return false;
  if (emulator) {
    Emulator.stop();
    const canvas = document.getElementById("lcd");
    canvas.replaceWith(canvas.cloneNode(false));
  }
  _binjgbModule = module;
  Emulator.start(module, romBuffer, extRam);
  emulator.setBuiltinPalette(vm.palIdx);
  return true;
}

// A fresh core at a fixed sample rate yields the same ROM-specific reference
// on each device. Save only the difference from this state, including a hash
// of the reference so incompatible emulator builds fail before restoration.
const referenceStates = new Map();
async function makeSaveReference(cartId, romBuffer) {
  if (!romBuffer || !cartId) throw Error("Insert a solo cartridge first.");
  const rom = new Uint8Array(romBuffer);
  const size = (rom.length + 0x7fff) & ~0x7fff;
  const mod = await Binjgb();
  if (_currentCartId !== cartId || _romBuffer !== romBuffer) {
    throw Error("Cartridge changed before save reference was ready.");
  }
  const ptr = mod._malloc(size);
  let core = 0, file = 0;
  try {
    const wasmRom = makeWasmBuffer(mod, ptr, size);
    wasmRom.fill(0);
    wasmRom.set(rom);
    core = mod._emulator_new_simple(ptr, size, 44100, AUDIO_FRAMES, CGB_COLOR_CURVE);
    if (!core) throw Error("Could not initialize the save reference.");
    file = mod._state_file_data_new(core);
    mod._emulator_write_state(core, file);
    return new Uint8Array(makeWasmBuffer(mod, mod._get_file_data_ptr(file), mod._get_file_data_size(file)));
  } finally {
    if (file) mod._file_data_delete(file);
    if (core) mod._emulator_delete(core);
    mod._free(ptr);
  }
}
const GUEST_CART_IDS = new Set(["pokemon-red", "lsdj"]);
const TRANSIENT_IMPORT_ERROR = /failed to fetch|dynamically imported module|importing a module script failed|load failed|networkerror|network error/i;
const PLAYER_SCRIPT_URL = (typeof document !== "undefined" && (
  document.currentScript?.src ||
  document.querySelector?.('script[src*="poiqemon/player.js"]')?.src
)) || (typeof location !== "undefined" ? new URL("poiqemon/", location.href).href : null);
const _loadedModules = new Map();
const _inFlightModules = new Map();
let _importRetrySeq = 0;

function isRetryableImportError(error) {
  if (!error || error instanceof SyntaxError) return false;
  const message = typeof error === "string" ? error : (error.message || "");
  return TRANSIENT_IMPORT_ERROR.test(message);
}

function appendImportRetry(urlString, retryId) {
  try {
    const url = new URL(urlString);
    url.searchParams.set("retry", String(retryId));
    return url.href;
  } catch {
    return urlString + (urlString.includes("?") ? "&" : "?") + "retry=" + retryId;
  }
}

async function importModuleWithRetry(specifier, {
  baseUrl = PLAYER_SCRIPT_URL,
  retries = 3,
  baseDelayMs = 150,
  importer = (url) => import(url),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  cache = _loadedModules,
} = {}) {
  const primaryUrl = baseUrl ? new URL(specifier, baseUrl).href : specifier;
  if (cache && cache.has(primaryUrl)) return cache.get(primaryUrl);
  const useInFlight = cache === _loadedModules;
  if (useInFlight && _inFlightModules.has(primaryUrl)) return _inFlightModules.get(primaryUrl);
  const task = (async () => {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      let targetUrl = primaryUrl;
      if (attempt > 0) {
        await sleep(baseDelayMs * (1 << (attempt - 1)));
        targetUrl = appendImportRetry(primaryUrl, ++_importRetrySeq);
      }
      try {
        const mod = await importer(targetUrl);
        if (cache) cache.set(primaryUrl, mod);
        return mod;
      } catch (error) {
        lastError = error;
        if (attempt === retries || !isRetryableImportError(error)) {
          throw error;
        }
      }
    }
    throw lastError;
  })();
  if (useInFlight) {
    _inFlightModules.set(primaryUrl, task);
    task.finally(() => {
      if (_inFlightModules.get(primaryUrl) === task) _inFlightModules.delete(primaryUrl);
    }).catch(() => {});
  }
  return task;
}

const arcadeModuleLoader = {
  import(specifier, options) {
    return importModuleWithRetry(specifier, options);
  },
};
window._arcadeModuleLoader = arcadeModuleLoader;

// Public emulator control surface.
window.GB = {
  async saveReference() {
    const cartId = _currentCartId;
    const romBuffer = _romBuffer;
    if (!cartId || !romBuffer) throw Error("Insert a solo cartridge first.");
    let pending = referenceStates.get(cartId);
    if (!pending) {
      pending = makeSaveReference(cartId, romBuffer);
      referenceStates.set(cartId, pending);
    }
    try { return await pending; }
    catch (error) {
      if (referenceStates.get(cartId) === pending) referenceStates.delete(cartId);
      throw error;
    }
  },
  // Emulator module is ready (WASM loaded)?
  ready() { return !!_binjgbModule; },
  // Current cart id, or null if none inserted.
  currentCart() { return _currentCartId; },
  // Current cart metadata and resolved Save Center slot, or null if none inserted.
  cartMeta() { return _currentCartMeta; },
  // Current cart 64-hex SHA-256 hash, or null if none inserted.
  cartSha256() { return _currentCartMeta?.sha256 ?? null; },
  // Persist active battery-backed SRAM to portable browser storage for solo/2P continuity.
  persistActiveSram() { return persistActiveSram(); },
  // Reload portable browser battery SRAM into the active solo cartridge if present.
  async loadLocalSram() {
    if (!_sramStore || !_romBuffer || !_currentCartId || !_currentCartMeta?.hasBatterySram) {
      return false;
    }
    const sha256 = _currentCartMeta.sha256;
    if (!sha256) return false;
    const saved = _sramStore.loadMirroredLocalSram(_currentCartId, sha256, window.arcadeConfig?.cartridges);
    if (!saved || !_sramStore.hasMeaningfulSram(saved)) return false;
    return startCartridge(_romBuffer, saved);
  },
  // Insert a cartridge: load ROM + any saved portable battery SRAM.
  // We tear down any previous instance and rebuild the WASM module to
  // guarantee a clean slate (binjgb's internal state doesn't fully reset
  // between two Emulator instances in the same module).
  async insertCart(cartId, localFile) {
    const [{formatCartridgeTitle, parseGbHeader, resolveSaveSlot}, sramStore] = await Promise.all([
      arcadeModuleLoader.import("../cartridge.js"),
      arcadeModuleLoader.import("../sram-store.js"),
    ]);
    _sramStore = sramStore;
    let configured = null;
    let guestCart = null;
    if (cartId !== "marioland-rev1") {
      let cartridges = window.arcadeConfig?.cartridges ?? null;
      if (!cartridges && !GUEST_CART_IDS.has(cartId)) {
        cartridges = (await arcadeModuleLoader.import("../chain.js")).config?.cartridges ?? null;
      }
      const entry = cartridges && Object.hasOwn(cartridges, cartId) ? cartridges[cartId] : null;
      if (entry) {
        if (["marioland", "pacman", "deluxe"].includes(cartId) || entry.mode === "link") {
          throw Error("Unknown cartridge.");
        }
        configured = entry;
      } else if (GUEST_CART_IDS.has(cartId)) {
        const {guestCarts} = await arcadeModuleLoader.import("./library.js");
        guestCart = guestCarts && Object.hasOwn(guestCarts, cartId) ? guestCarts[cartId] : null;
        if (!guestCart) throw Error("Unknown cartridge.");
      } else {
        throw Error("Unknown cartridge.");
      }
    }
    let romBuffer;
    if (localFile) {
      if (localFile.size < 32768 || localFile.size > 8 * 1024 * 1024) {
        throw Error("Cartridge must be a Game Boy or Game Boy Color ROM up to 8 MiB.");
      }
      romBuffer = await localFile.arrayBuffer();
    } else {
      if (cartId !== "marioland-rev1") throw Error("Cartridge bytes missing.");
      const response = await fetch("rev1.gb");
      if (!response.ok) throw new Error("The local cartridge could not be loaded");
      romBuffer = await response.arrayBuffer();
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", romBuffer));
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    const expected = cartId === "marioland-rev1"
      ? "49fbd2f61f953d5ef28cab73e357e524c3009ad19fcf30f6a9ee0ae273be41dc"
      : guestCart?.hash ?? configured?.sha256;
    if (expected && hash !== expected) {
      throw new Error("This file is a different cartridge revision");
    }
    const header = parseGbHeader(new Uint8Array(romBuffer));
    if (configured && !header.checksumValid) {
      throw Error("This is not a valid Game Boy cartridge.");
    }
    persistActiveSram();
    let initialExtRam = null;
    if (header.hasBatterySram) {
      const saved = sramStore.loadMirroredLocalSram(cartId, hash, window.arcadeConfig?.cartridges);
      if (saved && sramStore.hasMeaningfulSram(saved)) {
        initialExtRam = saved;
      }
    }
    referenceStates.clear();
    if (!await startCartridge(romBuffer, initialExtRam)) throw new Error("Cartridge changed before it could start.");
    const extRamBytes = emulator?.getExtRam()?.length ?? 0;
    const saveMode = configured?.saveMode ?? "auto";
    const slot = resolveSaveSlot(cartId, {
      sha256: hash,
      saveMode,
      hasBattery: header.hasBattery,
      sramBytes: extRamBytes,
    });
    const legacyTitles = {
      "marioland-rev1": "Super Mario Land · Rev 1",
      "pokemon-red": "Pokémon Red",
      lsdj: "LSDj",
    };
    const title = legacyTitles[cartId] || formatCartridgeTitle(cartId, configured, header.title);
    _romBuffer = romBuffer;
    _currentCartId = cartId;
    _currentCartMeta = {
      id: cartId,
      title,
      headerTitle: header.title,
      sha256: hash,
      cartType: header.cartType,
      hasBattery: header.hasBattery,
      hasBatterySram: header.hasBatterySram,
      sramBytes: extRamBytes,
      saveMode,
      slot,
      configured: Boolean(configured),
    };
  },
  // Eject current cart (persists active battery SRAM, stops emulator, clears state).
  ejectCart() {
    persistActiveSram();
    bootVersion++;
    referenceStates.clear();
    Emulator.stop();
    _romBuffer = null;
    _currentCartId = null;
    _currentCartMeta = null;
  },
  // SRAM I/O (used by save-chain.js).
  getExtRam() {
    return emulator ? emulator.getExtRam() : null;
  },
  // Re-insert current cart with the given SRAM pre-injected. We do a
  // FULL module rebuild (new Binjgb() + new canvas) because binjgb's
  // internal static state (audio/video/rewind buffers, CPU regs) isn't
  // guaranteed to fully reset across two Emulator instances in the same
  // WASM module.
  async loadSave(bytes) {
    if (!_romBuffer) return false;
    const extRam = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const loaded = await startCartridge(_romBuffer, extRam);
    if (loaded && _sramStore && _currentCartId && _currentCartMeta?.hasBatterySram && _currentCartMeta.sha256) {
      if (_sramStore.hasMeaningfulSram(extRam)) {
        _sramStore.saveMirroredLocalSram(_currentCartId, _currentCartMeta.sha256, extRam, window.arcadeConfig?.cartridges);
      }
    }
    return loaded;
  },
  // Restart the currently inserted cartridge from power-on.
  async reset() {
    if (!_romBuffer) return;
    let keepExtRam = null;
    if (_currentCartMeta?.hasBatterySram && emulator) {
      persistActiveSram();
      const ram = emulator.getExtRam();
      if (ram?.length && _sramStore?.hasMeaningfulSram(ram)) {
        keepExtRam = ram;
      }
    }
    await startCartridge(_romBuffer, keepExtRam);
  },
};

// For debugging: direct access to the running Emulator instance.
window.getEmulator = () => emulator;


// Copied from demo.js
function makeWasmBuffer(module, ptr, size) {
  return new Uint8Array(module.HEAP8.buffer, ptr, size);
}

class Emulator {
  static start(module, romBuffer, extRamBuffer) {
    Emulator.stop();
    emulator = new Emulator(module, romBuffer, extRamBuffer);
    emulator.run();
  }

  static stop() {
    if (emulator) {
      emulator.destroy();
      emulator = null;
    }
  }

  constructor(module, romBuffer, extRamBuffer) {
    this.module = module;
    // Align size up to 32k.
    const size = (romBuffer.byteLength + 0x7fff) & ~0x7fff;
    this.romDataPtr = this.module._malloc(size);
    makeWasmBuffer(this.module, this.romDataPtr, size)
        .fill(0)
        .set(new Uint8Array(romBuffer));
    this.e = this.module._emulator_new_simple(
        this.romDataPtr, size, Audio.ctx.sampleRate, AUDIO_FRAMES,
        CGB_COLOR_CURVE);
    if (this.e == 0) {
      throw new Error('Invalid ROM.');
    }

    this.audio = new Audio(module, this.e);
    this.video = new Video(module, this.e, $('canvas'));
    this.rewind = new Rewind(module, this.e);
    this.rewindIntervalId = 0;

    this.lastRafSec = 0;
    this.leftoverTicks = 0;
    this.fps = 60;
    this.fastForward = false;

    if (extRamBuffer) {
      this.loadExtRam(extRamBuffer);
    } else {
      // Zero-initialize SRAM so games see a clean cart (uninitialized
      // RAM from binjgb's allocator contains garbage, which confuses
      // save-state detection and makes compressed uploads huge).
      this.withNewExtRamFileData((fileDataPtr, buffer) => {
        buffer.fill(0);
        this.module._emulator_read_ext_ram(this.e, fileDataPtr);
      });
    }

    this.bindKeys();
  }

  destroy() {
    this.unbindKeys();
    this.cancelAnimationFrame();
    clearInterval(this.rewindIntervalId);
    this.rewind.destroy();
    this.module._emulator_delete(this.e);
    this.module._free(this.romDataPtr);
  }

  withNewFileData(fileDataPtr, cb) {
    const buffer = makeWasmBuffer(
        this.module, this.module._get_file_data_ptr(fileDataPtr),
        this.module._get_file_data_size(fileDataPtr));
    try {
      return cb(fileDataPtr, buffer);
    } finally {
      this.module._file_data_delete(fileDataPtr);
    }
  }

  withNewExtRamFileData(cb) {
    return this.withNewFileData(this.module._ext_ram_file_data_new(this.e), cb);
  }

  withNewStateFileData(cb) {
    return this.withNewFileData(this.module._state_file_data_new(this.e), cb);
  }

  loadExtRam(extRamBuffer) {
    this.withNewExtRamFileData((fileDataPtr, buffer) => {
      const src = extRamBuffer instanceof Uint8Array
        ? extRamBuffer
        : new Uint8Array(extRamBuffer);
      console.log("[binjgb] loadExtRam: cart expects " + buffer.byteLength +
                  "B, incoming save " + src.byteLength + "B");
      if (buffer.byteLength === src.byteLength) {
        buffer.set(src);
        this.module._emulator_read_ext_ram(this.e, fileDataPtr);
        console.log("[binjgb] SRAM injected OK");
      } else if (src.byteLength > 0 && src.byteLength <= buffer.byteLength) {
        // Partial / smaller save — pad with zeros rather than silently drop.
        buffer.fill(0);
        buffer.set(src, 0);
        this.module._emulator_read_ext_ram(this.e, fileDataPtr);
        console.warn("[binjgb] SRAM size mismatch, padded with zeros");
      } else {
        buffer.fill(0);
        this.module._emulator_read_ext_ram(this.e, fileDataPtr);
        console.warn("[binjgb] SRAM too large or empty — zero-initialized");
      }
    });
  }

  getExtRam() {
    return this.withNewExtRamFileData((fileDataPtr, buffer) => {
      this.module._emulator_write_ext_ram(this.e, fileDataPtr);
      return new Uint8Array(buffer);
    });
  }

  loadState() {
    const saved = localStorage.getItem("poiqemon:" + _currentCartId + ":state");
    if (!saved) return false;
    const limit = this.withNewStateFileData((_, buffer) => buffer.length);
    if (saved.length > limit * 4 + 1) return false;
    let bytes;
    try { bytes = JSON.parse(saved); } catch { return false; }
    if (!Array.isArray(bytes) || bytes.length !== limit ||
        bytes.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
    const restored = this.restoreState(Uint8Array.from(bytes));
    if (restored) persistActiveSram();
    return restored;
  }

  restoreState(bytes) {
    const loaded = this.withNewStateFileData((ptr, buffer) => {
      if (bytes.length !== buffer.length) return false;
      buffer.set(bytes);
      return this.module._emulator_read_state(this.e, ptr) === RESULT_OK;
    });
    if (loaded) {
      this.rewind.destroy();
      this.rewind = new Rewind(this.module, this.e);
      this.leftoverTicks = 0;
      this.video.uploadTexture();
    }
    return loaded;
  }

  snapshot() {
    return this.withNewStateFileData((ptr, buffer) => {
      this.module._emulator_write_state(this.e, ptr);
      return new Uint8Array(buffer);
    });
  }

  saveState() {
    localStorage.setItem("poiqemon:" + _currentCartId + ":state", JSON.stringify(Array.from(this.snapshot())));
    persistActiveSram();
  }

  get isPaused() {
    return this.rafCancelToken === null;
  }

  pause() {
    if (!this.isPaused) {
      this.cancelAnimationFrame();
      this.audio.pause();
      this.beginRewind();
    }
  }

  resume() {
    if (this.isPaused) {
      this.endRewind();
      this.requestAnimationFrame();
      this.audio.resume();
    }
  }

  setBuiltinPalette(palIdx) {
    this.module._emulator_set_builtin_palette(this.e, PALETTES[palIdx]);
  }

  get isRewinding() {
    return ENABLE_REWIND && this.rewind.isRewinding;
  }

  beginRewind() {
    if (!ENABLE_REWIND) { return; }
    this.rewind.beginRewind();
  }

  rewindToTicks(ticks) {
    if (!ENABLE_REWIND) { return; }
    if (this.rewind.rewindToTicks(ticks)) {
      this.runUntil(ticks);
      this.video.renderTexture();
    }
  }

  endRewind() {
    if (!ENABLE_REWIND) { return; }
    this.rewind.endRewind();
    this.lastRafSec = 0;
    this.leftoverTicks = 0;
    this.audio.startSec = 0;
  }

  set autoRewind(enabled) {
    if (!ENABLE_REWIND) { return; }
    if (enabled) {
      this.rewindIntervalId = setInterval(() => {
        const oldest = this.rewind.oldestTicks;
        const start = this.ticks;
        const delta =
            REWIND_FACTOR * REWIND_UPDATE_MS / 1000 * CPU_TICKS_PER_SECOND;
        const rewindTo = Math.max(oldest, start - delta);
        this.rewindToTicks(rewindTo);
        vm.ticks = emulator.ticks;
      }, REWIND_UPDATE_MS);
    } else {
      clearInterval(this.rewindIntervalId);
      this.rewindIntervalId = 0;
    }
  }

  requestAnimationFrame() {
    this.rafCancelToken = requestAnimationFrame(this.rafCallback.bind(this));
  }

  cancelAnimationFrame() {
    cancelAnimationFrame(this.rafCancelToken);
    this.rafCancelToken = null;
  }

  run() {
    this.requestAnimationFrame();
  }

  get ticks() {
    return this.module._emulator_get_ticks_f64(this.e);
  }

  runUntil(ticks) {
    while (true) {
      const event = this.module._emulator_run_until_f64(this.e, ticks);
      if (event & EVENT_NEW_FRAME) {
        this.rewind.pushBuffer();
        this.video.uploadTexture();
      }
      if ((event & EVENT_AUDIO_BUFFER_FULL) && !this.isRewinding) {
        this.audio.pushBuffer();
      }
      if (event & EVENT_UNTIL_TICKS) {
        break;
      }
    }
    if (this.module._emulator_was_ext_ram_updated(this.e)) {
      vm.extRamUpdated = true;
    }
  }

  rafCallback(startMs) {
    this.requestAnimationFrame();
    let deltaSec = 0;
    if (!this.isRewinding) {
      const startSec = startMs / 1000;
      deltaSec = Math.max(startSec - (this.lastRafSec || startSec), 0);

      const startTimeMs = performance.now();
      const deltaTicks =
          Math.min(deltaSec, MAX_UPDATE_SEC) * CPU_TICKS_PER_SECOND;
      let runUntilTicks = this.ticks + deltaTicks - this.leftoverTicks;
      this.runUntil(runUntilTicks);
      const deltaTimeMs = performance.now() - startTimeMs;
      const deltaTimeSec = deltaTimeMs / 1000;

      if (this.fastForward) {
        // Estimate how much faster we can run in fast-forward, keeping the
        // same rAF update rate.
        const speedUp = (deltaTicks / CPU_TICKS_PER_SECOND) / deltaTimeSec;
        const extraFrames = Math.floor(speedUp - deltaTimeSec);
        const extraTicks = extraFrames * deltaTicks;
        runUntilTicks = this.ticks + extraTicks - this.leftoverTicks;
        this.runUntil(runUntilTicks);
      }

      this.leftoverTicks = (this.ticks - runUntilTicks) | 0;
      this.lastRafSec = startSec;
    }
    const lerp = (from, to, alpha) => (alpha * from) + (1 - alpha) * to;
    this.fps = lerp(this.fps, Math.min(1 / deltaSec, 10000), 0.3);
    this.video.renderTexture();
  }

  bindKeys() {
    this.keyFuncs = {
      'Backspace': this.keyRewind.bind(this),
      'Space': this.keyPause.bind(this),
      'BracketLeft': this.keyPrevPalette.bind(this),
      'BracketRight': this.keyNextPalette.bind(this),
    };
    this.boundKeyDown = this.keyDown.bind(this);
    this.boundKeyUp = this.keyUp.bind(this);

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
  }

  unbindKeys() {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
  }

  keyDown(event) {
    if (document.getElementById("save-center").open) return;
    if ((event.code === "Enter" || event.code === "Space") && event.target.closest?.("button, a, [role=button]")) return;
    if (event.code in this.keyFuncs) {
      this.keyFuncs[event.code](true);
      event.preventDefault();
    }
  }

  keyUp(event) {
    if (event.code in this.keyFuncs) {
      this.keyFuncs[event.code](false);
      event.preventDefault();
    }
  }

  keyRewind(isKeyDown) {
    if (!ENABLE_REWIND) { return; }
    if (this.isRewinding !== isKeyDown) {
      if (isKeyDown) {
        vm.paused = true;
        this.autoRewind = true;
      } else {
        this.autoRewind = false;
        vm.paused = false;
      }
    }
  }

  keyPause(isKeyDown) {
    if (!ENABLE_PAUSE) { return; }
    if (isKeyDown) vm.togglePause();
  }

  keyPrevPalette(isKeyDown) {
    if (!ENABLE_SWITCH_PALETTES) { return; }
    if (isKeyDown) {
      vm.palIdx = (vm.palIdx + PALETTES.length - 1) % PALETTES.length;
      emulator.setBuiltinPalette(vm.palIdx);
    }
  }

  keyNextPalette(isKeyDown) {
    if (!ENABLE_SWITCH_PALETTES) { return; }
    if (isKeyDown) {
      vm.palIdx = (vm.palIdx + 1) % PALETTES.length;
      emulator.setBuiltinPalette(vm.palIdx);
    }
  }

  setFastForward(isKeyDown) {
    if (!ENABLE_FAST_FORWARD) { return; }
    this.fastForward = isKeyDown;
  }

  setJoypDown(set) { this.module._set_joyp_down(this.e, set); }
  setJoypUp(set) { this.module._set_joyp_up(this.e, set); }
  setJoypLeft(set) { this.module._set_joyp_left(this.e, set); }
  setJoypRight(set) { this.module._set_joyp_right(this.e, set); }
  setJoypSelect(set) { this.module._set_joyp_select(this.e, set); }
  setJoypStart(set) { this.module._set_joyp_start(this.e, set); }
  setJoypB(set) { this.module._set_joyp_B(this.e, set); }
  setJoypA(set) { this.module._set_joyp_A(this.e, set); }
}

class Audio {
  constructor(module, e) {
    this.started = false;
    this.module = module;
    this.buffer = makeWasmBuffer(
        this.module, this.module._get_audio_buffer_ptr(e),
        this.module._get_audio_buffer_capacity(e));
    this.startSec = 0;
    this.resume();

    this.boundStartPlayback = this.startPlayback.bind(this);
    window.addEventListener('keydown', this.boundStartPlayback, true);
    window.addEventListener('click', this.boundStartPlayback, true);
    window.addEventListener('touchend', this.boundStartPlayback, true);
  }

  startPlayback() {
    window.removeEventListener('touchend', this.boundStartPlayback, true);
    window.removeEventListener('keydown', this.boundStartPlayback, true);
    window.removeEventListener('click', this.boundStartPlayback, true);
    this.started = true;
    this.resume();
  }

  get sampleRate() { return Audio.ctx.sampleRate; }

  pushBuffer() {
    if (!this.started) { return; }
    const nowSec = Audio.ctx.currentTime;
    const nowPlusLatency = nowSec + AUDIO_LATENCY_SEC;
    const volume = vm.volume;
    this.startSec = (this.startSec || nowPlusLatency);
    if (this.startSec >= nowSec) {
      const buffer = Audio.ctx.createBuffer(2, AUDIO_FRAMES, this.sampleRate);
      const channel0 = buffer.getChannelData(0);
      const channel1 = buffer.getChannelData(1);
      for (let i = 0; i < AUDIO_FRAMES; i++) {
        channel0[i] = this.buffer[2 * i] * volume / 255;
        channel1[i] = this.buffer[2 * i + 1] * volume / 255;
      }
      const bufferSource = Audio.ctx.createBufferSource();
      bufferSource.buffer = buffer;
      bufferSource.connect(Audio.ctx.destination);
      bufferSource.start(this.startSec);
      const bufferSec = AUDIO_FRAMES / this.sampleRate;
      this.startSec += bufferSec;
    } else {
      console.log(
          'Resetting audio (' + this.startSec.toFixed(2) + ' < ' +
          nowSec.toFixed(2) + ')');
      this.startSec = nowPlusLatency;
    }
  }

  pause() {
    if (!this.started) { return; }
    Audio.ctx.suspend();
  }

  resume() {
    if (!this.started) { return; }
    Audio.ctx.resume();
  }
}

Audio.ctx = new AudioContext;

class Video {
  constructor(module, e, el) {
    this.module = module;
    // We force Canvas2D for ALL builds. Reason: the on-chain save flow
    // rebuilds the Emulator (and thus the Video / WebGL context) each
    // time we inject new cart SRAM; a canvas's context is sticky — once
    // WebGL, always WebGL — so the second renderer inherits stale GL
    // state and draws a blank frame. Canvas2D has no such sticky state,
    // so re-init is clean. Slight perf cost, not noticeable on desktop.
    this.renderer = new Canvas2DRenderer(el);
    this.buffer = makeWasmBuffer(
        this.module, this.module._get_frame_buffer_ptr(e),
        this.module._get_frame_buffer_size(e));
  }

  uploadTexture() {
    this.renderer.uploadTexture(this.buffer);
  }

  renderTexture() {
    this.renderer.renderTexture();
  }
}

class Canvas2DRenderer {
  constructor(el) {
    this.ctx = el.getContext('2d');
    this.imageData = this.ctx.createImageData(el.width, el.height);
  }

  renderTexture() {
    this.ctx.putImageData(this.imageData, 0, 0);
  }

  uploadTexture(buffer) {
    this.imageData.data.set(buffer);
  }
}

class WebGLRenderer {
  constructor(el) {
    const gl = this.gl = el.getContext('webgl', {preserveDrawingBuffer: true});
    if (gl === null) {
      throw new Error('unable to create webgl context');
    }

    const w = SCREEN_WIDTH / 256;
    const h = SCREEN_HEIGHT / 256;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1,  0, h,
      +1, -1,  w, h,
      -1, +1,  0, 0,
      +1, +1,  w, 0,
    ]), gl.STATIC_DRAW);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
        gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);

    function compileShader(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`compileShader failed: ${gl.getShaderInfoLog(shader)}`);
      }
      return shader;
    }

    const vertexShader = compileShader(gl.VERTEX_SHADER,
       `attribute vec2 aPos;
        attribute vec2 aTexCoord;
        varying highp vec2 vTexCoord;
        void main(void) {
          gl_Position = vec4(aPos, 0.0, 1.0);
          vTexCoord = aTexCoord;
        }`);
    const fragmentShader = compileShader(gl.FRAGMENT_SHADER,
       `varying highp vec2 vTexCoord;
        uniform sampler2D uSampler;
        void main(void) {
          gl_FragColor = texture2D(uSampler, vTexCoord);
        }`);

    const program = gl.createProgram();
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`program link failed: ${gl.getProgramInfoLog(program)}`);
    }
    gl.useProgram(program);

    const aPos = gl.getAttribLocation(program, 'aPos');
    const aTexCoord = gl.getAttribLocation(program, 'aTexCoord');
    const uSampler = gl.getUniformLocation(program, 'uSampler');

    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aTexCoord);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, gl.FALSE, 16, 0);
    gl.vertexAttribPointer(aTexCoord, 2, gl.FLOAT, gl.FALSE, 16, 8);
    gl.uniform1i(uSampler, 0);
  }

  renderTexture() {
    this.gl.clearColor(0.5, 0.5, 0.5, 1.0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
  }

  uploadTexture(buffer) {
    this.gl.texSubImage2D(
        this.gl.TEXTURE_2D, 0, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT, this.gl.RGBA,
        this.gl.UNSIGNED_BYTE, buffer);
  }
}

class Rewind {
  constructor(module, e) {
    this.module = module;
    this.e = e;
    this.joypadBufferPtr = this.module._joypad_new();
    this.statePtr = 0;
    this.bufferPtr = this.module._rewind_new_simple(
        e, REWIND_FRAMES_PER_BASE_STATE, REWIND_BUFFER_CAPACITY);
    this.module._emulator_set_default_joypad_callback(e, this.joypadBufferPtr);
  }

  destroy() {
    this.module._rewind_delete(this.bufferPtr);
    this.module._joypad_delete(this.joypadBufferPtr);
  }

  get oldestTicks() {
    return this.module._rewind_get_oldest_ticks_f64(this.bufferPtr);
  }

  get newestTicks() {
    return this.module._rewind_get_newest_ticks_f64(this.bufferPtr);
  }

  pushBuffer() {
    if (!this.isRewinding) {
      this.module._rewind_append(this.bufferPtr, this.e);
    }
  }

  get isRewinding() {
    return this.statePtr !== 0;
  }

  beginRewind() {
    if (this.isRewinding) return;
    this.statePtr =
        this.module._rewind_begin(this.e, this.bufferPtr, this.joypadBufferPtr);
  }

  rewindToTicks(ticks) {
    if (!this.isRewinding) return;
    return this.module._rewind_to_ticks_wrapper(this.statePtr, ticks) ===
        RESULT_OK;
  }

  endRewind() {
    if (!this.isRewinding) return;
    this.module._emulator_set_default_joypad_callback(
        this.e, this.joypadBufferPtr);
    this.module._rewind_end(this.statePtr);
    this.statePtr = 0;
  }
}
