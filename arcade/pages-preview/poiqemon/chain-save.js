import { batchWallet, GitClient, readOwnerRepos, readLatestCommit, commitTableRef, loadTree, loadBlob, setGatewayUrls } from "../chain-sdk.js";
import { connectWallet, connection } from "../chain.js?v=holders-1";
import { gatewayEndpoints } from "../gateway.js";

// A binjgb snapshot includes CPU and RAM state. Zo's .sav files contain
// cartridge SRAM and use a different format; keep those slots separate.
export const repoName = "nubbies-arcade-saves";
const marioSlot = "binjgb-v1/49fbd2f61f953d5ef28cab73e357e524c3009ad19fcf30f6a9ee0ae273be41dc.delta-state.gz";
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  x => x.toString(16).padStart(2, "0")).join("");

export async function openSaveWallet(onRequest) {
  const signer = await connectWallet();
  setGatewayUrls(gatewayEndpoints);
  let requests = 0;
  const stopped = new AbortController();
  async function request(transactions, sign) {
    onRequest(++requests, transactions.length);
    try {
      return await sign();
    } catch (error) {
      // The IQ writer can retry a failed RPC call. A wallet refusal ends this
      // action immediately, including any chunks still waiting for a signature.
      const denied = error?.code === 4001 || /reject|denied|cancel/i.test(error?.message || "");
      const reason = denied
        ? new Error("Save canceled. No new checkpoint was published. Earlier confirmed steps may have fees.")
        : error;
      stopped.abort(reason);
      throw reason;
    }
  }
  const signingWallet = batchWallet({
    publicKey: signer.publicKey,
    signTransaction: tx => request([tx], () => signer.signTransaction(tx)),
    signAllTransactions: txs => request(txs, () => signer.signAllTransactions(txs)),
  });
  const client = new GitClient({ connection, signer: signingWallet, speed: "heavy" });
  return { owner: signer.publicKey.toBase58(), client, stopped: stopped.signal };
}

function saveSlot() {
  const cart = window.GB.currentCart();
  if (cart === "marioland-rev1") return marioSlot;
  if (cart === "pokemon-red") return "pokemon-red.sav.gz";
  if (cart === "lsdj") return "lsdj-v940.sav.gz";
  throw Error("Use a browser save for a personal cartridge.");
}

async function gzipBase64(payload) {
  const stream = new Blob([payload]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

async function compressedState(game, slot) {
  if (slot !== marioSlot) {
    const ram = game.getExtRam();
    if (!ram?.length) throw Error("This cartridge has no battery-backed save.");
    return gzipBase64(ram);
  }
  const state = game.snapshot(), base = await window.GB.saveReference();
  if (state.length !== base.length) throw Error("Unsupported snapshot format.");
  const payload = new Uint8Array(32 + state.length);
  payload.set(new Uint8Array(await crypto.subtle.digest("SHA-256", base)));
  for (let i = 0; i < state.length; i++) payload[32 + i] = state[i] ^ base[i];
  return gzipBase64(payload);
}

export async function saveToChain(game, wallet, report) {
  const slot = saveSlot();
  const content = await compressedState(game, slot);
  const compressedBytes = atob(content).length;
  report("Checking the saved checkpoint…", compressedBytes);
  const ref = commitTableRef(wallet.owner, repoName);
  const repos = await readOwnerRepos(wallet.owner);
  if (!repos.some(r => r.name === repoName)) {
    report("Approve creating your save repository in your wallet.", compressedBytes);
    await wallet.client.createRepo({ name: repoName, description: "Nubbies arcade checkpoints", isPublic: false, timestamp: Date.now() });
  }
  const head = await readLatestCommit(ref);
  const tree = head ? await loadTree(head.treeTxId) : {};
  if (tree[slot]?.hash === await digest(content)) return "This checkpoint is already saved.";
  // IQ Git commits a full file tree. Preserve any other games in the repo.
  const files = Object.create(null);
  for (const [path, entry] of Object.entries(tree)) if (path !== slot) {
    const old = await loadBlob(entry.txId);
    if (await digest(old) !== entry.hash) throw Error("Could not verify an existing save file.");
    files[path] = old;
  }
  if ((await readLatestCommit(ref))?.id !== head?.id) throw Error("Your saves changed on another device. Try again.");
  files[slot] = content;
  report("Approve the save in your wallet. Keep this tab open.", compressedBytes);
  if (window.getEmulator() !== game || saveSlot() !== slot) throw Error("Cartridge changed. Save the current game again.");
  const commit = await wallet.client.commit(repoName, "Save " + window.GB.currentCart(), files);
  return "Saved on Solana · " + commit.id.slice(0, 8);
}

export async function loadFromChain(game, wallet, report) {
  report("Looking for your checkpoint…");
  const slot = saveSlot();
  const repos = await readOwnerRepos(wallet.owner);
  let entry;
  for (const name of slot === marioSlot ? [repoName] : [repoName, "gb-saves"]) {
    if (!repos.some(r => r.name === name)) continue;
    const head = await readLatestCommit(commitTableRef(wallet.owner, name));
    if (!head) continue;
    const tree = await loadTree(head.treeTxId);
    entry = tree[slot] || (name === "gb-saves" && tree[slot.replace(/\.gz$/, "")]);
    if (entry) break;
  }
  if (!entry) return "No save for this cartridge in this wallet yet.";
  const encoded = await loadBlob(entry.txId);
  const max = slot === marioSlot ? game.withNewStateFileData((_, buf) => buf.length) : game.getExtRam()?.length;
  if (!max) throw Error("This cartridge has no compatible save data.");
  if (encoded.length > 4 * (max + 1024) || await digest(encoded) !== entry.hash) throw Error("Save verification failed.");
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const payload = new Uint8Array(max + (slot === marioSlot ? 32 : 0));
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value.length > payload.length - offset) { await reader.cancel(); throw Error("Incompatible checkpoint size."); }
    payload.set(value, offset); offset += value.length;
  }
  if (window.getEmulator() !== game || window.arcadeMatch || saveSlot() !== slot || offset !== payload.length) throw Error("The cartridge or save data changed.");
  if (slot !== marioSlot) {
    if (!await window.GB.loadSave(payload)) throw Error("Could not restore cartridge RAM.");
    return "In-game save restored from Solana.";
  }
  const base = await window.GB.saveReference();
  const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", base));
  if (offset !== payload.length || base.length !== max || !fingerprint.every((v,i) => v === payload[i])) {
    throw Error("This checkpoint belongs to a different emulator build.");
  }
  const state = payload.subarray(32);
  for (let i = 0; i < max; i++) state[i] ^= base[i];
  if (window.getEmulator() !== game || window.arcadeMatch || !game.restoreState(state)) {
    throw Error("The cartridge changed or this checkpoint is incompatible.");
  }
  return "Checkpoint restored from Solana.";
}
