import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { AppError } from '../errors/app-error.js';

const MAX_PART_HEADER_BYTES = 16 * 1024;
const MAX_TEXT_FIELDS_BYTES = 64 * 1024;
const MAX_PREAMBLE_BYTES = 4 * 1024;
const VALID_MIME_TYPE_REGEX = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;

export interface StreamedFilePart {
  originalFilename: string;
  mimeType: string;
  stream: AsyncIterable<Buffer>;
}

export interface ParseUploadOptions {
  maxFileBytes: number;
  queryFilename?: string;
  queryTitle?: string;
  queryMetadata?: string;
  onFileStream: (part: StreamedFilePart) => Promise<void>;
}

export interface ParsedUploadSummary {
  originalFilename: string;
  filenameDownload: string;
  sanitizedFilename: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
  title?: string;
  hasTitle: boolean;
  metadata: Record<string, unknown>;
  hasMetadata: boolean;
}

export function sanitizeFilename(rawFilename: string): string {
  const base = extractRawBasename(rawFilename);
  const replaced = base
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+/, '')
    .replace(/[._]+$/, '');

  if (replaced.length === 0) {
    return 'file';
  }

  if (replaced.length <= 120) {
    return replaced;
  }

  const extIdx = replaced.lastIndexOf('.');
  if (extIdx > 0 && replaced.length - extIdx <= 16) {
    const ext = replaced.slice(extIdx);
    const stem = replaced.slice(0, 120 - ext.length).replace(/[._]+$/, '');
    return `${stem.length > 0 ? stem : 'file'}${ext}`;
  }

  return replaced.slice(0, 120);
}

export function sanitizeDownloadFilename(rawFilename: string): string {
  const base = stripControlChars(extractRawBasename(rawFilename)).trim();

  if (base.length === 0 || base === '.' || base === '..') {
    return sanitizeFilename(rawFilename);
  }

  return base.length <= 255 ? base : base.slice(0, 255);
}

function extractRawBasename(rawFilename: string): string {
  const withoutControls = stripControlChars(rawFilename).trim();
  const slashParts = withoutControls.split(/[\\/]/);
  for (let i = slashParts.length - 1; i >= 0; i -= 1) {
    const part = slashParts[i]?.trim();
    if (part && part !== '.' && part !== '..') {
      return part;
    }
  }
  return '';
}

function stripControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      out += value.charAt(i);
    }
  }
  return out;
}

export async function parseAndStreamUpload(
  req: IncomingMessage,
  options: ParseUploadOptions,
): Promise<ParsedUploadSummary> {
  const rawContentType = getSingleHeader(req.headers['content-type']);
  const mediaType = extractMediaType(rawContentType);

  if (
    mediaType === 'application/json' ||
    mediaType === 'application/x-www-form-urlencoded' ||
    mediaType.endsWith('+json')
  ) {
    throw new AppError(
      'BAD_REQUEST',
      `Unsupported upload Content-Type "${mediaType}"; use multipart/form-data or a binary Content-Type`,
    );
  }

  if (mediaType === 'multipart/form-data') {
    const boundary = extractMultipartBoundary(rawContentType ?? '');
    return parseMultipartStream(req, boundary, options);
  }

  return parseRawBinaryStream(req, mediaType, options);
}

