export const SOLANA_MAINNET_CHAIN = "solana:mainnet";
export const WALLET_STORAGE_KEY = "nubbies.selected-wallet";
export const REGISTER_WALLET_EVENT = "wallet-standard:register-wallet";
export const APP_READY_EVENT = "wallet-standard:app-ready";
export const FEATURE_CONNECT = "standard:connect";
export const FEATURE_DISCONNECT = "standard:disconnect";
export const FEATURE_SIGN_TRANSACTION = "solana:signTransaction";
export const FEATURE_SIGN_MESSAGE = "solana:signMessage";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE58_ALPHABET.length; i++) {
  BASE58_MAP[BASE58_ALPHABET.charCodeAt(i)] = i;
}

const MAX_ICON_CHARS = 65536;
const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(?:png|webp|jpeg|jpg|gif|svg\+xml)(?:;charset=[^;,\s]+)?(?:;base64)?,[^\r\n]+$/i;
const encoder = new TextEncoder();

function toUint8Array(value) {
  if (value instanceof Uint8Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return null;
}

export function encodeBase58(input) {
  const bytes = toUint8Array(input);
  if (!bytes) throw Error("Expected byte array for base58 encoding.");
  if (bytes.length === 0) return "";
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) leadingZeros++;
  let value = 0n;
  for (let i = leadingZeros; i < bytes.length; i++) {
    value = (value << 8n) + BigInt(bytes[i]);
  }
  let encoded = "";
  while (value > 0n) {
    const rem = Number(value % 58n);
    encoded = BASE58_ALPHABET[rem] + encoded;
    value /= 58n;
  }
  return "1".repeat(leadingZeros) + encoded;
}

export function decodeBase58(text) {
  if (typeof text !== "string" || text.length === 0) {
    throw Error("Invalid base58 encoding.");
  }
  let leadingOnes = 0;
  while (leadingOnes < text.length && text[leadingOnes] === "1") leadingOnes++;
  let value = 0n;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const digit = code < 128 ? BASE58_MAP[code] : -1;
    if (digit < 0) throw Error("Invalid base58 encoding.");
    value = value * 58n + BigInt(digit);
  }
  const decoded = [];
  while (value > 0n) {
    decoded.push(Number(value & 0xffn));
    value >>= 8n;
  }
  for (let i = 0; i < leadingOnes; i++) decoded.push(0);
  decoded.reverse();
  return Uint8Array.from(decoded);
}

function byteArrayToUint8Array(raw) {
  const direct = toUint8Array(raw);
  if (direct) return direct;
  if (Array.isArray(raw) && raw.length > 0 && raw.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    return Uint8Array.from(raw);
  }
  return null;
}

export function normalizeSignatureBytes(result) {
  const unwrapped = Array.isArray(result) && result.length > 0 && result[0] && typeof result[0] === "object" && "signature" in result[0]
    ? result[0]
    : result;
  const raw = unwrapped && typeof unwrapped === "object" && "signature" in unwrapped
    ? unwrapped.signature
    : unwrapped;
  let bytes = byteArrayToUint8Array(raw);
  if (!bytes && typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        bytes = decodeBase58(trimmed);
      } catch {
        bytes = null;
      }
    }
  }
  if (!bytes || bytes.length === 0) {
    throw Error("Wallet returned an invalid message signature.");
  }
  return new Uint8Array(bytes);
}

export function normalizeSignatureBase58(result) {
  return encodeBase58(normalizeSignatureBytes(result));
}

