# strapi-plugin-oidc-sso

Generic OIDC SSO for the Strapi v5 admin panel. Works with any OpenID Connect provider -- Microsoft Entra ID, Google, Auth0, Keycloak, Okta, AWS Cognito, and more.

## Features

- "Login with SSO" button on the admin login page
- Authorization-code flow with PKCE, state, and nonce
- ID token signature validation via the provider's JWKS
- Find-or-create admin users with configurable roles
- Real Strapi v5 session via `strapi.sessionManager`
- Multi-tenant Microsoft `/common/` support
- Customisable button (label, icon, colours)

## Requirements

- Strapi `^5.24.1` (uses `strapi.sessionManager`)
- Node `>=20`

## Installation

```sh
npm install strapi-plugin-oidc-sso
# or
pnpm add strapi-plugin-oidc-sso
```

## Quick start

Add to `config/plugins.ts`:

```ts
export default ({ env }) => ({
  'oidc-sso': {
    enabled: true,
    config: {
      issuer:       env('OIDC_ISSUER'),
      clientId:     env('OIDC_CLIENT_ID'),
      clientSecret: env('OIDC_CLIENT_SECRET'),
      redirectUri:  env('OIDC_REDIRECT_URI', 'http://localhost:1337/oidc-sso/callback'),
      scopes:       ['openid', 'profile', 'email'],

      userMapping: (claims) => ({
        email:     claims.preferred_username ?? claims.email,
        firstName: claims.given_name,
        lastName:  claims.family_name,
      }),

      autoCreateUsers: env.bool('OIDC_AUTO_CREATE', false),
    },
  },
});
```

Set the env vars for your provider and register the redirect URI with the IdP.

## Configuration reference

| Field             | Required | Description |
|-------------------|----------|-------------|
| `issuer`          | one of   | OIDC issuer URL for `.well-known/openid-configuration` discovery |
| `endpoints.*`     | one of   | Explicit endpoint overrides (`authorization`, `token`, `jwks`, `userinfo`, `endSession`) |
| `clientId`        | yes      | OAuth client ID |
| `clientSecret`    | yes      | OAuth client secret |
| `redirectUri`     | yes      | Must match the URI registered with the IdP |
| `scopes`          | yes      | Must include `openid`. Defaults to `['openid', 'profile', 'email']` |
| `userMapping`     | yes      | `(claims, ctx) => ({ email, firstName?, lastName? })` -- async allowed, throw to reject |
| `autoCreateUsers` | no       | Auto-provision unknown emails with `defaultRoles`. Default `false` |
| `defaultRoles`    | no       | Strapi role codes (e.g. `strapi-editor`, `strapi-author`) |
| `allowedDomains`  | no       | Restrict sign-in to specific email domains |
| `useUserinfo`     | no       | Fetch and merge the userinfo endpoint claims |
| `requireEmailVerified` | no  | Reject sign-ins without `email_verified: true` |
| `allowedTenantIds` | no      | Restrict multi-tenant issuers to specific tenant IDs |
| `secureCookies`   | no       | Force `Secure` flag on cookies (default: auto-detect from request scheme) |
| `buttonLabel`     | no       | Default `Login with SSO` |
| `buttonIcon`      | no       | Image URL, data URI, or inline `<svg>` |
| `buttonStyle.*`   | no       | CSS colour overrides (`background`, `color`, `borderColor`, `hoverBackground`, `hoverColor`) |

Provide either `issuer` or all of `endpoints.{authorization, token, jwks}`.

## Documentation

- [Provider examples](docs/providers.md) -- Microsoft, Google, Okta, Auth0, Cognito, Keycloak, Authentik, GitHub
- [Security](docs/security.md) -- threat model, email verification, multi-tenant hardening
- [Reverse proxy](docs/reverse-proxy.md) -- running behind nginx or similar
- [How it works](docs/how-it-works.md) -- flow diagram, handoff page, lazy init

## Development

```sh
pnpm install
pnpm test       # unit tests (vitest)
pnpm build      # SDK build + tsc declaration emit
pnpm verify     # @strapi/sdk-plugin package shape check
pnpm watch:link # live-link into a host Strapi app
```

## License

MIT
