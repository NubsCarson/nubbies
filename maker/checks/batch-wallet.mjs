const batchSize = 24;
const collectionWindowMs = 150;

function messageBytes(transaction) {
  return typeof transaction.serializeMessage === "function"
    ? transaction.serializeMessage()
    : transaction.message.serialize();
}

export function batchWallet(wallet) {
  const publicKey = wallet.publicKey;
  const queue = [];
  let timer;
  let active = false;
  let failure;

  function schedule() {
    if (active || !queue.length) return;
    if (queue.length >= batchSize) {
      clearTimeout(timer);
      void flush();
    } else {
      timer ??= setTimeout(flush, collectionWindowMs);
    }
  }

  async function flush() {
    timer = undefined;
    active = true;
    const batch = queue.splice(0, batchSize);
    try {
      if (!wallet.publicKey?.equals(publicKey)) throw Error("The selected wallet changed.");
      const transactions = batch.map(entry => entry.transaction);
      const expected = transactions.map(transaction => Uint8Array.from(messageBytes(transaction)));
      const signed = transactions.length === 1
        ? [await wallet.signTransaction(transactions[0])]
        : await wallet.signAllTransactions(transactions);
      if (signed.length !== expected.length) throw Error("The wallet returned an incomplete signature batch.");
      for (const [index, transaction] of signed.entries()) {
        const actual = messageBytes(transaction);
        if (actual.length !== expected[index].length || !actual.every((byte, i) => byte === expected[index][i])) {
          throw Error("The wallet changed or reordered a transaction.");
        }
      }
      batch.forEach((entry, index) => entry.resolve(signed[index]));
    } catch (error) {
      failure = error instanceof Error ? error : Error(String(error));
      for (const entry of [...batch, ...queue.splice(0)]) entry.reject(failure);
    } finally {
      active = false;
      schedule();
    }
  }

  function signTransaction(transaction) {
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      queue.push({ transaction, resolve, reject });
      schedule();
    });
  }

  return {
    publicKey,
    signTransaction,
    signAllTransactions: transactions => Promise.all(transactions.map(signTransaction)),
  };
}
