import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import iq from "@iqlabs-official/solana-sdk";
import { IQGIT_ROOT_ID, commitTableHint, repoListHint } from "@iqlabs-official/git-sdk";

export const TX_FEE = 5_000;
const WRITE_FEE_INLINE = 1_000_000;
const WRITE_FEE_LINKED = 3_000_000;
const WRITE_FEE_SESSION = 5_000_000;
const CREATE_TABLE_FEE = 3_000_000;
const DB_ROOT_SPACE = 2_133;
const TABLE_SPACE = 2_803;
const INSTRUCTION_TABLE_SPACE = 9;
const USER_STATE_SPACE = 1_146; // 8 + 32 + 4 + 1000 + 4 + 90 + 8
const SESSION_SPACE = 94;
const DB_ROOT_REALLOC_EXTRA = 2_048;
const INLINE_METADATA_HEADROOM = 200;
const SAFETY_BUFFER = 2_000_000;

const encoder = new TextEncoder();

export function saveKeyMessage(origin, owner) {
  return `Nubbies Arcade Save Key\norigin: ${origin}\nwallet: ${owner}`;
}

export function normalizeSignatureBytes(result) {
  const raw = result?.signature ?? result;
  const bytes = raw instanceof Uint8Array
    ? raw
    : ArrayBuffer.isView(raw)
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
      : null;
  if (!bytes?.length) throw Error("Wallet returned an invalid message signature.");
  return bytes;
}

// One deterministic origin-isolated keypair per connected wallet.
// Signature and seed stay in memory only; never log or persist them.
export async function deriveSaveKeypair(signMessage, origin, owner) {
  const signature = normalizeSignatureBytes(
    await signMessage(encoder.encode(saveKeyMessage(origin, owner))),
  );
  const seed = new Uint8Array(await crypto.subtle.digest("SHA-256", signature));
  return Keypair.fromSeed(seed);
}

export function sweepableLamports(balance) {
  return Number.isFinite(balance) && balance > TX_FEE ? balance - TX_FEE : 0;
}

function dbRootReallocBytes(data, extraHintBytes) {
  if (!extraHintBytes) return 0;
  try {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = 8 + 32; // Anchor discriminator + creator pubkey
    for (let list = 0; list < 2; list++) {
      const count = view.getUint32(offset, true);
      offset += 4;
      for (let i = 0; i < count; i++) {
        const len = view.getUint32(offset, true);
        offset += 4 + len;
      }
    }
    const idLen = view.getUint32(offset, true);
    offset += 4 + idLen;
    if (offset > data.length) return DB_ROOT_REALLOC_EXTRA;
    const freeBytes = data.length - offset;
    const minRequired = Math.max(extraHintBytes, 128);
    if (freeBytes >= minRequired) return 0;
    return Math.max(DB_ROOT_REALLOC_EXTRA, minRequired - freeBytes + DB_ROOT_REALLOC_EXTRA);
  } catch {
    return DB_ROOT_REALLOC_EXTRA;
  }
}

function estimateCodeIn(byteLength, profile) {
  const chunks = Math.max(1, Math.ceil(byteLength / profile.chunkSize));
  const inline = chunks === 1 && byteLength <= profile.inlineMaxBytes - INLINE_METADATA_HEADROOM;
  const session = !inline && chunks >= profile.linkedListThreshold;
  const writeFee = session ? WRITE_FEE_SESSION : inline ? WRITE_FEE_INLINE : WRITE_FEE_LINKED;
  const txs = inline ? 1 : chunks + 1;
  return { chunks, txs, writeFee, needsSession: session };
}