export function normalizePublicKeyBase58(rawKey) {
  if (!rawKey) throw Error("Wallet returned an invalid Solana public key.");
  if (typeof rawKey === "string") {
    const trimmed = rawKey.trim();
    const bytes = decodeBase58(trimmed);
    if (bytes.length !== 32) throw Error("Wallet returned an invalid Solana public key.");
    return encodeBase58(bytes);
  }
  if (typeof rawKey === "object" && ("address" in rawKey || "publicKey" in rawKey)) {
    let fromPublicKey = null;
    if (rawKey.publicKey !== undefined && rawKey.publicKey !== null) {
      const keyBytes = byteArrayToUint8Array(rawKey.publicKey);
      if (keyBytes) {
        if (keyBytes.length !== 32) throw Error("Wallet returned an invalid Solana public key.");
        fromPublicKey = encodeBase58(keyBytes);
      } else {
        fromPublicKey = normalizePublicKeyBase58(rawKey.publicKey);
      }
    }
    const addrString = typeof rawKey.address === "string" && rawKey.address.trim()
      ? normalizePublicKeyBase58(rawKey.address)
      : null;
    if (fromPublicKey) {
      if (addrString && addrString !== fromPublicKey) {
        throw Error("Wallet account address does not match its public key.");
      }
      return fromPublicKey;
    }
    if (addrString) return addrString;
    throw Error("Wallet returned an invalid Solana public key.");
  }
  if (typeof rawKey.toBytes === "function") {
    const bytes = byteArrayToUint8Array(rawKey.toBytes());
    if (!bytes || bytes.length !== 32) throw Error("Wallet returned an invalid Solana public key.");
    return encodeBase58(bytes);
  }
  if (typeof rawKey.toBase58 === "function") {
    return normalizePublicKeyBase58(rawKey.toBase58());
  }
  const directBytes = byteArrayToUint8Array(rawKey);
  if (directBytes) {
    if (directBytes.length !== 32) throw Error("Wallet returned an invalid Solana public key.");
    return encodeBase58(directBytes);
  }
  if (typeof rawKey.toString === "function" && rawKey.toString !== Object.prototype.toString) {
    return normalizePublicKeyBase58(rawKey.toString());
  }
  throw Error("Wallet returned an invalid Solana public key.");
}

export function sanitizeWalletIcon(icon) {
  if (typeof icon !== "string") return null;
  const trimmed = icon.trim();
  if (!trimmed || trimmed.length > MAX_ICON_CHARS) return null;
  if (!SAFE_DATA_IMAGE_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function canonicalWalletSlug(name) {
  if (typeof name !== "string") return "solana-wallet";
  const normalized = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "solana-wallet";
}

export function walletMonogram(name) {
  const slug = canonicalWalletSlug(name);
  if (slug === "solflare") return "SF";
  if (slug === "phantom") return "PH";
  if (slug === "metamask") return "MM";
  if (slug === "backpack") return "BP";
  if (slug === "coinbase-wallet") return "CB";
  if (slug === "brave-wallet") return "BV";
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return "SL";
}

export function isValidStandardSolanaWallet(wallet, chain = SOLANA_MAINNET_CHAIN) {
  if (!wallet || typeof wallet !== "object") return false;
  if (typeof wallet.name !== "string" || !wallet.name.trim()) return false;
  if (!Array.isArray(wallet.chains) || !wallet.chains.includes(chain)) return false;
  const features = wallet.features;
  if (!features || typeof features !== "object") return false;
  if (typeof features[FEATURE_CONNECT]?.connect !== "function") return false;
  if (typeof features[FEATURE_SIGN_TRANSACTION]?.signTransaction !== "function") return false;
  return true;
}

export function isValidInjectedSolanaProvider(provider) {
  if (!provider || typeof provider !== "object") return false;
  if (typeof provider.connect !== "function") return false;
  if (typeof provider.signTransaction !== "function") return false;
  return true;
}

function detectInjectedName(provider, hint) {
  if (provider?.isSolflare) return "Solflare";
  if (provider?.isPhantom) return "Phantom";
  if (provider?.isBackpack) return "Backpack";
  if (provider?.isMetaMask) return "MetaMask";
  if (provider?.isBraveWallet) return "Brave Wallet";
  if (provider?.isCoinbaseWallet) return "Coinbase Wallet";
  if (provider?.isGlow) return "Glow";
  if (provider?.isTrust) return "Trust Wallet";
  if (provider?.isExodus) return "Exodus";
  if (typeof hint === "string" && hint.trim()) return hint.trim();
  return "Solana Wallet";
}

function isMatchingStandardAccount(account, chain) {
  if (!account || typeof account !== "object") return false;
  if (account.chains !== undefined) {
    if (!Array.isArray(account.chains) || !account.chains.includes(chain)) return false;
  }
  if (Array.isArray(account.features) && account.features.length > 0) {
    if (!account.features.includes(FEATURE_SIGN_TRANSACTION)) return false;
  }
  try {
    normalizePublicKeyBase58(account);
    return true;
  } catch {
    return false;
  }
}

function toMessageBytes(message) {
  if (typeof message === "string") return encoder.encode(message);
  const direct = byteArrayToUint8Array(message);
  if (direct) return new Uint8Array(direct);
  throw Error("Message to sign must be bytes or text.");
}

function isVersionedTransaction(tx) {
  return Boolean(tx && typeof tx === "object" && "version" in tx && typeof tx.serializeMessage !== "function");
}

function serializeTransactionBytes(tx) {
  const direct = toUint8Array(tx);
  if (direct) return new Uint8Array(direct);
  if (!tx || typeof tx !== "object" || typeof tx.serialize !== "function") {
    throw Error("Unsupported Solana transaction object.");
  }
  const raw = isVersionedTransaction(tx)
    ? tx.serialize()
    : tx.serialize({ requireAllSignatures: false, verifySignatures: false });
  const bytes = toUint8Array(raw);
  if (!bytes || bytes.length === 0) {
    throw Error("Could not serialize Solana transaction.");
  }
  return new Uint8Array(bytes);
}

function normalizeTransactionBytes(output) {
  const raw = output && typeof output === "object" && "signedTransaction" in output
    ? output.signedTransaction
    : output;
  let bytes = byteArrayToUint8Array(raw);
  if (!bytes && typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        bytes = decodeBase58(trimmed);
      } catch {
        bytes = null;
      }
    }
  }
  if (!bytes || bytes.length === 0) {
    throw Error("Wallet returned an invalid signed transaction.");
  }
  return new Uint8Array(bytes);
}

