"use strict";

const cartOverlay = document.getElementById("lcd-overlay");
const lcd = cartOverlay.closest(".lcd");
const cartTray = document.getElementById("cart-tray");
const cartBackdrop = document.getElementById("cart-tray-backdrop");
const openCartTray = document.getElementById("open-cart-tray");
const DEFAULT_CONFIG_CARTS = new Set(["marioland", "pacman", "deluxe"]);
const CART_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const IMAGE_STEM_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const IMAGE_SIG_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{80,100}$/;
let cartCloseTimer;
let trayOpener = openCartTray;

function openTray(event) {
  trayOpener = event.currentTarget;
  clearTimeout(cartCloseTimer);
  cartTray.hidden = false;
  cartTray.inert = false;
  cartBackdrop.hidden = false;
  requestAnimationFrame(() => {
    if (cartTray.inert) return;
    cartTray.classList.add("show");
    cartBackdrop.classList.add("show");
    const firstFocus = cartTray.querySelector(".cart:not(:disabled)") || document.getElementById("cart-tray-close");
    firstFocus.focus();
  });
}

function closeTray() {
  cartTray.inert = true;
  cartTray.classList.remove("show");
  cartBackdrop.classList.remove("show");
  (trayOpener.disabled ? openCartTray : trayOpener).focus({preventScroll: true});
  clearTimeout(cartCloseTimer);
  cartCloseTimer = setTimeout(() => {
    cartTray.hidden = true;
    cartBackdrop.hidden = true;
  }, 320);
}

openCartTray.addEventListener("click", openTray);
cartOverlay.addEventListener("click", openTray);
lcd.addEventListener("click", (event) => {
  if (cartOverlay.hidden && !openCartTray.hidden &&
      (event.pointerType === "touch" || matchMedia("(pointer: coarse)").matches)) {
    openCartTray.click();
  }
});
cartOverlay.closest(".page-stack").addEventListener("contextmenu", (event) => event.preventDefault());
document.getElementById("cart-tray-close").addEventListener("click", closeTray);
cartBackdrop.addEventListener("click", closeTray);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !cartTray.inert) closeTray();
});

function cartDisplayTitle(id, entry) {
  if (typeof entry?.title === "string" && entry.title.trim()) return entry.title.trim();
  return id.split("-").filter(Boolean).map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
}

function buildTextLabel(title) {
  const span = document.createElement("span");
  span.className = "cart-label-title file-cart-label";
  span.textContent = title;
  return span;
}

function attachInscribedImage(label, id, title) {
  if (typeof window.readArcadeImage !== "function") return;
  void window.readArcadeImage(id).then((dataUrl) => {
    if (!dataUrl || !label.isConnected) return;
    const img = document.createElement("img");
    img.src = dataUrl;
    img.width = 160;
    img.height = 144;
    img.alt = "";
    img.addEventListener("error", () => {
      img.replaceWith(buildTextLabel(title));
    }, {once: true});
    label.replaceChildren(img);
  }).catch(() => {});
}

