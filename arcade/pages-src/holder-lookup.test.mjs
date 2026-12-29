import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const previewDir = fileURLToPath(new URL("../pages-preview", import.meta.url));
const COLLECTION = "4J7m8EPgWuymbJJ6E4FpXS6Yxu55JN2DauivAS7UxFzD";
const CORE_PROGRAM = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const WALLET_A = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const ASSET_A = "4yZS1JDnwy2bwMK7Ewc4qxBEi1jhzhSKgi9MhiEcFTmh";
const WORKER_URL = "https://nubbies-holder-lookup.nubs-28b.workers.dev";
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function b58Decode(text) {
  if (typeof text !== "string" || !text.length) throw Error("Invalid base58");
  let value = 0n;
  for (const ch of text) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw Error("Invalid base58 character");
    value = value * 58n + BigInt(idx);
  }
  const bytes = [];
  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }
  for (let i = 0; i < text.length && text[i] === "1"; i++) bytes.push(0);
  bytes.reverse();
  if (bytes.length > 32) throw Error("PublicKey too long");
  const out = new Uint8Array(32);
  out.set(bytes, 32 - bytes.length);
  return out;
}

function makeCoreAccountData(ownerB58, collectionB58) {
  const data = new Uint8Array(66);
  data[0] = 1;
  data.set(b58Decode(ownerB58), 1);
  data[33] = 2;
  data.set(b58Decode(collectionB58), 34);
  return data;
}

const chainSdkStub = `
const ALPHABET = "${ALPHABET}";
function b58Decode(text) {
  if (typeof text !== "string" || !text.length) throw Error("Invalid base58");
  let value = 0n;
  for (const ch of text) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw Error("Invalid base58 character");
    value = value * 58n + BigInt(idx);
  }
  const bytes = [];
  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }
  for (let i = 0; i < text.length && text[i] === "1"; i++) bytes.push(0);
  bytes.reverse();
  if (bytes.length > 32) throw Error("PublicKey too long");
  const out = new Uint8Array(32);
  out.set(bytes, 32 - bytes.length);
  return out;
}
function b58Encode(bytes) {
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  let out = "";
  while (value > 0n) {
    out = ALPHABET[Number(value % 58n)] + out;
    value /= 58n;
  }
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out = "1" + out;
  return out || "1";
}
export class PublicKey {
  constructor(input) {
    if (input instanceof PublicKey) {
      this._bytes = input._bytes.slice();
    } else if (input instanceof Uint8Array) {
      if (input.length !== 32) throw Error("Invalid PublicKey bytes");
      this._bytes = input.slice();
    } else if (typeof input === "string") {
      this._bytes = b58Decode(input);
    } else {
      throw Error("Invalid PublicKey input");
    }
    this._b58 = b58Encode(this._bytes);
  }
  toBase58() { return this._b58; }
  toString() { return this._b58; }
  equals(other) { return other instanceof PublicKey && this._b58 === other._b58; }
}
export class Connection {
  constructor(rpc, opts) {
    this.rpc = rpc;
    this.opts = opts;
  }
  getAccountInfo(key, cfg) { return globalThis.__testRpc.getAccountInfo(key, cfg); }
  getMultipleAccountsInfo(keys, cfg) { return globalThis.__testRpc.getMultipleAccountsInfo(keys, cfg); }
  getProgramAccounts(program, cfg) { return globalThis.__testRpc.getProgramAccounts(program, cfg); }
  getGenesisHash() { return globalThis.__testRpc.getGenesisHash(); }
}
export const iq = {
  setRpcUrl() {},
  utils: { toSeedBytes: () => new Uint8Array(4) },
  contract: {
    getDbRootPda: () => new PublicKey("${CORE_PROGRAM}"),
    getTablePda: () => new PublicKey("${CORE_PROGRAM}"),
  },
  reader: {},
  writer: {},
};
export function normalizeSignatureBytes(sig) { return sig; }
export function readSignalFilename() { return null; }
`;

