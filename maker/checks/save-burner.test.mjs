import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
} from "../../arcade/pages-src/node_modules/@solana/web3.js/lib/index.cjs.js";
import iq from "../../arcade/pages-src/node_modules/@iqlabs-official/solana-sdk/dist/index.js";
import { batchWallet } from "./batch-wallet.mjs";
import {
  TX_FEE,
  deriveSaveKeypair,
  estimateSaveCost,
  normalizeSignatureBytes,
  saveKeyMessage,
  sweepBurner,
  sweepableLamports,
  topUpBurner,
} from "../../arcade/pages-src/save-burner.mjs";

const deterministicSign = secret => async message => {
  const bytes = new Uint8Array(secret.length + message.length);
  bytes.set(secret, 0);
  bytes.set(message, secret.length);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
};

function mockConnection({ endpoint, lamportsPerByte, v1Active, accounts }) {
  const rent = size => (size + 128) * lamportsPerByte;
  const featureGate = iq.constants.TX_V1_FEATURE_GATE;
  const featureOwner = new PublicKey(iq.constants.FEATURE_PROGRAM_ID);
  return {
    rpcEndpoint: endpoint,
    async getAccountInfo(pubkey) {
      if (pubkey.toBase58() === featureGate) {
        return v1Active ? { owner: featureOwner, data: Buffer.from([1, 0, 0, 0, 0, 0, 0, 0, 0]), lamports: rent(9) } : null;
      }
      return null;
    },
    async getMultipleAccountsInfo(keys) {
      return keys.map((_, index) => accounts[index] ?? null);
    },
    async getMinimumBalanceForRentExemption(size) {
      return rent(size);
    },
  };
}

function fakeDbRoot(totalLen = 2133, lamports = 12_000_000) {
  const data = Buffer.alloc(totalLen);
  // Anchor discriminator (8) + creator (32) + empty vec (4) + empty vec (4) + id len 9 + id bytes
  data.writeUInt32LE(9, 48);
  data.write("iq-git-v1", 52, "utf8");
  return { owner: iq.contract.PROGRAM_ID, data, lamports };
}

test("derives deterministic origin-isolated and wallet-isolated save keypairs", async () => {
  const secret = Uint8Array.from({ length: 32 }, (_, i) => i + 7);
  const rawSign = deterministicSign(secret);
  const wrappedSign = async msg => ({ signature: await rawSign(msg) });
  const ownerA = Keypair.generate().publicKey.toBase58();
  const ownerB = Keypair.generate().publicKey.toBase58();

  assert.equal(
    saveKeyMessage("https://nubbies.sol.site", ownerA),
    `Nubbies Arcade Save Key\norigin: https://nubbies.sol.site\nwallet: ${ownerA}`,
  );

  const kp1 = await deriveSaveKeypair(rawSign, "https://nubbies.sol.site", ownerA);
  const kp2 = await deriveSaveKeypair(wrappedSign, "https://nubbies.sol.site", ownerA);
  const kpOtherOrigin = await deriveSaveKeypair(rawSign, "https://other.example", ownerA);
  const kpOtherWallet = await deriveSaveKeypair(rawSign, "https://nubbies.sol.site", ownerB);

  assert.equal(kp1.publicKey.toBase58(), kp2.publicKey.toBase58());
  assert.deepEqual(kp1.secretKey, kp2.secretKey);
  assert.notEqual(kp1.publicKey.toBase58(), kpOtherOrigin.publicKey.toBase58());
  assert.notEqual(kp1.publicKey.toBase58(), kpOtherWallet.publicKey.toBase58());
  assert.throws(() => normalizeSignatureBytes({ signature: new Uint8Array(0) }), /invalid message signature/i);
});

