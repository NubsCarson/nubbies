# Nubbies

Nubbies is a portrait maker and handheld arcade built with IQ Labs on Solana. [Open Nubbies](https://nubbies.sol.site/) or [play the arcade](https://nubbies.sol.site/arcade/index.html).

Mint a numbered Nubbie on [inscribe.codes](https://inscribe.codes/?view=nft&c=nubbies). The Core collection address is `4J7m8EPgWuymbJJ6E4FpXS6Yxu55JN2DauivAS7UxFzD`. The PFP maker and solo arcade are public. Each player in a Game Link match connects a wallet that holds a Nubbie. If wallet indexing is unavailable, enter the NFT asset address shown in your wallet. Both peers check the Core account on Solana when reading each other’s signed connection records.

- `maker/src` contains the browser renderer. The live maker reads its artwork packs from Arweave.
- `arcade/pages-preview` contains the cabinet UI, controls, and multiplayer client. The live arcade reads cartridges from Solana through the IQ gateway.
- `collection/pipeline` contains the tools for assembling the 6,900 numbered portraits.

This source snapshot excludes cartridge ROMs, title screens, artwork, cabinet images, compiled runtimes, and production release inputs.

## Local checks

Use Node.js 24 or later.

```sh
node --test maker/checks/batch-wallet.test.mjs maker/checks/bind-arweave-receipts.test.mjs maker/checks/save-burner.test.mjs arcade/pages-src/replies.test.mjs
```

Build the browser SDK with `npm ci` followed by `npm run build:sdk` in `arcade/pages-src`. To run the full arcade stager, supply the runtime and interface files listed in [the stager](arcade/pages-src/stage-public.mjs) and your own configuration based on [the example](arcade/pages-src/config.public.example.json). The stager accepts optional title artwork separately. The maker and collection builds require separately supplied art kits.

For the live holder check, build the browser SDK, make Playwright and Chrome available, then run the following from the repo root. The check reads the current owner of a real Core NFT and tests an unrelated wallet without signing.

```sh
node arcade/pages-src/verify-public-holder-rpc.cjs arcade/pages-src/config.public.example.json 4yZS1JDnwy2bwMK7Ewc4qxBEi1jhzhSKgi9MhiEcFTmh
```

## Rights and credits

First-party Nubbies source and artwork retain their existing rights. See the [arcade notices](arcade/pages-preview/THIRD_PARTY_NOTICES.cartouche.txt) for upstream component attributions and licenses. Those upstream notices describe the upstream project's own distributions.

Zo created the original [PoiQemon arcade](https://browser.iqlabs.dev/4Af6hgPT1TasKGMPXH9mP2dBynYQVwUtFV3e3RGMY9uo/). King Terry inspired holder play. See the [component and artwork credits](arcade/pages-preview/NOTICE.md).


## Local arcade changes

The tray has three cartridges: Super Mario Land, Pac-Man, and Super Mario Bros. Deluxe. The link below them opens Zo’s original PoiQemon arcade. The source repository contains the loader and cartridge references.

Save Center keeps browser saves and offers an IQ Git checkpoint for the selected wallet. Pokémon Red and LSDj use cartridge RAM. Super Mario Land Rev 1 uses a compressed emulator checkpoint tied to the ROM and emulator version. On the first Save or Load in a session, Save Center asks for one message signature to derive a deterministic origin-isolated save keypair in memory (reset on wallet switch). Saving estimates live Solana rent and fees via `getMinimumBalanceForRentExemption`, prompts for one funding transfer from the connected wallet (guarded against unexpected wallet mutations while allowing bounded ComputeBudget and Lighthouse guards), signs all IQ Git writes automatically with the save keypair using v1 transactions when active on-chain, and sweeps leftover SOL back to the connected wallet automatically. Loading checks the derived save keypair's `nubbies-arcade-saves` repo first, then falls back to the connected wallet's `nubbies-arcade-saves` repo and Zo’s `gb-saves` battery-save filenames for the two matching games. Duplicate saves and in-session loads require no wallet transaction approvals.

## VibeStack specification

The [root specification](spec/) covers the maker, arcade, collection, and publishing rules (`mode: specs-only`, VibeStack `v0.3.4`). Run `pnpm check` (or `pnpm check --frozen` in CI) with Node 26 and Dafny 4.11 against the spec tree. The formal check and the existing end-to-end and native tests cover different layers. Review the spec before recording acceptance.
