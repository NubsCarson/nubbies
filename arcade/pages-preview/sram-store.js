export const MAX_SRAM_BYTES = 131072;
export const MAX_SRAM_B64_CHARS = 4 * Math.ceil(MAX_SRAM_BYTES / 3);
export const SRAM_STORAGE_PREFIX = "nubbies:sram:v1:";
export const SRAM_CHUNK_CHARS = 12288;
export const MAX_SRAM_CHUNKS = 32;
export const MAX_CHANNEL_MESSAGE_CHARS = 16384;

const CART_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const CANONICAL_BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/;
const BASE64_CHUNK_CHARS_PATTERN = /^[A-Za-z0-9+/=]+$/;
const DEFAULT_EXCLUDED_SIBLINGS = Object.freeze(["marioland", "pacman", "deluxe"]);

function defaultStorage() {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function asUint8Array(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  return null;
}

export function sramStorageKey(cartId, romSha256) {
  if (typeof cartId !== "string" || !CART_ID_PATTERN.test(cartId)) {
    throw Error("Invalid cartridge identifier for battery SRAM.");
  }
  if (typeof romSha256 !== "string" || !SHA256_HEX_PATTERN.test(romSha256)) {
    throw Error("Invalid cartridge SHA-256 hash for battery SRAM.");
  }
  return SRAM_STORAGE_PREFIX + cartId + ":" + romSha256.slice(0, 12);
}

export function hasMeaningfulSram(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_SRAM_BYTES) {
    return false;
  }
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0) return true;
  }
  return false;
}

export function encodeSramBase64(bytes) {
  const view = asUint8Array(bytes);
  if (!view || view.length === 0 || view.length > MAX_SRAM_BYTES) {
    throw Error("Battery SRAM payload must be 1 to 131072 bytes.");
  }
  let binary = "";
  for (let i = 0; i < view.length; i += 8192) {
    binary += String.fromCharCode(...view.subarray(i, i + 8192));
  }
  return btoa(binary);
}

