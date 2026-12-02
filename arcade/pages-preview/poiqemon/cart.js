"use strict";

const cartOverlay = document.getElementById("lcd-overlay");
const lcd = cartOverlay.closest(".lcd");
const cartTray = document.getElementById("cart-tray");
const cartBackdrop = document.getElementById("cart-tray-backdrop");
const openCartTray = document.getElementById("open-cart-tray");
const cart = cartTray.querySelector("[data-cart-id]");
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
    (cart.disabled ? document.getElementById("cart-tray-close") : cart).focus();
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

const soloFile = document.getElementById("solo-rom-file");
let inserting = false, fileTarget;
for (const button of cartTray.querySelectorAll("[data-cart-id]")) {
  button.addEventListener("click", () => {
    if (button.dataset.cartId === "personal" || (button === cart && document.body.dataset.cartridgeSource === "local-file")) {
      fileTarget = button; soloFile.value = ""; soloFile.click();
    } else void insertSolo(button);
  });
}
soloFile.addEventListener("change", () => {
  if (fileTarget && soloFile.files[0]) void insertSolo(fileTarget, soloFile.files[0]);
});

async function insertSolo(button, file) {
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
    if (!file && id !== "marioland-rev1") file = await (await import("./library.js")).readGuestCart(id);
    else if (!file && document.body.dataset.cartridgeSource === "inscription") file = await window.readArcadeCart("marioland");
    await binjgbPromise;
    await window.GB.insertCart(id, file);
    cartOverlay.hidden = true;
    for (const c of cartTray.querySelectorAll("[data-cart-id]")) {
      const inserted = c === button && id !== "personal"; c.disabled = inserted; c.classList.toggle("inserted", inserted);
    }
    openCartTray.blur();
  } catch (error) {
    main.textContent = "INSERT FAILED";
    sub.textContent = error instanceof Error ? error.message : "Choose the cartridge to retry";
  } finally { inserting = false; cartOverlay.disabled = false; }
}
