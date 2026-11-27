"use strict";

// =====================================================================
// app.js — UI glue for binjgb emulator + on-chain Save Center
// Depends on:
//   - binjgb.js + binjgb-simple.js  → Emulator core, exposes window.GB
//     (getExtRam, loadSave, reset) and sets window._gbExtRamDirty when
//     the cart SRAM has been written by the game.
//   - save-chain.js (ES module)      → window.SaveChain (upload/download)
// =====================================================================

// ---------------------------------------------------------------
// Master volume — hook binjgb's AudioContext
// binjgb calls `.connect(ctx.destination)` on audio source nodes.
// We intercept that call at prototype level so every source is routed
// through our GainNode before reaching the destination.
// ---------------------------------------------------------------
const VOLUME_STEPS = [0, 0.25, 0.5, 0.75, 1.0];
let volumeStep = 2; // default 50% — users can turn the dial down if noisy
let _masterGain = null;
let _gbCtx = null;

// Wait for binjgb's AudioContext (Audio.ctx) to be available, then
// hook ONLY that context's destination connections. Limiting to the
// single known ctx avoids interfering with wallet-extension audio etc.
function _ensureMasterGain() {
  if (_masterGain) return _masterGain;
  try {
    if (typeof Audio !== "undefined" && Audio && Audio.ctx) _gbCtx = Audio.ctx;
    if (!_gbCtx) return null;
    _masterGain = _gbCtx.createGain();
    _masterGain.gain.value = VOLUME_STEPS[volumeStep];
    _masterGain.connect(_gbCtx.destination);
    _installHookForCtx(_gbCtx);
    return _masterGain;
  } catch (e) {
    console.warn("[volume] _ensureMasterGain failed:", e);
    return null;
  }
}

function _installHookForCtx(ctx) {
  if (ctx.__gbHooked) return;
  ctx.__gbHooked = true;
  // Prototype may be shared (AudioContext.prototype). Instead of mutating
  // the prototype (risks other contexts), wrap `createBufferSource` so
  // every new source auto-reroutes its `.connect(destination)` to gain.
  const origCreate = ctx.createBufferSource.bind(ctx);
  ctx.createBufferSource = function () {
    const node = origCreate();
    const origConnect = node.connect.bind(node);
    node.connect = function (target, ...rest) {
      if (target === ctx.destination && _masterGain) {
        return origConnect(_masterGain, ...rest);
      }
      return origConnect(target, ...rest);
    };
    return node;
  };
}

// Try to install hook as soon as Audio.ctx is ready. binjgb-simple.js
// creates it at script load time (after DOMContentLoaded-ish); we poll
// briefly just in case.
(function waitForAudioCtx() {
  let tries = 0;
  const t = setInterval(() => {
    if (typeof Audio !== "undefined" && Audio && Audio.ctx) {
      _ensureMasterGain();
      clearInterval(t);
    } else if (++tries > 50) {
      clearInterval(t);
    }
  }, 100);
})();

function setKnobRotation() {
  const knob = document.getElementById("dial-knob");
  if (!knob) return;
  const angle = -135 + (volumeStep * 270 / 4);
  knob.style.transform = `rotate(${angle}deg)`;
}
function applyVolume() {
  const g = _ensureMasterGain();
  if (g) {
    const now = _gbCtx.currentTime || 0;
    try { g.gain.setValueAtTime(VOLUME_STEPS[volumeStep], now); }
    catch { g.gain.value = VOLUME_STEPS[volumeStep]; }
  }
  setKnobRotation();
  const dial=document.getElementById("volume-dial");
  dial.dataset.volume=VOLUME_STEPS[volumeStep];
  dial.dispatchEvent(new CustomEvent("arcadevolume",{detail:VOLUME_STEPS[volumeStep]}));
  console.log("[volume] step=" + volumeStep + " gain=" + VOLUME_STEPS[volumeStep] +
              " masterGain=" + (!!_masterGain) + " ctx=" + (!!_gbCtx));
}
document.getElementById("volume-dial").addEventListener("click", () => {
  _ensureMasterGain();
  if (_gbCtx && _gbCtx.state === "suspended") _gbCtx.resume();
  volumeStep = (volumeStep + 1) % VOLUME_STEPS.length;
  applyVolume();
});
setKnobRotation();

// ---------------------------------------------------------------
// Reset button
// ---------------------------------------------------------------
document.getElementById("reset").addEventListener("click", async () => {
  if (window.GB?.reset) {
    await window.GB.reset();
  }
});

const volumeDial = document.getElementById("volume-dial");
volumeDial.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.stopPropagation();
    volumeDial.click();
  }
});

const saveCenter = document.getElementById("save-center");
const saveStatus = document.getElementById("sc-status");
const saveButton = document.getElementById("sc-save");
const loadButton = document.getElementById("sc-load");
document.getElementById("open-save-center").addEventListener("click", () => {
  const ready = Boolean(window.getEmulator());
  saveButton.disabled = loadButton.disabled = !ready;
  saveStatus.textContent = ready ? "Save or load your progress in this browser." : "Insert a solo cartridge first.";
  saveCenter.showModal();
});

saveButton.addEventListener("click", () => {
  try {
    const game = window.getEmulator();
    if (!game) throw new Error("Cartridge is still loading");
    game.saveState();
    saveStatus.textContent = "Game saved in this browser.";
  } catch {
    saveStatus.textContent = "Could not save the game.";
  }
});

loadButton.addEventListener("click", () => {
  try {
    const loaded = window.getEmulator()?.loadState();
    saveStatus.textContent = loaded ? "Saved game loaded." : "No compatible save found.";
  } catch {
    saveStatus.textContent = "Could not load the saved game.";
  }
});

const arcadeAbout = document.getElementById("arcade-about");
document.getElementById("open-about").addEventListener("click", () => {
  arcadeAbout.showModal();
});
