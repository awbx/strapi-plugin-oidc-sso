import { describe, it, expect, vi, beforeEach } from 'vitest';
import createSessionService from '../session';

const mockFindOneByEmail = vi.fn();
const mockCreate = vi.fn();
const mockRegister = vi.fn();
const mockRoleFindOne = vi.fn();
const mockGenerateRefreshToken = vi.fn();
const mockGenerateAccessToken = vi.fn();
const mockCookiesSet = vi.fn();

const baseConfig = {
  autoCreateUsers: false,
  defaultRoles: [] as string[],
  requireEmailVerified: false,
  secureCookies: undefined,
};

let pluginConfig = { ...baseConfig };

const strapi = {
  config: {
    get: vi.fn((key: string) => {
      if (key === 'plugin::oidc-sso') return pluginConfig;
      if (key === 'admin.absoluteUrl') return undefined;
      return undefined;
    }),
  },
  service: vi.fn(() => ({
    findOneByEmail: mockFindOneByEmail,
    create: mockCreate,
    register: mockRegister,
  })),
  db: {
    query: vi.fn(() => ({
      findOne: mockRoleFindOne,
    })),
  },
  sessionManager: vi.fn(() => ({
    generateRefreshToken: mockGenerateRefreshToken,
    generateAccessToken: mockGenerateAccessToken,
  })),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
} as any;

const ctx = {
  cookies: { set: mockCookiesSet },
  secure: false,
} as any;

const activeUser = { id: 1, email: 'user@example.com', isActive: true, blocked: false };

const profile = (overrides: Record<string, unknown> = {}) => ({
  email: 'user@example.com',
  rawClaims: { email: 'user@example.com', sub: '123', ...overrides },
});

const setupTokenMocks = () => {
  mockGenerateRefreshToken.mockResolvedValue({ token: 'refresh-tok' });
  mockGenerateAccessToken.mockResolvedValue({ token: 'access-jwt' });
};

const getCodedError = (err: unknown): string =>
  (err as Error & { code?: string }).code ?? '';

let service: ReturnType<typeof createSessionService>;

beforeEach(() => {
  vi.clearAllMocks();
  pluginConfig = { ...baseConfig };
  service = createSessionService({ strapi });
  setupTokenMocks();
});

