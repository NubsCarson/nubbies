const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFile, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const preview = join(__dirname, "../pages-preview");
const mainnetGenesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 0 && args.length !== 2) {
    throw Error("Usage: node verify-public-holder-rpc.cjs [PUBLIC_CONFIG_JSON KNOWN_CORE_ASSET]");
  }
  const example = JSON.parse(await readFile(join(__dirname, "config.public.example.json"), "utf8"));
  const { publicUrl } = await import("./public-config.mjs");
  const input = args.length ? JSON.parse(await readFile(args[0], "utf8")) : {
    ...example, access: "holders", collection: "4J7m8EPgWuymbJJ6E4FpXS6Yxu55JN2DauivAS7UxFzD",
  };
  if (input.access === "open") throw Error("Use a holder-gated config for this check.");
  if (input.test !== false) throw Error("Use a public config with test set to false.");
  const configuredRpc = publicUrl(input.rpc, "https:").href;
  publicUrl(input.gateway, "https:");
  if (input.wsEndpoint) publicUrl(input.wsEndpoint, "wss:");
  const { coreProgramId } = await import(pathToFileURL(join(preview, "protocol.js")));
  const { Connection, Keypair, PublicKey } = await import(pathToFileURL(join(preview, "chain-sdk.js")));
  const fixtureAsset = new PublicKey(args[1] ?? "4yZS1JDnwy2bwMK7Ewc4qxBEi1jhzhSKgi9MhiEcFTmh").toBase58();
  const fixtureCollection = new PublicKey(input.collection).toBase58();
  const chain = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
  assert.equal(await chain.getGenesisHash(), mainnetGenesis);
  const account = await chain.getAccountInfo(new PublicKey(fixtureAsset), "confirmed");
  assert(account?.owner.equals(new PublicKey(coreProgramId)));
  assert(account.data.length >= 66 && account.data[0] === 1 && account.data[33] === 2);
  assert.equal(new PublicKey(account.data.subarray(34, 66)).toBase58(), fixtureCollection,
    "The known asset must belong to the collection in the supplied configuration.");
  const holder = new PublicKey(account.data.subarray(1, 33)).toBase58();
  const outsider = Keypair.generate().publicKey.toBase58();
  const names = ["chain.js", "chain-sdk.js", "connection-settings.js", "gateway.js", "cartridge.js", "protocol.js", "replies.js"];
  const modules = new Map(await Promise.all(names.map(async name => [name, await readFile(join(preview, name))])));
  const browser = await chromium.launch({ channel: "chrome" });
  const results = [];
  try {
    const providers = args.length ? [configuredRpc] : [
      configuredRpc, "https://api.mainnet.solana.com", "https://solana-rpc.publicnode.com",
      "https://solana.drpc.org", "https://docs-demo.solana-mainnet.quiknode.pro/",
    ];
    for (const endpoint of providers) {
      const rpc = new URL(endpoint);
      assert.equal(rpc.protocol, "https:");
      const config = { ...input, rpc: rpc.href, collection: fixtureCollection };
      for (const site of ["https://browser.iqlabs.dev", "https://gateway.iqlabs.dev"]) {
        const page = await browser.newPage();
        try {
          const prefix = "/site/" + "7".repeat(88) + "/";
          const readMethods = [];
          const disallowed = [];
          await page.route("**/*", route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin === site && url.pathname.startsWith(prefix)) {
              const file = url.pathname.slice(prefix.length);
              if (file === "index.html") return route.fulfill({
                contentType: "text/html",
                body: '<!doctype html><title>Holder RPC rehearsal</title>' +
                  '<form id="gateway-form"><input id="gateway-primary"><textarea id="gateway-fallbacks"></textarea>' +
                  '<input id="solana-rpc"><p id="gateway-status"></p></form>' +
                  '<dialog id="gateway-settings"></dialog><button id="open-gateway-settings"></button>' +
                  '<button id="gateway-save"></button><button id="gateway-reset"></button>',
              });
              if (file === "config.json") return route.fulfill({ json: config });
              if (modules.has(file)) return route.fulfill({ contentType: "application/javascript", body: modules.get(file) });
            }
            if (url.href === rpc.href) {
              if (request.method() === "OPTIONS") return route.continue();
              const method = request.method() === "POST" && request.postDataJSON()?.method;
              if (["getProgramAccounts", "getAccountInfo", "getGenesisHash"].includes(method)) {
                readMethods.push(method);
                return route.continue();
              }
            }
            if (url.origin === site && url.pathname === "/favicon.ico") return route.fulfill({ status: 204 });
            disallowed.push(request.method() + " " + url.origin + url.pathname);
            return route.abort();
          });
          await page.goto(site + prefix + "index.html");
          const verification = await page.evaluate(async ({ holder, outsider, fixtureAsset, fixtureCollection, coreProgramId, mainnetGenesis }) => {
            const { config, connectPlayer } = await import("./chain.js");
            const { PublicKey } = await import("./chain-sdk.js");
            async function probe(method, params, check) {
              try {
                const response = await fetch(config.rpc, {
                  method: "POST", headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
                  signal: AbortSignal.timeout(10000),
                });
                if (!response.ok) return { httpStatus: response.status };
                const { error, result } = await response.json();
                return error ? { rpcError: error.code } : { matches: check(result) };
              } catch (error) {
                return { error: error.name };
              }
            }
            const genesis = await probe("getGenesisHash", [], value => value === mainnetGenesis);
            const directAccount = await probe("getAccountInfo", [fixtureAsset, {
              commitment: "confirmed", encoding: "base64", dataSlice: { offset: 0, length: 66 },
            }], result => {
              const account = result?.value;
              if (account?.owner !== coreProgramId || account.data?.[1] !== "base64") return false;
              const data = Uint8Array.from(atob(account.data[0]), char => char.charCodeAt(0));
              return data.length === 66 && data[0] === 1 && data[33] === 2 &&
                new PublicKey(data.subarray(1, 33)).toBase58() === holder &&
                new PublicKey(data.subarray(34, 66)).toBase58() === fixtureCollection;
            });
            let signCalls = 0;
            const denySigning = () => { signCalls++; throw Error("Signing is disabled in read-only QA"); };
            let selected = holder;
            window.solana = {
              connect: async () => ({ publicKey: selected }),
              signTransaction: denySigning,
              signAllTransactions: denySigning,
            };
            async function checkHolder(address) {
              selected = address;
              try { const player = await connectPlayer(fixtureAsset);
                return player.publicKey.toBase58() === address && player.nubbie === fixtureAsset; }
              catch (error) { return (error.cause ?? error).message.split("\n")[0]; }
            }
            const allowed = await checkHolder(holder);
            const refusal = await checkHolder(outsider);
            return { allowed, refusal, signCalls, genesis, directAccount };
          }, { holder, outsider, fixtureAsset, fixtureCollection, coreProgramId, mainnetGenesis });
          assert.deepEqual(disallowed, []);
          assert.equal(verification.signCalls, 0);
          const knownHolderAllowed = verification.allowed === true;
          const outsiderRejected = verification.refusal === "This wallet does not own that Nubbie.";
          const state = knownHolderAllowed && outsiderRejected && verification.genesis.matches ? "PASS" : "FAIL";
          results.push({ rpc: rpc.href, site, state, knownHolderAllowed, outsiderRejected, ...verification, readMethods });
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
  }

  const report = {
    checkedAtUTC: new Date().toISOString(), fixtureCollection, fixtureAsset,
    mode: args.length ? "configured" : "public-matrix",
    configuredRpc,
    configuredRpcPassed: results.filter(item => item.rpc === configuredRpc).every(item => item.state === "PASS"),
    testedChainSourceSha256: createHash("sha256").update(modules.get("chain.js")).digest("hex"),
    syntheticWebsiteOrigins: true, walletExtensionUsed: false, results, mainnetWrites: 0,
  };
  const receipt = args.length ? "configured-holder-rpc-receipt.json" : "public-holder-rpc-receipt.json";
  await writeFile(join(__dirname, receipt), JSON.stringify(report, null, 2) + "\n");
  console.log(report);
  if (args.length && !report.configuredRpcPassed) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