async function loadChainHarness({
  config,
  hostname = "nubbies.sol.site",
  wallet = WALLET_A,
  fetchImpl,
  rpcImpl,
  initialStorage = {},
}) {
  const dir = await mkdtemp(join(tmpdir(), "nubbies-chain-test-"));
  const files = [
    "chain.js",
    "gateway.js",
    "connection-settings.js",
    "cartridge.js",
    "protocol.js",
    "replies.js",
  ];
  await Promise.all(files.map((name) => cp(join(previewDir, name), join(dir, name))));
  await writeFile(join(dir, "chain-sdk.js"), chainSdkStub);

  const storageMap = new Map(Object.entries(initialStorage));
  const savedGlobals = {
    fetch: globalThis.fetch,
    location: globalThis.location,
    localStorage: globalThis.localStorage,
    document: globalThis.document,
    window: globalThis.window,
    __testRpc: globalThis.__testRpc,
  };

  const makeEl = () => ({
    value: "",
    placeholder: "",
    textContent: "",
    disabled: false,
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
    addEventListener() {},
  });
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl());
    return elements.get(id);
  };

  const restore = async () => {
    for (const [k, v] of Object.entries(savedGlobals)) {
      if (v === undefined) delete globalThis[k];
      else Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
    }
    await rm(dir, { recursive: true, force: true });
  };

  Object.defineProperty(globalThis, "location", {
    value: { hostname },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: (k) => { storageMap.delete(k); },
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: { getElementById: getEl },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "window", {
    value: {
      solana: {
        connect: async () => ({ publicKey: wallet }),
        signTransaction: async (tx) => tx,
        signAllTransactions: async (txs) => txs,
      },
    },
    configurable: true,
    writable: true,
  });
  globalThis.__testRpc = rpcImpl;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.href;
    if (url.endsWith("/config.json")) {
      return { ok: true, status: 200, json: async () => config };
    }
    return fetchImpl(url, init);
  };

  try {
    const mod = await import(`${pathToFileURL(join(dir, "chain.js")).href}?t=${Date.now()}-${Math.random()}`);
    return { mod, storageMap, restore };
  } catch (error) {
    await restore();
    throw error;
  }
}

const basePublicConfig = {
  rpc: "https://solana-rpc.publicnode.com/",
  wsEndpoint: "wss://solana-rpc.publicnode.com/",
  gateway: "https://gateway.iqlabs.dev/",
  gatewayFallbacks: ["https://gateway.solanainternet.com/"],
  holderLookup: WORKER_URL,
  test: false,
  access: "holders",
  collection: COLLECTION,
  cartridges: {},
};

test("uncached holder check queries holderLookup worker first and skips getProgramAccounts", async () => {
  const events = [];
  let gpaCalls = 0;
  const { mod, storageMap, restore } = await loadChainHarness({
    config: basePublicConfig,
    fetchImpl: async (url) => {
      events.push(`fetch:${url}`);
      if (url === `${WORKER_URL}/owner/${WALLET_A}`) {
        return { ok: true, status: 200, json: async () => ({ assets: [ASSET_A] }) };
      }
      throw Error(`Unexpected fetch: ${url}`);
    },
    rpcImpl: {
      getAccountInfo: async () => null,
      getMultipleAccountsInfo: async (keys) => {
        events.push(`rpc:getMultipleAccountsInfo:${keys.map((k) => k.toBase58()).join(",")}`);
        const { PublicKey } = await import("node:url").then(() => ({ PublicKey: keys[0].constructor }));
        return keys.map(() => ({
          owner: new PublicKey(CORE_PROGRAM),
          data: makeCoreAccountData(WALLET_A, COLLECTION),
        }));
      },
      getProgramAccounts: async () => {
        gpaCalls++;
        events.push("rpc:getProgramAccounts");
        throw Error("-32602 Indexed requests require a personal token");
      },
    },
  });
  try {
    const signer = await mod.connectPlayer();
    assert.equal(signer.nubbie, ASSET_A);
    assert.equal(gpaCalls, 0);
    assert.deepEqual(events, [
      `fetch:${WORKER_URL}/owner/${WALLET_A}`,
      `rpc:getMultipleAccountsInfo:${ASSET_A}`,
    ]);
    assert.equal(storageMap.get(`nubbies.holder-asset:${COLLECTION}:${WALLET_A}`), ASSET_A);
  } finally {
    await restore();
  }
});

