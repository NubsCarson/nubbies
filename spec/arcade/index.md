# Arcade

## Story: Join a match

The arcade can offer open play or require an owner of a verified Nubbies asset.

### Only a confirmed and verified reply can establish a match

```quint
type Reply = { confirmed: bool, digestMatches: bool, inviteMatches: bool, holder: bool }
pure val replyValues = Set(
  { confirmed: true, digestMatches: true, inviteMatches: true, holder: false },
  { confirmed: false, digestMatches: true, inviteMatches: true, holder: true },
  { confirmed: true, digestMatches: false, inviteMatches: true, holder: true },
  { confirmed: true, digestMatches: true, inviteMatches: false, holder: true }
)
pure def canConnect(reply: Reply, holderMode: bool): bool =
  reply.confirmed and reply.digestMatches and reply.inviteMatches and (not(holderMode) or reply.holder)
pure def lawNoUnverifiedConnection(reply: Reply, holderMode: bool): bool =
  not(canConnect(reply, holderMode)) or (reply.confirmed and reply.digestMatches)
```
