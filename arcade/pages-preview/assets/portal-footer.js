(() => {
  const footer = document.getElementById("portal-footer");
  if (!footer) return;
  footer.setAttribute("role", "contentinfo");
  const address = "3S4iLZaixgHMFY7S3jmkG4YQvDupKRzCRiYdicomCRkG";
  const root = document.body.dataset.ui === "arcade" || /\/arcade\//.test(location.pathname) ? "../" : "./";

  footer.innerHTML = `
    <span class="portal-credit">made with love by <a href="https://x.com/nubsvault" target="_blank" rel="noopener noreferrer">nubs</a></span>
    <button id="open-project-info" type="button" aria-haspopup="dialog" aria-controls="portal-info" aria-label="About Nubbies" title="About Nubbies"><span aria-hidden="true">i</span></button>
    <button id="open-project-source" type="button" aria-haspopup="dialog" aria-controls="portal-source" aria-label="View source" title="View source">
      <svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38l-.01-1.49c-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.55 7.55 0 0 1 8 3.86c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48l-.01 2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"/></svg>
    </button>
    <button class="interface-sound" type="button" data-sound-toggle aria-label="Interface sounds" aria-pressed="true"><span class="interface-sound-icon" aria-hidden="true"></span></button>
    <dialog class="portal-info" id="portal-source" aria-labelledby="portal-source-title">
      <div class="portal-info-titlebar">
        <h2 id="portal-source-title">View source</h2>
        <form method="dialog"><button type="submit" class="portal-info-close modal-close" aria-label="Close source menu">×</button></form>
      </div>
      <div class="portal-info-body portal-info-links">
        <a href="https://git.iqlabs.dev/Axo6KLwdT9ecCMMT3DMQTh67xxoiGdpusJwZdVoGJGLW/nubbies-net" target="_blank" rel="noopener noreferrer">On-chain source · IQ Git ↗</a>
        <a href="https://github.com/NubsCarson/nubbies" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
      </div>
    </dialog>
    <dialog class="portal-info" id="portal-info" aria-labelledby="portal-info-title" aria-describedby="portal-info-description">
      <div class="portal-info-titlebar">
        <h2 id="portal-info-title">About Nubbies</h2>
        <form method="dialog"><button type="submit" class="portal-info-close modal-close" aria-label="Close about Nubbies" autofocus>×</button></form>
      </div>
      <div class="portal-info-body">
        <p id="portal-info-description">I grew up with a hand difference, so I made Nubbies. There are 6,900 of them with different hands, outfits, and a whole lot of hats. They're for everyone. I hope people with limb differences see a little of themselves in them.</p>
        <p><a href="${root}maker.html">Make a PFP</a> or <a href="${root}arcade/index.html">play the on-chain arcade</a>. Solo play is open to everyone. Two-player matches require a Nubbie in each wallet.</p>
        <div class="portal-info-links">
          <a href="https://x.com/nubsvault" target="_blank" rel="noopener noreferrer">X <span aria-hidden="true">↗</span></a>
          <a href="https://github.com/NubsCarson" target="_blank" rel="noopener noreferrer">GitHub <span aria-hidden="true">↗</span></a>
          <a class="portal-profile-link" href="https://browser.iqlabs.dev/Axo6KLwdT9ecCMMT3DMQTh67xxoiGdpusJwZdVoGJGLW" target="_blank" rel="noopener noreferrer">IQ Labs profile <span aria-hidden="true">↗</span></a>
        </div>
        <section class="portal-royalties" aria-labelledby="portal-royalties-title">
          <h3 id="portal-royalties-title">Giving back</h3>
          <p>I plan to give some of my resale royalties to groups that support people with limb differences.</p>
          <details class="portal-royalty-list">
            <summary>Organizations we’re considering</summary>
            <ul>
              <li><a href="https://www.shrinerschildrens.org/en/pediatric-care/pediatric-orthotic-and-prosthetic-services" target="_blank" rel="noopener noreferrer">Shriners Children’s</a></li>
              <li><a href="https://luckyfinproject.org/" target="_blank" rel="noopener noreferrer">Lucky Fin Project</a></li>
              <li><a href="https://www.handstolove.org/" target="_blank" rel="noopener noreferrer">Hands to Love</a></li>
              <li><a href="https://www.helpinghandproject.org/" target="_blank" rel="noopener noreferrer">The Helping Hand Project</a></li>
              <li><a href="https://helpinghandsgroup.org/About-Us" target="_blank" rel="noopener noreferrer">Helping Hands Foundation</a></li>
              <li><a href="https://www.shrinerschildrens.org/en/news-and-media/news/2023/08/camp-winning-hands" target="_blank" rel="noopener noreferrer">Camp Winning Hands</a> at Shriners Children's</li>
            </ul>
          </details>
        </section>
        <section class="portal-donation" aria-labelledby="portal-donation-title">
          <div class="portal-donation-heading"><h3 id="portal-donation-title">Support nubs</h3><span>nubs.sns</span></div>
          <p>Send SOL directly to support nubs and the project.</p>
          <code id="wallet-address">${address}</code>
          <button type="button" id="donation-address">Copy wallet address</button>
          <small id="donation-feedback" role="status"></small>
        </section>
      </div>
    </dialog>`;

  const dialog = footer.querySelector("#portal-info");
  const copy = footer.querySelector("#donation-address");
  const addressLine = footer.querySelector("#wallet-address");
  const feedback = footer.querySelector("#donation-feedback");
  const speaker = footer.querySelector("[data-sound-toggle]");
  if (document.getElementById("maker")) speaker.id = "sound-toggle";
  let feedbackTimer;
  let copyVersion = 0;

  function resetCopy() {
    copy.textContent = "Copy wallet address";
    copy.removeAttribute("data-copied");
    feedback.textContent = "";
  }

  for (const button of footer.querySelectorAll('button[aria-haspopup="dialog"]')) {
    const target = document.getElementById(button.getAttribute("aria-controls"));
    button.addEventListener("click", () => target.showModal());
  }
  dialog.addEventListener("close", () => {
    copyVersion++;
    clearTimeout(feedbackTimer);
    resetCopy();
  });
  copy.addEventListener("click", async () => {
    clearTimeout(feedbackTimer);
    const version = ++copyVersion;
    let copied = false;
    try {
      await navigator.clipboard.writeText(address);
      copied = true;
    } catch {}
    if (!dialog.open || version !== copyVersion) return;
    if (copied) {
      copy.textContent = "Copied ✓";
      copy.dataset.copied = "true";
      feedback.textContent = "Address copied.";
    } else {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(addressLine);
        selection.removeAllRanges();
        selection.addRange(range);
        feedback.textContent = "Address selected. Copy to clipboard.";
      } else {
        feedback.textContent = "Copy the displayed address.";
      }
    }
    copy.dispatchEvent(new CustomEvent("nubbies:donation-copy", { bubbles: true, detail: copied }));
    feedbackTimer = setTimeout(resetCopy, 3000);
  });
})();
