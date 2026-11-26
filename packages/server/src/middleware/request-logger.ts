import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import type { RequestActor } from '../auth/request-actor.js';

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export function createRequestLogger(options: RequestLoggerOptions): RequestHandler {
  return (req, res, next) => {
    const rawRequestId = req.headers['x-request-id'];
    const candidateRequestId =
      typeof rawRequestId === 'string' ? rawRequestId.trim() : '';
    const requestId = SAFE_REQUEST_ID_RE.test(candidateRequestId)
      ? candidateRequestId
      : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('x-request-id', requestId);

    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const maybeActor = req.actor as RequestActor | undefined;
      const entry: RequestLogEntry = {
        requestId,
        method: req.method,
        route: req.originalUrl.split('?')[0] ?? req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        userId: maybeActor ? maybeActor.userId : null,
        timestamp: new Date().toISOString(),
      };

      if (options.onLog) {
        options.onLog(entry);
      } else if (options.enabled) {
        process.stdout.write(`${JSON.stringify(entry)}\n`);
      }
    });

    next();
  };
}

export interface RequestLogEntry {
  requestId: string;
  method: string;
  route: string;
  status: number;
  durationMs: number;
  userId: string | null;
  timestamp: string;
}

export interface RequestLoggerOptions {
  enabled: boolean;
  onLog?: (entry: RequestLogEntry) => void;
}