function deserializeTransactionBytes(bytes, originalTx, options) {
  if (typeof options?.deserializeTransaction === "function") {
    return options.deserializeTransaction(bytes, originalTx);
  }
  if (isVersionedTransaction(originalTx)) {
    const deserialize = options?.VersionedTransaction?.deserialize ?? originalTx?.constructor?.deserialize;
    if (typeof deserialize === "function") return deserialize(bytes);
  } else {
    const from = options?.Transaction?.from ?? originalTx?.constructor?.from;
    if (typeof from === "function") return from(bytes);
  }
  return {
    signedTransaction: bytes,
    serialize: () => bytes,
  };
}

function createPublicKeyShim(base58) {
  const bytes = decodeBase58(base58);
  return {
    toBase58: () => base58,
    toString: () => base58,
    toBytes: () => new Uint8Array(bytes),
    equals: other => {
      try {
        return normalizePublicKeyBase58(other) === base58;
      } catch {
        return false;
      }
    },
  };
}

function safeLocalStorage(win) {
  try {
    return win?.localStorage ?? (typeof localStorage !== "undefined" ? localStorage : null);
  } catch {
    return null;
  }
}

function dispatchAppReady(win, api) {
  if (!win || typeof win.dispatchEvent !== "function") return;
  try {
    const EventCtor = win.CustomEvent ?? (typeof CustomEvent !== "undefined" ? CustomEvent : null);
    const event = EventCtor
      ? new EventCtor(APP_READY_EVENT, { detail: api, bubbles: false, cancelable: false, composed: false })
      : { type: APP_READY_EVENT, detail: api };
    win.dispatchEvent(event);
  } catch {
    // Ignore host dispatch failures in restricted environments.
  }
}