test("a new holder missing from the lookup is checked on chain, and a non-holder is still refused", async () => {
  const visit = async (searchChain, asset) => {
    const { mod, restore } = await loadChainHarness({
      config: basePublicConfig,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ assets: [] }) }),
      rpcImpl: {
        getAccountInfo: async (key) => ({
          owner: new key.constructor(CORE_PROGRAM),
          data: makeCoreAccountData(key.toBase58() === ASSET_A ? WALLET_A : ASSET_A, COLLECTION),
        }),
        getMultipleAccountsInfo: async () => [],
        getProgramAccounts: async (program) => searchChain().map(([owner, collection]) => ({
          pubkey: new program.constructor(ASSET_A),
          account: { owner: program, data: makeCoreAccountData(owner, collection) },
        })),
      },
    });
    try {
      return (await mod.connectPlayer(asset)).nubbie;
    } finally {
      await restore();
    }
  };
  assert.equal(await visit(() => [[WALLET_A, COLLECTION]]), ASSET_A);
  for (const found of [[], [[ASSET_A, COLLECTION]], [[WALLET_A, ASSET_A]]]) {
    await assert.rejects(visit(() => found), /No Nubbies NFT found in this wallet\./);
  }

  const searchRefused = () => { throw Error("-32602 Indexed requests require a personal token"); };
  await assert.rejects(visit(searchRefused), { code: "HOLDER_LOOKUP_UNAVAILABLE" });
  assert.equal(await visit(searchRefused, ASSET_A), ASSET_A);
  await assert.rejects(visit(searchRefused, COLLECTION), /does not own that Nubbie/);
});

test("falls back to nft.iqlabs.dev then getProgramAccounts only when worker endpoints fail", async () => {
  const events = [];
  const { mod, storageMap, restore } = await loadChainHarness({
    config: basePublicConfig,
    fetchImpl: async (url) => {
      events.push(`fetch:${url}`);
      return { ok: false, status: 503, json: async () => ({}) };
    },
    rpcImpl: {
      getAccountInfo: async () => null,
      getMultipleAccountsInfo: async () => [],
      getProgramAccounts: async (program) => {
        events.push("rpc:getProgramAccounts");
        const PK = program.constructor;
        return [{
          pubkey: new PK(ASSET_A),
          account: {
            owner: new PK(CORE_PROGRAM),
            data: makeCoreAccountData(WALLET_A, COLLECTION),
          },
        }];
      },
    },
  });
  try {
    const signer = await mod.connectPlayer();
    assert.equal(signer.nubbie, ASSET_A);
    assert.deepEqual(events, [
      `fetch:${WORKER_URL}/owner/${WALLET_A}`,
      `fetch:https://nft.iqlabs.dev/owner/${WALLET_A}`,
      "rpc:getProgramAccounts",
    ]);
    assert.equal(storageMap.get(`nubbies.holder-asset:${COLLECTION}:${WALLET_A}`), ASSET_A);
  } finally {
    await restore();
  }
});

test("falls back to nft.iqlabs.dev HTTP 200 items when primary worker fails without calling getProgramAccounts", async () => {
  const events = [];
  let gpaCalls = 0;
  const { mod, storageMap, restore } = await loadChainHarness({
    config: basePublicConfig,
    fetchImpl: async (url) => {
      events.push(`fetch:${url}`);
      if (url === `${WORKER_URL}/owner/${WALLET_A}`) {
        return { ok: false, status: 503, json: async () => ({}) };
      }
      if (url === `https://nft.iqlabs.dev/owner/${WALLET_A}`) {
        return { ok: true, status: 200, json: async () => ({ items: [{ slug: "nubbies", asset: ASSET_A }] }) };
      }
      throw Error(`Unexpected fetch: ${url}`);
    },
    rpcImpl: {
      getAccountInfo: async () => null,
      getMultipleAccountsInfo: async (keys) => {
        events.push(`rpc:getMultipleAccountsInfo:${keys.map((k) => k.toBase58()).join(",")}`);
        const PK = keys[0].constructor;
        return keys.map(() => ({
          owner: new PK(CORE_PROGRAM),
          data: makeCoreAccountData(WALLET_A, COLLECTION),
        }));
      },
      getProgramAccounts: async () => {
        gpaCalls++;
        throw Error("getProgramAccounts should not be called when nft.iqlabs.dev succeeds");
      },
    },
  });
  try {
    const signer = await mod.connectPlayer();
    assert.equal(signer.nubbie, ASSET_A);
    assert.equal(gpaCalls, 0);
    assert.deepEqual(events, [
      `fetch:${WORKER_URL}/owner/${WALLET_A}`,
      `fetch:https://nft.iqlabs.dev/owner/${WALLET_A}`,
      `rpc:getMultipleAccountsInfo:${ASSET_A}`,
    ]);
    assert.equal(storageMap.get(`nubbies.holder-asset:${COLLECTION}:${WALLET_A}`), ASSET_A);
  } finally {
    await restore();
  }
});

