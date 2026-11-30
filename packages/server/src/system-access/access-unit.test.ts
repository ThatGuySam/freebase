import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createAccessGate } from '../access/access-gate.js';
import { createAnonymousActor } from '../auth/request-actor.js';
import { createMailer } from '../email/mailer.js';
import { AppError } from '../errors/app-error.js';
import { signAccessToken, verifyAccessToken } from './jwt.js';
import { hashPassword, verifyPassword } from './password-hash.js';

describe('password-hash (scrypt)', () => {
  it('hashes passwords in scrypt$<saltHex>$<derivedHex> format with a 16-byte random salt', async () => {
    const first = await hashPassword('CorrectHorseBatteryStaple!');
    const second = await hashPassword('CorrectHorseBatteryStaple!');

    expect(first).not.toBe(second);

    const parts = first.split('$');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('scrypt');
    expect(parts[1]).toMatch(/^[0-9a-f]{32}$/);
    expect(parts[2]).toMatch(/^[0-9a-f]{128}$/);
  });

  it('verifies matching passwords and rejects non-matching passwords', async () => {
    const stored = await hashPassword('s3cr3t-p@ssw0rd-🚀');

    await expect(verifyPassword('s3cr3t-p@ssw0rd-🚀', stored)).resolves.toBe(true);
    await expect(verifyPassword('s3cr3t-p@ssw0rd-wrong', stored)).resolves.toBe(false);
    await expect(verifyPassword('', stored)).resolves.toBe(false);
  });

  it('safely returns false on malformed or tampered stored hashes', async () => {
    const valid = await hashPassword('hunter22');
    const [prefix, saltHex, derivedHex] = valid.split('$');
    if (!prefix || !saltHex || !derivedHex) {
      throw new Error('Expected 3-segment scrypt hash');
    }
    const flippedLastChar =
      derivedHex.slice(0, -1) + (derivedHex.endsWith('0') ? '1' : '0');
    const tampered = `${prefix}$${saltHex}$${flippedLastChar}`;

    await expect(verifyPassword('hunter22', tampered)).resolves.toBe(false);
    await expect(verifyPassword('hunter22', '')).resolves.toBe(false);
    await expect(verifyPassword('hunter22', 'bcrypt$deadbeef$cafebabe')).resolves.toBe(
      false,
    );
    await expect(verifyPassword('hunter22', 'scrypt$xyz$1234')).resolves.toBe(false);
    await expect(verifyPassword('hunter22', 'scrypt$abc$1234')).resolves.toBe(false);
  });

  it('enforces the 256-byte UTF-8 password cap in hashPassword and verifyPassword', async () => {
    const exact256Bytes = 'a'.repeat(256);
    const exactHash = await hashPassword(exact256Bytes);
    await expect(verifyPassword(exact256Bytes, exactHash)).resolves.toBe(true);

    const ascii257Bytes = 'a'.repeat(257);
    await expect(hashPassword(ascii257Bytes)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    });
    await expect(verifyPassword(ascii257Bytes, exactHash)).resolves.toBe(false);

    // 65 4-byte UTF-8 emojis = 65 characters (< 256 chars) but 260 UTF-8 bytes (> 256 bytes)
    const multibyte260Bytes = '🚀'.repeat(65);
    await expect(hashPassword(multibyte260Bytes)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    });
    await expect(verifyPassword(multibyte260Bytes, exactHash)).resolves.toBe(false);
  });
});

