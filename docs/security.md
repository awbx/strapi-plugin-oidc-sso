# Security

## Threat model

| Threat                       | Mitigation                                                        |
|------------------------------|-------------------------------------------------------------------|
| Authorization-code injection | `state` parameter, signed cookie, one-shot                        |
| ID-token replay              | `nonce` parameter, verified                                       |
| ID-token forgery             | JWKS signature check, `iss`, `aud`, `exp` validated               |
| Stolen authorization code    | PKCE (`S256` code_challenge + code_verifier)                      |
| Token leakage via referer    | Access token only sent in HTML body, never in URL                 |
| Session fixation             | Fresh Strapi access + refresh tokens issued on every successful login |
| Disabled users               | `isActive`/`blocked` flags checked before issuing tokens          |
| Unwanted sign-ups            | `autoCreateUsers` is `false` by default                           |
| Unverified email addresses   | `email_verified: false` is always rejected; `requireEmailVerified` additionally demands `email_verified: true` |
| Cross-tenant sign-in         | `allowedTenantIds` restricts multi-tenant issuers to known tenants |
| Cookie tampering             | State cookie HMAC-signed with `ADMIN_JWT_SECRET`                  |

## Verified email addresses

The plugin reads the `email_verified` claim from the id_token (checked before any
userinfo merge, so a signed `false` cannot be overridden):

- `email_verified: false` -- the sign-in is rejected with `EMAIL_NOT_VERIFIED`, always,
  independently of the configuration.
- `email_verified: true` -- the sign-in proceeds.
- The claim is missing -- the sign-in proceeds, unless `requireEmailVerified` is enabled.

With `requireEmailVerified: true` only an explicit `email_verified: true` is accepted; a missing
claim is treated like a failed verification. Not every IdP sends the claim -- check yours
before enabling it.

## Multi-tenant setups

An issuer such as `https://login.microsoftonline.com/common/v2.0` accepts accounts from *every*
tenant of the IdP, and the plugin validates the tenant against the JWKS of that issuer. Any tenant
that exists at the IdP can therefore claim an admin account on this instance. Set
`allowedTenantIds` to the list of tenant ids you trust:

```ts
allowedTenantIds: ['11111111-2222-3333-4444-555555555555'],
```

Tenants outside the list are rejected during the token exchange. The plugin logs a warning at
startup while a multi-tenant issuer is configured without an allow-list.

## Provider-specific quirks

- **Microsoft `/common/` and `/organizations/`** -- the discovery doc returns `iss: "https://login.microsoftonline.com/{tenantid}/v2.0"` literally. The plugin detects the `{tenantid}` placeholder, decodes the id_token to get the real `tid`, and validates against the expanded issuer URL using `jose` + the discovered JWKS.
- **Empty allow-list parsed as `[""]`** -- `env.array('FOO', [])` parses `""` as `[""]`. The plugin filters empty strings before checking `allowedDomains`.
