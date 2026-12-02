import assert from "node:assert/strict";
import { prepareMakerStartup } from "./prepare-maker-startup.mjs";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const [inputArg, outputArg] = process.argv.slice(2);
assert(inputArg && outputArg && process.argv.length === 4,
  "Usage: node stage-site-metadata.mjs <bound-pages> <new-output-directory>");
const input = resolve(inputArg);
const output = resolve(outputArg);
const origin = "https://nubbies.sol.site";
const indexPath = ".iqgit/index.json";
const shareImage = "assets/nubbies-share.jpg";
const pngIcon = "assets/nubbies-icon.png";
const icoIcon = "assets/nubbies-favicon.ico";
const sitemap = "nubbies-sitemap.xml";
const shareAlt = "The pixel-art Nubbies logo above three Nubbies and a collage of backgrounds.";

const names = JSON.parse(await readFile(join(input, indexPath), "utf8"));
assert(Array.isArray(names) && new Set(names).size === names.length);
const files = new Map(await Promise.all(names.map(async name => {
  assert(typeof name === "string" && name.split("/").every(part => part && part !== "." && part !== "..") &&
    !name.includes("\\") && name !== indexPath, "Expected a relative, indexed Pages file");
  return [name, await readFile(join(input, name))];
})));
assert(files.has("index.html") && files.has("maker.html"), "Expected the Nubbies homepage and maker");
if (files.has("maker.bundle.gz")) prepareMakerStartup(files);
const hasArcade = files.has("arcade/index.html");
const pages = [{
  file: "index.html",
  path: "/",
  title: hasArcade ? "Nubbies | Solana NFT Collection, PFP Maker & Arcade" : "Nubbies | Solana NFT Collection & PFP Maker",
  description: hasArcade
    ? "6,900 Nubbies on Solana, inspired by limb differences. Make a PFP, play the on-chain arcade, and see how we plan to give back through resale royalties."
    : "6,900 Nubbies on Solana, inspired by limb differences. Make a PFP and see how we plan to give back through resale royalties.",
}, {
  file: "maker.html",
  path: "/maker.html",
  title: "Nubbies PFP Maker",
  description: "Make a Nubbies profile picture, look up any of 6,900 numbered portraits, or save a full-size PNG. Mix hairstyles, hats, outfits, hands, and mobility options.",
}];
if (hasArcade) pages.push({
  file: "arcade/index.html",
  path: "/arcade/index.html",
  title: "Nubbies Arcade | On-Chain Retro Games",
  description: "Play retro games from Solana-hosted cartridges. Start a solo game or invite a friend to a two-player match in your browser.",
});

const escape = value => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
for (const { file, path, title, description } of pages) {
  const canonical = origin + path;
  const arcadePage = file.startsWith("arcade/");
  const assetPrefix = arcadePage ? "../" : "";
  const properties = {
    "og:type": "website", "og:site_name": "Nubbies", "og:locale": "en_US",
    "og:title": title, "og:description": description, "og:url": canonical,
    "og:image": `${origin}/${shareImage}`, "og:image:type": "image/jpeg",
    "og:image:width": "1200", "og:image:height": "630", "og:image:alt": shareAlt,
  };
  const metadata = {
    description, robots: "max-image-preview:large",
    "twitter:card": "summary_large_image", "twitter:site": "@nubsvault", "twitter:title": title,
    "twitter:description": description, "twitter:image": properties["og:image"], "twitter:image:alt": shareAlt,
  };
  const tags = [
    `<title>${escape(title)}</title>`,
    `<link rel="canonical" href="${canonical}">`,
    `<link rel="icon" href="${assetPrefix}${icoIcon}" type="image/x-icon" sizes="16x16 32x32 48x48">`,
    `<link rel="icon" href="${assetPrefix}${pngIcon}" type="image/png" sizes="180x180">`,
    `<link rel="apple-touch-icon" href="${assetPrefix}${pngIcon}" sizes="180x180">`,
    ...Object.entries(metadata).map(([name, value]) => `<meta name="${name}" content="${escape(value)}">`),
    ...Object.entries(properties).map(([name, value]) => `<meta property="${name}" content="${escape(value)}">`),
  ];
  if (path === "/") {
    const website = { "@context": "https://schema.org", "@type": "WebSite", name: "Nubbies", url: canonical, description };
    tags.push(`<script type="application/ld+json">${JSON.stringify(website)}</script>`);
  }

  // The hosted alias is mutable even though the gateway caches assets as immutable.
  const html = files.get(file).toString("utf8").replace(
    /"(assets\/portal-(?:header|footer)\.(?:js|css)|poiqemon\/(?:local\.css|cart\.js))(?:\?v=[a-f0-9]{12})?"/g,
    (reference, asset) => {
      const bytes = files.get((arcadePage ? "arcade/" : "") + asset);
      if (!bytes) return reference;
      const version = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
      return `"${asset}?v=${version}"`;
    });
  assert(/<head>.*?<\/head>/is.test(html), "Missing <head> in " + file);
  const updated = html.replace(/<head>(.*?)<\/head>/is, (_, head) => {
    const clean = head
      .replace(/\n?<!-- Nubbies metadata -->[\s\S]*?<!-- End Nubbies metadata -->\n?/g, "\n")
      .replace(/<title>[^<]*<\/title>/gi, "")
      .replace(/<(?:meta|link)\b[^>]*>/gi, tag =>
        /\b(?:name|property|rel)=(["'])(?:description|robots|og:[^"']+|twitter:[^"']+|canonical|icon|apple-touch-icon)\1/i.test(tag) ? "" : tag);
    return "<head>" + clean.trimEnd() + "\n<!-- Nubbies metadata -->\n" + tags.join("\n") +
      "\n<!-- End Nubbies metadata -->\n</head>";
  });
  files.set(file, Buffer.from(updated));
}
for (const [name, source] of [
  [shareImage, "nubbies-share.jpg"],
  [pngIcon, "nubbies-icon.png"],
  [icoIcon, "favicon.ico"],
]) {
  files.set(name, await readFile(new URL("metadata/" + source, import.meta.url)));
}
files.delete("favicon.ico");
files.delete("sitemap.xml");
files.set("robots.txt", Buffer.from(`User-agent: *\nAllow: /\nSitemap: ${origin}/${sitemap}\n`));
files.set(sitemap, Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  pages.map(page => `  <url><loc>${origin}${page.path}</loc></url>`).join("\n") + "\n</urlset>\n",
));
files.set(indexPath, Buffer.from(JSON.stringify([...files.keys()].sort()) + "\n"));

await mkdir(output);
try {
  for (const [name, bytes] of files) {
    const destination = join(output, name);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: "wx" });
  }
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
console.log(JSON.stringify({ output, pages: pages.map(page => page.path), indexedFiles: files.size - 1 }));
