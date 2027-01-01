# 0042 – Show the SSO profile picture by its URL only; keep only https URLs on the issuer

- Status: accepted
- Date: 2027-01-01
- Source: PR #42 (branch `feature/sso-avatar`), requested by Benjamin ("show the profile picture at a fitting place"); same contract as Chorelist.

## Context

The AccountManager distributes profile pictures to Pocket ID, which sends them as a public URL in the OIDC `picture` claim. The app is an offline-first PWA whose service worker caches images.

## Decision

Store the claim's URL in `users.avatar_url` on every OIDC sign-in, only if it is `https://` on the issuer's host and port (otherwise null), clear it on unlink. The browser loads it directly (`referrerpolicy="no-referrer"`); the server never fetches it and the service worker never caches it. Offline, without a URL or on a load error the initials are shown. Only the signed-in user's own picture is shown.

## Alternatives considered

- Downloading and serving the picture from this app (works offline) – rejected: server-side fetching of a claim URL and a second copy of personal data to keep in sync.
- Accepting any URL from the claim – rejected: a provider-supplied URL to a foreign host would leak the user's IP and usage to it.

## Consequences

The picture needs a connection and appears after the next SSO sign-in. A Content-Security-Policy, if one is added, needs `img-src` for the issuer's origin. Revisit if other members' pictures should be shown (needs a decision on sharing them).