describe('jwt (RFC 7519 HS256)', () => {
  const secret = 'test-jwt-secret-with-high-entropy-0123456789';
  const userId = '550e8400-e29b-41d4-a716-446655440000';

  it('signs minimal HS256 tokens holding ONLY { sub, iat, exp } and verifies them', () => {
    const now = 1_750_000_000;
    const token = signAccessToken(userId, secret, 900, now);

    const segments = token.split('.');
    expect(segments).toHaveLength(3);
    const [headerB64, payloadB64] = segments;
    if (!headerB64 || !payloadB64) {
      throw new Error('Expected JWT header and payload segments');
    }

    const decodedHeader = JSON.parse(
      Buffer.from(headerB64, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    const decodedPayload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;

    expect(decodedHeader).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(Object.keys(decodedPayload).sort()).toEqual(['exp', 'iat', 'sub']);
    expect(decodedPayload).toEqual({
      sub: userId,
      iat: now,
      exp: now + 900,
    });

    const verified = verifyAccessToken(token, secret, now + 899);
    expect(verified).toEqual({
      userId,
      iat: now,
      exp: now + 900,
    });
  });

  it('rejects expired tokens at or after exp with UNAUTHORIZED', () => {
    const now = 1_750_000_000;
    const token = signAccessToken(userId, secret, 900, now);

    expect(() => verifyAccessToken(token, secret, now + 900)).toThrowError(AppError);

    let expiredErr: unknown;
    try {
      verifyAccessToken(token, secret, now + 901);
    } catch (err) {
      expiredErr = err;
    }
    expect(expiredErr).toBeInstanceOf(AppError);
    expect(expiredErr).toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });

  it('rejects tampered payloads, wrong secrets, alg=none attacks, and malformed tokens', () => {
    const now = 1_750_000_000;
    const token = signAccessToken(userId, secret, 900, now);
    const [headerSeg, _payloadSeg, sigSeg] = token.split('.');

    // Wrong secret
    expect(() => verifyAccessToken(token, 'different-secret', now)).toThrowError(
      AppError,
    );

    // Tampered payload with original signature
    const escalatedPayload = Buffer.from(
      JSON.stringify({
        sub: '00000000-0000-0000-0000-000000000001',
        iat: now,
        exp: now + 900,
      }),
      'utf8',
    ).toString('base64url');
    expect(() =>
      verifyAccessToken(`${headerSeg}.${escalatedPayload}.${sigSeg}`, secret, now),
    ).toThrowError(AppError);

    // alg: "none" attack
    const noneHeader = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
      'utf8',
    ).toString('base64url');
    expect(() =>
      verifyAccessToken(`${noneHeader}.${escalatedPayload}.`, secret, now),
    ).toThrowError(AppError);

    // Valid HMAC signature over non-HS256 header
    const wrongAlgHeader = Buffer.from(
      JSON.stringify({ alg: 'HS512', typ: 'JWT' }),
      'utf8',
    ).toString('base64url');
    const wrongAlgSig = createHmac('sha256', secret)
      .update(`${wrongAlgHeader}.${escalatedPayload}`)
      .digest('base64url');
    expect(() =>
      verifyAccessToken(
        `${wrongAlgHeader}.${escalatedPayload}.${wrongAlgSig}`,
        secret,
        now,
      ),
    ).toThrowError(AppError);

    // Empty sub signed with valid secret
    const emptySubToken = signAccessToken('', secret, 900, now);
    expect(() => verifyAccessToken(emptySubToken, secret, now)).toThrowError(AppError);

    // Structural malformations
    expect(() => verifyAccessToken('', secret, now)).toThrowError(AppError);
    expect(() => verifyAccessToken('only.two', secret, now)).toThrowError(AppError);
    expect(() => verifyAccessToken('a.b.c.d', secret, now)).toThrowError(AppError);
  });
});

describe('mailer', () => {
  it('records log transport messages up to 100 entries without leaking body tokens to stdout', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const mailer = createMailer({
        emailTransport: 'log',
        emailFrom: 'noreply@example.com',
        smtpPort: 587,
        smtpSecure: false,
      });

      for (let i = 0; i < 105; i += 1) {
        await mailer.send({
          to: `user${i}@example.com`,
          subject: 'Reset your password',
          text: `Secret token: super-secret-reset-token-${i}`,
        });
      }

      expect(mailer.sentMessages).toHaveLength(100);
      expect(mailer.sentMessages[0]?.to).toBe('user5@example.com');
      expect(mailer.sentMessages[99]?.to).toBe('user104@example.com');

      const loggedOutput = infoSpy.mock.calls.map((args) => args.join(' ')).join('\n');
      expect(loggedOutput).not.toContain('super-secret-reset-token');
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('does not retain sentMessages in memory when emailTransport !== "log"', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    try {
      const webhookMailer = createMailer({
        emailTransport: 'webhook',
        emailFrom: 'noreply@example.com',
        emailWebhookUrl: 'https://hooks.example.com/email',
        smtpPort: 587,
        smtpSecure: false,
      });

      await webhookMailer.send({
        to: 'alice@example.com',
        subject: 'Reset your password',
        text: 'Reset token: secret-token',
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(webhookMailer.sentMessages).toEqual([]);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('createAccessGate bootstrapOpenAccess guardrails', () => {
  it('denies system_* tables even when bootstrapOpenAccess is true and policyProvider is undefined', async () => {
    const gate = createAccessGate({ bootstrapOpenAccess: true });
    const anon = createAnonymousActor();

    const userTableDecision = await gate.authorizeTableAction(anon, 'posts', 'create');
    expect(userTableDecision.allowed).toBe(true);

    for (const sysTable of ['system_users', 'system_api_tokens', 'system_files']) {
      const sysDecision = await gate.authorizeTableAction(anon, sysTable, 'read');
      expect(sysDecision.allowed).toBe(false);
    }
  });
});
