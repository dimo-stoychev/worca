---
name: no-proxy-and-address-guards
description: Read before changing how worca reads NO_PROXY or decides which IP addresses a fetch or sandbox may dial.
paths: src/core/env-proxy.mjs, src/core/upstream-proxy.mjs, src/core/exec-env/e2b-config.mjs, src/core/net-address.mjs, src/core/ask/web-fetch.mjs, src/core/exec-env/backends/docker-egress.mjs
updated: 2026-12-20T20:19:14.219Z
author: Denislav Prinov
---

**NO_PROXY has one matcher, `noProxyCovers` (env-proxy.mjs), except where Node matches it itself.**
- Its callers: `httpsProxyFor` / `bypassesProxy` (port checked), upstream-proxy `goesDirect` (no port), `e2bProxy`
  (the port of each URL). `bypassesProxy` merges `no_proxy` and `NO_PROXY` and appends loopback.
- Trap: `useEnvProxy` on a Node with `http.setGlobalProxyFromEnv` hands NO_PROXY to NODE's own matcher, and that one
  does not let a bare `corp.example` cover `a.corp.example` (probed on Node 26.13). undici's `EnvHttpProxyAgent`
  (older Nodes) covers subdomains but skips the apex for `*.x`. So "worca's own fetch already treats a bare entry as
  covering subdomains" holds only on the undici path. `test/env-proxy.test.mjs` pins the exact list strings passed in.
- `goesDirect` never sees an entry's port: `parseNoProxy` -> `parseHostList` strips it, so `noProxyCovers`'
  "no port given" branch is reachable only by a direct call. Pin it there (`test/upstream-proxy.test.mjs`).
- Leave `hostMatches` (egress allow and deny lists) and `parseNoProxy`'s `{ all, list }` shape alone:
  egress-policy writes `.list` to the children. `egress-proxy.mjs` is copied alone into an image: it may not import
  env-proxy, net-address or model-env.

**One address classifier, `classifyAddress` (net-address.mjs).** Ask's `isBlockedAddress` = not `public`; the Docker
connector's `addressRefusal` lets through `public`, and `private` in allow mode only.
- Before touching it, save both guards' answers over a wide table (subnet edges, every IPv4 in mapped, NAT64, 6to4,
  `::a.b.c.d` and zoned spellings, random IPv6) and compare after: the web side must not move, the Docker side must
  not loosen. A 46k-row table runs in about a second.
- Zones: a resolver returns `%iface` only on link-local addresses. The classifier drops the zone first and calls a
  zoned v4-mapped or NAT64 address reserved; the old web guard passed zoned NAT64 spellings as public.
- Never add a `::ffff:0:0/96` IPv6 rule to a BlockList (it matches all of IPv4); decode the carried IPv4 instead.
