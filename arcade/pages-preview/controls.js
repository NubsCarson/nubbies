export const joypad = { a:0, b:1, select:2, start:3, right:4, left:5, up:6, down:7 };

const keyboard = {
  KeyX:"a", KeyZ:"b", ShiftLeft:"select", ShiftRight:"select", Enter:"start",
  ArrowRight:"right", ArrowLeft:"left", ArrowUp:"up", ArrowDown:"down",
};
const soloMethods = {
  a:"setJoypA", b:"setJoypB", select:"setJoypSelect", start:"setJoypStart",
  right:"setJoypRight", left:"setJoypLeft", up:"setJoypUp", down:"setJoypDown",
};

export function bindArcadeControls(sendMatchInput) {
  const arcade = document.querySelector(".device");
  const controls = arcade.querySelectorAll("[data-key]");
  const held = new Map();
  let buttons = 0;

  function update() {
    const next = [...held.values()].reduce((mask, key) => mask | (1 << joypad[key]), 0);
    if (buttons === next) return;
    const changed = buttons ^ next;
    buttons = next;
    for (const control of controls) {
      control.classList.toggle("pressed", !!(buttons & (1 << joypad[control.dataset.key])));
    }
    if (changed & buttons) arcade.dispatchEvent(new Event("nubbies:arcade-press", {bubbles:true}));
    if (window.arcadeMatch) {
      sendMatchInput(buttons);
    } else {
      const emulator = window.getEmulator();
      for (const [key, index] of Object.entries(joypad)) {
        const bit = 1 << index;
        if (changed & bit) emulator?.[soloMethods[key]](!!(buttons & bit));
      }
    }
  }

  function release(source) {
    if (held.delete(source)) update();
  }

  function reset() {
    held.clear();
    update();
  }

  function controlsCovered() {
    return document.querySelector("dialog[open], #cart-tray:not([inert])");
  }

  window.addEventListener("keydown", event => {
    if (!(window.arcadeMatch || window.getEmulator()) || controlsCovered() ||
        event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey ||
        event.target.closest?.("input, textarea, select, [contenteditable]")) return;
    let key = keyboard[event.code];
    if (event.code === "Enter" || event.code === "Space") {
      const target = event.target.closest?.("button, a, [role=button]");
      if (target) key = target.dataset.key;
    }
    if (!key) return;
    event.preventDefault();
    if (event.repeat) return;
    held.set(event.code, key);
    update();
  });
  window.addEventListener("keyup", event => {
    if (held.has(event.code)) event.preventDefault();
    release(event.code);
  });
  window.addEventListener("blur", reset);
  document.addEventListener("visibilitychange", () => { if (document.hidden) reset(); });

  arcade.addEventListener("pointerdown", event => {
    const control = event.target.closest("[data-key]");
    if (!control || event.button !== 0 || controlsCovered()) return;
    event.preventDefault();
    control.setPointerCapture(event.pointerId);
    held.set(event.pointerId, control.dataset.key);
    update();
  });
  arcade.addEventListener("pointermove", event => {
    const dpad = event.target.closest(".tp-dpad");
    if (!dpad || !event.target.hasPointerCapture(event.pointerId) ||
        event.pointerType === "mouse" || controlsCovered()) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-key]");
    if (hit && dpad.contains(hit)) held.set(event.pointerId, hit.dataset.key);
    else held.delete(event.pointerId);
    update();
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    arcade.addEventListener(type, event => release(event.pointerId));
  }
  return reset;
}
