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

const soloFile=document.getElementById("solo-rom-file");
cart.addEventListener("click",()=>{
  if(document.body.dataset.cartridgeSource==="local-file") {
    soloFile.value="";
    soloFile.click();
  } else {
    insertSolo();
  }
});
soloFile.addEventListener("change",()=>{
  if(soloFile.files[0]) insertSolo(soloFile.files[0]);
});

async function insertSolo(file) {
  cart.disabled = true;
  cartOverlay.disabled = true;
  closeTray();
  const main = cartOverlay.querySelector(".lcd-msg-main");
  const sub = cartOverlay.querySelector(".lcd-msg-sub");
  main.textContent = "LOADING…";
  sub.textContent = "Super Mario Land · Rev 1";
  try {
    if(document.body.dataset.cartridgeSource==="inscription"){
      file=await window.readArcadeCart("marioland");
    }
    await binjgbPromise;
    await window.GB.insertCart(cart.dataset.cartId,file);
    cartOverlay.hidden = true;
    cart.classList.add("inserted");
    openCartTray.blur();
  } catch (error) {
    console.error("Cartridge failed to start", error);
    main.textContent = "INSERT FAILED";
    sub.textContent = error instanceof Error ? error.message : "Choose the cartridge to retry";
    cart.disabled = false;
    cartOverlay.disabled = false;
  }
}
