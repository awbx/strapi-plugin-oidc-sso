# How it works

## Flow

```
[Login Page]                       [Strapi Server]              [IdP]
     |                                    |                       |
  click "Login with SSO"                  |                       |
     |-- GET /oidc-sso/login ----------->|                       |
     |<-- 302 to IdP (state, nonce, PKCE)|                       |
     |-- user authenticates ----------------------------------->|
     |<-- 302 /oidc-sso/callback?code -------------------------|
     |-- GET /oidc-sso/callback -------->|                       |
     |                                    |-- code -> tokens --->|
     |                                    |-- verify id_token     |
     |                                    |-- find-or-create user |
     |                                    |-- sessionManager -> JWT
     |<-- HTML handoff (sets jwtToken,    |                       |
     |    redirects to /admin) -----------|                       |
     |                                                            |
  user lands in /admin, fully logged in                           |
```

## Handoff page

The handoff page is a per-request CSP-nonced HTML response -- no React route needed, no auth context plumbing. It sets `jwtToken` in localStorage, sessionStorage and a cookie, then redirects to `/admin`. The Strapi admin shell takes over via its standard `localStorage.jwtToken` boot sequence.

## Lazy initialisation

The OIDC client is initialised lazily on the first sign-in attempt rather than at Strapi boot. If the IdP is unreachable at startup, Strapi still starts normally and the client retries on the next login request. Concurrent requests during initialisation share the same promise.