async function parseRawBinaryStream(
  req: IncomingMessage,
  mediaType: string,
  options: ParseUploadOptions,
): Promise<ParsedUploadSummary> {
  const headerFilename = decodeHeaderFilename(
    getSingleHeader(req.headers['x-file-name']),
  );
  const rawFilename = headerFilename ?? options.queryFilename?.trim();

  if (!rawFilename || rawFilename.trim().length === 0) {
    throw new AppError(
      'BAD_REQUEST',
      'Binary upload requires a filename via X-File-Name header or ?filename=... query parameter',
    );
  }

  const rawContentLength = getSingleHeader(req.headers['content-length']);
  let declaredBytes: number | undefined;
  if (rawContentLength !== undefined && /^\d+$/.test(rawContentLength.trim())) {
    const parsedLen = Number.parseInt(rawContentLength.trim(), 10);
    if (Number.isSafeInteger(parsedLen) && parsedLen >= 0) {
      declaredBytes = parsedLen;
    }
  }

  if (
    options.maxFileBytes > 0 &&
    declaredBytes !== undefined &&
    declaredBytes > options.maxFileBytes
  ) {
    throw new AppError(
      'LIMIT_EXCEEDED',
      `Uploaded file exceeds maximum allowed size of ${options.maxFileBytes} bytes`,
      { maxFileBytes: options.maxFileBytes },
    );
  }

  const headerTitle = getSingleHeader(req.headers['x-file-title']);
  const hasTitle = headerTitle !== undefined || options.queryTitle !== undefined;
  const title = headerTitle ?? options.queryTitle;

  const headerMetadata = getSingleHeader(req.headers['x-file-metadata']);
  const rawMetadataStr = headerMetadata ?? options.queryMetadata;
  const textByteTotal =
    (title !== undefined ? Buffer.byteLength(title, 'utf8') : 0) +
    (rawMetadataStr !== undefined ? Buffer.byteLength(rawMetadataStr, 'utf8') : 0);
  if (textByteTotal > MAX_TEXT_FIELDS_BYTES) {
    throw new AppError(
      'LIMIT_EXCEEDED',
      'Upload text metadata fields exceed maximum size of 64 KB',
    );
  }

  const hasMetadata = rawMetadataStr !== undefined && rawMetadataStr.trim().length > 0;
  const metadata = hasMetadata ? parseMetadataJsonObject(rawMetadataStr) : {};

  const normalizedMime = normalizeStorageMimeType(mediaType);
  const hash = createHash('sha256');
  let sizeBytes = 0;
  const iterator = req[Symbol.asyncIterator]();

  async function* boundedBinaryChunks(): AsyncGenerator<Buffer> {
    for (;;) {
      const next = await iterator.next();
      if (next.done) {
        break;
      }
      const chunk = toBuffer(next.value);
      if (chunk.length === 0) {
        continue;
      }
      sizeBytes += chunk.length;
      if (options.maxFileBytes > 0 && sizeBytes > options.maxFileBytes) {
        throw new AppError(
          'LIMIT_EXCEEDED',
          `Uploaded file exceeds maximum allowed size of ${options.maxFileBytes} bytes`,
          { maxFileBytes: options.maxFileBytes },
        );
      }
      hash.update(chunk);
      yield chunk;
    }

    if (!req.complete) {
      throw new AppError('BAD_REQUEST', 'Upload stream was aborted before completion');
    }
    if (declaredBytes !== undefined && sizeBytes !== declaredBytes) {
      throw new AppError(
        'BAD_REQUEST',
        'Uploaded byte count did not match declared Content-Length',
      );
    }
  }

  await options.onFileStream({
    originalFilename: rawFilename,
    mimeType: normalizedMime,
    stream: boundedBinaryChunks(),
  });

  return {
    originalFilename: rawFilename,
    filenameDownload: sanitizeDownloadFilename(rawFilename),
    sanitizedFilename: sanitizeFilename(rawFilename),
    mimeType: normalizedMime,
    sizeBytes,
    checksumSha256: hash.digest('hex'),
    ...(title !== undefined ? { title } : {}),
    hasTitle,
    metadata,
    hasMetadata,
  };
}

