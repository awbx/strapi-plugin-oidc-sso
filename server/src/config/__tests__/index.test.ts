import { describe, it, expect } from 'vitest';
import config from '../index';

const { validator } = config;

const baseConfig = () => ({
  issuer: 'https://accounts.google.com',
  clientId: 'my-client-id',
  clientSecret: 'my-client-secret',
  redirectUri: 'https://example.com/oidc-sso/callback',
  scopes: ['openid', 'profile', 'email'],
  userMapping: (claims: Record<string, unknown>) => ({ email: claims.email as string }),
  autoCreateUsers: false,
  defaultRoles: [],
  allowedDomains: [],
  useUserinfo: false,
  buttonLabel: 'Login with SSO',
});

const endpointsConfig = () => {
  const { issuer: _, ...rest } = baseConfig();
  return {
    ...rest,
    endpoints: {
      authorization: 'https://idp.example.com/authorize',
      token: 'https://idp.example.com/token',
      jwks: 'https://idp.example.com/.well-known/jwks.json',
    },
  };
};

describe('config validator', () => {
  it('accepts valid config with issuer', () => {
    expect(() => validator(baseConfig())).not.toThrow();
  });

  it('accepts valid config with endpoints instead of issuer', () => {
    expect(() => validator(endpointsConfig())).not.toThrow();
  });

  it('rejects missing both issuer and endpoints', () => {
    const { issuer: _, ...cfg } = baseConfig();
    expect(() => validator(cfg)).toThrow('issuer');
  });

  it('rejects endpoints missing required fields', () => {
    const { issuer: _, ...cfg } = baseConfig();
    expect(() =>
      validator({
        ...cfg,
        endpoints: { authorization: 'https://idp.example.com/authorize' },
      })
    ).toThrow('issuer');
  });

  it('rejects missing clientId', () => {
    const { clientId: _, ...cfg } = baseConfig();
    expect(() => validator(cfg)).toThrow();
  });

  it('rejects missing clientSecret', () => {
    const { clientSecret: _, ...cfg } = baseConfig();
    expect(() => validator(cfg)).toThrow();
  });

  it('rejects missing redirectUri', () => {
    const { redirectUri: _, ...cfg } = baseConfig();
    expect(() => validator(cfg)).toThrow();
  });

  it('rejects non-url redirectUri', () => {
    expect(() => validator({ ...baseConfig(), redirectUri: 'not-a-url' })).toThrow();
  });

  it('rejects scopes missing openid', () => {
    expect(() =>
      validator({ ...baseConfig(), scopes: ['profile', 'email'] })
    ).toThrow('openid');
  });

  it('rejects empty scopes', () => {
    expect(() => validator({ ...baseConfig(), scopes: [] })).toThrow();
  });

  it('rejects non-function userMapping', () => {
    expect(() =>
      validator({ ...baseConfig(), userMapping: 'not-a-function' })
    ).toThrow('userMapping');
  });
});

describe('secureCookies', () => {
  it('accepts secureCookies: true', () => {
    expect(() =>
      validator({ ...baseConfig(), secureCookies: true })
    ).not.toThrow();
  });

  it('rejects secureCookies: false', () => {
    expect(() =>
      validator({ ...baseConfig(), secureCookies: false })
    ).toThrow();
  });

  it('accepts secureCookies: undefined (omitted)', () => {
    const cfg = baseConfig();
    expect(() => validator(cfg)).not.toThrow();
  });
});

describe('optional security fields', () => {
  it('accepts requireEmailVerified: true', () => {
    expect(() =>
      validator({ ...baseConfig(), requireEmailVerified: true })
    ).not.toThrow();
  });

  it('accepts requireEmailVerified: false', () => {
    expect(() =>
      validator({ ...baseConfig(), requireEmailVerified: false })
    ).not.toThrow();
  });

  it('accepts allowedTenantIds', () => {
    expect(() =>
      validator({ ...baseConfig(), allowedTenantIds: ['tenant-1', 'tenant-2'] })
    ).not.toThrow();
  });

  it('accepts empty allowedTenantIds', () => {
    expect(() =>
      validator({ ...baseConfig(), allowedTenantIds: [] })
    ).not.toThrow();
  });
});

describe('config defaults', () => {
  it('provides correct default values', () => {
    expect(config.default).toEqual({
      scopes: ['openid', 'profile', 'email'],
      autoCreateUsers: false,
      defaultRoles: [],
      allowedDomains: [],
      useUserinfo: false,
      buttonLabel: 'Login with SSO',
    });
  });
});
