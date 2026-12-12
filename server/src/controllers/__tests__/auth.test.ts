import { describe, it, expect, vi, beforeEach } from 'vitest';
import createAuthController from '../auth';

const mockServices: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {
  'oidc-client': {
    getAuthorizationUrl: vi.fn(),
    exchangeCode: vi.fn(),
    userinfo: vi.fn(),
  },
  'state-cookie': {
    set: vi.fn(),
    consume: vi.fn(),
  },
  'user-mapper': {
    resolve: vi.fn(),
  },
  session: {
    loginOrCreate: vi.fn(),
  },
};

const pluginConfig = {
  buttonLabel: 'Login with SSO',
  buttonIcon: 'https://example.com/icon.svg',
  buttonStyle: { background: '#000' },
  useUserinfo: false,
  autoCreateUsers: true,
  scopes: ['openid', 'profile', 'email'],
  allowedDomains: [],
  defaultRoles: [],
};

const strapi = {
  config: {
    get: vi.fn((key: string) => {
      if (key === 'plugin::oidc-sso') return { ...pluginConfig };
      if (key === 'admin.absoluteUrl') return 'http://localhost:1337/admin';
      return undefined;
    }),
  },
  plugin: vi.fn(() => ({
    service: (name: string) => mockServices[name],
  })),
  log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
} as any;

const makeCtx = (query: Record<string, string> = {}) =>
  ({
    query,
    redirect: vi.fn(),
    cookies: { get: vi.fn(), set: vi.fn() },
    set: vi.fn(),
    status: 0,
    type: '',
    body: undefined as unknown,
  }) as any;

const FLOW = { state: 's', nonce: 'n', codeVerifier: 'cv' };
const BASE_CLAIMS = { sub: 'user-1', email: 'a@b.com', email_verified: true };