export function decodeSramBase64(b64) {
  if (
    typeof b64 !== "string" ||
    b64.length === 0 ||
    b64.length > MAX_SRAM_B64_CHARS ||
    b64.length % 4 !== 0 ||
    !CANONICAL_BASE64_PATTERN.test(b64)
  ) {
    throw Error("Invalid battery SRAM base64 payload.");
  }
  let binary;
  try {
    binary = atob(b64);
  } catch {
    throw Error("Invalid battery SRAM base64 payload.");
  }
  if (binary.length === 0 || binary.length > MAX_SRAM_BYTES) {
    throw Error("Battery SRAM payload exceeds supported size limits.");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sramFingerprint(bytes) {
  const view = asUint8Array(bytes);
  if (!view || view.length === 0 || view.length > MAX_SRAM_BYTES) {
    throw Error("Battery SRAM payload must be 1 to 131072 bytes.");
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", view));
  let hex = "";
  for (let i = 0; i < digest.length; i++) {
    hex += digest[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function loadLocalSram(cartId, romSha256, storage = defaultStorage()) {
  const key = sramStorageKey(cartId, romSha256);
  if (!storage || typeof storage.getItem !== "function") return null;
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return decodeSramBase64(raw);
  } catch {
    return null;
  }
}

export function saveLocalSram(cartId, romSha256, bytes, storage = defaultStorage()) {
  const key = sramStorageKey(cartId, romSha256);
  if (!storage || typeof storage.setItem !== "function") return false;
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_SRAM_BYTES) {
    return false;
  }
  let encoded;
  try {
    encoded = encodeSramBase64(bytes);
    storage.setItem(key, encoded);
    return true;
  } catch {
    return false;
  }
}

export function clearLocalSram(cartId, romSha256, storage = defaultStorage()) {
  const key = sramStorageKey(cartId, romSha256);
  if (!storage || typeof storage.removeItem !== "function") return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage access errors when clearing.
  }
}

export function findMatchingCartIds(cartId, romSha256, cartridges, excludedIds = DEFAULT_EXCLUDED_SIBLINGS) {
  sramStorageKey(cartId, romSha256);
  const ids = [cartId];
  if (!cartridges || typeof cartridges !== "object") return ids;
  const excluded = new Set(excludedIds);
  for (const [id, entry] of Object.entries(cartridges)) {
    if (id === cartId || excluded.has(id) || !CART_ID_PATTERN.test(id)) continue;
    if (entry && typeof entry === "object" && entry.sha256 === romSha256) {
      ids.push(id);
    }
  }
  return ids;
}

export function loadMirroredLocalSram(cartId, romSha256, cartridges = null, storage = defaultStorage()) {
  const ids = findMatchingCartIds(cartId, romSha256, cartridges);
  for (const id of ids) {
    const bytes = loadLocalSram(id, romSha256, storage);
    if (bytes) return bytes;
  }
  return null;
}

export function saveMirroredLocalSram(cartId, romSha256, bytes, cartridges = null, storage = defaultStorage()) {
  const ids = findMatchingCartIds(cartId, romSha256, cartridges);
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_SRAM_BYTES) {
    return false;
  }
  let wrotePrimary = false;
  for (let i = 0; i < ids.length; i++) {
    const ok = saveLocalSram(ids[i], romSha256, bytes, storage);
    if (i === 0) wrotePrimary = ok;
  }
  return wrotePrimary;
}

export function sendSramPayload(send, kind, bytes, transferId = 1, chunkChars = SRAM_CHUNK_CHARS) {
  if (typeof send !== "function") throw Error("Missing DataChannel send callback.");
  if (kind !== "guestSram" && kind !== "peerSram") {
    throw Error("Unsupported SRAM message kind.");
  }
  if (!Number.isSafeInteger(transferId) || transferId < 1) {
    throw Error("Invalid SRAM transfer ID.");
  }
  if (!Number.isInteger(chunkChars) || chunkChars < 4 || chunkChars > SRAM_CHUNK_CHARS) {
    throw Error("Invalid SRAM chunk size.");
  }
  if (bytes === null || bytes === undefined) {
    const sent = send(JSON.stringify({ type: kind, sram: null }));
    return { messages: sent === false ? 0 : 1, sent: sent !== false };
  }
  const view = asUint8Array(bytes);
  if (!view || view.length === 0 || view.length > MAX_SRAM_BYTES) {
    throw Error("Battery SRAM payload must be 1 to 131072 bytes.");
  }
  const encoded = encodeSramBase64(view);
  const total = Math.ceil(encoded.length / chunkChars);
  if (total > MAX_SRAM_CHUNKS) {
    throw Error("Battery SRAM payload exceeds maximum chunk count.");
  }
  let sentCount = 0;
  for (let idx = 0; idx < total; idx++) {
    const data = encoded.slice(idx * chunkChars, (idx + 1) * chunkChars);
    const frame = JSON.stringify({
      type: kind + "Chunk",
      transferId,
      idx,
      total,
      data,
    });
    if (frame.length > MAX_CHANNEL_MESSAGE_CHARS) {
      throw Error("Serialized SRAM chunk exceeds channel message limit.");
    }
    const ok = send(frame);
    if (ok === false) return { messages: sentCount, sent: false };
    sentCount++;
  }
  return { messages: sentCount, sent: true };
}

export class SramChunkReceiver {
  constructor(expectedKind) {
    if (expectedKind !== "guestSram" && expectedKind !== "peerSram") {
      throw Error("Unsupported expected SRAM message kind.");
    }
    this.expectedKind = expectedKind;
    this.chunkType = expectedKind + "Chunk";
    this.lastCompletedTransferId = 0;
    this.resetPending();
  }

  resetPending() {
    this.activeTransferId = 0;
    this.expectedIdx = 0;
    this.expectedTotal = 0;
    this.assembledChars = 0;
    this.chunks = [];
  }

  accept(event) {
    if (!event || typeof event !== "object") {
      return { handled: false, complete: false, error: "Invalid message object." };
    }
    if (event.type === this.expectedKind) {
      if (event.sram === null) {
        this.resetPending();
        return { handled: true, complete: true, bytes: null, b64: null };
      }
      if (typeof event.sram !== "string") {
        this.resetPending();
        return { handled: true, complete: false, error: "Invalid direct SRAM payload." };
      }
      try {
        const bytes = decodeSramBase64(event.sram);
        this.resetPending();
        return { handled: true, complete: true, bytes, b64: event.sram };
      } catch (error) {
        this.resetPending();
        return { handled: true, complete: false, error: error.message };
      }
    }
    if (event.type !== this.chunkType) {
      return { handled: false, complete: false };
    }
    const { transferId, idx, total, data } = event;
    if (
      !Number.isSafeInteger(transferId) ||
      transferId < 1 ||
      transferId <= this.lastCompletedTransferId ||
      !Number.isInteger(total) ||
      total < 1 ||
      total > MAX_SRAM_CHUNKS ||
      !Number.isInteger(idx) ||
      idx < 0 ||
      idx >= total ||
      typeof data !== "string" ||
      data.length === 0 ||
      data.length > SRAM_CHUNK_CHARS ||
      !BASE64_CHUNK_CHARS_PATTERN.test(data)
    ) {
      this.resetPending();
      return { handled: true, complete: false, error: "Malformed SRAM chunk header or body." };
    }
    if (this.activeTransferId === 0 || transferId > this.activeTransferId) {
      if (idx !== 0) {
        this.resetPending();
        return { handled: true, complete: false, error: "Out-of-order SRAM transfer start." };
      }
      this.activeTransferId = transferId;
      this.expectedIdx = 0;
      this.expectedTotal = total;
      this.assembledChars = 0;
      this.chunks = [];
    } else if (transferId < this.activeTransferId) {
      return { handled: true, complete: false, error: "Stale SRAM transfer chunk ignored." };
    } else if (idx !== this.expectedIdx || total !== this.expectedTotal) {
      this.resetPending();
      return { handled: true, complete: false, error: "Out-of-order or mismatched SRAM chunk." };
    }
    if (this.assembledChars + data.length > MAX_SRAM_B64_CHARS) {
      this.resetPending();
      return { handled: true, complete: false, error: "Assembled SRAM transfer exceeds 128 KiB cap." };
    }
    this.chunks.push(data);
    this.assembledChars += data.length;
    this.expectedIdx++;
    if (this.expectedIdx < this.expectedTotal) {
      return { handled: true, complete: false };
    }
    const joined = this.chunks.join("");
    const completedId = this.activeTransferId;
    this.resetPending();
    try {
      const bytes = decodeSramBase64(joined);
      this.lastCompletedTransferId = completedId;
      return { handled: true, complete: true, bytes, b64: joined };
    } catch (error) {
      return { handled: true, complete: false, error: error.message };
    }
  }
}

export function createMatchSramController({
  role,
  cartId,
  romSha256,
  cartridges = null,
  storage = defaultStorage(),
  sendMessage = () => false,
  minSyncIntervalMs = 1500,
  now = () => Date.now(),
} = {}) {
  if (role !== "host" && role !== "guest") {
    throw Error("Match SRAM controller requires host or guest role.");
  }
  // Validate cartId and romSha256 up front.
  sramStorageKey(cartId, romSha256);

  const receiver = new SramChunkReceiver(role === "host" ? "guestSram" : "peerSram");
  let transferSeq = 0;

  // Host-only state (P1 belongs strictly to Host storage; P2 belongs strictly to Guest over WebRTC).
  let guestInitialSettled = false;
  let guestInitialBytes = null;
  let guestAnswered = false;
  const guestWaiters = new Set();

  let lastP1Fingerprint = null;
  let lastP1B64 = null;
  let lastP1SaveAt = 0;
  let p1HadSavedSram = false;
  let latestP1Bytes = null;

  let lastP2Fingerprint = null;
  let lastP2B64 = null;
  let lastP2SendAt = 0;
  let p2HadSavedSram = false;
  let latestP2Bytes = null;

  let workerFlushQueue = Promise.resolve();
  let workerFlushBusy = false;

  // Guest-only state (reads/writes ONLY Guest's own storage).
  let lastGuestSavedB64 = null;
  let guestInitialSent = false;

  function settleGuestInitial(bytes) {
    if (guestInitialSettled) return;
    guestInitialSettled = true;
    guestInitialBytes = bytes;
    for (const resolve of guestWaiters) resolve(bytes);
    guestWaiters.clear();
  }

  function loadOwnSram() {
    return loadMirroredLocalSram(cartId, romSha256, cartridges, storage);
  }

  function saveOwnSram(bytes) {
    return saveMirroredLocalSram(cartId, romSha256, bytes, cartridges, storage);
  }

  async function seedInitialP1(bytes) {
    if (role !== "host") return;
    if (hasMeaningfulSram(bytes)) {
      p1HadSavedSram = true;
      latestP1Bytes = bytes.slice();
      lastP1B64 = encodeSramBase64(latestP1Bytes);
      lastP1Fingerprint = await sramFingerprint(latestP1Bytes);
    } else {
      p1HadSavedSram = false;
      latestP1Bytes = null;
      lastP1B64 = null;
      lastP1Fingerprint = null;
    }
  }

  async function seedInitialP2(bytes) {
    if (role !== "host") return;
    if (hasMeaningfulSram(bytes)) {
      p2HadSavedSram = true;
      latestP2Bytes = bytes.slice();
      lastP2B64 = encodeSramBase64(latestP2Bytes);
      lastP2Fingerprint = await sramFingerprint(latestP2Bytes);
    } else {
      p2HadSavedSram = false;
      latestP2Bytes = null;
      lastP2B64 = null;
      lastP2Fingerprint = null;
    }
  }

  function waitForGuestSram(timeoutMs = 5000, signal = null) {
    if (role !== "host") return Promise.resolve(null);
    if (guestInitialSettled) return Promise.resolve(guestInitialBytes);
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise(resolve => {
      let done = false;
      const finish = value => {
        if (done) return;
        done = true;
        clearTimeout(timerId);
        guestWaiters.delete(finish);
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      };
      const onAbort = () => finish(null);
      const timerId = setTimeout(() => {
        settleGuestInitial(null);
        finish(null);
      }, timeoutMs);
      guestWaiters.add(finish);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  function sendInitialSram() {
    if (role !== "guest" || guestInitialSent) return { messages: 0, sent: false };
    guestInitialSent = true;
    const own = loadOwnSram();
    if (hasMeaningfulSram(own)) {
      lastGuestSavedB64 = encodeSramBase64(own);
      return sendSramPayload(sendMessage, "guestSram", own, ++transferSeq);
    }
    return sendSramPayload(sendMessage, "guestSram", null, ++transferSeq);
  }

  function handlePeerEvent(event) {
    if (!event || typeof event !== "object") return { handled: false };
    if (role === "host") {
      if (event.type !== "guestSram" && event.type !== "guestSramChunk") {
        return { handled: false };
      }
      // Accept Guest's initial SRAM handshake once before booting Player 2.
      if (guestInitialSettled) {
        return { handled: true, ignored: true };
      }
      const res = receiver.accept(event);
      if (res.complete) {
        const clean = res.bytes && hasMeaningfulSram(res.bytes) ? res.bytes : null;
        // Strict isolation: Host NEVER writes Guest's SRAM to Host storage.
        guestAnswered = true;
        settleGuestInitial(clean);
      }
      return res;
    }
    // Guest role: ONLY accepts peerSram / peerSramChunk from Host and saves ONLY to Guest storage.
    if (event.type !== "peerSram" && event.type !== "peerSramChunk") {
      return { handled: false };
    }
    const res = receiver.accept(event);
    if (res.complete && hasMeaningfulSram(res.bytes)) {
      if (res.b64 !== lastGuestSavedB64) {
        if (saveOwnSram(res.bytes)) {
          lastGuestSavedB64 = res.b64;
        }
      }
    }
    return res;
  }

  function handlePeerMessage(raw) {
    if (typeof raw !== "string" || raw.length > MAX_CHANNEL_MESSAGE_CHARS) {
      return { handled: false };
    }
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return { handled: false };
    }
    return handlePeerEvent(event);
  }

  async function processWorkerSram(sramTuple, { force = false, sendToPeer = true } = {}) {
    if (role !== "host" || !Array.isArray(sramTuple)) {
      return { p1Saved: false, p2Sent: false };
    }
    const p1View = asUint8Array(sramTuple[0]);
    const p2View = asUint8Array(sramTuple[1]);
    const p1Bytes = p1View && p1View.length > 0 && p1View.length <= MAX_SRAM_BYTES ? p1View.slice() : null;
    const p2Bytes = p2View && p2View.length > 0 && p2View.length <= MAX_SRAM_BYTES ? p2View.slice() : null;

    if (p1Bytes && (hasMeaningfulSram(p1Bytes) || p1HadSavedSram)) {
      latestP1Bytes = p1Bytes;
    }
    if (p2Bytes && (hasMeaningfulSram(p2Bytes) || p2HadSavedSram)) {
      latestP2Bytes = p2Bytes;
    }

    const ts = now();
    let p1Saved = false;
    let p2Sent = false;

    if (p1Bytes && (hasMeaningfulSram(p1Bytes) || p1HadSavedSram)) {
      const fp1 = await sramFingerprint(p1Bytes);
      if (fp1 !== lastP1Fingerprint && (force || lastP1SaveAt === 0 || ts - lastP1SaveAt >= minSyncIntervalMs)) {
        if (saveOwnSram(p1Bytes)) {
          lastP1Fingerprint = fp1;
          lastP1B64 = encodeSramBase64(p1Bytes);
          lastP1SaveAt = ts;
          p1HadSavedSram = true;
          p1Saved = true;
        }
      }
    }

    if (sendToPeer && guestAnswered && p2Bytes && (hasMeaningfulSram(p2Bytes) || p2HadSavedSram)) {
      const fp2 = await sramFingerprint(p2Bytes);
      if (fp2 !== lastP2Fingerprint && (force || lastP2SendAt === 0 || ts - lastP2SendAt >= minSyncIntervalMs)) {
        // Strict isolation: Host sends P2 SRAM ONLY to Guest and NEVER writes P2 to Host storage.
        const delivery = sendSramPayload(sendMessage, "peerSram", p2Bytes, ++transferSeq);
        if (delivery.sent) {
          lastP2Fingerprint = fp2;
          lastP2B64 = encodeSramBase64(p2Bytes);
          lastP2SendAt = ts;
          p2HadSavedSram = true;
          p2Sent = true;
        }
      }
    }

    return { p1Saved, p2Sent };
  }

  function handleWorkerSram(sramTuple, options = {}) {
    if (role !== "host") return Promise.resolve({ p1Saved: false, p2Sent: false });
    const force = Boolean(options?.force);
    // Drop non-forced periodic frames while a flush is already running; never drop forced flushes.
    if (!force && workerFlushBusy) {
      const p1View = Array.isArray(sramTuple) ? asUint8Array(sramTuple[0]) : null;
      const p2View = Array.isArray(sramTuple) ? asUint8Array(sramTuple[1]) : null;
      if (p1View && p1View.length > 0 && p1View.length <= MAX_SRAM_BYTES && (hasMeaningfulSram(p1View) || p1HadSavedSram)) {
        latestP1Bytes = p1View.slice();
      }
      if (p2View && p2View.length > 0 && p2View.length <= MAX_SRAM_BYTES && (hasMeaningfulSram(p2View) || p2HadSavedSram)) {
        latestP2Bytes = p2View.slice();
      }
      return Promise.resolve({ p1Saved: false, p2Sent: false });
    }
    const run = workerFlushQueue.then(async () => {
      workerFlushBusy = true;
      try {
        return await processWorkerSram(sramTuple, options);
      } finally {
        workerFlushBusy = false;
      }
    });
    workerFlushQueue = run.catch(() => {});
    return run;
  }

  function flushCached(options = {}) {
    return handleWorkerSram([latestP1Bytes, latestP2Bytes], { ...options, force: true });
  }

  function flushCachedSync({ sendToPeer = false } = {}) {
    if (role !== "host") return { p1Saved: false, p2Sent: false };
    let p1Saved = false;
    let p2Sent = false;
    if (latestP1Bytes && (hasMeaningfulSram(latestP1Bytes) || p1HadSavedSram)) {
      const b64 = encodeSramBase64(latestP1Bytes);
      if (b64 !== lastP1B64 && saveOwnSram(latestP1Bytes)) {
        lastP1B64 = b64;
        lastP1SaveAt = now();
        p1HadSavedSram = true;
        p1Saved = true;
      }
    }
    if (sendToPeer && guestAnswered && latestP2Bytes && (hasMeaningfulSram(latestP2Bytes) || p2HadSavedSram)) {
      const b64 = encodeSramBase64(latestP2Bytes);
      if (b64 !== lastP2B64) {
        const delivery = sendSramPayload(sendMessage, "peerSram", latestP2Bytes, ++transferSeq);
        if (delivery.sent) {
          lastP2B64 = b64;
          lastP2SendAt = now();
          p2HadSavedSram = true;
          p2Sent = true;
        }
      }
    }
    return { p1Saved, p2Sent };
  }

  return {
    role,
    cartId,
    romSha256,
    loadOwnSram,
    saveOwnSram,
    seedInitialP1,
    seedInitialP2,
    waitForGuestSram,
    sendInitialSram,
    handlePeerEvent,
    handlePeerMessage,
    handleWorkerSram,
    flushCached,
    flushCachedSync,
  };
}