async function parseMultipartStream(
  req: IncomingMessage,
  boundary: string,
  options: ParseUploadOptions,
): Promise<ParsedUploadSummary> {
  const delimiter = Buffer.from(`\r\n--${boundary}`, 'utf8');
  const doubleCrlf = Buffer.from('\r\n\r\n', 'utf8');
  const iterator = req[Symbol.asyncIterator]();

  let buffer: Buffer = Buffer.from('\r\n', 'utf8');
  const streamState = { done: false };

  const pullMore = async (): Promise<boolean> => {
    if (streamState.done) {
      return false;
    }
    const next = await iterator.next();
    if (next.done) {
      streamState.done = true;
      return false;
    }
    const chunk = toBuffer(next.value);
    if (chunk.length > 0) {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
    }
    return true;
  };

  // 1. Advance to the opening `--<boundary>`
  for (;;) {
    const idx = buffer.indexOf(delimiter);
    if (idx !== -1) {
      while (buffer.length < idx + delimiter.length + 2) {
        const gotMore = await pullMore();
        if (!gotMore) {
          throw new AppError('BAD_REQUEST', 'Malformed multipart/form-data payload');
        }
      }
      const b0 = buffer[idx + delimiter.length];
      const b1 = buffer[idx + delimiter.length + 1];
      if (b0 === 0x2d && b1 === 0x2d) {
        throw new AppError('BAD_REQUEST', 'Multipart upload requires a "file" field');
      }
      if (b0 === 0x0d && b1 === 0x0a) {
        buffer = buffer.subarray(idx + delimiter.length + 2);
        break;
      }
      buffer = buffer.subarray(idx + delimiter.length);
      continue;
    }

    if (buffer.length > MAX_PREAMBLE_BYTES + delimiter.length) {
      throw new AppError('BAD_REQUEST', 'Missing opening multipart boundary');
    }

    const gotMore = await pullMore();
    if (!gotMore) {
      throw new AppError('BAD_REQUEST', 'Missing opening multipart boundary');
    }
  }

  let seenFile = false;
  let seenTitle = false;
  let seenMetadata = false;
  let originalFilename = '';
  let fileMimeType = 'application/octet-stream';
  let sizeBytes = 0;
  const fileHash = createHash('sha256');

  let title: string | undefined;
  let hasTitle = false;
  let metadata: Record<string, unknown> = {};
  let hasMetadata = false;
  let totalTextBytes = 0;

  let reachedClosingBoundary = false;

  while (!reachedClosingBoundary) {
    // 2. Parse current part headers up to \r\n\r\n
    let headerEnd = buffer.indexOf(doubleCrlf);
    while (headerEnd === -1) {
      if (buffer.length > MAX_PART_HEADER_BYTES) {
        throw new AppError('BAD_REQUEST', 'Multipart part headers exceed maximum size');
      }
      const gotMore = await pullMore();
      if (!gotMore) {
        throw new AppError('BAD_REQUEST', 'Truncated multipart part headers');
      }
      headerEnd = buffer.indexOf(doubleCrlf);
    }

    const rawHeaders = buffer.subarray(0, headerEnd).toString('utf8');
    buffer = buffer.subarray(headerEnd + doubleCrlf.length);

    const parsedHeaders = parsePartHeaders(rawHeaders);
    const fieldName = parsedHeaders.name;
    if (!fieldName) {
      throw new AppError(
        'BAD_REQUEST',
        'Multipart part Content-Disposition is missing field "name"',
      );
    }

    if (fieldName !== 'file' && fieldName !== 'title' && fieldName !== 'metadata') {
      throw new AppError(
        'BAD_REQUEST',
        `Unexpected multipart field "${fieldName}"; allowed fields are "file", "title", and "metadata"`,
      );
    }

    if (fieldName === 'file') {
      if (seenFile) {
        throw new AppError(
          'BAD_REQUEST',
          'Only a single "file" part may be uploaded per request',
        );
      }
      if (!parsedHeaders.filename || parsedHeaders.filename.trim().length === 0) {
        throw new AppError(
          'BAD_REQUEST',
          'Uploaded "file" part must include a non-empty filename',
        );
      }

      seenFile = true;
      originalFilename = parsedHeaders.filename;
      fileMimeType = normalizeStorageMimeType(parsedHeaders.contentType ?? '');

      const filePartState = { finished: false };

      const streamPartChunks = async function* (): AsyncGenerator<Buffer> {
        while (!filePartState.finished) {
          const delimIdx = buffer.indexOf(delimiter);
          if (delimIdx !== -1) {
            if (delimIdx > 0) {
              const leading = buffer.subarray(0, delimIdx);
              buffer = buffer.subarray(delimIdx);
              sizeBytes += leading.length;
              if (options.maxFileBytes > 0 && sizeBytes > options.maxFileBytes) {
                throw new AppError(
                  'LIMIT_EXCEEDED',
                  `Uploaded file exceeds maximum allowed size of ${options.maxFileBytes} bytes`,
                  { maxFileBytes: options.maxFileBytes },
                );
              }
              fileHash.update(leading);
              yield leading;
              continue;
            }

            while (buffer.length < delimiter.length + 2) {
              const gotMore = await pullMore();
              if (!gotMore) {
                throw new AppError(
                  'BAD_REQUEST',
                  'Truncated multipart boundary at end of file part',
                );
              }
            }

            const b0 = buffer[delimiter.length];
            const b1 = buffer[delimiter.length + 1];
            if (b0 === 0x2d && b1 === 0x2d) {
              buffer = buffer.subarray(delimiter.length + 2);
              reachedClosingBoundary = true;
              filePartState.finished = true;
              break;
            }
            if (b0 === 0x0d && b1 === 0x0a) {
              buffer = buffer.subarray(delimiter.length + 2);
              filePartState.finished = true;
              break;
            }

            // Delimiter bytes were part of binary content (not followed by `--` or `\r\n`)
            const literalPrefix = buffer.subarray(0, delimiter.length);
            buffer = buffer.subarray(delimiter.length);
            sizeBytes += literalPrefix.length;
            if (options.maxFileBytes > 0 && sizeBytes > options.maxFileBytes) {
              throw new AppError(
                'LIMIT_EXCEEDED',
                `Uploaded file exceeds maximum allowed size of ${options.maxFileBytes} bytes`,
                { maxFileBytes: options.maxFileBytes },
              );
            }
            fileHash.update(literalPrefix);
            yield literalPrefix;
            continue;
          }

          const keepTail = delimiter.length - 1;
          if (buffer.length > keepTail) {
            const safeEnd = buffer.length - keepTail;
            const safeChunk = buffer.subarray(0, safeEnd);
            buffer = buffer.subarray(safeEnd);
            sizeBytes += safeChunk.length;
            if (options.maxFileBytes > 0 && sizeBytes > options.maxFileBytes) {
              throw new AppError(
                'LIMIT_EXCEEDED',
                `Uploaded file exceeds maximum allowed size of ${options.maxFileBytes} bytes`,
                { maxFileBytes: options.maxFileBytes },
              );
            }
            fileHash.update(safeChunk);
            yield safeChunk;
            continue;
          }

          const gotMore = await pullMore();
          if (!gotMore) {
            throw new AppError(
              'BAD_REQUEST',
              'Malformed or truncated multipart/form-data stream',
            );
          }
        }
      };

      await options.onFileStream({
        originalFilename,
        mimeType: fileMimeType,
        stream: streamPartChunks(),
      });

      if (!filePartState.finished) {
        throw new AppError('INTERNAL_ERROR', 'Upload file stream was not fully consumed');
      }
      continue;
    }

    if (fieldName === 'title' && seenTitle) {
      throw new AppError(
        'BAD_REQUEST',
        'Only a single "title" field may be provided per upload',
      );
    }
    if (fieldName === 'metadata' && seenMetadata) {
      throw new AppError(
        'BAD_REQUEST',
        'Only a single "metadata" field may be provided per upload',
      );
    }
    if (fieldName === 'title') {
      seenTitle = true;
    } else {
      seenMetadata = true;
    }

    // Text field (`title` or `metadata`) — bounded by MAX_TEXT_FIELDS_BYTES
    const textChunks: Buffer[] = [];

    for (;;) {
      const delimIdx = buffer.indexOf(delimiter);
      if (delimIdx !== -1) {
        while (buffer.length < delimIdx + delimiter.length + 2) {
          const gotMore = await pullMore();
          if (!gotMore) {
            throw new AppError('BAD_REQUEST', 'Truncated multipart field');
          }
        }
        const b0 = buffer[delimIdx + delimiter.length];
        const b1 = buffer[delimIdx + delimiter.length + 1];
        if ((b0 === 0x2d && b1 === 0x2d) || (b0 === 0x0d && b1 === 0x0a)) {
          if (delimIdx > 0) {
            totalTextBytes += delimIdx;
            if (totalTextBytes > MAX_TEXT_FIELDS_BYTES) {
              throw new AppError(
                'LIMIT_EXCEEDED',
                'Multipart text fields exceed maximum size of 64 KB',
              );
            }
            textChunks.push(buffer.subarray(0, delimIdx));
          }
          buffer = buffer.subarray(delimIdx + delimiter.length + 2);
          if (b0 === 0x2d && b1 === 0x2d) {
            reachedClosingBoundary = true;
          }
          break;
        }

        const literalEnd = delimIdx + delimiter.length;
        totalTextBytes += literalEnd;
        if (totalTextBytes > MAX_TEXT_FIELDS_BYTES) {
          throw new AppError(
            'LIMIT_EXCEEDED',
            'Multipart text fields exceed maximum size of 64 KB',
          );
        }
        textChunks.push(buffer.subarray(0, literalEnd));
        buffer = buffer.subarray(literalEnd);
        continue;
      }

      const keepTail = delimiter.length - 1;
      if (buffer.length > keepTail) {
        const safeEnd = buffer.length - keepTail;
        totalTextBytes += safeEnd;
        if (totalTextBytes > MAX_TEXT_FIELDS_BYTES) {
          throw new AppError(
            'LIMIT_EXCEEDED',
            'Multipart text fields exceed maximum size of 64 KB',
          );
        }
        textChunks.push(buffer.subarray(0, safeEnd));
        buffer = buffer.subarray(safeEnd);
        continue;
      }

      const gotMore = await pullMore();
      if (!gotMore) {
        throw new AppError('BAD_REQUEST', 'Truncated multipart text field');
      }
    }

    const fieldValue = Buffer.concat(textChunks).toString('utf8');
    if (fieldName === 'title') {
      hasTitle = true;
      title = fieldValue;
    } else {
      if (fieldValue.trim().length > 0) {
        hasMetadata = true;
        metadata = parseMetadataJsonObject(fieldValue);
      }
    }
  }

  // Drain any trailing `\r\n` epilogue cleanly (bounded by MAX_PREAMBLE_BYTES)
  while (!streamState.done) {
    if (buffer.length > MAX_PREAMBLE_BYTES) {
      throw new AppError(
        'BAD_REQUEST',
        'Multipart epilogue exceeds maximum allowed size',
      );
    }
    const gotMore = await pullMore();
    if (!gotMore) {
      break;
    }
  }

  if (!req.complete) {
    throw new AppError('BAD_REQUEST', 'Upload stream was aborted before completion');
  }

  if (!seenFile) {
    throw new AppError('BAD_REQUEST', 'Multipart upload requires a "file" field');
  }

  return {
    originalFilename,
    filenameDownload: sanitizeDownloadFilename(originalFilename),
    sanitizedFilename: sanitizeFilename(originalFilename),
    mimeType: fileMimeType,
    sizeBytes,
    checksumSha256: fileHash.digest('hex'),
    ...(title !== undefined ? { title } : {}),
    hasTitle,
    metadata,
    hasMetadata,
  };
}

