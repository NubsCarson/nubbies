import {
  batchWallet,
  deriveSaveKeypair,
  estimateSaveCost,
  GitClient,
  readOwnerRepos,
  readLatestCommit,
  commitTableRef,
  loadTree,
  loadBlob,
  setGatewayUrls,
  sweepBurner,
  topUpBurner,
} from "../chain-sdk.js";
import { connectWallet, connection } from "../chain.js";
import { resolveSaveSlot } from "../cartridge.js";
import { gatewayEndpoints } from "../gateway.js";
import { hasMeaningfulSram, saveMirroredLocalSram } from "../sram-store.js";

// A binjgb snapshot includes CPU and RAM state. Zo's .sav files contain
// cartridge SRAM and use a different format; keep those slots separate.
export const repoName = "nubbies-arcade-saves";
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  x => x.toString(16).padStart(2, "0")).join("");
const isDenied = error => error?.code === 4001 || /reject|denied|cancel/i.test(error?.message || "");

let sessionBurner = null; // In-memory only: { owner, origin, keypair }

export async function openSaveWallet(onRequest) {
  const signer = await connectWallet();
  const owner = signer.publicKey.toBase58();
  const origin = location.origin;
  if (sessionBurner && (sessionBurner.owner !== owner || sessionBurner.origin !== origin)) {
    sessionBurner = null;
  }
  setGatewayUrls(gatewayEndpoints);
  // Initialize git-sdk's Solana connection before any read calls without giving it main-wallet signing access.
  new GitClient({ connection, signer: { publicKey: signer.publicKey }, speed: "heavy" });
  let requests = 0;
  const stopped = new AbortController();
  async function request(transactions, sign) {
    onRequest(++requests, transactions.length);
    try {
      return await sign();
    } catch (error) {
      const reason = isDenied(error)
        ? new Error("Save canceled. No new checkpoint was published.")
        : error;
      stopped.abort(reason);
      throw reason;
    }
  }
  const fundingWallet = batchWallet({
    publicKey: signer.publicKey,
    signTransaction: tx => request([tx], () => signer.signTransaction(tx)),
    signAllTransactions: txs => request(txs, () => signer.signAllTransactions(txs)),
  });
  async function unlockBurner(report, bytes) {
    if (sessionBurner && sessionBurner.owner === owner && sessionBurner.origin === origin) {
      return sessionBurner.keypair;
    }
    if (typeof signer.signMessage !== "function") {
      throw Error("This wallet does not support message signing for arcade save keys.");
    }
    report?.("Sign one message in your wallet to unlock your arcade save key.", bytes);
    try {
      const keypair = await deriveSaveKeypair(signer.signMessage, origin, owner);
      sessionBurner = { owner, origin, keypair };
      return keypair;
    } catch (error) {
      const reason = isDenied(error)
        ? new Error("Save key unlock canceled.")
        : error;
      stopped.abort(reason);
      throw reason;
    }
  }
  return {
    owner,
    publicKey: signer.publicKey,
    canSignMessage: typeof signer.signMessage === "function",
    fundingWallet,
    unlockBurner,
    stopped: stopped.signal,
  };
}

function saveSlot(game) {
  const cart = window.GB.currentCart();
  const meta = window.GB.cartMeta?.();
  if (meta?.id === cart && meta?.slot?.path) {
    return meta.slot;
  }
  const configured = window.arcadeConfig?.cartridges?.[cart];
  return resolveSaveSlot(cart, {
    sha256: configured?.sha256,
    saveMode: configured?.saveMode ?? "auto",
    hasBattery: Boolean(meta?.hasBattery),
    sramBytes: game?.getExtRam?.()?.length ?? meta?.sramBytes ?? 0,
  });
}

