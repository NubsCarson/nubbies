import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from "./node_modules/@solana/web3.js/lib/index.cjs.js";
import iq from "./node_modules/@iqlabs-official/solana-sdk/dist/index.js";
import { toWalletSigner } from "./node_modules/@iqlabs-official/solana-sdk/dist/sdk/utils/wallet.js";
import { batchWallet } from "../../maker/checks/batch-wallet.mjs";
import { deriveSaveKeypair } from "./save-burner.mjs";
import {
  APP_READY_EVENT,
  FEATURE_CONNECT,
  FEATURE_DISCONNECT,
  FEATURE_SIGN_MESSAGE,
  FEATURE_SIGN_TRANSACTION,
  REGISTER_WALLET_EVENT,
  SOLANA_MAINNET_CHAIN,
  WALLET_STORAGE_KEY,
  createWalletRegistry,
  decodeBase58,
  encodeBase58,
  isValidStandardSolanaWallet,
  normalizePublicKeyBase58,
  normalizeSignatureBase58,
  normalizeSignatureBytes,
  promptWalletDialog,
  renderWalletIconElement,
  sanitizeWalletIcon,
  walletMonogram,
} from "../pages-preview/wallet-picker.js";

const arcadeDir = fileURLToPath(new URL("..", import.meta.url));
const validSignature = "1".repeat(63) + "2";
const validCollection = "1".repeat(31) + "2";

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

function createFakeWindow(extras = {}) {
  const target = new EventTarget();
  const win = {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    CustomEvent,
    ...extras,
  };
  return win;
}

function makeStandardWallet({
  name,
  keypair = Keypair.generate(),
  chains = [SOLANA_MAINNET_CHAIN],
  accountChains = chains,
  accountFeatures = [FEATURE_SIGN_TRANSACTION, FEATURE_SIGN_MESSAGE],
  icon = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  addComputeBudget = false,
  signMessageAsBase58 = false,
  onConnect,
  onSignTransaction,
} = {}) {
  const account = {
    address: keypair.publicKey.toBase58(),
    publicKey: new Uint8Array(keypair.publicKey.toBytes()),
    chains: accountChains,
    features: accountFeatures,
  };
  let disconnected = false;
  const wallet = {
    version: "1.0.0",
    name,
    icon,
    chains,
    accounts: [],
    features: {
      [FEATURE_CONNECT]: {
        version: "1.0.0",
        async connect() {
          onConnect?.();
          wallet.accounts = [account];
          return { accounts: [account] };
        },
      },
      [FEATURE_DISCONNECT]: {
        version: "1.0.0",
        async disconnect() {
          disconnected = true;
          wallet.accounts = [];
        },
      },
      [FEATURE_SIGN_TRANSACTION]: {
        version: "1.0.0",
        async signTransaction(...inputs) {
          onSignTransaction?.(inputs);
          return inputs.map(input => {
            assert.equal(input.chain, SOLANA_MAINNET_CHAIN);
            assert.equal(input.account, account);
            assert.ok(input.transaction instanceof Uint8Array);
            // Detect versioned (high bit set on message header after signatures) vs legacy
            try {
              const vtx = VersionedTransaction.deserialize(input.transaction);
              if (vtx.version !== "legacy") {
                vtx.sign([keypair]);
                return { signedTransaction: vtx.serialize() };
              }
            } catch {
              // Fall through to legacy deserialization.
            }
            const tx = Transaction.from(input.transaction);
            if (addComputeBudget) {
              tx.add(
                ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
                ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }),
              );
            }
            tx.sign(keypair);
            return { signedTransaction: new Uint8Array(tx.serialize()) };
          });
        },
      },
      [FEATURE_SIGN_MESSAGE]: {
        version: "1.0.0",
        async signMessage(input) {
          assert.equal(input.account, account);
          assert.ok(input.message instanceof Uint8Array);
          const sigBytes = new Uint8Array(64);
          for (let i = 0; i < 64; i++) {
            sigBytes[i] = (keypair.secretKey[i % 32] ^ input.message[i % input.message.length] ^ i) & 0xff;
          }
          return [{
            signedMessage: input.message,
            signature: signMessageAsBase58 ? encodeBase58(sigBytes) : sigBytes,
          }];
        },
      },
    },
    isDisconnected: () => disconnected,
  };
  return { wallet, keypair, account };
}

