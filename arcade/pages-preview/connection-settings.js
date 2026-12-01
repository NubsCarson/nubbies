import {configureGateways, gatewayUrl} from "./gateway.js";

const storageKey = "nubbies.connection-settings";
const legacyGatewayKey = "nubbies.gateway-settings";

function rpcUrl(value) {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw Error("Use an HTTPS Solana RPC URL without a username, password or fragment.");
  }
  return url.href;
}

export function configureNetwork({gateway, gatewayFallbacks = [], rpc}, {applyRpc, checkRpc}) {
  const defaults = [gateway, ...gatewayFallbacks].filter(Boolean).map(gatewayUrl);
  let gateways = defaults;
  let override = "";
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    const savedGateways = saved?.gateways ?? JSON.parse(localStorage.getItem(legacyGatewayKey));
    if (Array.isArray(savedGateways)) gateways = savedGateways.slice(0, 4).map(gatewayUrl);
    if (saved?.defaultRpc === rpc && saved.rpc) override = rpcUrl(saved.rpc);
  } catch {
    // Corrupt or inaccessible browser settings leave the configured defaults available.
  }
  configureGateways(gateways);
  applyRpc(override || rpc);

  const dialog = document.getElementById("gateway-settings");
  const primary = document.getElementById("gateway-primary");
  const fallback = document.getElementById("gateway-fallbacks");
  const endpoint = document.getElementById("solana-rpc");
  const status = document.getElementById("gateway-status");
  const save = document.getElementById("gateway-save");
  endpoint.placeholder = new URL(rpc).href;
  let attempt = 0;

  function showSettings() {
    primary.value = gateways[0] ?? "";
    fallback.value = gateways.slice(1).join("\n");
    endpoint.value = override;
  }

  function saveSettings(nextGateways, nextRpc) {
    localStorage.setItem(storageKey, JSON.stringify({gateways: nextGateways, defaultRpc: rpc, rpc: nextRpc}));
    if (nextRpc !== override) applyRpc(nextRpc || rpc);
    configureGateways(nextGateways);
    override = nextRpc;
    gateways = nextGateways;
  }

  document.getElementById("open-gateway-settings").addEventListener("click", () => {
    showSettings();
    status.textContent = "";
    dialog.showModal();
  });
  dialog.addEventListener("close", () => { attempt++; save.disabled = false; });
  document.getElementById("gateway-form").addEventListener("submit", async event => {
    event.preventDefault();
    const current = ++attempt;
    try {
      const urls = [primary.value, ...fallback.value.split("\n")].map(value => value.trim()).filter(Boolean);
      if (urls.length > 4) throw Error("Use one gateway and up to three fallbacks.");
      const nextGateways = [...new Set(urls.map(gatewayUrl))];
      const input = endpoint.value.trim();
      const nextRpc = input ? rpcUrl(input) : "";
      if (nextRpc && nextRpc !== override) {
        save.disabled = true;
        status.textContent = "Checking Solana RPC…";
        await checkRpc(nextRpc);
      }
      if (current !== attempt || !dialog.open) return;
      saveSettings(nextGateways, nextRpc);
      dialog.close();
    } catch (error) {
      if (current === attempt && dialog.open) status.textContent = error.message;
    } finally {
      if (current === attempt) save.disabled = false;
    }
  });
  document.getElementById("gateway-reset").addEventListener("click", () => {
    attempt++;
    save.disabled = false;
    try {
      saveSettings(defaults, "");
      showSettings();
      status.textContent = "Default gateway and RPC restored.";
    } catch (error) { status.textContent = error.message; }
  });
}