async function gzipBase64(payload) {
  const stream = new Blob([payload]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function mirrorLocalSram(ram) {
  const cart = window.GB?.currentCart?.();
  const sha256 = window.GB?.cartSha256?.() ?? window.GB?.cartMeta?.()?.sha256 ?? window.arcadeConfig?.cartridges?.[cart]?.sha256;
  if (!cart || !sha256 || !(ram instanceof Uint8Array) || !hasMeaningfulSram(ram)) return;
  try {
    saveMirroredLocalSram(cart, sha256, ram, window.arcadeConfig?.cartridges);
  } catch {
    // Ignore local storage errors during on-chain save/load mirroring.
  }
}

async function compressedState(game, slot) {
  if (slot.kind === "sram") {
    const ram = game.getExtRam();
    if (!ram?.length) throw Error("This cartridge has no battery-backed save.");
    mirrorLocalSram(ram);
    return gzipBase64(ram);
  }
  const state = game.snapshot(), base = await window.GB.saveReference();
  if (state.length !== base.length) throw Error("Unsupported snapshot format.");
  const payload = new Uint8Array(32 + state.length);
  payload.set(new Uint8Array(await crypto.subtle.digest("SHA-256", base)));
  for (let i = 0; i < state.length; i++) payload[32 + i] = state[i] ^ base[i];
  return gzipBase64(payload);
}

async function returnUnusedSol(burner, wallet) {
  try {
    return await sweepBurner(connection, burner, wallet.publicKey) ? ". Unused SOL returned." : "";
  } catch {
    return ". Could not confirm the return of unused SOL. Save to chain again to retry.";
  }
}

export async function saveToChain(game, wallet, report) {
  const slot = saveSlot(game);
  const slotPath = slot.path;
  const content = await compressedState(game, slot);
  const compressedBytes = atob(content).length;
  const burner = await wallet.unlockBurner(report, compressedBytes);
  const burnerOwner = burner.publicKey.toBase58();
  report("Checking the saved checkpoint...", compressedBytes);
  const ref = commitTableRef(burnerOwner, repoName);
  const repos = await readOwnerRepos(burnerOwner);
  const hasRepo = repos.some(r => r.name === repoName);
  const head = hasRepo ? await readLatestCommit(ref) : null;
  const tree = head ? await loadTree(head.treeTxId) : {};
  if (tree[slotPath]?.hash === await digest(content)) {
    return "This checkpoint is already saved" + (await returnUnusedSol(burner, wallet) || ".");
  }
  // IQ Git commits a full file tree. Preserve any other games in the repo.
  const files = Object.create(null);
  for (const [path, entry] of Object.entries(tree)) if (path !== slotPath) {
    const old = await loadBlob(entry.txId);
    if (await digest(old) !== entry.hash) throw Error("Could not verify an existing save file.");
    files[path] = old;
  }
  if (hasRepo && (await readLatestCommit(ref))?.id !== head?.id) {
    throw Error("Your saves changed on another device. Try again.");
  }
  files[slotPath] = content;
  if (window.getEmulator() !== game || saveSlot(game).path !== slotPath) {
    throw Error("Cartridge changed. Save the current game again.");
  }
  const treeBytes = Object.keys(files).reduce((sum, path) => sum + path.length + 190, 64);
  const estimate = await estimateSaveCost({
    connection,
    burner,
    repoName,
    blobBytes: content.length,
    treeBytes,
    hasRepo,
  });
  report("Approve one funding transfer of up to " + (estimate.target / 1e9).toFixed(4) + " SOL in your wallet. Unused SOL returns automatically.", compressedBytes);
  const client = new GitClient({ connection, signer: burner, speed: "heavy" });
  let commit;
  try {
    await topUpBurner(connection, wallet.fundingWallet, burner.publicKey, estimate.target, estimate.rentMin);
    if (estimate.needRepoSetup) {
      report("Setting up your on-chain save repository...", compressedBytes);
      await client.createRepo({
        name: repoName,
        description: "Nubbies arcade checkpoints",
        isPublic: false,
        timestamp: Date.now(),
      });
    }
    report("Saving checkpoint on Solana...", compressedBytes);
    if (window.getEmulator() !== game || saveSlot(game).path !== slotPath) {
      throw Error("Cartridge changed. Save the current game again.");
    }
    commit = await client.commit(repoName, "Save " + window.GB.currentCart(), files);
  } catch (error) {
    const refund = await returnUnusedSol(burner, wallet);
    throw refund ? Error(error.message.replace(/\.$/, "") + refund, { cause: error }) : error;
  }
  report("Returning unused SOL to your wallet...", compressedBytes);
  return "Saved on Solana · " + commit.id.slice(0, 8) + await returnUnusedSol(burner, wallet);
}

export async function loadFromChain(game, wallet, report) {
  const slot = saveSlot(game);
  const slotPath = slot.path;
  const isDelta = slot.kind === "delta";
  const candidates = [];
  if (wallet.canSignMessage) {
    const burner = await wallet.unlockBurner(report);
    candidates.push({ owner: burner.publicKey.toBase58(), repos: [repoName] });
  }
  candidates.push({ owner: wallet.owner, repos: slot.legacyGbSaves ? [repoName, "gb-saves"] : [repoName] });
  report("Looking for your checkpoint...");
  let entry;
  for (const candidate of candidates) {
    const repos = await readOwnerRepos(candidate.owner);
    for (const name of candidate.repos) {
      if (!repos.some(r => r.name === name)) continue;
      const head = await readLatestCommit(commitTableRef(candidate.owner, name));
      if (!head) continue;
      const tree = await loadTree(head.treeTxId);
      entry = tree[slotPath] || (name === "gb-saves" && slot.legacyGbSaves && tree[slotPath.replace(/\.gz$/, "")]);
      if (entry) break;
    }
    if (entry) break;
  }
  if (!entry) return "No save for this cartridge in this wallet yet.";
  const encoded = await loadBlob(entry.txId);
  const max = isDelta ? game.withNewStateFileData((_, buf) => buf.length) : game.getExtRam()?.length;
  if (!max) throw Error("This cartridge has no compatible save data.");
  if (encoded.length > 4 * (max + 1024) || await digest(encoded) !== entry.hash) throw Error("Save verification failed.");
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const payload = new Uint8Array(max + (isDelta ? 32 : 0));
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value.length > payload.length - offset) { await reader.cancel(); throw Error("Incompatible checkpoint size."); }
    payload.set(value, offset); offset += value.length;
  }
  if (window.getEmulator() !== game || window.arcadeMatch || saveSlot(game).path !== slotPath || offset !== payload.length) throw Error("The cartridge or save data changed.");
  if (!isDelta) {
    if (!await window.GB.loadSave(payload)) throw Error("Could not restore cartridge RAM.");
    mirrorLocalSram(payload);
    return "In-game save restored from Solana.";
  }
  const base = await window.GB.saveReference();
  const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", base));
  if (offset !== payload.length || base.length !== max || !fingerprint.every((v, i) => v === payload[i])) {
    throw Error("This checkpoint belongs to a different emulator build.");
  }
  const state = payload.subarray(32);
  for (let i = 0; i < max; i++) state[i] ^= base[i];
  if (window.getEmulator() !== game || window.arcadeMatch || !game.restoreState(state)) {
    throw Error("The cartridge changed or this checkpoint is incompatible.");
  }
  return "Checkpoint restored from Solana.";
}
