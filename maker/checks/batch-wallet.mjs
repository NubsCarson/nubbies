const batchSize = 24;
const collectionWindowMs = 150;
const computeBudgetProgram = "ComputeBudget111111111111111111111111111111";
const lighthouseGuardProgram = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
const maxComputeUnits = 1_400_000;
const maxMicroLamportsPerCu = 2_000_000n;
const maxPriorityFeeLamports = 500_000n;
const base58Alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function messageBytes(transaction) {
  return typeof transaction.serializeMessage === "function"
    ? transaction.serializeMessage()
    : transaction.message.serialize();
}

function equalBytes(a, b) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function decodeBase58(text) {
  let value = 0n;
  for (const ch of text) {
    const digit = base58Alphabet.indexOf(ch);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes = [];
  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }
  for (const ch of text) {
    if (ch === "1") bytes.push(0);
    else break;
  }
  return Uint8Array.from(bytes.reverse());
}

function instructionBytes(data) {
  return typeof data === "string" ? decodeBase58(data) : Uint8Array.from(data);
}

function accountRoles(message) {
  const keys = (message.accountKeys ?? message.staticAccountKeys).map(key => key.toBase58());
  const { numRequiredSignatures, numReadonlySignedAccounts, numReadonlyUnsignedAccounts } = message.header;
  const roles = new Map();
  keys.forEach((key, index) => {
    const signer = index < numRequiredSignatures;
    const writable = signer
      ? index < numRequiredSignatures - numReadonlySignedAccounts
      : index < keys.length - numReadonlyUnsignedAccounts;
    roles.set(key, `${signer ? "s" : "n"}${writable ? "w" : "r"}`);
  });
  return { keys, roles };
}

function normalizeInstructions(message, keys) {
  return (message.instructions ?? message.compiledInstructions).map(ix => ({
    program: keys[ix.programIdIndex],
    accounts: [...(ix.accounts ?? ix.accountKeyIndexes)].map(index => keys[index]),
    data: instructionBytes(ix.data),
  }));
}

function sameInstruction(a, b) {
  return a.program === b.program
    && a.accounts.length === b.accounts.length
    && a.accounts.every((account, i) => account === b.accounts[i])
    && a.data !== null && b.data !== null && equalBytes(a.data, b.data);
}

export function sameSignedTransaction(beforeTx, afterTx) {
  if (equalBytes(messageBytes(beforeTx), messageBytes(afterTx))) return true;
  const beforeMsg = beforeTx.compileMessage?.() ?? beforeTx.message;
  const afterMsg = afterTx.compileMessage?.() ?? afterTx.message;
  if (!beforeMsg || !afterMsg) return false;
  if (beforeMsg.addressTableLookups?.length || afterMsg.addressTableLookups?.length) return false;
  if (beforeMsg.recentBlockhash !== afterMsg.recentBlockhash) return false;
  if (beforeMsg.header.numRequiredSignatures !== 1 || afterMsg.header.numRequiredSignatures !== 1) return false;
  if (beforeMsg.header.numReadonlySignedAccounts !== afterMsg.header.numReadonlySignedAccounts) return false;

  const beforeAccounts = accountRoles(beforeMsg);
  const afterAccounts = accountRoles(afterMsg);
  if (beforeAccounts.keys[0] !== afterAccounts.keys[0]) return false;
  for (const [key, role] of beforeAccounts.roles) {
    if (afterAccounts.roles.get(key) !== role) return false;
  }
  for (const [key, role] of afterAccounts.roles) {
    if (beforeAccounts.roles.has(key)) continue;
    if ((key !== computeBudgetProgram && key !== lighthouseGuardProgram) || role !== "nr") return false;
  }

  const beforeIxs = normalizeInstructions(beforeMsg, beforeAccounts.keys);
  const afterIxs = normalizeInstructions(afterMsg, afterAccounts.keys);
  let matchIndex = 0;
  let seenLimit = false;
  let seenPrice = false;
  let computeUnits = 200_000;
  let microLamports = 0n;

  for (const ix of afterIxs) {
    if (matchIndex < beforeIxs.length && sameInstruction(beforeIxs[matchIndex], ix)) {
      matchIndex++;
      continue;
    }
    if (ix.program === lighthouseGuardProgram) {
      if (!ix.data?.length || !ix.accounts.every(account => beforeAccounts.roles.has(account))) return false;
      continue;
    }
    if (ix.program !== computeBudgetProgram || ix.accounts.length !== 0 || !ix.data?.length) return false;
    const view = new DataView(ix.data.buffer, ix.data.byteOffset, ix.data.byteLength);
    if (ix.data[0] === 2 && ix.data.length === 5 && !seenLimit) {
      computeUnits = view.getUint32(1, true);
      if (computeUnits < 1 || computeUnits > maxComputeUnits) return false;
      seenLimit = true;
    } else if (ix.data[0] === 3 && ix.data.length === 9 && !seenPrice) {
      microLamports = view.getBigUint64(1, true);
      if (microLamports > maxMicroLamportsPerCu) return false;
      seenPrice = true;
    } else {
      return false;
    }
  }
  if (matchIndex !== beforeIxs.length) return false;
  const maxFee = (BigInt(computeUnits) * microLamports + 999_999n) / 1_000_000n;
  return maxFee <= maxPriorityFeeLamports;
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
      const signed = transactions.length === 1
        ? [await wallet.signTransaction(transactions[0])]
        : await wallet.signAllTransactions(transactions);
      if (signed.length !== transactions.length) throw Error("The wallet returned an incomplete signature batch.");
      for (const [index, transaction] of signed.entries()) {
        if (!sameSignedTransaction(transactions[index], transaction)) {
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