test("cached holder asset verifies via getAccountInfo without hitting worker or getProgramAccounts", async () => {
  const events = [];
  const { mod, restore } = await loadChainHarness({
    config: basePublicConfig,
    initialStorage: { [`nubbies.holder-asset:${COLLECTION}:${WALLET_A}`]: ASSET_A },
    fetchImpl: async (url) => {
      events.push(`fetch:${url}`);
      throw Error("worker should not be called on cache hit");
    },
    rpcImpl: {
      getAccountInfo: async (key) => {
        events.push(`rpc:getAccountInfo:${key.toBase58()}`);
        const PK = key.constructor;
        return {
          owner: new PK(CORE_PROGRAM),
          data: makeCoreAccountData(WALLET_A, COLLECTION),
        };
      },
      getMultipleAccountsInfo: async () => { throw Error("unexpected"); },
      getProgramAccounts: async () => { throw Error("unexpected"); },
    },
  });
  try {
    const signer = await mod.connectPlayer();
    assert.equal(signer.nubbie, ASSET_A);
    assert.deepEqual(events, [`rpc:getAccountInfo:${ASSET_A}`]);
  } finally {
    await restore();
  }
});

test("throws HOLDER_LOOKUP_UNAVAILABLE when both worker endpoints and getProgramAccounts fail", async () => {
  const events = [];
  const { mod, restore } = await loadChainHarness({
    config: basePublicConfig,
    fetchImpl: async (url) => {
      events.push(`fetch:${url}`);
      throw Error("network down");
    },
    rpcImpl: {
      getAccountInfo: async () => null,
      getMultipleAccountsInfo: async () => [],
      getProgramAccounts: async () => {
        events.push("rpc:getProgramAccounts");
        throw Error("-32602 Indexed requests require a personal token");
      },
    },
  });
  try {
    await assert.rejects(
      () => mod.connectPlayer(),
      (err) => err?.code === "HOLDER_LOOKUP_UNAVAILABLE",
    );
    assert.deepEqual(events, [
      `fetch:${WORKER_URL}/owner/${WALLET_A}`,
      `fetch:https://nft.iqlabs.dev/owner/${WALLET_A}`,
      "rpc:getProgramAccounts",
    ]);
  } finally {
    await restore();
  }
});

test("local preview (127.0.0.1) skips external holderLookup worker and uses getProgramAccounts directly", async () => {
  const events = [];
  const { mod, restore } = await loadChainHarness({
    config: {
      ...basePublicConfig,
      rpc: "http://127.0.0.1:8899/",
      wsEndpoint: "ws://127.0.0.1:8900/",
    },
    hostname: "127.0.0.1",
    fetchImpl: async (url) => {
      events.push(`fetch:${url}`);
      throw Error("external worker should not be called on localhost");
    },
    rpcImpl: {
      getAccountInfo: async () => null,
      getMultipleAccountsInfo: async () => [],
      getProgramAccounts: async (program) => {
        events.push("rpc:getProgramAccounts");
        const PK = program.constructor;
        return [{
          pubkey: new PK(ASSET_A),
          account: {
            owner: new PK(CORE_PROGRAM),
            data: makeCoreAccountData(WALLET_A, COLLECTION),
          },
        }];
      },
    },
  });
  try {
    const signer = await mod.connectPlayer();
    assert.equal(signer.nubbie, ASSET_A);
    assert.deepEqual(events, ["rpc:getProgramAccounts"]);
  } finally {
    await restore();
  }
});
