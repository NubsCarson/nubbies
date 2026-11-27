import assert from "node:assert/strict";
import test from "node:test";
import { batchWallet } from "./batch-wallet.mjs";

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