test("estimates dynamic rent from live RPC under SIMD-0437 vs legacy rent and v1 vs legacy chunks", async () => {
  const burner = Keypair.generate();
  const dbRoot = fakeDbRoot();

  const simdV1 = await estimateSaveCost({
    connection: mockConnection({
      endpoint: "http://127.0.0.1/unit-simd-v1",
      lamportsPerByte: 5_080,
      v1Active: true,
      accounts: [dbRoot, null, null, null, null, null],
    }),
    burner,
    repoName: "nubbies-arcade-saves",
    blobBytes: 13_068,
    treeBytes: 256,
    hasRepo: false,
  });

  const legacyRentV1 = await estimateSaveCost({
    connection: mockConnection({
      endpoint: "http://127.0.0.1/unit-legacy-rent-v1",
      lamportsPerByte: 6_960,
      v1Active: true,
      accounts: [dbRoot, null, null, null, null, null],
    }),
    burner,
    repoName: "nubbies-arcade-saves",
    blobBytes: 13_068,
    treeBytes: 256,
    hasRepo: false,
  });

  // Exact v1 chunk math for 13,068 bytes (ceil(13068 / 3600) = 4 chunks, linked-list, 0 session rent).
  assert.equal(simdV1.profile, "v1");
  assert.equal(simdV1.blobChunks, 4);
  assert.equal(simdV1.rentMin, 650_240);
  assert.equal(legacyRentV1.rentMin, 890_880);
  assert.ok(legacyRentV1.rentLamports > simdV1.rentLamports);
  // First save exact on-chain spend before rentMin + safety + sweep tx = 93,812,520 lamports on Surfpool SIMD-0437.
  assert.equal(simdV1.rentLamports + simdV1.protocolFees + simdV1.writeTxs * TX_FEE, 93_812_520);

  // Repeat save with all accounts already initialized pays 0 rent and exact 5,035,000 lamports on-chain.
  const initialized = [
    dbRoot,
    { owner: iq.contract.PROGRAM_ID, data: Buffer.alloc(2803), lamports: 15_000_000 },
    { owner: iq.contract.PROGRAM_ID, data: Buffer.alloc(2803), lamports: 15_000_000 },
    { owner: iq.contract.PROGRAM_ID, data: Buffer.alloc(1146), lamports: 7_000_000 },
    { owner: iq.contract.PROGRAM_ID, data: Buffer.alloc(4215), lamports: 23_000_000 },
    { owner: iq.contract.PROGRAM_ID, data: Buffer.alloc(4213), lamports: 23_000_000 },
  ];
  const repeatV1 = await estimateSaveCost({
    connection: mockConnection({
      endpoint: "http://127.0.0.1/unit-simd-v1",
      lamportsPerByte: 5_080,
      v1Active: true,
      accounts: initialized,
    }),
    burner,
    repoName: "nubbies-arcade-saves",
    blobBytes: 13_068,
    treeBytes: 256,
    hasRepo: true,
  });
  assert.equal(repeatV1.rentLamports, 0);
  assert.equal(repeatV1.needRepoSetup, false);
  assert.equal(repeatV1.protocolFees + repeatV1.writeTxs * TX_FEE, 5_035_000);

  // Legacy profile (txv1 inactive) uses 850-byte chunks (16 chunks -> session fee + live session rent).
  const repeatLegacy = await estimateSaveCost({
    connection: mockConnection({
      endpoint: "http://127.0.0.1/unit-legacy-inactive",
      lamportsPerByte: 5_080,
      v1Active: false,
      accounts: initialized,
    }),
    burner,
    repoName: "nubbies-arcade-saves",
    blobBytes: 13_068,
    treeBytes: 256,
    hasRepo: true,
  });
  assert.equal(repeatLegacy.profile, "legacy");
  assert.equal(repeatLegacy.blobChunks, 16);
  assert.equal(repeatLegacy.rentLamports, (94 + 128) * 5_080);

  // Unexpected account owner fails closed.
  await assert.rejects(
    estimateSaveCost({
      connection: mockConnection({
        endpoint: "http://127.0.0.1/unit-simd-v1",
        lamportsPerByte: 5_080,
        v1Active: true,
        accounts: [{ owner: SystemProgram.programId, data: Buffer.alloc(10), lamports: 1000 }, null, null, null, null, null],
      }),
      burner,
      repoName: "nubbies-arcade-saves",
      blobBytes: 1000,
    }),
    /Unexpected IQ account owner/,
  );
});

