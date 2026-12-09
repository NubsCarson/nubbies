"use strict";

const cartOverlay = document.getElementById("lcd-overlay");
const lcd = cartOverlay.closest(".lcd");
const cartTray = document.getElementById("cart-tray");
const cartBackdrop = document.getElementById("cart-tray-backdrop");
const openCartTray = document.getElementById("open-cart-tray");
const DEFAULT_CONFIG_CARTS = new Set(["marioland", "pacman", "deluxe"]);
const DEFAULT_CART_BINDINGS = [
  ["marioland", 'button[data-cart-id="marioland-rev1"]', "Super Mario Land"],
  ["pacman", 'a[data-link-game="pacman"]', "Pac-Man"],
  ["deluxe", 'a[data-link-game="deluxe"]', "Super Mario Bros. Deluxe"],
];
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
  if (label.dataset.inscribedImageBound === id) return;
  label.dataset.inscribedImageBound = id;
  const fallbackImg = label.querySelector("img");
  void window.readArcadeImage(id).then((dataUrl) => {
    if (!dataUrl || !label.isConnected) return;
    const img = document.createElement("img");
    img.src = dataUrl;
    img.width = 160;
    img.height = 144;
    img.alt = "";
    img.addEventListener("error", () => {
      if (fallbackImg && fallbackImg.getAttribute("src")) {
        fallbackImg.addEventListener("error", () => {
          fallbackImg.replaceWith(buildTextLabel(title));
        }, {once: true});
        img.replaceWith(fallbackImg);
      } else {
        img.replaceWith(buildTextLabel(title));
      }
    }, {once: true});
    label.replaceChildren(img);
  }).catch(() => {});
}

function renderConfiguredCarts(config) {
  const cards = cartTray.querySelector(".cart-tray-cards");
  if (!cards || !config?.cartridges || typeof config.cartridges !== "object") return;
  for (const [id, selector, defaultTitle] of DEFAULT_CART_BINDINGS) {
    const entry = config.cartridges[id];
    if (!entry || typeof entry !== "object") continue;
    const hasImageSig = typeof entry.imageSignature === "string" && IMAGE_SIG_PATTERN.test(entry.imageSignature);
    if (!hasImageSig) continue;
    const card = cards.querySelector(selector);
    const label = card?.querySelector(".cart-label");
    if (!label || label.dataset.inscribedImageBound === id) continue;
    const fallbackTitle = typeof entry.title === "string" && entry.title.trim() ? entry.title.trim() : defaultTitle;
    attachInscribedImage(label, id, fallbackTitle);
  }
  let addedSolo = false;
  for (const [id, entry] of Object.entries(config.cartridges)) {
    if (DEFAULT_CONFIG_CARTS.has(id) || !CART_KEY_PATTERN.test(id) || !entry || typeof entry !== "object") continue;
    if (cards.querySelector('[data-config-cart="' + id + '"]')) continue;
    const canPlaySolo = entry.mode !== "link";
    const isLink = entry.mode === "link" || entry.mode === "solo-and-link";
    const isSoloAndLink = entry.mode === "solo-and-link";
    const title = cartDisplayTitle(id, entry);
    const card = document.createElement(isLink ? "a" : "button");
    card.className = "cart";
    card.dataset.configCart = id;
    if (isLink) {
      card.href = "?game=" + encodeURIComponent(id);
      card.dataset.linkGame = id;
      const linkAria = isSoloAndLink
        ? title + ", free solo or two-player Game Link"
        : title + ", two-player Game Link" + (config.access === "holders" ? ", Nubbies holders" : "");
      card.setAttribute("aria-label", linkAria);
      if (canPlaySolo) addedSolo = true;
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
    if (hasImageSig) {
      label.append(buildTextLabel(title));
      attachInscribedImage(label, id, title);
    } else if (typeof entry.image === "string" && IMAGE_STEM_PATTERN.test(entry.image)) {
      const img = document.createElement("img");
      img.src = "assets/" + entry.image + ".png";
      img.width = 160;
      img.height = 144;
      img.alt = "";
      img.addEventListener("error", () => {
        img.replaceWith(buildTextLabel(title));
      }, {once: true});
      label.append(img);
    } else {
      label.append(buildTextLabel(title));
    }

    const badge = document.createElement("span");
    if (isSoloAndLink) {
      badge.className = "cart-id solo-and-link";
      badge.textContent = "SOLO / 2P";
    } else if (isLink) {
      badge.className = "cart-id";
      badge.textContent = config.access === "holders" ? "2P · HOLDERS" : "2 PLAYERS";
    } else {
      badge.className = "cart-id free-solo";
      badge.textContent = "FREE SOLO";
    }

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

const soloButton = document.getElementById("play-solo");
if (soloButton) {
  soloButton.addEventListener("click", () => void insertSolo(soloButton));
}

let inserting = false;
cartTray.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-cart-id]");
  if (!button || button.disabled || !cartTray.contains(button)) return;
  void insertSolo(button);
});

async function insertSolo(button) {
  const id = button.dataset.cartId || button.dataset.configCart;
  if (inserting || !id) return;
  const linkDialog = document.getElementById("link-dialog");
  if (window.GB.currentCart() === id) {
    if (linkDialog?.open) linkDialog.close();
    else closeTray();
    return;
  }
  if (window.GB.currentCart() && !confirm("Switch cartridges? Save any progress you want to keep first.")) return;
  inserting = true;
  cartOverlay.disabled = true;
  if (linkDialog?.open) linkDialog.close();
  else closeTray();
  const main = cartOverlay.querySelector(".lcd-msg-main"), sub = cartOverlay.querySelector(".lcd-msg-sub");
  main.textContent = "LOADING…";
  sub.textContent = window.arcadeConfig?.cartridges?.[id]?.title || button.getAttribute("aria-label") || button.textContent.trim();
  try {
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
      const loader = window._arcadeModuleLoader || { import: (specifier) => import(specifier) };
      file = await (await loader.import("./library.js")).readGuestCart(id);
    }
    await binjgbPromise;
    await window.GB.insertCart(id, file);
    cartOverlay.hidden = true;
    for (const c of cartTray.querySelectorAll(".cart")) {
      const isInsertedButton = c.matches("button[data-cart-id]") && c.dataset.cartId === id;
      const isInsertedLink = c.matches("a[data-config-cart]") && c.dataset.configCart === id;
      if (c.matches("button[data-cart-id]")) {
        c.disabled = isInsertedButton;
      }
      c.classList.toggle("inserted", isInsertedButton || isInsertedLink);
    }
    window.dispatchEvent(new CustomEvent("arcadecartchange", {detail: window.GB.cartMeta?.() ?? null}));
    openCartTray.blur();
  } catch (error) {
    main.textContent = "INSERT FAILED";
    sub.textContent = error instanceof Error ? error.message : "Choose the cartridge to retry";
  } finally { inserting = false; cartOverlay.disabled = false; }
}