describe('auth controller', () => {
  let controller: ReturnType<typeof createAuthController>;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = createAuthController({ strapi });
  });

  describe('uiConfig', () => {
    it('returns button config from plugin settings', () => {
      const ctx = makeCtx();
      controller.uiConfig(ctx);

      expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
      expect(ctx.body).toEqual({
        label: 'Login with SSO',
        icon: 'https://example.com/icon.svg',
        style: { background: '#000' },
      });
    });

    it('returns null for missing optional fields', () => {
      strapi.config.get.mockImplementation((key: string) => {
        if (key === 'plugin::oidc-sso')
          return { buttonLabel: 'SSO', buttonIcon: undefined, buttonStyle: undefined };
        return undefined;
      });
      const ctx = makeCtx();
      controller.uiConfig(ctx);

      expect(ctx.body).toEqual({ label: 'SSO', icon: null, style: null });
    });
  });

  describe('callback', () => {
    const setupHappyPath = (claims = BASE_CLAIMS) => {
      mockServices['state-cookie'].consume.mockResolvedValue(FLOW);
      mockServices['oidc-client'].exchangeCode.mockResolvedValue({
        idToken: 'tok', accessToken: 'at', claims: { ...claims },
      });
      mockServices['user-mapper'].resolve.mockResolvedValue({
        email: 'a@b.com', rawClaims: claims,
      });
      mockServices.session.loginOrCreate.mockResolvedValue({ jwt: 'jwt-123' });
    };

    it('redirects to INVALID_OIDC_FLOW when state cookie is missing', async () => {
      mockServices['state-cookie'].consume.mockResolvedValue(null);
      const ctx = makeCtx();
      await controller.callback(ctx);

      expect(ctx.redirect).toHaveBeenCalledWith(
        expect.stringContaining('oidc_error=INVALID_OIDC_FLOW')
      );
    });

    it('completes the happy path and sends handoff HTML', async () => {
      setupHappyPath();
      const ctx = makeCtx({ code: 'abc', state: 's' });
      await controller.callback(ctx);

      expect(ctx.status).toBe(200);
      expect(ctx.type).toBe('text/html; charset=utf-8');
      expect(ctx.body).toContain('jwt-123');
    });

    describe('email_verified pre-merge check', () => {
      it('rejects when email_verified is false before userinfo merge', async () => {
        strapi.config.get.mockImplementation((key: string) => {
          if (key === 'plugin::oidc-sso') return { ...pluginConfig, useUserinfo: true };
          if (key === 'admin.absoluteUrl') return 'http://localhost:1337/admin';
          return undefined;
        });
        mockServices['state-cookie'].consume.mockResolvedValue(FLOW);
        mockServices['oidc-client'].exchangeCode.mockResolvedValue({
          idToken: 'tok', accessToken: 'at',
          claims: { sub: 'user-1', email: 'a@b.com', email_verified: false },
        });
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(mockServices['oidc-client'].userinfo).not.toHaveBeenCalled();
        expect(ctx.redirect).toHaveBeenCalledWith(
          expect.stringContaining('oidc_error=INVALID_OIDC_FLOW')
        );
      });

      it('proceeds when email_verified is true', async () => {
        strapi.config.get.mockImplementation((key: string) => {
          if (key === 'plugin::oidc-sso') return { ...pluginConfig };
          if (key === 'admin.absoluteUrl') return 'http://localhost:1337/admin';
          return undefined;
        });
        setupHappyPath({ ...BASE_CLAIMS, email_verified: true });
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(ctx.status).toBe(200);
      });

      it('proceeds when email_verified is undefined', async () => {
        strapi.config.get.mockImplementation((key: string) => {
          if (key === 'plugin::oidc-sso') return { ...pluginConfig };
          if (key === 'admin.absoluteUrl') return 'http://localhost:1337/admin';
          return undefined;
        });
        const claims = { sub: 'user-1', email: 'a@b.com' };
        setupHappyPath(claims as any);
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(ctx.status).toBe(200);
      });
    });

    describe('userinfo sub matching', () => {
      beforeEach(() => {
        strapi.config.get.mockImplementation((key: string) => {
          if (key === 'plugin::oidc-sso') return { ...pluginConfig, useUserinfo: true };
          if (key === 'admin.absoluteUrl') return 'http://localhost:1337/admin';
          return undefined;
        });
        mockServices['state-cookie'].consume.mockResolvedValue(FLOW);
      });

      it('merges claims when subs match', async () => {
        mockServices['oidc-client'].exchangeCode.mockResolvedValue({
          idToken: 'tok', accessToken: 'at',
          claims: { sub: 'user-1', email: 'a@b.com', name: 'Alice' },
        });
        mockServices['oidc-client'].userinfo.mockResolvedValue({
          sub: 'user-1', nickname: 'alice',
        });
        mockServices['user-mapper'].resolve.mockResolvedValue({
          email: 'a@b.com', rawClaims: {},
        });
        mockServices.session.loginOrCreate.mockResolvedValue({ jwt: 'jwt' });

        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        const resolveCall = mockServices['user-mapper'].resolve.mock.calls[0][0];
        expect(resolveCall.claims).toEqual({
          sub: 'user-1', email: 'a@b.com', name: 'Alice', nickname: 'alice',
        });
      });

      it('rejects when id_token has no sub', async () => {
        mockServices['oidc-client'].exchangeCode.mockResolvedValue({
          idToken: 'tok', accessToken: 'at',
          claims: { email: 'a@b.com' },
        });
        mockServices['oidc-client'].userinfo.mockResolvedValue({ sub: 'user-1' });
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(strapi.log.warn).toHaveBeenCalledWith(
          expect.stringContaining('id_token missing sub claim')
        );
        expect(ctx.redirect).toHaveBeenCalledWith(
          expect.stringContaining('oidc_error=INVALID_OIDC_FLOW')
        );
      });

      it('rejects when userinfo has no sub', async () => {
        mockServices['oidc-client'].exchangeCode.mockResolvedValue({
          idToken: 'tok', accessToken: 'at',
          claims: { sub: 'user-1', email: 'a@b.com' },
        });
        mockServices['oidc-client'].userinfo.mockResolvedValue({ email: 'a@b.com' });
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(strapi.log.warn).toHaveBeenCalledWith(
          expect.stringContaining('userinfo response missing sub claim')
        );
      });

      it('rejects when subs do not match', async () => {
        mockServices['oidc-client'].exchangeCode.mockResolvedValue({
          idToken: 'tok', accessToken: 'at',
          claims: { sub: 'user-1', email: 'a@b.com' },
        });
        mockServices['oidc-client'].userinfo.mockResolvedValue({ sub: 'user-2' });
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(strapi.log.warn).toHaveBeenCalledWith(
          expect.stringContaining('userinfo sub does not match id_token sub')
        );
      });
    });

    describe('mergeClaims behavior', () => {
      it('userinfo claims overwrite id_token claims', async () => {
        strapi.config.get.mockImplementation((key: string) => {
          if (key === 'plugin::oidc-sso') return { ...pluginConfig, useUserinfo: true };
          if (key === 'admin.absoluteUrl') return 'http://localhost:1337/admin';
          return undefined;
        });
        mockServices['state-cookie'].consume.mockResolvedValue(FLOW);
        mockServices['oidc-client'].exchangeCode.mockResolvedValue({
          idToken: 'tok', accessToken: 'at',
          claims: { sub: 'user-1', email: 'old@b.com', name: 'Old' },
        });
        mockServices['oidc-client'].userinfo.mockResolvedValue({
          sub: 'user-1', email: 'new@b.com',
        });
        mockServices['user-mapper'].resolve.mockResolvedValue({
          email: 'new@b.com', rawClaims: {},
        });
        mockServices.session.loginOrCreate.mockResolvedValue({ jwt: 'jwt' });

        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        const resolveCall = mockServices['user-mapper'].resolve.mock.calls[0][0];
        expect(resolveCall.claims.email).toBe('new@b.com');
        expect(resolveCall.claims.name).toBe('Old');
      });

      it('preserves original claims without userinfo', async () => {
        strapi.config.get.mockImplementation((key: string) => {
          if (key === 'plugin::oidc-sso') return { ...pluginConfig, useUserinfo: false };
          if (key === 'admin.absoluteUrl') return 'http://localhost:1337/admin';
          return undefined;
        });
        setupHappyPath();
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        const resolveCall = mockServices['user-mapper'].resolve.mock.calls[0][0];
        expect(resolveCall.claims).toEqual(BASE_CLAIMS);
      });
    });

    describe('session error codes', () => {
      it.each([
        'USER_NOT_PROVISIONED',
        'USER_DISABLED',
        'ROLES_NOT_FOUND',
        'SESSION_MANAGER_UNAVAILABLE',
        'ACCESS_TOKEN_FAILED',
        'EMAIL_NOT_VERIFIED',
      ])('forwards known code %s', async (code) => {
        setupHappyPath();
        const err = new Error('fail') as Error & { code: string };
        err.code = code;
        mockServices.session.loginOrCreate.mockRejectedValue(err);
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(ctx.redirect).toHaveBeenCalledWith(
          expect.stringContaining(`oidc_error=${code}`)
        );
      });

      it('maps unknown codes to INVALID_OIDC_FLOW', async () => {
        setupHappyPath();
        const err = new Error('fail') as Error & { code: string };
        err.code = 'SOMETHING_WEIRD';
        mockServices.session.loginOrCreate.mockRejectedValue(err);
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(ctx.redirect).toHaveBeenCalledWith(
          expect.stringContaining('oidc_error=INVALID_OIDC_FLOW')
        );
      });
    });

    describe('user-mapper errors', () => {
      it('forwards DOMAIN_NOT_ALLOWED code', async () => {
        setupHappyPath();
        const err = new Error('fail') as Error & { code: string };
        err.code = 'DOMAIN_NOT_ALLOWED';
        mockServices['user-mapper'].resolve.mockRejectedValue(err);
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(ctx.redirect).toHaveBeenCalledWith(
          expect.stringContaining('oidc_error=DOMAIN_NOT_ALLOWED')
        );
      });

      it('maps other mapper errors to MAPPING_REJECTED', async () => {
        setupHappyPath();
        mockServices['user-mapper'].resolve.mockRejectedValue(new Error('bad'));
        const ctx = makeCtx({ code: 'abc', state: 's' });
        await controller.callback(ctx);

        expect(ctx.redirect).toHaveBeenCalledWith(
          expect.stringContaining('oidc_error=MAPPING_REJECTED')
        );
      });
    });
  });

  describe('login', () => {
    it('redirects to the authorization URL', async () => {
      mockServices['oidc-client'].getAuthorizationUrl.mockResolvedValue({
        url: 'https://idp.example.com/auth', state: 's', nonce: 'n', codeVerifier: 'cv',
      });
      mockServices['state-cookie'].set.mockResolvedValue(undefined);
      const ctx = makeCtx();
      await controller.login(ctx);

      expect(ctx.redirect).toHaveBeenCalledWith('https://idp.example.com/auth');
    });

    it('sends IDP_UNREACHABLE on error', async () => {
      mockServices['oidc-client'].getAuthorizationUrl.mockRejectedValue(
        new Error('timeout')
      );
      const ctx = makeCtx();
      await controller.login(ctx);

      expect(ctx.redirect).toHaveBeenCalledWith(
        expect.stringContaining('oidc_error=IDP_UNREACHABLE')
      );
    });
  });
});