test("sweep-back math leaves 0 lamports and skips dust balances", async () => {
  assert.equal(sweepableLamports(0), 0);
  assert.equal(sweepableLamports(TX_FEE), 0);
  assert.equal(sweepableLamports(TX_FEE + 1), 1);
  assert.equal(sweepableLamports(2_655_240), 2_650_240);

  const burner = Keypair.generate();
  const main = Keypair.generate().publicKey;
  let burnerBal = 2_655_240;
  let mainReceived = 0;
  let sentCount = 0;
  const blockhash = Keypair.generate().publicKey.toBase58();
  const conn = {
    async getBalance() { return burnerBal; },
    async getLatestBlockhash() { return { blockhash, lastValidBlockHeight: 100 }; },
    async sendRawTransaction(raw) {
      sentCount++;
      const tx = Transaction.from(raw);
      assert.ok(tx.verifySignatures());
      assert.equal(tx.feePayer.toBase58(), burner.publicKey.toBase58());
      // SystemProgram.transfer instruction data: 4-byte index (2) + u64 lamports LE
      const ix = tx.instructions[0];
      const lamports = Number(ix.data.readBigUInt64LE(4));
      mainReceived += lamports;
      burnerBal -= lamports + TX_FEE;
      return "sweep-sig-1";
    },
    async confirmTransaction() { return { value: { err: null } }; },
  };

  const swept = await sweepBurner(conn, burner, main);
  assert.equal(swept, 2_650_240);
  assert.equal(mainReceived, 2_650_240);
  assert.equal(burnerBal, 0);
  assert.equal(sentCount, 1);

  // Second sweep at 0 balance submits 0 transactions.
  assert.equal(await sweepBurner(conn, burner, main), 0);
  assert.equal(sentCount, 1);
});

