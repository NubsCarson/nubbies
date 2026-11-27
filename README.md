# Nubbies

Nubbies is a portrait maker and handheld arcade built with IQ Labs on Solana. [Open Nubbies](https://nubbies.sol.site/) or [play the arcade](https://nubbies.sol.site/arcade/index.html).

- `maker/src` contains the browser renderer. The live maker reads its artwork packs from Arweave.
- `arcade/pages-preview` contains the cabinet UI, controls, and multiplayer client. The live arcade reads cartridges from Solana through the IQ gateway.
- `collection/pipeline` contains the tools for assembling the 6,900 numbered portraits.

This source snapshot excludes cartridge ROMs, title screens, artwork, cabinet images, compiled runtimes, and production release inputs.

## Local checks

Use Node.js 24 or later.

```sh
node --test maker/checks/batch-wallet.test.mjs maker/checks/bind-arweave-receipts.test.mjs arcade/pages-src/replies.test.mjs
```

Build the browser SDK with `npm ci` followed by `npm run build:sdk` in `arcade/pages-src`. To run the full arcade stager, supply the runtime and interface files listed in [the stager](arcade/pages-src/stage-public.mjs) and your own configuration based on [the example](arcade/pages-src/config.public.example.json). The stager accepts optional title artwork separately. The maker and collection builds require separately supplied art kits.

## Rights and credits

First-party Nubbies source and artwork retain their existing rights. See the [arcade notices](arcade/pages-preview/THIRD_PARTY_NOTICES.cartouche.txt) for upstream component attributions and licenses. Those upstream notices describe the upstream project's own distributions.

The live cabinet uses a cropped and resized [DMG-01 hardware scan by Chrisweird](https://commons.wikimedia.org/wiki/File:DMG-01.jpg) under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
