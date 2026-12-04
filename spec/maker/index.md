# PFP Maker

## Story: Use the maker

Visitors load the approved art and export in the browser.

### Download requires verified art

```quint
type Portrait = { artworkVerified: bool, renderReady: bool }
pure val portraitValues = Set(
  { artworkVerified: true, renderReady: true },
  { artworkVerified: false, renderReady: true },
  { artworkVerified: true, renderReady: false }
)
pure def canDownload(portrait: Portrait): bool = portrait.artworkVerified and portrait.renderReady
pure def lawUnverifiedArtworkCannotBeExported(portrait: Portrait): bool =
  portrait.artworkVerified or not(canDownload(portrait))
```