test("topUpBurner skips when funded, preserves Solflare ComputeBudget guards, and submits 0 txs on cancel", async () => {
  const main = Keypair.generate();
  const burner = Keypair.generate();
  const blockhash = Keypair.generate().publicKey.toBase58();
  const balances = new Map([
    [main.publicKey.toBase58(), 500_000_000],
    [burner.publicKey.toBase58(), 10_000_000],
  ]);
  let sent = 0;
  const conn = {
    async getBalance(pk) { return balances.get(pk.toBase58()) ?? 0; },
    async getMinimumBalanceForRentExemption() { return 650_240; },
    async getLatestBlockhash() { return { blockhash, lastValidBlockHeight: 500 }; },
    async sendRawTransaction(raw) {
      sent++;
      const tx = Transaction.from(raw);
      assert.ok(tx.verifySignatures());
      const transferIx = tx.instructions.find(ix => ix.programId.equals(SystemProgram.programId));
      const lamports = Number(transferIx.data.readBigUInt64LE(4));
      balances.set(main.publicKey.toBase58(), balances.get(main.publicKey.toBase58()) - lamports - TX_FEE);
      balances.set(burner.publicKey.toBase58(), balances.get(burner.publicKey.toBase58()) + lamports);
      return "fund-sig-" + sent;
    },
    async confirmTransaction() { return { value: { err: null } }; },
  };

  // Already funded -> 0 popups, 0 txs.
  let prompts = 0;
  const noPromptWallet = batchWallet({
    publicKey: main.publicKey,
    async signTransaction() { prompts++; throw Error("should not prompt"); },
    async signAllTransactions() { prompts++; throw Error("should not prompt"); },
  });
  const skipped = await topUpBurner(conn, noPromptWallet, burner.publicKey, 8_000_000, 650_240);
  assert.equal(skipped.funded, 0);
  assert.equal(prompts, 0);
  assert.equal(sent, 0);

  // Declining funding popup -> 0 txs submitted, no retries.
  balances.set(burner.publicKey.toBase58(), 0);
  let cancelPrompts = 0;
  const decliningWallet = batchWallet({
    publicKey: main.publicKey,
    async signTransaction() {
      cancelPrompts++;
      throw Object.assign(Error("User rejected the request."), { code: 4001 });
    },
    async signAllTransactions() { assert.fail("unexpected batch"); },
  });
  await assert.rejects(
    topUpBurner(conn, decliningWallet, burner.publicKey, 7_690_240, 650_240),
    /rejected/i,
  );
  assert.equal(cancelPrompts, 1);
  assert.equal(sent, 0);

  // Solflare-style ComputeBudget injection passes batchWallet guard and sends exact shortfall.
  let solflarePrompts = 0;
  const solflareWallet = batchWallet({
    publicKey: main.publicKey,
    async signTransaction(tx) {
      solflarePrompts++;
      tx.add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }),
      );
      tx.partialSign(main);
      return tx;
    },
    async signAllTransactions() { assert.fail("unexpected batch"); },
  });
  const funded = await topUpBurner(conn, solflareWallet, burner.publicKey, 7_690_240, 650_240);
  assert.equal(solflarePrompts, 1);
  assert.equal(sent, 1);
  assert.equal(funded.funded, 7_690_240);
  assert.equal(balances.get(burner.publicKey.toBase58()), 7_690_240);

  // Insufficient main wallet SOL fails before prompting wallet.
  balances.set(main.publicKey.toBase58(), 1_000_000);
  balances.set(burner.publicKey.toBase58(), 0);
  await assert.rejects(
    topUpBurner(conn, noPromptWallet, burner.publicKey, 7_690_240, 650_240),
    /Insufficient SOL/,
  );
  assert.equal(prompts, 0);
});

