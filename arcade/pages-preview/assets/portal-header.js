(() => {
  const header = document.getElementById("portal-header");
  if (!header) return;
  const onHome = document.body.dataset.ui === "home";
  const homeLink = document.createElement("a");
  homeLink.className = "portal-nav-home";
  homeLink.href = header.dataset.home || "./home.html";
  homeLink.dataset.soundRoute = "";
  if (onHome) homeLink.setAttribute("aria-current", "page");

  const badge = document.createElement("img");
  badge.src = "assets/portal-badge.webp";
  badge.alt = "";
  badge.width = 30;
  badge.height = 30;

  const name = document.createElement("span");
  name.textContent = onHome ? "Nubbies" : "← Back to Home";
  if (onHome) homeLink.append(badge);
  homeLink.append(name);

  const collection = document.createElement("a");
  collection.className = "portal-nav-collection";
  collection.href = "https://inscribe.codes/?view=nft&c=nubbies";
  collection.textContent = "Mint on inscribe.codes ↗";
  header.append(homeLink, collection);
})();
