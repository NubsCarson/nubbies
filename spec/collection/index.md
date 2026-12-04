# Nubbies collection

## Story: Prepare the full-resolution edition

Numbering, metadata, credits, and the wide banner are part of the release.

### The mint is ready only after hosted Studio preserves the full edition

```quint
type Edition = { pairs: int, originalsMatch: bool, creditsMatch: bool, bannerMatches: bool, hostedVerified: bool }
pure val editionValues = Set(
  { pairs: 6900, originalsMatch: true, creditsMatch: true, bannerMatches: true, hostedVerified: true },
  { pairs: 6900, originalsMatch: true, creditsMatch: true, bannerMatches: true, hostedVerified: false },
  { pairs: 6899, originalsMatch: true, creditsMatch: true, bannerMatches: true, hostedVerified: true }
)
pure def canMint(edition: Edition): bool =
  edition.pairs == 6900 and edition.originalsMatch and edition.creditsMatch and edition.bannerMatches and edition.hostedVerified
pure def lawLocalChecksAloneCannotEnableMint(edition: Edition): bool =
  edition.hostedVerified or not(canMint(edition))
```
