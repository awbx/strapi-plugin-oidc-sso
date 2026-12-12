import { describe, it, expect, beforeEach } from 'vitest';
import { decodeProtectedHeader, decodeJwt, SignJWT } from 'jose';
import createStateCookie from '../state-cookie';

const TEST_SECRET = 'test-secret-at-least-32-chars-long!!';

const makeStrapi = (pluginCfg: Record<string, unknown> = {}) => {
  const configs: Record<string, unknown> = {
    'admin.auth.secret': TEST_SECRET,
    'admin.auth.options.secret': undefined,
    'plugin::oidc-sso': pluginCfg,
  };
  return {
    config: {
      get: (key: string) => configs[key],
    },
  } as any;
};

const makeCtx = (secure = false) => {
  const jar = new Map<string, string | null>();
  const lastOpts = new Map<string, Record<string, unknown>>();
  return {
    secure,
    cookies: {
      get: (name: string) => jar.get(name) ?? undefined,
      set: (name: string, value: string | null, opts?: Record<string, unknown>) => {
        if (value === null || value === undefined) {
          jar.delete(name);
        } else {
          jar.set(name, value);
        }
        if (opts) lastOpts.set(name, opts);
      },
    },
    _jar: jar,
    _lastOpts: lastOpts,
  } as any;
};

const PAYLOAD = {
  state: 'test-state-123',
  nonce: 'test-nonce-456',
  codeVerifier: 'test-verifier-789',
};

describe('state-cookie', () => {
  let service: ReturnType<typeof createStateCookie>;
  let strapi: any;

  beforeEach(() => {
    strapi = makeStrapi();
    service = createStateCookie({ strapi });
  });

  it('round-trips a payload through set and consume', async () => {
    const ctx = makeCtx();
    await service.set(ctx, PAYLOAD);
    const result = await service.consume(ctx);
    expect(result).toEqual(PAYLOAD);
  });

  it('returns null when no cookie is present', async () => {
    const ctx = makeCtx();
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });

  it('returns null for a tampered JWT', async () => {
    const ctx = makeCtx();
    await service.set(ctx, PAYLOAD);
    const raw = ctx._jar.get('oidc_sso_state')!;
    ctx._jar.set('oidc_sso_state', raw.slice(0, -4) + 'XXXX');
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });

  it('returns null for a completely invalid string', async () => {
    const ctx = makeCtx();
    ctx._jar.set('oidc_sso_state', 'not-a-jwt');
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });

  it('pins the JWT to HS256 with typ=JWT', async () => {
    const ctx = makeCtx();
    await service.set(ctx, PAYLOAD);
    const raw = ctx._jar.get('oidc_sso_state')!;
    const header = decodeProtectedHeader(raw);
    expect(header.alg).toBe('HS256');
    expect(header.typ).toBe('JWT');
  });

  it('includes aud and iss claims in the JWT', async () => {
    const ctx = makeCtx();
    await service.set(ctx, PAYLOAD);
    const raw = ctx._jar.get('oidc_sso_state')!;
    const claims = decodeJwt(raw);
    expect(claims.aud).toBe('oidc-sso-state');
    expect(claims.iss).toBe('oidc-sso');
  });

  it('sets the cookie as httpOnly with sameSite=lax', async () => {
    const ctx = makeCtx();
    await service.set(ctx, PAYLOAD);
    const opts = ctx._lastOpts.get('oidc_sso_state')!;
    expect(opts.httpOnly).toBe(true);
    expect(opts.sameSite).toBe('lax');
  });

  it('defaults secure to ctx.secure when secureCookies is not set', async () => {
    const ctx = makeCtx(false);
    await service.set(ctx, PAYLOAD);
    expect(ctx._lastOpts.get('oidc_sso_state')!.secure).toBe(false);

    const ctx2 = makeCtx(true);
    await service.set(ctx2, PAYLOAD);
    expect(ctx2._lastOpts.get('oidc_sso_state')!.secure).toBe(true);
  });

  it('uses secureCookies config to override ctx.secure', async () => {
    const svc = createStateCookie({ strapi: makeStrapi({ secureCookies: true }) });
    const ctx = makeCtx(false);
    await svc.set(ctx, PAYLOAD);
    expect(ctx._lastOpts.get('oidc_sso_state')!.secure).toBe(true);
  });

  it('clears the cookie on consume', async () => {
    const ctx = makeCtx();
    await service.set(ctx, PAYLOAD);
    expect(ctx._jar.has('oidc_sso_state')).toBe(true);
    await service.consume(ctx);
    expect(ctx._jar.has('oidc_sso_state')).toBe(false);
  });

  it('rejects a JWT signed with a different secret', async () => {
    const wrongKey = new TextEncoder().encode('wrong-secret-wrong-secret-wrong!');
    const token = await new SignJWT({ ...PAYLOAD })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience('oidc-sso-state')
      .setIssuer('oidc-sso')
      .setIssuedAt()
      .setExpirationTime('600s')
      .sign(wrongKey);

    const ctx = makeCtx();
    ctx._jar.set('oidc_sso_state', token);
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });

  it('rejects a JWT with wrong audience', async () => {
    const key = new TextEncoder().encode(TEST_SECRET);
    const token = await new SignJWT({ ...PAYLOAD })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience('wrong-audience')
      .setIssuer('oidc-sso')
      .setIssuedAt()
      .setExpirationTime('600s')
      .sign(key);

    const ctx = makeCtx();
    ctx._jar.set('oidc_sso_state', token);
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });

  it('rejects a JWT with wrong issuer', async () => {
    const key = new TextEncoder().encode(TEST_SECRET);
    const token = await new SignJWT({ ...PAYLOAD })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience('oidc-sso-state')
      .setIssuer('wrong-issuer')
      .setIssuedAt()
      .setExpirationTime('600s')
      .sign(key);

    const ctx = makeCtx();
    ctx._jar.set('oidc_sso_state', token);
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });

  it('rejects an expired JWT', async () => {
    const key = new TextEncoder().encode(TEST_SECRET);
    const token = await new SignJWT({ ...PAYLOAD })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience('oidc-sso-state')
      .setIssuer('oidc-sso')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 700)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 100)
      .sign(key);

    const ctx = makeCtx();
    ctx._jar.set('oidc_sso_state', token);
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });

  it('returns null when payload fields are not strings', async () => {
    const key = new TextEncoder().encode(TEST_SECRET);
    const token = await new SignJWT({ state: 123, nonce: true, codeVerifier: null })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setAudience('oidc-sso-state')
      .setIssuer('oidc-sso')
      .setIssuedAt()
      .setExpirationTime('600s')
      .sign(key);

    const ctx = makeCtx();
    ctx._jar.set('oidc_sso_state', token);
    const result = await service.consume(ctx);
    expect(result).toBeNull();
  });
});
