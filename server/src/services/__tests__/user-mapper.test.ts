import { describe, it, expect } from 'vitest';
import createUserMapper from '../user-mapper';

const mockStrapi = (overrides: Record<string, unknown> = {}) =>
  ({
    config: {
      get: (key: string) => {
        if (key === 'plugin::oidc-sso') {
          return {
            userMapping: (claims: Record<string, unknown>) => ({
              email: claims.email as string,
              firstName: claims.given_name as string | undefined,
              lastName: claims.family_name as string | undefined,
            }),
            allowedDomains: [],
            ...overrides,
          };
        }
        return undefined;
      },
    },
  }) as unknown as Parameters<typeof createUserMapper>[0]['strapi'];

const baseClaims = {
  sub: '123',
  email: 'Alice@Example.COM',
  given_name: 'Alice',
  family_name: 'Smith',
};

const baseInput = {
  claims: baseClaims,
  idToken: 'fake.id.token',
  accessToken: 'fake-access',
};

describe('user-mapper', () => {
  it('returns resolved profile with lowercased email and rawClaims', async () => {
    const mapper = createUserMapper({ strapi: mockStrapi() });
    const result = await mapper.resolve(baseInput);

    expect(result.email).toBe('alice@example.com');
    expect(result.firstName).toBe('Alice');
    expect(result.lastName).toBe('Smith');
    expect(result.rawClaims).toBe(baseClaims);
  });

  it('throws on invalid email', async () => {
    const strapi = mockStrapi({
      userMapping: () => ({ email: 'not-an-email' }),
    });
    const mapper = createUserMapper({ strapi });

    await expect(mapper.resolve(baseInput)).rejects.toThrow('invalid shape');
  });

  it('throws on missing email', async () => {
    const strapi = mockStrapi({
      userMapping: () => ({ firstName: 'Alice' }),
    });
    const mapper = createUserMapper({ strapi });

    await expect(mapper.resolve(baseInput)).rejects.toThrow('invalid shape');
  });

  it('passes when email domain is in allowedDomains', async () => {
    const strapi = mockStrapi({ allowedDomains: ['example.com'] });
    const mapper = createUserMapper({ strapi });

    const result = await mapper.resolve(baseInput);
    expect(result.email).toBe('alice@example.com');
  });

  it('throws DOMAIN_NOT_ALLOWED when domain is not in list', async () => {
    const strapi = mockStrapi({ allowedDomains: ['other.com'] });
    const mapper = createUserMapper({ strapi });

    await expect(mapper.resolve(baseInput)).rejects.toSatisfy(
      (err: Error & { code?: string }) => err.code === 'DOMAIN_NOT_ALLOWED'
    );
  });

  it('allows all domains when allowedDomains is empty', async () => {
    const strapi = mockStrapi({ allowedDomains: [] });
    const mapper = createUserMapper({ strapi });

    await expect(mapper.resolve(baseInput)).resolves.toBeDefined();
  });

  it('matches domains case-insensitively', async () => {
    const strapi = mockStrapi({ allowedDomains: ['  EXAMPLE.COM  '] });
    const mapper = createUserMapper({ strapi });

    const result = await mapper.resolve(baseInput);
    expect(result.email).toBe('alice@example.com');
  });

  it('includes username and groups from userMapping', async () => {
    const strapi = mockStrapi({
      userMapping: () => ({
        email: 'alice@example.com',
        username: 'alice',
        groups: ['admin', 'editors'],
      }),
    });
    const mapper = createUserMapper({ strapi });

    const result = await mapper.resolve(baseInput);
    expect(result.username).toBe('alice');
    expect(result.groups).toEqual(['admin', 'editors']);
  });

  it('works with async userMapping', async () => {
    const strapi = mockStrapi({
      userMapping: async (claims: Record<string, unknown>) => ({
        email: claims.email as string,
        firstName: 'Async',
      }),
    });
    const mapper = createUserMapper({ strapi });

    const result = await mapper.resolve(baseInput);
    expect(result.email).toBe('alice@example.com');
    expect(result.firstName).toBe('Async');
  });
});