function makeInjectedProvider({
  flags = {},
  keypair = Keypair.generate(),
  includeSignAll = true,
  signMessageFormat = "object-bytes",
  onConnect,
} = {}) {
  const provider = {
    ...flags,
    publicKey: null,
    async connect() {
      onConnect?.();
      provider.publicKey = keypair.publicKey;
      return { publicKey: keypair.publicKey };
    },
    async signTransaction(tx) {
      if (tx instanceof VersionedTransaction) {
        tx.sign([keypair]);
      } else {
        tx.sign(keypair);
      }
      return tx;
    },
    async signMessage(message) {
      const sigBytes = new Uint8Array(64);
      for (let i = 0; i < 64; i++) {
        sigBytes[i] = (keypair.secretKey[i % 32] ^ message[i % message.length] ^ (i + 3)) & 0xff;
      }
      if (signMessageFormat === "base58-string") return encodeBase58(sigBytes);
      if (signMessageFormat === "object-base58") return { signature: encodeBase58(sigBytes) };
      if (signMessageFormat === "raw-bytes") return sigBytes;
      return { signature: sigBytes };
    },
  };
  if (includeSignAll) {
    provider.signAllTransactions = async txs => Promise.all(txs.map(tx => provider.signTransaction(tx)));
  }
  return { provider, keypair };
}

function makeTransferTx(payer) {
  const blockhash = Keypair.generate().publicKey.toBase58();
  return new Transaction({ feePayer: payer, recentBlockhash: blockhash }).add(
    SystemProgram.transfer({
      fromPubkey: payer,
      toPubkey: Keypair.generate().publicKey,
      lamports: 1000,
    }),
  );
}

test("Wallet Standard registration + Solflare, Phantom, MetaMask, Backpack discovery without Phantom hijacking Solflare", async () => {
  const storage = createMemoryStorage();
  const phantomInjected = makeInjectedProvider({
    flags: { isPhantom: true },
    onConnect() {
      assert.fail("Phantom must never be connected when user chooses Solflare.");
    },
  });
  const solflareInjected = makeInjectedProvider({ flags: { isSolflare: true } });

  const win = createFakeWindow({
    phantom: { solana: phantomInjected.provider },
    solflare: solflareInjected.provider,
    // Simulate Phantom overwriting window.solana
    solana: phantomInjected.provider,
  });

  // Pre-loaded Wallet Standard Solflare + MetaMask listen for wallet-standard:app-ready
  let solflareStdConnects = 0;
  const solflareStd = makeStandardWallet({
    name: "Solflare",
    onConnect: () => { solflareStdConnects++; },
  });
  const metamaskStd = makeStandardWallet({ name: "MetaMask" });
  const ethOnlyStd = makeStandardWallet({ name: "MetaMask EVM Only", chains: ["eip155:1"] });
  const devnetOnlyStd = makeStandardWallet({ name: "Devnet Wallet", chains: ["solana:devnet"] });

  win.addEventListener(APP_READY_EVENT, event => {
    event.detail.register(solflareStd.wallet, metamaskStd.wallet, ethOnlyStd.wallet, devnetOnlyStd.wallet);
  });

  const registry = createWalletRegistry({ win, storage });

  // Late-loading Backpack registers via wallet-standard:register-wallet
  const backpackStd = makeStandardWallet({ name: "Backpack" });
  const observedSnapshots = [];
  const unsubscribe = registry.subscribe(snapshot => observedSnapshots.push(snapshot.map(w => w.id)));
  win.dispatchEvent(new CustomEvent(REGISTER_WALLET_EVENT, {
    detail: ({ register }) => register(backpackStd.wallet),
  }));
  unsubscribe();

  const detected = registry.listWallets();
  assert.deepEqual(detected.map(w => w.name), ["Solflare", "MetaMask", "Backpack", "Phantom"]);
  assert.deepEqual(
    detected.map(w => ({ id: w.id, transport: w.transport })),
    [
      { id: "solflare", transport: "standard" },
      { id: "metamask", transport: "standard" },
      { id: "backpack", transport: "standard" },
      { id: "phantom", transport: "injected" },
    ],
  );
  // Wallet Standard Solflare deduplicated injected window.solflare, and Phantom window.solana did not duplicate window.phantom.solana.
  assert.equal(detected.filter(w => w.id === "solflare").length, 1);
  assert.equal(detected.filter(w => w.id === "phantom").length, 1);
  // Strict solana:mainnet filter rejected EVM-only and devnet-only wallets.
  assert.equal(detected.some(w => /EVM|Devnet/i.test(w.name)), false);
  assert.equal(observedSnapshots.length, 1);
  assert.ok(observedSnapshots[0].includes("backpack"));

  // With multiple wallets and no remembered choice, default selection MUST require explicit user choice.
  const initialSelection = registry.resolveDefaultSelection();
  assert.equal(initialSelection.needsChoice, true);
  assert.equal(initialSelection.wallet, null);
  await assert.rejects(
    () => registry.connect(null, { PublicKey, Transaction }),
    err => err?.code === "WALLET_SELECTION_REQUIRED" && err.wallets.length === 4,
  );

  // Connecting Solflare connects Wallet Standard Solflare (never Phantom) and remembers "solflare" in storage.
  const signer = await registry.connect("solflare", { PublicKey, Transaction });
  assert.equal(solflareStdConnects, 1);
  assert.equal(signer.walletId, "solflare");
  assert.equal(signer.walletName, "Solflare");
  assert.equal(signer.transport, "standard");
  assert.equal(signer.publicKey.toBase58(), solflareStd.keypair.publicKey.toBase58());
  assert.equal(storage.getItem(WALLET_STORAGE_KEY), "solflare");

  // Next open remembers Solflare and resolves directly without needing a choice or falling back to Phantom.
  const rememberedSelection = registry.resolveDefaultSelection();
  assert.equal(rememberedSelection.needsChoice, false);
  assert.equal(rememberedSelection.wallet.id, "solflare");
  const reconnected = await registry.connect(null, { PublicKey, Transaction });
  assert.equal(reconnected.walletId, "solflare");
  assert.equal(solflareStdConnects, 2);

  // Switching to MetaMask updates remembered id cleanly.
  const mmSigner = await registry.connect("metamask", { PublicKey, Transaction });
  assert.equal(mmSigner.walletId, "metamask");
  assert.equal(storage.getItem(WALLET_STORAGE_KEY), "metamask");
  assert.equal(registry.getRememberedId(), "metamask");

  registry.destroy();
});

