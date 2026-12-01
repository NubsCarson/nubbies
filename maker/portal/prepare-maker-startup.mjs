// Derive the initial CSS and the verified catalog reader from the exact release
// bundle. The published bundle and art receipts can be reused byte for byte.
import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";

export function prepareMakerStartup(files) {
  const html=files.get("maker.html").toString();
  if (html.includes("assets/maker-layout.css")) return;
  const bytes=gunzipSync(files.get("maker.bundle.gz"));
  const end=4+bytes.readUInt32BE(), rows=JSON.parse(bytes.subarray(4,end));
  const entries=new Map(rows.map(([name,offset,length])=>[name,bytes.subarray(end+offset,end+offset+length)]));
  if (!entries.has("style.css") || !entries.has("art-storage.js") || !entries.has("assets/retro/DepartureMono-Regular.woff2") ||
      !html.includes("const style=document.createElement('style');") || !html.includes("await fetch('maker.bundle.gz')")) return;
  const css=entries.get("style.css").toString().replaceAll("url('assets/retro/DepartureMono-Regular.woff2')","url('DepartureMono-Regular.woff2')")
   .replaceAll("url('assets/retro/wallpaper.webp')","var(--maker-wallpaper, none)");
  assert(!css.includes("url('assets/retro/"));
  const font=entries.get("assets/retro/DepartureMono-Regular.woff2");
  if (files.has("assets/DepartureMono-Regular.woff2")) assert(font.equals(files.get("assets/DepartureMono-Regular.woff2")));
  else files.set("assets/DepartureMono-Regular.woff2", font);
  const reader=entries.get("art-storage.js");
  const resources=new Map([["assets/maker-layout.css",Buffer.from(css)],["assets/maker-storage.js",reader]]);
  const url=name=>name+"?v="+createHash("sha256").update(resources.get(name)).digest("hex").slice(0,12);

  let updated=html.replace("</head>",`<link rel="stylesheet" href="${url("assets/maker-layout.css")}">
<link rel="preload" as="fetch" crossorigin href="maker.bundle.gz">
<link rel="preload" as="fetch" crossorigin href="art-source.json">
<link rel="modulepreload" href="${url("assets/maker-storage.js")}">
</head>`);
  const bootstrap=' const response=await fetch(\'maker.bundle.gz\');';
  assert(updated.includes(bootstrap));
  updated=updated.replace(bootstrap,` const readerURL=new URL("${url("assets/maker-storage.js")}", document.baseURI).href;
 const catalog=(async()=>{
  const [reader,response]=await Promise.all([import(readerURL),fetch('art-source.json')]);
  if(!response.ok)throw Error('Could not read the art catalog.');
  const spec=await response.json();
  const names=['layers.json.gz','thumbs.json.gz','art-settings.json.gz','editions.json.gz','traits.json'];
  await Promise.all(names.filter(name=>spec.art?.['catalog/'+name]).map(name=>reader.readArweave(spec,'catalog/'+name)));
  return spec;
 })();
 // Attach rejection handling while the bundle is still decompressing.
 catalog.catch(()=>{});
${bootstrap}`);
  const start=updated.indexOf(" const style=document.createElement('style');"),finish=updated.indexOf(" for(const file of ['bootstrap.js'])",start);
  assert(start>=0&&finish>start);
  updated=updated.slice(0,start)+` document.documentElement.style.setProperty('--maker-wallpaper','url("'+paths.get('assets/retro/wallpaper.webp')+'")');
 paths.set('art-storage.js',readerURL);
 const spec=await catalog;
 paths.set('art-source.json',URL.createObjectURL(new Blob([JSON.stringify(spec)],{type:'application/json'})));
`+updated.slice(finish);
  updated=updated.replace('<p id="status" class="message" role="status" aria-live="polite"></p>', '<p id="status" class="message" role="status" aria-live="polite">Loading maker…</p>');
  for(const [name,data] of resources) files.set(name,data);
  files.set("maker.html",Buffer.from(updated));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const root = process.argv[2];
  if (!root) throw Error("Usage: node prepare-maker-startup.mjs <local-pages-stage>");
  const index = join(root, ".iqgit/index.json"), names = JSON.parse(await readFile(index));
  const files = new Map(await Promise.all(names.map(async name => [name, await readFile(join(root, name))])));
  const before = new Map(files);
  prepareMakerStartup(files);
  for (const [name, data] of files) if (before.get(name) !== data) await writeFile(join(root, name), data);
  await writeFile(index, JSON.stringify([...files.keys()].sort()) + "\n");
}