export async function estimateSaveCost({
  connection,
  burner,
  repoName,
  blobBytes,
  treeBytes = 256,
  hasRepo = false,
}) {
  const burnerPubkey = burner.publicKey ?? burner;
  const burnerAddr = burnerPubkey.toBase58();
  const rootSeed = iq.utils.toSeedBytes(IQGIT_ROOT_ID);
  const dbRootPda = iq.contract.getDbRootPda(rootSeed);
  const listHint = repoListHint(burnerAddr);
  const commitHint = commitTableHint(burnerAddr, repoName);
  const repoTablePda = iq.contract.getTablePda(dbRootPda, iq.utils.toSeedBytes(listHint));
  const commitTablePda = iq.contract.getTablePda(dbRootPda, iq.utils.toSeedBytes(commitHint));
  const userPda = iq.contract.getUserPda(burnerPubkey);
  const codePda = iq.contract.getCodeAccountPda(burnerPubkey);
  const invPda = iq.contract.getUserInventoryPda(burnerPubkey);

  const [accounts, profile] = await Promise.all([
    connection.getMultipleAccountsInfo([
      dbRootPda,
      repoTablePda,
      commitTablePda,
      userPda,
      codePda,
      invPda,
    ]),
    iq.utils.resolveTxProfile(connection, burner),
  ]);
  for (const account of accounts) {
    if (account && !account.owner.equals(iq.contract.PROGRAM_ID)) {
      throw Error("Unexpected IQ account owner.");
    }
  }
  const [dbRootInfo, repoTableInfo, commitTableInfo, userInfo, codeInfo, invInfo] = accounts;

  const rentCache = new Map();
  const rentFor = async size => {
    if (!rentCache.has(size)) {
      rentCache.set(size, await connection.getMinimumBalanceForRentExemption(size));
    }
    return rentCache.get(size);
  };
  const rentDelta = async (account, size) => {
    if (account && account.data.length >= size) return 0;
    return Math.max(0, (await rentFor(size)) - (account?.lamports || 0));
  };

  const rentMin = await rentFor(0);
  const isV1 = profile.version === "v1";
  const needUserInit = !invInfo;
  const codeNeedsGrow = Boolean(codeInfo) && isV1 && codeInfo.data.length < iq.constants.CODE_ACCOUNT_SPACE;
  const invNeedsGrow = Boolean(invInfo) && isV1 && invInfo.data.length < iq.constants.USER_INVENTORY_SPACE;
  const userRent = (needUserInit || !userInfo ? await rentDelta(userInfo, USER_STATE_SPACE) : 0)
    + (needUserInit || !codeInfo || codeNeedsGrow ? await rentDelta(codeInfo, iq.constants.CODE_ACCOUNT_SPACE) : 0)
    + (needUserInit || invNeedsGrow ? await rentDelta(invInfo, iq.constants.USER_INVENTORY_SPACE) : 0);
  const userTxs = (needUserInit ? 1 : 0) + (!needUserInit && (codeNeedsGrow || invNeedsGrow) ? 1 : 0);

  const needDbRoot = !dbRootInfo;
  const needRepoTable = !repoTableInfo;
  const needCommitTable = !commitTableInfo;
  const needRepoSetup = !hasRepo || needRepoTable || needCommitTable;
  const newTables = (needRepoTable ? 1 : 0) + (needCommitTable ? 1 : 0);

  let dbRootRent = 0;
  if (needDbRoot) {
    dbRootRent = await rentFor(DB_ROOT_SPACE);
  } else if (newTables > 0) {
    const hintSpace = (needRepoTable ? (4 + encoder.encode(listHint).length) * 2 : 0)
      + (needCommitTable ? (4 + encoder.encode(commitHint).length) * 2 : 0);
    const growBy = dbRootReallocBytes(dbRootInfo.data, hintSpace);
    if (growBy > 0) {
      dbRootRent = Math.max(0, (await rentFor(dbRootInfo.data.length + growBy)) - dbRootInfo.lamports);
    }
  }

  const tableRent = newTables > 0
    ? newTables * ((await rentFor(TABLE_SPACE)) + (await rentFor(INSTRUCTION_TABLE_SPACE)))
    : 0;

  const blob = estimateCodeIn(blobBytes, profile);
  const tree = estimateCodeIn(treeBytes, profile);
  const sessionCount = (blob.needsSession ? 1 : 0) + (tree.needsSession ? 1 : 0);
  const sessionRent = sessionCount > 0 ? sessionCount * (await rentFor(SESSION_SPACE)) : 0;

  const rentLamports = userRent + dbRootRent + tableRent + sessionRent;
  const protocolFees = newTables * CREATE_TABLE_FEE
    + (needRepoSetup ? WRITE_FEE_INLINE : 0)
    + blob.writeFee
    + tree.writeFee
    + WRITE_FEE_INLINE;
  const writeTxs = userTxs
    + (needDbRoot ? 1 : 0)
    + newTables
    + (needRepoSetup ? 1 : 0)
    + blob.txs
    + tree.txs
    + 1;
  const networkFees = (writeTxs + 1) * TX_FEE; // include final sweep-back tx
  const target = rentLamports + protocolFees + networkFees + rentMin + SAFETY_BUFFER;

  return {
    profile: profile.version,
    blobChunks: blob.chunks,
    writeTxs,
    needRepoSetup,
    rentMin,
    rentLamports,
    protocolFees,
    networkFees,
    target,
  };
}

