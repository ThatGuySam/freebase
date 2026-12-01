import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors/app-error.js';

const BASE64URL_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
export const MAX_SAFE_EXP_SECONDS = 8_640_000_000_000;

export interface AccessTokenClaims {
  triggerDepth?: number;
  triggerChainIds?: readonly string[];
}

export interface VerifiedAccessToken {
  userId: string;
  iat: number;
  exp: number;
  triggerDepth?: number;
  triggerChainIds?: readonly string[];
}

function encodeBase64UrlJson(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const decoded = Buffer.from(segment, 'base64url');
  if (decoded.toString('base64url') !== segment) {
    throw new Error('Non-canonical base64url segment');
  }
  const parsed: unknown = JSON.parse(decoded.toString('utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('JWT segment must decode to a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function unauthorizedError(): AppError {
  return new AppError('UNAUTHORIZED', 'Invalid or expired access token');
}

export function signAccessToken(
  userId: string,
  secret: string,
  ttlSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  claims?: AccessTokenClaims,
): string {
  const iat = Math.floor(nowSeconds);
  const exp = iat + Math.floor(ttlSeconds);

  const encodedHeader = encodeBase64UrlJson({
    alg: 'HS256',
    typ: 'JWT',
  });
  const payload: Record<string, unknown> = {
    sub: userId,
    iat,
    exp,
  };
  if (
    claims?.triggerDepth !== undefined &&
    Number.isInteger(claims.triggerDepth) &&
    claims.triggerDepth >= 0
  ) {
    payload.trg_depth = claims.triggerDepth;
  }
  if (claims?.triggerChainIds && claims.triggerChainIds.length > 0) {
    payload.trg_ids = [...claims.triggerChainIds];
  }
  const encodedPayload = encodeBase64UrlJson(payload);

  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = createHmac('sha256', secret).update(signingInput).digest('base64url');

  return `${signingInput}.${signature}`;
}

export function verifyAccessToken(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VerifiedAccessToken {
  if (typeof token !== 'string' || token.length === 0) {
    throw unauthorizedError();
  }

  const segments = token.split('.');
  if (segments.length !== 3) {
    throw unauthorizedError();
  }

  const [headerSegment, payloadSegment, signatureSegment] = segments;
  if (
    !headerSegment ||
    !payloadSegment ||
    !signatureSegment ||
    !BASE64URL_SEGMENT_PATTERN.test(headerSegment) ||
    !BASE64URL_SEGMENT_PATTERN.test(payloadSegment) ||
    !BASE64URL_SEGMENT_PATTERN.test(signatureSegment)
  ) {
    throw unauthorizedError();
  }

  const expectedSignature = createHmac('sha256', secret)
    .update(`${headerSegment}.${payloadSegment}`)
    .digest();

  const providedSignature = Buffer.from(signatureSegment, 'base64url');
  if (
    providedSignature.toString('base64url') !== signatureSegment ||
    providedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(providedSignature, expectedSignature)
  ) {
    throw unauthorizedError();
  }

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson(headerSegment);
    payload = decodeBase64UrlJson(payloadSegment);
  } catch {
    throw unauthorizedError();
  }

  if (
    header.crit !== undefined ||
    header.alg !== 'HS256' ||
    (header.typ !== undefined && header.typ !== 'JWT')
  ) {
    throw unauthorizedError();
  }

  const sub = payload.sub;
  const iat = payload.iat;
  const exp = payload.exp;

  if (
    typeof sub !== 'string' ||
    sub.length === 0 ||
    typeof iat !== 'number' ||
    !Number.isFinite(iat) ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp) ||
    exp <= nowSeconds ||
    exp > MAX_SAFE_EXP_SECONDS
  ) {
    throw unauthorizedError();
  }

  const rawTriggerDepth = payload.trg_depth;
  const triggerDepth =
    typeof rawTriggerDepth === 'number' &&
    Number.isInteger(rawTriggerDepth) &&
    rawTriggerDepth >= 0
      ? rawTriggerDepth
      : undefined;

  const rawTriggerChainIds = payload.trg_ids;
  const triggerChainIds =
    Array.isArray(rawTriggerChainIds) &&
    rawTriggerChainIds.every((item): item is string => typeof item === 'string')
      ? [...rawTriggerChainIds]
      : undefined;

  return {
    userId: sub,
    iat,
    exp,
    ...(triggerDepth !== undefined ? { triggerDepth } : {}),
    ...(triggerChainIds !== undefined ? { triggerChainIds } : {}),
  };
}