export function createWalletRegistry({
  win = typeof window !== "undefined" ? window : null,
  storage = safeLocalStorage(win),
  chain = SOLANA_MAINNET_CHAIN,
  storageKey = WALLET_STORAGE_KEY,
} = {}) {
  const standardWallets = [];
  const listeners = new Set();

  function notify() {
    const snapshot = listWallets();
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch {
        // Isolate subscriber errors.
      }
    }
  }

  function register(...wallets) {
    const added = [];
    let changed = false;
    for (const wallet of wallets) {
      if (!isValidStandardSolanaWallet(wallet, chain)) continue;
      if (!standardWallets.includes(wallet)) {
        standardWallets.push(wallet);
        added.push(wallet);
        changed = true;
      }
    }
    if (changed) notify();
    return function unregister() {
      let removed = false;
      for (const wallet of added) {
        const index = standardWallets.indexOf(wallet);
        if (index >= 0) {
          standardWallets.splice(index, 1);
          removed = true;
        }
      }
      if (removed) notify();
    };
  }

  const registerApi = Object.freeze({ register });
  const onRegisterWallet = event => {
    if (typeof event?.detail === "function") {
      try {
        event.detail(registerApi);
      } catch {
        // Ignore misbehaving wallet registrations.
      }
    }
  };

  if (win && typeof win.addEventListener === "function") {
    win.addEventListener(REGISTER_WALLET_EVENT, onRegisterWallet);
  }
  dispatchAppReady(win, registerApi);

  function collectInternalEntries() {
    const entries = [];
    const usedIds = new Set();
    const seenFamilies = new Set();
    const seenProviders = new Set();

    function allocateId(family) {
      if (!usedIds.has(family)) {
        usedIds.add(family);
        return family;
      }
      let n = 2;
      while (usedIds.has(family + "-" + n)) n++;
      const unique = family + "-" + n;
      usedIds.add(unique);
      return unique;
    }

    for (const wallet of standardWallets) {
      if (!isValidStandardSolanaWallet(wallet, chain)) continue;
      const name = wallet.name.trim();
      const family = canonicalWalletSlug(name);
      const id = allocateId(family);
      seenFamilies.add(family);
      entries.push({
        id,
        family,
        name,
        icon: sanitizeWalletIcon(wallet.icon),
        transport: "standard",
        chains: wallet.chains.slice(),
        canSignMessage: typeof wallet.features[FEATURE_SIGN_MESSAGE]?.signMessage === "function",
        target: wallet,
      });
    }

    const injectedCandidates = [];
    if (win) {
      // Check Solflare, Phantom, Backpack, then generic window.solana so Phantom never hides Solflare.
      injectedCandidates.push({ provider: win.solflare, hint: "Solflare" });
      injectedCandidates.push({ provider: win.phantom?.solana, hint: "Phantom" });
      injectedCandidates.push({ provider: win.backpack?.solana ?? win.xnft?.solana, hint: "Backpack" });
      injectedCandidates.push({ provider: win.solana, hint: null });
      if (Array.isArray(win.solana?.providers)) {
        for (const extra of win.solana.providers) {
          injectedCandidates.push({ provider: extra, hint: null });
        }
      }
    }

    for (const { provider, hint } of injectedCandidates) {
      if (!isValidInjectedSolanaProvider(provider)) continue;
      if (seenProviders.has(provider)) continue;
      seenProviders.add(provider);
      const name = detectInjectedName(provider, hint);
      const family = canonicalWalletSlug(name);
      if (seenFamilies.has(family)) continue;
      seenFamilies.add(family);
      const id = allocateId(family);
      entries.push({
        id,
        family,
        name,
        icon: null,
        transport: "injected",
        chains: [chain],
        canSignMessage: typeof provider.signMessage === "function",
        target: provider,
      });
    }

    return entries;
  }

  function toPublicDescriptor(entry) {
    return {
      id: entry.id,
      name: entry.name,
      icon: entry.icon,
      transport: entry.transport,
      chains: entry.chains,
      canSignMessage: entry.canSignMessage,
    };
  }

  function listWallets() {
    return collectInternalEntries().map(toPublicDescriptor);
  }

  function discover() {
    dispatchAppReady(win, registerApi);
    return listWallets();
  }

  function getRememberedId() {
    try {
      const value = storage?.getItem?.(storageKey);
      return typeof value === "string" && value.trim() ? value.trim() : null;
    } catch {
      return null;
    }
  }

  function setRememberedId(id) {
    try {
      if (typeof id === "string" && id.trim()) {
        storage?.setItem?.(storageKey, id.trim());
      }
    } catch {
      // Ignore storage quota or private-mode failures.
    }
  }

  function clearRememberedId() {
    try {
      storage?.removeItem?.(storageKey);
    } catch {
      // Ignore storage failures.
    }
  }

  function resolveDefaultSelection() {
    const wallets = listWallets();
    if (wallets.length === 0) {
      return { wallet: null, needsChoice: false, rememberedId: getRememberedId(), wallets };
    }
    const rememberedId = getRememberedId();
    if (rememberedId) {
      const remembered = wallets.find(item => item.id === rememberedId);
      if (remembered) {
        return { wallet: remembered, needsChoice: false, rememberedId, wallets };
      }
    }
    if (wallets.length === 1) {
      return { wallet: wallets[0], needsChoice: false, rememberedId, wallets };
    }
    return { wallet: null, needsChoice: true, rememberedId, wallets };
  }

  async function connectStandardEntry(entry, options) {
    const wallet = entry.target;
    const requiredChain = options?.chain ?? chain;
    if (!isValidStandardSolanaWallet(wallet, requiredChain)) {
      throw Error(entry.name + " does not support Solana mainnet.");
    }
    const connectResult = await wallet.features[FEATURE_CONNECT].connect();
    const accounts = Array.isArray(connectResult?.accounts) && connectResult.accounts.length
      ? connectResult.accounts
      : Array.isArray(wallet.accounts) ? wallet.accounts : [];
    const account = accounts.find(candidate => isMatchingStandardAccount(candidate, requiredChain));
    if (!account) {
      throw Error("Select a Solana mainnet account in " + entry.name + ".");
    }
    const address = normalizePublicKeyBase58(account);
    const publicKey = typeof options?.PublicKey === "function"
      ? new options.PublicKey(address)
      : createPublicKeyShim(address);

    const signTxFeature = wallet.features[FEATURE_SIGN_TRANSACTION];
    async function signBatch(transactions) {
      if (!Array.isArray(transactions)) {
        throw Error("Expected an array of transactions.");
      }
      if (transactions.length === 0) return [];
      const inputs = transactions.map(tx => ({
        account,
        transaction: serializeTransactionBytes(tx),
        chain: requiredChain,
      }));
      const outputs = await signTxFeature.signTransaction(...inputs);
      if (!Array.isArray(outputs) || outputs.length !== transactions.length) {
        throw Error(entry.name + " returned an incomplete signature response.");
      }
      return outputs.map((output, index) => {
        const signedBytes = normalizeTransactionBytes(output);
        return deserializeTransactionBytes(signedBytes, transactions[index], options);
      });
    }

    const signMessageFeature = wallet.features[FEATURE_SIGN_MESSAGE];
    const accountAllowsSignMessage = !Array.isArray(account.features)
      || account.features.length === 0
      || account.features.includes(FEATURE_SIGN_MESSAGE);
    const signMessage = typeof signMessageFeature?.signMessage === "function" && accountAllowsSignMessage
      ? async message => {
          const outputs = await signMessageFeature.signMessage({
            account,
            message: toMessageBytes(message),
          });
          return normalizeSignatureBytes(outputs);
        }
      : undefined;

    const disconnectFeature = wallet.features[FEATURE_DISCONNECT];
    const disconnect = typeof disconnectFeature?.disconnect === "function"
      ? async () => disconnectFeature.disconnect()
      : undefined;

    return {
      publicKey,
      signTransaction: async transaction => {
        const [signed] = await signBatch([transaction]);
        return signed;
      },
      signAllTransactions: signBatch,
      signMessage,
      disconnect,
      walletId: entry.id,
      walletName: entry.name,
      transport: "standard",
      chain: requiredChain,
    };
  }

  async function connectInjectedEntry(entry, options) {
    const provider = entry.target;
    const requiredChain = options?.chain ?? chain;
    if (!isValidInjectedSolanaProvider(provider)) {
      throw Error(entry.name + " is not ready to sign Solana transactions.");
    }
    const connected = await provider.connect();
    const rawKey = connected?.publicKey ?? provider.publicKey;
    if (!rawKey) {
      throw Error("Select an account in " + entry.name + ".");
    }
    const address = normalizePublicKeyBase58(rawKey);
    const publicKey = typeof options?.PublicKey === "function"
      ? new options.PublicKey(address)
      : createPublicKeyShim(address);

    const signTransaction = async transaction => {
      const signed = await provider.signTransaction(transaction);
      if (!signed) throw Error(entry.name + " did not return a signed transaction.");
      return signed;
    };

    const signAllTransactions = typeof provider.signAllTransactions === "function"
      ? async transactions => {
          if (!Array.isArray(transactions)) throw Error("Expected an array of transactions.");
          if (transactions.length === 0) return [];
          const signed = await provider.signAllTransactions(transactions);
          if (!Array.isArray(signed) || signed.length !== transactions.length) {
            throw Error(entry.name + " returned an incomplete signature batch.");
          }
          return signed;
        }
      : async transactions => {
          if (!Array.isArray(transactions)) throw Error("Expected an array of transactions.");
          const results = [];
          for (const tx of transactions) {
            results.push(await signTransaction(tx));
          }
          return results;
        };

    const signMessage = typeof provider.signMessage === "function"
      ? async message => normalizeSignatureBytes(await provider.signMessage(toMessageBytes(message), "utf8"))
      : undefined;

    const disconnect = typeof provider.disconnect === "function"
      ? async () => provider.disconnect()
      : undefined;

    return {
      publicKey,
      signTransaction,
      signAllTransactions,
      signMessage,
      disconnect,
      walletId: entry.id,
      walletName: entry.name,
      transport: "injected",
      chain: requiredChain,
    };
  }

  async function connect(walletId, options = {}) {
    dispatchAppReady(win, registerApi);
    const entries = collectInternalEntries();
    if (entries.length === 0) {
      throw Error("Open the arcade in a browser with a Solana wallet.");
    }
    let entry = null;
    if (walletId) {
      entry = entries.find(item => item.id === walletId) ?? null;
      if (!entry) {
        throw Error("Selected Solana wallet is not available. Choose another wallet.");
      }
    } else {
      const selection = resolveDefaultSelection();
      if (selection.needsChoice) {
        const err = Error("Choose a Solana wallet to continue.");
        err.code = "WALLET_SELECTION_REQUIRED";
        err.wallets = selection.wallets;
        throw err;
      }
      entry = selection.wallet
        ? entries.find(item => item.id === selection.wallet.id) ?? null
        : null;
    }
    if (!entry) {
      throw Error("Open the arcade in a browser with a Solana wallet.");
    }
    const signer = entry.transport === "standard"
      ? await connectStandardEntry(entry, options)
      : await connectInjectedEntry(entry, options);
    if (options.remember !== false) {
      setRememberedId(entry.id);
    }
    return signer;
  }

  function subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function destroy() {
    listeners.clear();
    if (win && typeof win.removeEventListener === "function") {
      win.removeEventListener(REGISTER_WALLET_EVENT, onRegisterWallet);
    }
  }

  return {
    register,
    discover,
    listWallets,
    getRememberedId,
    setRememberedId,
    clearRememberedId,
    resolveDefaultSelection,
    connect,
    subscribe,
    destroy,
  };
}