test("injected-only Solflare + Phantom discovery exposes both without Phantom hijacking Solflare, plus single-wallet and zero-wallet flows", async () => {
  const storage = createMemoryStorage();
  let phantomCalls = 0;
  let solflareCalls = 0;
  const phantom = makeInjectedProvider({ flags: { isPhantom: true }, onConnect: () => { phantomCalls++; } });
  const solflare = makeInjectedProvider({ flags: { isSolflare: true }, includeSignAll: false, onConnect: () => { solflareCalls++; } });

  const win = createFakeWindow({
    phantom: { solana: phantom.provider },
    solflare: solflare.provider,
    solana: phantom.provider,
  });

  const registry = createWalletRegistry({ win, storage });
  const wallets = registry.listWallets();
  assert.deepEqual(wallets.map(w => w.id), ["solflare", "phantom"]);
  assert.equal(registry.resolveDefaultSelection().needsChoice, true);

  // User picks Solflare: connects Solflare cleanly, even when Solflare omits signAllTransactions (falls back sequentially).
  const signer = await registry.connect("solflare", { PublicKey, Transaction });
  assert.equal(solflareCalls, 1);
  assert.equal(phantomCalls, 0);
  const txs = [makeTransferTx(signer.publicKey), makeTransferTx(signer.publicKey)];
  const signedBatch = await signer.signAllTransactions(txs);
  assert.equal(signedBatch.length, 2);
  for (const signed of signedBatch) {
    assert.equal(signed.verifySignatures(), true);
  }
  registry.destroy();

  // Single wallet detected: clearly resolves and connects cleanly.
  const singleStorage = createMemoryStorage();
  const singleSolflare = makeInjectedProvider({ flags: { isSolflare: true } });
  const singleWin = createFakeWindow({ solflare: singleSolflare.provider });
  const singleReg = createWalletRegistry({ win: singleWin, storage: singleStorage });
  const singleSel = singleReg.resolveDefaultSelection();
  assert.equal(singleSel.needsChoice, false);
  assert.equal(singleSel.wallet.id, "solflare");
  const singleSigner = await singleReg.connect(null, { PublicKey, Transaction });
  assert.equal(singleSigner.walletId, "solflare");
  assert.equal(singleStorage.getItem(WALLET_STORAGE_KEY), "solflare");
  singleReg.destroy();

  // Zero wallets detected: rejects cleanly with arcade message.
  const emptyReg = createWalletRegistry({ win: createFakeWindow(), storage: createMemoryStorage() });
  assert.deepEqual(emptyReg.listWallets(), []);
  await assert.rejects(() => emptyReg.connect(null, { PublicKey, Transaction }), /browser with a Solana wallet/);
  emptyReg.destroy();
});