describe('email verification', () => {
  it('rejects email_verified: false', async () => {
    mockFindOneByEmail.mockResolvedValue(activeUser);
    const err = await service.loginOrCreate(profile({ email_verified: false }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('EMAIL_NOT_VERIFIED');
  });

  it('accepts email_verified: true', async () => {
    mockFindOneByEmail.mockResolvedValue(activeUser);
    const result = await service.loginOrCreate(profile({ email_verified: true }), ctx);
    expect(result.jwt).toBe('access-jwt');
  });

  it('accepts missing email_verified when requireEmailVerified is false', async () => {
    mockFindOneByEmail.mockResolvedValue(activeUser);
    const result = await service.loginOrCreate(profile(), ctx);
    expect(result.jwt).toBe('access-jwt');
  });

  it('rejects missing email_verified when requireEmailVerified is true', async () => {
    pluginConfig = { ...baseConfig, requireEmailVerified: true };
    service = createSessionService({ strapi });
    mockFindOneByEmail.mockResolvedValue(activeUser);
    const err = await service.loginOrCreate(profile(), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('EMAIL_NOT_VERIFIED');
  });

  it('does not reject string "false" (strict equality check)', async () => {
    mockFindOneByEmail.mockResolvedValue(activeUser);
    const result = await service.loginOrCreate(profile({ email_verified: 'false' }), ctx);
    expect(result.jwt).toBe('access-jwt');
  });

  it('rejects string "true" when requireEmailVerified is true (strict equality)', async () => {
    pluginConfig = { ...baseConfig, requireEmailVerified: true };
    service = createSessionService({ strapi });
    mockFindOneByEmail.mockResolvedValue(activeUser);
    const err = await service.loginOrCreate(profile({ email_verified: 'true' }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('EMAIL_NOT_VERIFIED');
  });
});

describe('existing user', () => {
  it('returns user and jwt for active user', async () => {
    mockFindOneByEmail.mockResolvedValue(activeUser);
    const result = await service.loginOrCreate(profile({ email_verified: true }), ctx);
    expect(result.user).toBe(activeUser);
    expect(result.jwt).toBe('access-jwt');
  });

  it('throws USER_DISABLED for blocked user', async () => {
    mockFindOneByEmail.mockResolvedValue({ ...activeUser, blocked: true });
    const err = await service.loginOrCreate(profile({ email_verified: true }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('USER_DISABLED');
  });

  it('throws USER_DISABLED for isActive=false', async () => {
    mockFindOneByEmail.mockResolvedValue({ ...activeUser, isActive: false });
    const err = await service.loginOrCreate(profile({ email_verified: true }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('USER_DISABLED');
  });
});

describe('user creation', () => {
  it('throws USER_NOT_PROVISIONED when autoCreateUsers is false', async () => {
    mockFindOneByEmail.mockResolvedValue(null);
    const err = await service.loginOrCreate(profile({ email_verified: true }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('USER_NOT_PROVISIONED');
  });

  it('creates and registers user when autoCreateUsers is true', async () => {
    pluginConfig = { ...baseConfig, autoCreateUsers: true, defaultRoles: [] };
    service = createSessionService({ strapi });
    mockFindOneByEmail.mockResolvedValue(null);
    mockRoleFindOne.mockResolvedValue({ id: 10, code: 'strapi-author' });
    const createdUser = { id: 2, email: 'user@example.com', registrationToken: 'reg-tok' };
    const registeredUser = { id: 2, email: 'user@example.com', isActive: true, blocked: false };
    mockCreate.mockResolvedValue(createdUser);
    mockRegister.mockResolvedValue(registeredUser);

    const result = await service.loginOrCreate(profile({ email_verified: true }), ctx);

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'user@example.com', roles: [10] })
    );
    expect(mockRegister).toHaveBeenCalledWith(
      expect.objectContaining({ registrationToken: 'reg-tok' })
    );
    expect(result.jwt).toBe('access-jwt');
  });

  it('throws ROLES_NOT_FOUND when configured roles do not exist', async () => {
    pluginConfig = { ...baseConfig, autoCreateUsers: true, defaultRoles: ['nonexistent'] };
    service = createSessionService({ strapi });
    mockFindOneByEmail.mockResolvedValue(null);
    mockRoleFindOne.mockResolvedValue(null);

    const err = await service.loginOrCreate(profile({ email_verified: true }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('ROLES_NOT_FOUND');
  });
});

describe('session manager', () => {
  it('throws SESSION_MANAGER_UNAVAILABLE when sessionManager is missing', async () => {
    const strapiNoSession = { ...strapi, sessionManager: undefined };
    const svc = createSessionService({ strapi: strapiNoSession });
    mockFindOneByEmail.mockResolvedValue(activeUser);

    const err = await svc.loginOrCreate(profile({ email_verified: true }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('SESSION_MANAGER_UNAVAILABLE');
  });

  it('throws ACCESS_TOKEN_FAILED when generateAccessToken returns error', async () => {
    mockFindOneByEmail.mockResolvedValue(activeUser);
    mockGenerateRefreshToken.mockResolvedValue({ token: 'refresh-tok' });
    mockGenerateAccessToken.mockResolvedValue({ error: 'expired' });

    const err = await service.loginOrCreate(profile({ email_verified: true }), ctx).catch((e) => e);
    expect(getCodedError(err)).toBe('ACCESS_TOKEN_FAILED');
  });

  it('sets refresh cookie with secureCookies override', async () => {
    pluginConfig = { ...baseConfig, secureCookies: true } as any;
    service = createSessionService({ strapi });
    mockFindOneByEmail.mockResolvedValue(activeUser);

    await service.loginOrCreate(profile({ email_verified: true }), ctx);

    expect(mockCookiesSet).toHaveBeenCalledWith(
      'strapi_admin_refresh',
      'refresh-tok',
      expect.objectContaining({ secure: true })
    );
  });
});
