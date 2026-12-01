import { AppError } from '../errors/app-error.js';

export async function readBoundedJsonResponse(
  res: Response,
  maxBytes: number,
  failureMessage: string,
): Promise<unknown> {
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new AppError('UNAUTHORIZED', failureMessage);
  }

  const rawContentLength = res.headers.get('content-length');
  if (rawContentLength !== null) {
    const advertisedBytes = Number.parseInt(rawContentLength.trim(), 10);
    if (Number.isFinite(advertisedBytes) && advertisedBytes > maxBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw new AppError('UNAUTHORIZED', failureMessage);
    }
  }

  let rawText: string;
  const bodyStream = res.body as ReadableStream<Uint8Array> | null;
  if (!bodyStream) {
    rawText = await res.text();
    if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
      throw new AppError('UNAUTHORIZED', failureMessage);
    }
  } else {
    const reader = bodyStream.getReader();
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value.byteLength === 0) {
          continue;
        }
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new AppError('UNAUTHORIZED', failureMessage);
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }

    rawText = Buffer.concat(chunks).toString('utf8');
  }

  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new AppError('UNAUTHORIZED', failureMessage);
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