test("strict solana:mainnet validation rejects non-mainnet wallets, mismatched account keys, and missing features", async () => {
  const validKp = Keypair.generate();
  const otherKp = Keypair.generate();

  // Wallet Standard feature & chain checks
  assert.equal(isValidStandardSolanaWallet(null), false);
  assert.equal(isValidStandardSolanaWallet({ name: "NoChains", chains: [], features: {} }), false);
  assert.equal(
    isValidStandardSolanaWallet({
      name: "DevnetOnly",
      chains: ["solana:devnet"],
      features: {
        [FEATURE_CONNECT]: { connect: async () => ({ accounts: [] }) },
        [FEATURE_SIGN_TRANSACTION]: { signTransaction: async () => [] },
      },
    }),
    false,
  );
  assert.equal(
    isValidStandardSolanaWallet({
      name: "MissingSignTx",
      chains: [SOLANA_MAINNET_CHAIN],
      features: {
        [FEATURE_CONNECT]: { connect: async () => ({ accounts: [] }) },
      },
    }),
    false,
  );

  // Account with devnet-only chain rejected on connect
  const devnetAccountWallet = makeStandardWallet({
    name: "BadAccountChain",
    chains: [SOLANA_MAINNET_CHAIN],
    accountChains: ["solana:devnet"],
  });
  const win1 = createFakeWindow();
  win1.addEventListener(APP_READY_EVENT, e => e.detail.register(devnetAccountWallet.wallet));
  const reg1 = createWalletRegistry({ win: win1, storage: createMemoryStorage() });
  await assert.rejects(
    () => reg1.connect("badaccountchain", { PublicKey, Transaction }),
    /Solana mainnet account/,
  );
  reg1.destroy();

  // Account whose address mismatches publicKey bytes rejected
  assert.throws(
    () => normalizePublicKeyBase58({
      address: otherKp.publicKey.toBase58(),
      publicKey: new Uint8Array(validKp.publicKey.toBytes()),
    }),
    /does not match/,
  );

  // Icon sanitizer blocks remote URLs, scripts, and HTML data URIs while allowing safe data:image URIs
  assert.equal(sanitizeWalletIcon("https://evil.example/icon.png"), null);
  assert.equal(sanitizeWalletIcon("javascript:alert(1)"), null);
  assert.equal(sanitizeWalletIcon("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeWalletIcon("data:image/png;base64,AAAA\nBBBB"), null);
  assert.ok(sanitizeWalletIcon("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="));
  assert.equal(walletMonogram("Solflare"), "SF");
  assert.equal(walletMonogram("Phantom"), "PH");
  assert.equal(walletMonogram("MetaMask"), "MM");
  assert.equal(walletMonogram("Backpack"), "BP");
});

test("base58 codec and signature normalization handle Uint8Array, Buffer, base58 strings, injected objects, and Wallet Standard outputs", () => {
  const zeros = new Uint8Array(32);
  assert.equal(encodeBase58(zeros), "1".repeat(32));
  assert.deepEqual(decodeBase58("1".repeat(32)), zeros);

  const kp = Keypair.generate();
  const b58 = kp.publicKey.toBase58();
  assert.equal(encodeBase58(kp.publicKey.toBytes()), b58);
  assert.deepEqual(decodeBase58(b58), new Uint8Array(kp.publicKey.toBytes()));
  assert.equal(normalizePublicKeyBase58(kp.publicKey), b58);
  assert.equal(normalizePublicKeyBase58(b58), b58);
  assert.equal(normalizePublicKeyBase58(new Uint8Array(kp.publicKey.toBytes())), b58);
  assert.equal(normalizePublicKeyBase58({ publicKey: kp.publicKey }), b58);

  for (const bad of ["", "0OIl", "invalid space", "abc$"]) {
    assert.throws(() => decodeBase58(bad), /Invalid base58/);
  }

  const sigBytes = Uint8Array.from({ length: 64 }, (_, i) => (i * 19 + 5) & 0xff);
  const sigB58 = encodeBase58(sigBytes);
  assert.deepEqual(normalizeSignatureBytes(sigBytes), sigBytes);
  assert.deepEqual(normalizeSignatureBytes(Buffer.from(sigBytes)), sigBytes);
  assert.deepEqual(normalizeSignatureBytes(sigBytes.buffer), sigBytes);
  assert.deepEqual(normalizeSignatureBytes(Array.from(sigBytes)), sigBytes);
  assert.deepEqual(normalizeSignatureBytes(sigB58), sigBytes);
  assert.deepEqual(normalizeSignatureBytes({ signature: sigBytes }), sigBytes);
  assert.deepEqual(normalizeSignatureBytes({ signature: sigB58 }), sigBytes);
  assert.deepEqual(normalizeSignatureBytes([{ signature: sigBytes }]), sigBytes);
  assert.deepEqual(normalizeSignatureBytes([{ signature: sigB58 }]), sigBytes);
  assert.equal(normalizeSignatureBase58([{ signature: sigBytes }]), sigB58);
  assert.equal(normalizeSignatureBase58({ signature: sigB58 }), sigB58);

  assert.throws(() => normalizeSignatureBytes(new Uint8Array(0)), /invalid message signature/i);
  assert.throws(() => normalizeSignatureBytes({ signature: "0OIl-bad" }), /invalid message signature/i);
  assert.throws(() => normalizeSignatureBytes(null), /invalid message signature/i);
});

test("Wallet Standard adapter supports signTransaction, signAllTransactions, VersionedTransaction, base58 signMessage, batchWallet, and iqlabs SDK", async () => {
  const storage = createMemoryStorage();
  const signCalls = [];
  const solflare = makeStandardWallet({
    name: "Solflare",
    addComputeBudget: true,
    signMessageAsBase58: true,
    onSignTransaction: inputs => signCalls.push(inputs.length),
  });
  const win = createFakeWindow();
  win.addEventListener(APP_READY_EVENT, e => e.detail.register(solflare.wallet));
  const registry = createWalletRegistry({ win, storage });

  const signer = await registry.connect("solflare", { PublicKey, Transaction, VersionedTransaction });

  // 1. Compatible with @iqlabs-official/solana-sdk toWalletSigner and wallet-signer profile detection
  const sdkSigner = toWalletSigner(signer);
  assert.equal(sdkSigner, signer);
  assert.equal(iq.utils.canSignV1(signer), false);

  // 2. Single legacy Transaction signing (including Solflare ComputeBudget additions)
  const tx1 = makeTransferTx(signer.publicKey);
  const signed1 = await signer.signTransaction(tx1);
  assert.ok(signed1 instanceof Transaction);
  assert.equal(signed1.verifySignatures(), true);
  assert.ok(signed1.serialize().length > 0);
  assert.equal(signCalls[0], 1);

  // 3. Multi-transaction batch signing via signAllTransactions in a single Wallet Standard variadic call
  const txA = makeTransferTx(signer.publicKey);
  const txB = makeTransferTx(signer.publicKey);
  const signedBatch = await signer.signAllTransactions([txA, txB]);
  assert.equal(signedBatch.length, 2);
  assert.equal(signCalls[1], 2);
  assert.ok(signedBatch.every(tx => tx instanceof Transaction && tx.verifySignatures()));
  assert.deepEqual(await signer.signAllTransactions([]), []);

  // 4. Compatible with maker/checks/batch-wallet.mjs including Solflare ComputeBudget guards
  const batched = batchWallet(signer);
  const batchTxs = [makeTransferTx(signer.publicKey), makeTransferTx(signer.publicKey)];
  const batchSigned = await Promise.all(batchTxs.map(tx => batched.signTransaction(tx)));
  assert.equal(batchSigned.length, 2);
  assert.ok(batchSigned.every(tx => tx instanceof Transaction && tx.verifySignatures()));

  // 5. VersionedTransaction (v0) signing round-trip
  const blockhash = Keypair.generate().publicKey.toBase58();
  const v0Msg = new TransactionMessage({
    payerKey: signer.publicKey,
    recentBlockhash: blockhash,
    instructions: [
      SystemProgram.transfer({
        fromPubkey: signer.publicKey,
        toPubkey: Keypair.generate().publicKey,
        lamports: 500,
      }),
    ],
  }).compileToV0Message();
  const v0Tx = new VersionedTransaction(v0Msg);
  const signedV0 = await signer.signTransaction(v0Tx);
  assert.ok(signedV0 instanceof VersionedTransaction);
  assert.ok(signedV0.signatures[0].some(b => b !== 0));

  // 6. Base58-encoded signMessage output normalizes cleanly for Save Center deriveSaveKeypair
  const saveKeypair = await deriveSaveKeypair(
    signer.signMessage,
    "https://nubbies.sol.site",
    signer.publicKey.toBase58(),
  );
  assert.ok(saveKeypair.publicKey instanceof PublicKey);

  // 7. Disconnect invokes standard:disconnect cleanly
  await signer.disconnect();
  assert.equal(solflare.wallet.isDisconnected(), true);

  registry.destroy();
});

test("promptWalletDialog lets user choose Solflare over Phantom, resets returnValue, and cancels cleanly", async () => {
  const storage = createMemoryStorage();
  const win = createFakeWindow();
  const solflare = makeStandardWallet({ name: "Solflare" });
  const phantom = makeStandardWallet({ name: "Phantom", icon: "https://blocked.example/p.png" });
  win.addEventListener(APP_READY_EVENT, e => e.detail.register(phantom.wallet, solflare.wallet));
  const registry = createWalletRegistry({ win, storage });

  function makeFakeElement(tag) {
    const target = new EventTarget();
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      className: "",
      dataset: {},
      children: [],
      textContent: "",
      open: false,
      returnValue: "",
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
      showModal() { this.open = true; },
      close(val) {
        if (val !== undefined) this.returnValue = String(val);
        this.open = false;
        this.dispatchEvent(new Event("close"));
      },
    };
    return el;
  }

  const dialog = makeFakeElement("dialog");
  const list = makeFakeElement("div");
  const doc = {
    createElement: makeFakeElement,
    getElementById(id) {
      if (id === "wallet-dialog") return dialog;
      if (id === "wallet-dialog-list") return list;
      return null;
    },
  };

  // Verify icon helper renders safe <img> for Solflare and retro monogram for blocked Phantom URL
  const sfIcon = renderWalletIconElement(doc, registry.listWallets().find(w => w.id === "solflare"));
  assert.equal(sfIcon.tagName, "IMG");
  const phIcon = renderWalletIconElement(doc, registry.listWallets().find(w => w.id === "phantom"));
  assert.equal(phIcon.tagName, "SPAN");
  assert.equal(phIcon.textContent, "PH");

  // User clicks Solflare in the dialog
  const pickPromise = promptWalletDialog(registry, doc);
  assert.equal(dialog.open, true);
  assert.equal(list.children.length, 2);
  const solflareBtn = list.children.find(btn => btn.dataset.walletId === "solflare");
  assert.ok(solflareBtn);
  solflareBtn.dispatchEvent(new Event("click"));
  assert.equal(await pickPromise, "solflare");
  assert.equal(dialog.returnValue, "");
  assert.equal(storage.getItem(WALLET_STORAGE_KEY), "solflare");

  // User dismisses dialog with Esc / close button without choosing
  const cancelPromise = promptWalletDialog(registry, doc);
  dialog.close();
  await assert.rejects(() => cancelPromise, /Wallet selection canceled/);
  assert.equal(dialog.returnValue, "");

  registry.destroy();
});

test("stage-public.mjs stages and topologically versions wallet-picker.js across chain.js and match.js with cascade", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nubbies-wallet-picker-"));
  const mirror = join(temp, "arcade");
  try {
    await cp(join(arcadeDir, "pages-src"), join(mirror, "pages-src"), {
      recursive: true,
      filter: src => !src.includes("node_modules"),
    });
    await cp(join(arcadeDir, "pages-preview"), join(mirror, "pages-preview"), { recursive: true });
    for (const rel of missingRuntimePlaceholders) {
      const dest = join(mirror, "pages-preview", rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, "placeholder", { flag: "wx" }).catch(err => {
        if (err?.code !== "EEXIST") throw err;
      });
    }

    const stageScript = join(mirror, "pages-src", "stage-public.mjs");
    const cfgPath = join(temp, "config.json");
    const cfg = {
      test: false,
      rpc: "https://api.mainnet-beta.solana.com/",
      gateway: "https://gateway.iqlabs.dev",
      collection: validCollection,
      iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      cartridges: Object.fromEntries(["marioland", "pacman", "deluxe"].map(id => [id, {
        filename: id + (id === "deluxe" ? ".gbc" : ".gb"),
        signature: validSignature,
        sha256: "a".repeat(64),
        compression: "gzip",
        size: 65536,
      }])),
    };
    await writeFile(cfgPath, JSON.stringify(cfg));

    const outA = join(temp, "staged-a");
    execFileSync(process.execPath, [stageScript, cfgPath, outA], { stdio: "pipe" });

    const stagedFiles = await readdir(outA, { recursive: true });
    assert.ok(stagedFiles.includes("wallet-picker.js"), "wallet-picker.js must be staged");
    assert.equal(
      stagedFiles.some(name => name !== "wallet-picker.js" && /(?:\.gbc?$|title\.png$|wallet|rehearse|brotli)/i.test(name)),
      false,
    );

    const sha12 = async (dir, rel) => createHash("sha256").update(await readFile(join(dir, rel))).digest("hex").slice(0, 12);
    const extractHash = (text, spec) => {
      const escaped = spec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const matches = [...text.matchAll(new RegExp(`["']${escaped}\\?v=([a-f0-9]{12})["']`, "g"))];
      assert.equal(matches.length, 1, `Expected one versioned reference to ${spec}`);
      return matches[0][1];
    };

    const pickerHashA = await sha12(outA, "wallet-picker.js");
    const chainJsA = await readFile(join(outA, "chain.js"), "utf8");
    const matchJsA = await readFile(join(outA, "match.js"), "utf8");
    const htmlA = await readFile(join(outA, "index.html"), "utf8");

    // ES module singleton parity between chain.js and match.js
    assert.equal(extractHash(chainJsA, "./wallet-picker.js"), pickerHashA);
    assert.equal(extractHash(matchJsA, "./wallet-picker.js"), pickerHashA);

    // Confirm Ship v2 UI elements and new wallet picker markup are present in staged index.html
    for (const id of ["link-wallet", "wallet-picker", "wallet-list", "switch-wallet", "wallet-dialog", "holder-manual", "play-solo"]) {
      assert.ok(htmlA.includes(`id="${id}"`), `Expected id="${id}" in staged index.html`);
    }

    // Mutating 1 byte of wallet-picker.js cascades through chain.js, match.js, chain-save.js, player.js, app.js, index.html
    const pickerSrc = join(mirror, "pages-preview", "wallet-picker.js");
    await writeFile(pickerSrc, (await readFile(pickerSrc, "utf8")) + "\n// bump\n");

    const outB = join(temp, "staged-b");
    execFileSync(process.execPath, [stageScript, cfgPath, outB], { stdio: "pipe" });

    assert.notEqual(pickerHashA, await sha12(outB, "wallet-picker.js"));
    for (const rel of ["wallet-picker.js", "chain.js", "match.js", "poiqemon/chain-save.js", "poiqemon/player.js", "poiqemon/app.js", "index.html"]) {
      assert.notEqual(await sha12(outA, rel), await sha12(outB, rel), `Expected cascade in ${rel}`);
    }
    for (const stable of ["protocol.js", "gateway.js", "cartridge.js", "sram-store.js"]) {
      assert.equal(await sha12(outA, stable), await sha12(outB, stable), `Unrelated file should stay stable: ${stable}`);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