function parsePartHeaders(rawHeaderBlock: string): {
  name?: string;
  filename?: string;
  contentType?: string;
} {
  const lines = rawHeaderBlock.split('\r\n');
  let dispositionLine: string | undefined;
  let contentTypeLine: string | undefined;

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }
    const headerName = line.slice(0, colonIdx).trim().toLowerCase();
    const headerVal = line.slice(colonIdx + 1).trim();
    if (headerName === 'content-disposition') {
      dispositionLine = headerVal;
    } else if (headerName === 'content-type') {
      contentTypeLine = headerVal;
    }
  }

  if (!dispositionLine || !/^form-data\b/i.test(dispositionLine)) {
    throw new AppError(
      'BAD_REQUEST',
      'Multipart part requires Content-Disposition: form-data',
    );
  }

  const name = extractDispositionParam(dispositionLine, 'name');
  const rfc5987Filename = extractRfc5987Filename(dispositionLine);
  const plainFilename = extractDispositionParam(dispositionLine, 'filename');
  const filename = rfc5987Filename ?? plainFilename;
  const contentType = contentTypeLine ? extractMediaType(contentTypeLine) : undefined;

  return {
    ...(name !== undefined ? { name } : {}),
    ...(filename !== undefined ? { filename } : {}),
    ...(contentType && contentType.length > 0 ? { contentType } : {}),
  };
}