test("a failed refund is reported, retried by the next save, and only ever paid to the funding wallet", async t => {
  const preview = new URL("../../arcade/pages-preview/", import.meta.url);
  const dir = await mkdtemp(join(tmpdir(), "nubbies-refund-test-"));
  const main = Keypair.generate();
  const target = 56_000_000;
  const balances = new Map([[main.publicKey.toBase58(), 500_000_000]]);
  const balance = key => balances.get(key.toBase58()) ?? 0;
  const transfers = [];
  let network = "up";
  let burner;
  let tree = {};
  const connection = {
    async getBalance(key) { return balance(key); },
    async getMinimumBalanceForRentExemption() { return 329_600; },
    async getLatestBlockhash() { return { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1 }; },
    async sendRawTransaction(raw) {
      const tx = Transaction.from(raw);
      assert.ok(tx.verifySignatures());
      const [from, to] = tx.instructions[0].keys.map(({ pubkey }) => pubkey);
      const refund = !from.equals(main.publicKey);
      if (refund) {
        burner = from;
        assert.ok(to.equals(main.publicKey));
        if (network === "refund send fails") throw Error("RPC unavailable");
        if (network === "refund expires") return "expired";
      }
      const lamports = Number(tx.instructions[0].data.readBigUInt64LE(4));
      balances.set(from.toBase58(), balance(from) - lamports - TX_FEE);
      balances.set(to.toBase58(), balance(to) + lamports);
      transfers.push(refund ? "refund" : "fund");
      return refund ? "refund" : "fund";
    },
    async confirmTransaction({ signature }) {
      if (signature === "expired") throw Object.assign(Error("expired"), { name: "TransactionExpiredBlockheightExceededError" });
      if (signature === "fund" && network === "funding check fails") throw Error("429 Too Many Requests");
      return { value: { err: null } };
    },
    async getSignatureStatuses() { return { value: [null] }; },
  };
  const digest = async text => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("hex");
  globalThis.__refundTest = {
    connection,
    connectWallet: async () => ({
      publicKey: main.publicKey,
      signMessage: deterministicSign(new Uint8Array(32)),
      signTransaction: async tx => { tx.sign(main); return tx; },
      signAllTransactions: async txs => txs,
    }),
    readTree: () => tree,
    async commit(signer, files) {
      balances.set(signer.publicKey.toBase58(), balance(signer.publicKey) - 30_000_000);
      tree = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([path, content]) => [path, { hash: await digest(content) }])));
      return { id: "abcdef1234" };
    },
  };
  await mkdir(join(dir, "poiqemon"));
  for (const file of ["poiqemon/chain-save.js", "cartridge.js", "protocol.js", "sram-store.js", "gateway.js"]) {
    await cp(new URL(file, preview), join(dir, file));
  }
  await writeFile(join(dir, "package.json"), '{"type":"module"}');
  await writeFile(join(dir, "chain.js"), "export const { connectWallet, connection } = globalThis.__refundTest;");
  await writeFile(join(dir, "chain-sdk.js"), `
    const world = globalThis.__refundTest;
    export * from ${JSON.stringify(new URL("../../arcade/pages-src/save-burner.mjs", import.meta.url).href)};
    export { batchWallet } from ${JSON.stringify(new URL("./batch-wallet.mjs", import.meta.url).href)};
    export const estimateSaveCost = async () => ({ target: ${target}, rentMin: 329600, needRepoSetup: false });
    export class GitClient {
      constructor({ signer }) { this.signer = signer; }
      commit(name, message, files) { return world.commit(this.signer, files); }
    }
    export const commitTableRef = () => "ref";
    export const readOwnerRepos = async () => [{ name: "nubbies-arcade-saves" }];
    export const readLatestCommit = async () => ({ id: "head", treeTxId: "tree" });
    export const loadTree = async () => world.readTree();
    export const loadBlob = async () => "";
    export const setGatewayUrls = () => {};
  `);

  const savedWindow = globalThis.window;
  const savedLocation = globalThis.location;
  const ram = new Uint8Array(8192).fill(7);
  const game = { getExtRam: () => ram };
  globalThis.location = { origin: "https://nubbies.sol.site" };
  globalThis.window = {
    getEmulator: () => game,
    GB: { currentCart: () => "demo", cartMeta: () => ({ id: "demo", slot: { path: "sram-v1/demo.sav.gz", kind: "sram" } }) },
  };
  try {
    const { openSaveWallet, saveToChain } = await import(pathToFileURL(join(dir, "poiqemon/chain-save.js")).href);
    const wallet = await openSaveWallet(() => {});
    const status = [];
    const save = () => saveToChain(game, wallet, text => status.push(text));

    network = "refund send fails";
    assert.match(await save(), /^Saved on Solana · abcdef12\. .*unused SOL.*again/i);
    assert.match(status.join(), /0\.0560 SOL/);
    assert.ok(balance(burner) > 0);

    t.mock.method(globalThis, "setTimeout", run => { queueMicrotask(run); });
    network = "refund expires";
    assert.match(await save(), /^This checkpoint is already saved\. .*unused SOL.*again/i);
    t.mock.restoreAll();
    assert.ok(balance(burner) > 0);

    network = "up";
    await save();
    assert.equal(balance(burner), 0);
    await save();
    assert.deepEqual(transfers, ["fund", "refund"]);

    ram[0] = 8;
    network = "funding check fails";
    await assert.rejects(save, /429 Too Many Requests/);
    assert.equal(balance(burner), 0);
    network = "up";
    assert.match(await save(), /^Saved on Solana · abcdef12/);
    assert.equal(balance(burner), 0);
    assert.deepEqual(transfers, ["fund", "refund", "fund", "refund", "fund", "refund"]);
  } finally {
    globalThis.window = savedWindow;
    globalThis.location = savedLocation;
    delete globalThis.__refundTest;
    await rm(dir, { recursive: true, force: true });
  }
});
