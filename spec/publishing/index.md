# Publishing

## Story: Publish through IQ Pages

The release owner approves site publication and the domain change independently.

### Publication and DNS each require the corresponding proof and approval

```quint
type Release = { staged: bool, receiptsVerified: bool, publishApproved: bool, liveVerified: bool, dnsApproved: bool }
pure val releaseValues = Set(
  { staged: true, receiptsVerified: true, publishApproved: true, liveVerified: false, dnsApproved: true },
  { staged: true, receiptsVerified: true, publishApproved: true, liveVerified: true, dnsApproved: false },
  { staged: true, receiptsVerified: true, publishApproved: true, liveVerified: true, dnsApproved: true }
)
pure def canPublish(release: Release): bool =
  release.staged and release.receiptsVerified and release.publishApproved
pure def canChangeDns(release: Release): bool =
  release.liveVerified and release.dnsApproved
pure def lawDnsWaitsForProofAndApproval(release: Release): bool =
  not(canChangeDns(release)) or (release.liveVerified and release.dnsApproved)
```