function extractDispositionParam(
  headerVal: string,
  paramName: string,
): string | undefined {
  const regex = new RegExp(
    `(?:^|;)\\s*${paramName}\\s*=\\s*(?:"((?:\\\\.|[^"\\\\])*)"|([^;\\s]+))`,
    'i',
  );
  const match = regex.exec(headerVal);
  if (!match) {
    return undefined;
  }
  if (match[1] !== undefined) {
    return match[1].replace(/\\(.)/g, '$1');
  }
  return match[2];
}

function extractRfc5987Filename(headerVal: string): string | undefined {
  const match = /(?:^|;)\s*filename\*\s*=\s*utf-8''([^;\s]+)/i.exec(headerVal);
  if (!match || match[1] === undefined) {
    return undefined;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
}

function extractMultipartBoundary(contentTypeHeader: string): string {
  const parts = contentTypeHeader.split(';').slice(1);
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    if (key !== 'boundary') {
      continue;
    }
    let val = part.slice(eqIdx + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1);
    }
    if (val.length >= 1 && val.length <= 200 && !containsAsciiControl(val)) {
      return val;
    }
  }
  throw new AppError('BAD_REQUEST', 'Missing or invalid multipart/form-data boundary');
}

function containsAsciiControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function normalizeStorageMimeType(mediaType: string): string {
  const trimmed = mediaType.trim().toLowerCase();
  if (trimmed.length > 0 && VALID_MIME_TYPE_REGEX.test(trimmed)) {
    return trimmed;
  }
  return 'application/octet-stream';
}