export function renderWalletIconElement(doc, wallet) {
  const safeIcon = sanitizeWalletIcon(wallet?.icon);
  if (safeIcon) {
    const img = doc.createElement("img");
    img.className = "wallet-icon";
    img.src = safeIcon;
    img.width = 20;
    img.height = 20;
    img.alt = "";
    img.decoding = "async";
    return img;
  }
  const badge = doc.createElement("span");
  badge.className = "wallet-monogram";
  badge.setAttribute("aria-hidden", "true");
  badge.textContent = walletMonogram(wallet?.name);
  return badge;
}

export function promptWalletDialog(registry, doc = typeof document !== "undefined" ? document : null) {
  if (!doc) return Promise.reject(Error("Choose a Solana wallet to continue."));
  const dialog = doc.getElementById("wallet-dialog");
  const list = doc.getElementById("wallet-dialog-list");
  if (!dialog || !list || typeof dialog.showModal !== "function") {
    return Promise.reject(Error("Choose a Solana wallet to continue."));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, walletId) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      dialog.removeEventListener("close", onClose);
      if (error) reject(error);
      else resolve(walletId);
    };
    const render = wallets => {
      list.replaceChildren();
      if (!wallets.length) {
        const empty = doc.createElement("p");
        empty.className = "wallet-empty";
        empty.textContent = "No Solana wallet found. Install Solflare, Phantom, MetaMask, or Backpack.";
        list.append(empty);
        return;
      }
      const rememberedId = registry.getRememberedId();
      for (const wallet of wallets) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "wallet-option";
        btn.dataset.walletId = wallet.id;
        btn.setAttribute("aria-pressed", String(wallet.id === rememberedId));
        const lead = doc.createElement("span");
        lead.className = "wallet-option-lead";
        lead.append(renderWalletIconElement(doc, wallet));
        const name = doc.createElement("span");
        name.className = "wallet-option-name";
        name.textContent = wallet.name;
        lead.append(name);
        const meta = doc.createElement("span");
        meta.className = "wallet-meta";
        meta.textContent = wallet.id === rememberedId
          ? "Last used"
          : wallet.transport === "standard" ? "Wallet Standard" : "Browser wallet";
        btn.append(lead, meta);
        btn.addEventListener("click", () => {
          registry.setRememberedId(wallet.id);
          dialog.returnValue = wallet.id;
          dialog.close(wallet.id);
        });
        list.append(btn);
      }
    };
    const onClose = () => {
      const chosen = dialog.returnValue;
      dialog.returnValue = "";
      if (chosen) finish(null, chosen);
      else finish(Error("Wallet selection canceled."));
    };
    const unsubscribe = registry.subscribe(render);
    render(registry.discover());
    dialog.addEventListener("close", onClose);
    dialog.returnValue = "";
    if (!dialog.open) dialog.showModal();
  });
}

let defaultRegistry = null;

export function getDefaultWalletRegistry() {
  if (!defaultRegistry) {
    defaultRegistry = createWalletRegistry();
  }
  return defaultRegistry;
}