export async function confirmLanded(connection, signature, blockhash, lastValidBlockHeight) {
  try {
    const result = await connection.confirmTransaction(
      { signature, blockhash, lastValidBlockHeight },
      "confirmed",
    );
    if (result?.value?.err) {
      throw Error("Transfer " + signature + " failed: " + JSON.stringify(result.value.err));
    }
    return true;
  } catch (error) {
    if (error?.name !== "TransactionExpiredBlockheightExceededError") throw error;
    for (let i = 0; i < 5; i++) {
      const status = (await connection.getSignatureStatuses([signature])).value[0];
      if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
        if (status.err) {
          throw Error("Transfer " + signature + " failed: " + JSON.stringify(status.err));
        }
        return true;
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    return false;
  }
}

async function sendRawWithLogs(connection, signed) {
  try {
    return await connection.sendRawTransaction(signed.serialize());
  } catch (error) {
    let logs = error?.logs;
    if (!logs && typeof error?.getLogs === "function") {
      try { logs = await error.getLogs(connection); } catch {}
    }
    if (logs?.length) {
      error.message = (error.message || "Send failed") + " | logs: " + logs.join(" ; ");
    }
    throw error;
  }
}

export async function topUpBurner(connection, fundingWallet, burnerPubkey, target, rentMin) {
  const existing = await connection.getBalance(burnerPubkey);
  if (existing >= target) return { funded: 0, signature: null };
  const minRent = rentMin ?? await connection.getMinimumBalanceForRentExemption(0);
  const walletBal = await connection.getBalance(fundingWallet.publicKey);
  const initialNeed = target - existing;
  if (walletBal < initialNeed + TX_FEE + minRent) {
    const requiredSol = ((initialNeed + TX_FEE + minRent) / 1e9).toFixed(4);
    const availableSol = (walletBal / 1e9).toFixed(4);
    throw Error(
      `Insufficient SOL in your wallet: need ~${requiredSol} SOL, have ${availableSol} SOL. Fund the wallet and retry.`,
    );
  }
  const expiredTwice = () => Error("Funding transfer expired twice. Nothing was spent; try saving again.");
  for (let attempt = 0; ; attempt++) {
    const shortfall = target - await connection.getBalance(burnerPubkey);
    if (shortfall <= 0) return { funded: 0, signature: null };
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
    const tx = new Transaction({ recentBlockhash: blockhash, feePayer: fundingWallet.publicKey }).add(
      SystemProgram.transfer({
        fromPubkey: fundingWallet.publicKey,
        toPubkey: burnerPubkey,
        lamports: shortfall,
      }),
    );
    const signed = await fundingWallet.signTransaction(tx);
    let signature;
    try {
      signature = await sendRawWithLogs(connection, signed);
    } catch (error) {
      if (!/blockhash not found/i.test(String(error?.message || ""))) throw error;
      if (attempt >= 1) throw expiredTwice();
      continue;
    }
    const landed = await confirmLanded(connection, signature, blockhash, lastValidBlockHeight);
    if (landed || await connection.getBalance(burnerPubkey) >= target) {
      return { funded: shortfall, signature };
    }
    if (attempt >= 1) throw expiredTwice();
  }
}

export async function sweepBurner(connection, burner, toPubkey) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const balance = await connection.getBalance(burner.publicKey);
    const amount = sweepableLamports(balance);
    if (amount <= 0) return 0;
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
    const tx = new Transaction({ recentBlockhash: blockhash, feePayer: burner.publicKey }).add(
      SystemProgram.transfer({
        fromPubkey: burner.publicKey,
        toPubkey,
        lamports: amount,
      }),
    );
    tx.sign(burner);
    let signature;
    try {
      signature = await sendRawWithLogs(connection, tx);
    } catch (error) {
      if (attempt === 0 && /blockhash not found/i.test(String(error?.message || ""))) continue;
      throw error;
    }
    if (await confirmLanded(connection, signature, blockhash, lastValidBlockHeight)) {
      return amount;
    }
  }
  throw Error("Refund transfer expired twice.");
}