function renderConfiguredCarts(config) {
  const cards = cartTray.querySelector(".cart-tray-cards");
  if (!cards || !config?.cartridges || typeof config.cartridges !== "object") return;
  let addedSolo = false;
  for (const [id, entry] of Object.entries(config.cartridges)) {
    if (DEFAULT_CONFIG_CARTS.has(id) || !CART_KEY_PATTERN.test(id) || !entry || typeof entry !== "object") continue;
    if (cards.querySelector('[data-config-cart="' + id + '"]')) continue;
    const isLink = entry.mode === "link";
    const title = cartDisplayTitle(id, entry);
    const card = document.createElement(isLink ? "a" : "button");
    card.className = "cart";
    card.dataset.configCart = id;
    if (isLink) {
      card.href = "?game=" + encodeURIComponent(id);
      card.dataset.linkGame = id;
      card.setAttribute("aria-label", title + ", two-player Game Link");
    } else {
      card.type = "button";
      card.dataset.cartId = id;
      card.setAttribute("aria-label", title + ", free solo play");
      addedSolo = true;
    }

    const top = document.createElement("span");
    top.className = "cart-top";
    top.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "cart-label";
    const hasImageSig = typeof entry.imageSignature === "string" && IMAGE_SIG_PATTERN.test(entry.imageSignature);
    if (typeof entry.image === "string" && IMAGE_STEM_PATTERN.test(entry.image)) {
      const img = document.createElement("img");
      img.src = "assets/" + entry.image + ".png";
      img.width = 160;
      img.height = 144;
      img.alt = "";
      img.addEventListener("error", () => {
        img.replaceWith(buildTextLabel(title));
        if (hasImageSig) attachInscribedImage(label, id, title);
      }, {once: true});
      label.append(img);
    } else {
      label.append(buildTextLabel(title));
      if (hasImageSig) attachInscribedImage(label, id, title);
    }

    const badge = document.createElement("span");
    badge.className = isLink ? "cart-id" : "cart-id free-solo";
    badge.textContent = isLink ? (config.access === "holders" ? "2P · HOLDERS" : "2 PLAYERS") : "FREE SOLO";

    card.append(top, label, badge);
    cards.append(card);
  }
  if (addedSolo) {
    const note = cartTray.querySelector(".cart-access-note");
    if (note) {
      const link = document.createElement("a");
      link.href = "https://inscribe.codes/?view=nft&c=nubbies";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Nubbies NFT";
      note.replaceChildren(
        document.createTextNode("Play solo cartridges without a wallet. Two-player games need a "),
        link,
        document.createTextNode(" in each wallet."),
      );
    }
  }
}

window.renderConfiguredCarts = renderConfiguredCarts;
window.addEventListener("arcadeconfig", (event) => renderConfiguredCarts(event.detail));
if (window.arcadeConfig) renderConfiguredCarts(window.arcadeConfig);

let inserting = false;
cartTray.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-cart-id]");
  if (!button || button.disabled || !cartTray.contains(button)) return;
  void insertSolo(button);
});

async function insertSolo(button) {
  if (inserting) return;
  if (window.GB.currentCart() && !confirm("Switch cartridges? Save any progress you want to keep first.")) return;
  inserting = true;
  cartOverlay.disabled = true;
  closeTray();
  const main = cartOverlay.querySelector(".lcd-msg-main"), sub = cartOverlay.querySelector(".lcd-msg-sub");
  main.textContent = "LOADING…";
  sub.textContent = button.getAttribute("aria-label") || button.textContent.trim();
  try {
    const id = button.dataset.cartId;
    const configKey = button.dataset.configCart || (id === "marioland-rev1" ? "marioland" : null);
    let file = null;
    if (id === "marioland-rev1") {
      if (document.body.dataset.cartridgeSource === "inscription") {
        if (typeof window.readArcadeCart !== "function") throw Error("Arcade is still loading. Try again.");
        file = await window.readArcadeCart("marioland");
      }
    } else if (configKey) {
      if (typeof window.readArcadeCart !== "function") throw Error("Arcade is still loading. Try again.");
      file = await window.readArcadeCart(configKey);
    } else {
      file = await (await import("./library.js")).readGuestCart(id);
    }
    await binjgbPromise;
    await window.GB.insertCart(id, file);
    cartOverlay.hidden = true;
    for (const c of cartTray.querySelectorAll("button[data-cart-id]")) {
      const inserted = c === button;
      c.disabled = inserted;
      c.classList.toggle("inserted", inserted);
    }
    window.dispatchEvent(new CustomEvent("arcadecartchange", {detail: window.GB.cartMeta?.() ?? null}));
    openCartTray.blur();
  } catch (error) {
    main.textContent = "INSERT FAILED";
    sub.textContent = error instanceof Error ? error.message : "Choose the cartridge to retry";
  } finally { inserting = false; cartOverlay.disabled = false; }
}
