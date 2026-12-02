import assert from "node:assert/strict";
import test from "node:test";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "../../arcade/pages-src/node_modules/@solana/web3.js/lib/index.cjs.js";
import { batchWallet, sameSignedTransaction } from "./batch-wallet.mjs";

const publicKey = { equals: key => key === publicKey };
const transaction = value => ({
  serializeMessage: () => Uint8Array.of(value),
});

test("groups concurrent requests and preserves signed-message order", async () => {
  const prompts = [];
  let active = false;
  const signer = batchWallet({
    publicKey,
    async signTransaction(tx) {
      assert.equal(active, false);
      prompts.push(1);
      return tx;
    },
    async signAllTransactions(txs) {
      assert.equal(active, false);
      active = true;
      await new Promise(resolve => setImmediate(resolve));
      prompts.push(txs.length);
      active = false;
      return txs.map(tx => ({ ...tx, signed: true }));
    },
  });
  const requested = Array.from({ length: 49 }, (_, index) => transaction(index));
  const signed = await Promise.all(requested.map(signer.signTransaction));
  assert.deepEqual(prompts, [24, 24, 1]);
  assert.deepEqual(signed.map(tx => tx.serializeMessage()[0]), requested.map(tx => tx.serializeMessage()[0]));
});

test("one rejection stops queued requests and later SDK retries", async () => {
  const denied = Error("User rejected the batch.");
  let prompts = 0;
  const signer = batchWallet({
    publicKey,
    signAllTransactions: async () => {
      prompts++;
      throw denied;
    },
  });
  const result = await Promise.allSettled(Array.from({ length: 25 }, (_, i) => signer.signTransaction(transaction(i))));
  assert.ok(result.every(reply => reply.status === "rejected" && reply.reason === denied));
  await assert.rejects(signer.signTransaction(transaction(1)), denied);
  assert.equal(prompts, 1);
});

test("rejects reordered messages in a wallet response", async () => {
  const signer = batchWallet({
    publicKey,
    signAllTransactions: async transactions => [...transactions].reverse(),
  });
  await assert.rejects(signer.signAllTransactions([transaction(1), transaction(2)]), /changed or reordered/);
});

test("rejects an account switch while requests are queued", async () => {
  const wallet = { publicKey, signTransaction: () => assert.fail("The changed account must never sign.") };
  const signer = batchWallet(wallet);
  const request = signer.signTransaction(transaction(3));
  wallet.publicKey = { equals: () => false };
  await assert.rejects(request, /selected wallet changed/);
});

test("accepts bounded Solflare ComputeBudget additions while rejecting altered blockhash, recipients, fees, or programs", () => {
  const payer = Keypair.generate().publicKey;
  const blockhash = Keypair.generate().publicKey.toBase58();
  const iqProgram = new PublicKey("9KLLchQVJpGkw4jPuUmnvqESdR7mtNCYr3qS4iQLabs");
  const baseIx = new TransactionInstruction({ programId: iqProgram, keys: [{ pubkey: payer, isSigner: true, isWritable: true }], data: Buffer.from([1, 2, 3, 4]) });
  const makeTx = (ixs, opts = {}) => {
    const tx = new Transaction({ feePayer: opts.payer ?? payer, recentBlockhash: opts.blockhash ?? blockhash });
    for (const ix of ixs) tx.add(ix);
    return tx;
  };
  const requested = makeTx([baseIx]);

  // Real Solflare behavior: appends SetComputeUnitLimit(200_000) + SetComputeUnitPrice(100_000) = 0.00002 SOL
  const withSolflareBudget = makeTx([
    baseIx,
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }),
  ]);
  assert.equal(sameSignedTransaction(requested, withSolflareBudget), true);

  // Real Solflare/Phantom Lighthouse read-only balance guard referencing only existing accounts
  const lighthouse = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
  const withLighthouse = makeTx([
    baseIx,
    ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }),
    new TransactionInstruction({ programId: lighthouse, keys: [{ pubkey: payer, isSigner: true, isWritable: true }], data: Buffer.from([1, 0, 1]) }),
  ]);
  assert.equal(sameSignedTransaction(requested, withLighthouse), true);

  // Rejects Lighthouse guard if it introduces an unknown/unexpected account
  const withLighthouseStranger = makeTx([
    baseIx,
    new TransactionInstruction({ programId: lighthouse, keys: [{ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: false }], data: Buffer.from([1]) }),
  ]);
  assert.equal(sameSignedTransaction(requested, withLighthouseStranger), false);

  // Rejects unexpected fee transfer / recipient
  const withTransfer = makeTx([baseIx, SystemProgram.transfer({ fromPubkey: payer, toPubkey: Keypair.generate().publicKey, lamports: 1000 })]);
  assert.equal(sameSignedTransaction(requested, withTransfer), false);

  // Rejects blockhash swap
  const withOtherHash = makeTx([baseIx, ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 })], { blockhash: Keypair.generate().publicKey.toBase58() });
  assert.equal(sameSignedTransaction(requested, withOtherHash), false);

  // Rejects runaway priority fee (> 0.0005 SOL)
  const withHugeFee = makeTx([
    baseIx,
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2_000_000 }),
  ]);
  assert.equal(sameSignedTransaction(requested, withHugeFee), false);

  // Rejects modified original instruction data
  const alteredIx = new TransactionInstruction({ programId: iqProgram, keys: [{ pubkey: payer, isSigner: true, isWritable: true }], data: Buffer.from([1, 2, 3, 5]) });
  assert.equal(sameSignedTransaction(requested, makeTx([alteredIx])), false);

  // Rejects ComputeBudget addition on a multi-signer tx
  const coSigner = Keypair.generate().publicKey;
  const multiIx = new TransactionInstruction({ programId: iqProgram, keys: [{ pubkey: payer, isSigner: true, isWritable: true }, { pubkey: coSigner, isSigner: true, isWritable: false }], data: Buffer.from([9]) });
  assert.equal(sameSignedTransaction(makeTx([multiIx]), makeTx([multiIx, ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 })])), false);
});