function extractMediaType(rawContentType: string | undefined): string {
  if (!rawContentType) {
    return '';
  }
  const semiIdx = rawContentType.indexOf(';');
  const raw = semiIdx === -1 ? rawContentType : rawContentType.slice(0, semiIdx);
  return raw.trim().toLowerCase();
}

function decodeHeaderFilename(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (/%[0-9a-fA-F]{2}/.test(trimmed)) {
    try {
      return decodeURIComponent(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function parseMetadataJsonObject(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError('BAD_REQUEST', 'Field "metadata" must be valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AppError('BAD_REQUEST', 'Field "metadata" must be a JSON object');
  }
  const proto: unknown = Object.getPrototypeOf(parsed);
  if (proto !== Object.prototype && proto !== null) {
    throw new AppError('BAD_REQUEST', 'Field "metadata" must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function getSingleHeader(header: string | string[] | undefined): string | undefined {
  if (typeof header === 'string') {
    return header;
  }
  if (Array.isArray(header) && typeof header[0] === 'string') {
    return header[0];
  }
  return undefined;
}

function toBuffer(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) {
    return chunk;
  }
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (typeof chunk === 'string') {
    return Buffer.from(chunk, 'utf8');
  }
  throw new AppError('BAD_REQUEST', 'Invalid upload stream chunk');
}
