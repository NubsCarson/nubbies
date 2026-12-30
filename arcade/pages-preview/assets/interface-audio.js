(() => {
  "use strict";
  const preference = "nubbies-sound";
  const url = new URL(location.href);
  const carried = url.searchParams.get("sound");
  let enabled = true;
  try {
    if (carried === "on" || carried === "off") localStorage.setItem(preference, carried);
    enabled = localStorage.getItem(preference) !== "off";
  } catch {
    if (carried === "off") enabled = false;
  }
  if (carried === "on" || carried === "off") {
    url.searchParams.delete("sound");
    history.replaceState(history.state, "", url);
  }

  const cue = {
    tick: [[910,0,.044,.045,"sine"]],
    focus: [[740,0,.047,.044,"triangle"],[1047,.021,.048,.033,"sine"]],
    click: [[466,0,.06,.071,"triangle"],[330,.015,.055,.034,"sine"]],
    press: [[168,0,.034,.075,"triangle"]],
    tab: [[523,0,.064,.072,"triangle"],[784,.038,.094,.054,"sine"]],
    step: [[587,0,.056,.073,"triangle"],[698,.027,.077,.051,"sine"]],
    slot: [[233,0,.08,.087,"triangle"],[466,.04,.094,.077,"triangle"],[698,.083,.12,.052,"sine"]],
    equip: [[587,0,.08,.093,"triangle"],[880,.044,.11,.064,"sine"]],
    blocked: [[247,0,.086,.075,"triangle"],[175,.052,.095,.048,"triangle"]],
    shuffle: [[392,0,.08,.072,"triangle"],[523,.04,.094,.065,"triangle"],[659,.084,.114,.061,"sine"],[988,.132,.14,.042,"sine"]],
    confirm: [[523,0,.115,.081,"triangle"],[659,.036,.13,.071,"sine"],[1047,.094,.18,.053,"sine"]],
    tray: [[294,0,.085,.075,"triangle"],[440,.042,.099,.061,"triangle"],[659,.083,.12,.053,"sine"]],
    info: [[392,0,.11,.067,"triangle"],[587,.035,.13,.055,"triangle"],[784,.075,.155,.048,"sine"],[1047,.12,.15,.032,"sine"]],
    close: [[659,0,.064,.063,"sine"],[392,.033,.085,.060,"triangle"]],
    launch: [[392,0,.085,.091,"triangle"],[587,.043,.11,.078,"triangle"],[880,.086,.18,.056,"sine"]],
  };
  let audio;
  let output;
  let contact;
  let lastHover = -Infinity;
  const toggles = [...document.querySelectorAll("[data-sound-toggle], #sound-toggle")];
  const arcadeDial = document.getElementById("volume-dial");
  const targets = "button, a[href], summary, select, #lock-limbs, #trait-search, #edition-number, #cart-tray-backdrop, [role=tab], [role=button]";
  const routeLinks = "a[data-sound-route], a.launch, a.maker-home, a.arcade-back";

  function refresh() {
    for (const toggle of toggles) {
      const sounds = arcadeDial ? "game and interface sounds" : "interface sounds";
      toggle.title = (enabled ? "Mute " : "Unmute ") + sounds;
      if (arcadeDial) toggle.setAttribute("aria-label", "Game and interface sounds");
      toggle.setAttribute("aria-pressed", String(enabled));
    }
    for (const route of document.querySelectorAll("a[data-sound-route]")) {
      const next = new URL(route.href);
      next.searchParams.set("sound", enabled ? "on" : "off");
      route.href = next.href;
    }
    if (output) output.gain.value = enabled ? .9 : 0;
    arcadeDial?.dispatchEvent(new CustomEvent("arcadesound", { detail: enabled }));
  }

  function unlock() {
    if (!enabled) return false;
    try {
      const Context = window.AudioContext ?? window.webkitAudioContext;
      if (!Context) return false;
      if (!audio) {
        audio = new Context();
        output = audio.createGain();
        output.gain.value = .9;
        output.connect(audio.destination);
      }
      if (audio.state === "suspended") void audio.resume().catch(() => {});
      return true;
    } catch { return false; }
  }

  function mechanism(now) {
    if (!contact) {
      const length = Math.ceil(audio.sampleRate * .056);
      contact = audio.createBuffer(1, length, audio.sampleRate);
      const samples = contact.getChannelData(0);
      for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
    }
    const source = audio.createBufferSource(), filter = audio.createBiquadFilter(), gain = audio.createGain();
    source.buffer = contact;
    filter.type = "bandpass";
    filter.frequency.value = 1080;
    filter.Q.value = .85;
    gain.gain.value = .09;
    source.connect(filter).connect(gain).connect(output);
    source.start(now);
  }

  function play(effect) {
    if (!enabled || !audio || !output) return false;
    try {
      const now = audio.currentTime;
      if (effect === "tray" || effect === "info" || effect === "close" || effect === "slot" || effect === "press") mechanism(now);
      for (const [frequency,offset,duration,level,type] of cue[effect]) {
        const voice = audio.createOscillator(), envelope = audio.createGain();
        voice.type = type;
        voice.frequency.value = frequency;
        envelope.gain.setValueAtTime(.0001, now + offset);
        envelope.gain.exponentialRampToValueAtTime(level, now + offset + .009);
        envelope.gain.exponentialRampToValueAtTime(.0001, now + offset + duration);
        voice.connect(envelope).connect(output);
        voice.start(now + offset);
        voice.stop(now + offset + duration + .01);
      }
      return true;
    } catch { return false; }
  }

  function control(target) {
    const node = target instanceof Element ? target.closest(targets) : null;
    return node && !node.matches("[data-key], :disabled") && !toggles.includes(node) ? node : null;
  }

  function hover(effect) {
    if (audio?.state !== "running" || performance.now() - lastHover < 105) return;
    if (play(effect)) lastHover = performance.now();
  }

  for (const toggle of toggles) {
    toggle.addEventListener("click", () => {
      enabled = !enabled;
      try { localStorage.setItem(preference, enabled ? "on" : "off"); } catch {}
      refresh();
      if (enabled && unlock()) play("tab");
    });
  }

  document.addEventListener("pointerdown", event => {
    if (event.isTrusted && event.button === 0) unlock();
  }, { passive:true });
  document.addEventListener("pointerup", event => {
    if (event.isTrusted && event.pointerType === "touch" && audio?.state === "suspended") unlock();
  }, { passive:true });
  document.addEventListener("nubbies:arcade-press", () => {
    if (unlock()) play("press");
  });
  document.addEventListener("keydown", event => {
    if (!event.isTrusted) return;
    if (event.key === "Enter" || event.key === " ") unlock();
    if (event.key === "Escape" && document.querySelector("#cart-tray:not([inert])") && unlock()) play("close");
  }, true);
  document.addEventListener("pointerover", event => {
    if (event.pointerType !== "mouse") return;
    const target = control(event.target);
    if (target && target.id !== "cart-tray-backdrop" && !target.contains(event.relatedTarget)) hover("tick");
  });
  document.addEventListener("focusin", event => {
    if (event.target.matches(":focus-visible") && control(event.target)) hover("focus");
  });
  // Read the activated control before the game's handler can disable or hide it.
  document.addEventListener("click", event => {
    const button = control(event.target);
    if (!button || button.matches("select, input, #edition-go, #donation-address") || !unlock()) return;
    let effect = "click";
    if (button.matches('[aria-disabled="true"]')) effect = "blocked";
    else if (button.matches(".trait-option,#apply-outfit-set")) effect = "equip";
    else if (button.matches("#shuffle")) effect = "shuffle";
    else if (button.matches("#trait-prev,#trait-next")) effect = "step";
    else if (button.matches(".cart,#create-link,#join-link")) effect = "slot";
    else if (button.matches("#save,#copy-look,#sc-save,#sc-load,#copy-link,#gateway-save")) effect = "confirm";
    else if (button.matches("#open-project-info,#open-project-source")) effect = "info";
    else if (button.matches("#open-cart-tray,#lcd-overlay,#open-save-center,#open-gateway-settings,#open-about")) effect = "tray";
    else if (button.matches("#cart-tray-close,#cart-tray-backdrop,.modal-close,#leave-match,#reset,#gateway-reset")) effect = "close";
    else if (button.matches("[role=tab],[data-family],#subgroups button,summary")) effect = "tab";
    else if (button.matches(routeLinks)) effect = "launch";
    play(effect);
  }, true);

  // Let the app handle its click first. Only delay ordinary portal navigation
  // long enough for the opening notes to be audible.
  document.addEventListener("click", event => {
    const link = control(event.target);
    if (!enabled || audio?.state !== "running" || !link?.matches(routeLinks) || event.defaultPrevented ||
        event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
        (link.target && link.target !== "_self")) return;
    event.preventDefault();
    setTimeout(() => location.assign(link.href), 145);
  });
  document.addEventListener("submit", event => {
    if (event.target.id === "edition-form" && unlock()) play("confirm");
  }, true);
  document.addEventListener("invalid", event => {
    if (event.target.id === "edition-number" && unlock()) play("blocked");
  }, true);
  document.addEventListener("cancel", event => {
    if (event.target instanceof HTMLDialogElement && unlock()) play("close");
  }, true);
  document.addEventListener("nubbies:donation-copy", event => {
    if (unlock()) play(event.detail ? "confirm" : "blocked");
  });
  document.addEventListener("change", event => {
    const field = event.target;
    if (field.matches("#maker select, #lock-limbs") && unlock())
      play(field.tagName === "SELECT" ? "equip" : "tab");
  });

  addEventListener("storage", event => {
    if (event.key !== preference) return;
    enabled = event.newValue !== "off";
    refresh();
  });
  refresh();
})();
