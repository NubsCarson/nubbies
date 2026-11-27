const backdrop = document.querySelector("#sky");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function syncBackdrop() {
  if (reducedMotion.matches || document.hidden) {
    backdrop.pause();
    return;
  }
  if (!backdrop.hasAttribute("src")) backdrop.src = backdrop.dataset.src;
  void backdrop.play().catch(() => {});
}

reducedMotion.addEventListener("change", syncBackdrop);
document.addEventListener("visibilitychange", syncBackdrop);
syncBackdrop();
