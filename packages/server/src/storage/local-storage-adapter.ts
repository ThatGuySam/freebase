import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  open,
  rename,
  rmdir,
  stat,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../errors/app-error.js';
import type {
  ByteRange,
  GetObjectResult,
  PutObjectInput,
  StorageAdapter,
} from './storage-types.js';

export interface LocalStorageAdapterOptions {
  localDir: string;
}

export function createLocalStorageAdapter(
  options: LocalStorageAdapterOptions,
): StorageAdapter {
  const resolvedRoot = path.resolve(options.localDir);
  const rootPrefix = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : `${resolvedRoot}${path.sep}`;

  const resolveSafePath = (storageKey: string): string => {
    if (
      typeof storageKey !== 'string' ||
      storageKey.length === 0 ||
      storageKey.includes('\0') ||
      storageKey.includes('\\')
    ) {
      throw new AppError('BAD_REQUEST', 'Invalid storage key');
    }

    const resolvedPath = path.resolve(resolvedRoot, storageKey);
    if (!resolvedPath.startsWith(rootPrefix)) {
      throw new AppError(
        'BAD_REQUEST',
        'Storage key escapes configured storage directory',
      );
    }
    return resolvedPath;
  };

  const pruneEmptyParents = async (startDir: string): Promise<void> => {
    let current = startDir;
    while (current.startsWith(rootPrefix) && current.length > resolvedRoot.length) {
      try {
        await rmdir(current);
      } catch {
        break;
      }
      current = path.dirname(current);
    }
  };

  return {
    driver: 'local',

    async putObject(input: PutObjectInput): Promise<void> {
      const targetPath = resolveSafePath(input.storageKey);
      const targetDir = path.dirname(targetPath);
      await mkdir(targetDir, { recursive: true });

      const tempPath = path.join(targetDir, `.tmp-${randomUUID()}`);
      let handle: FileHandle | null = await open(tempPath, 'wx', 0o600);

      try {
        if (Buffer.isBuffer(input.body)) {
          await writeFullBuffer(handle, input.body);
        } else {
          for await (const chunk of input.body) {
            if (chunk.length > 0) {
              await writeFullBuffer(handle, chunk);
            }
          }
        }

        const closingHandle = handle;
        handle = null;
        await closingHandle.close();
        await rename(tempPath, targetPath);
      } catch (err) {
        if (handle !== null) {
          await handle.close().catch(() => undefined);
        }
        await unlink(tempPath).catch(() => undefined);
        await pruneEmptyParents(targetDir);
        throw err;
      }
    },

    async getObject(storageKey: string, range?: ByteRange): Promise<GetObjectResult> {
      const targetPath = resolveSafePath(storageKey);

      let fileStat: Awaited<ReturnType<typeof stat>>;
      try {
        fileStat = await stat(targetPath);
      } catch (err) {
        if (isErrnoCode(err, 'ENOENT')) {
          throw new AppError('NOT_FOUND');
        }
        throw err;
      }

      if (!fileStat.isFile()) {
        throw new AppError('NOT_FOUND');
      }

      const totalSize = fileStat.size;
      if (range !== undefined) {
        if (
          totalSize === 0 ||
          range.start < 0 ||
          range.end < range.start ||
          range.end >= totalSize
        ) {
          throw new AppError('BAD_REQUEST', 'Requested byte range is out of bounds');
        }
        const contentLength = range.end - range.start + 1;
        return {
          stream: streamLocalFile(targetPath, range),
          contentLength,
        };
      }

      if (totalSize === 0) {
        return {
          stream: emptyBufferStream(),
          contentLength: 0,
        };
      }

      return {
        stream: streamLocalFile(targetPath),
        contentLength: totalSize,
      };
    },

    async deleteObject(storageKey: string): Promise<void> {
      const targetPath = resolveSafePath(storageKey);
      try {
        await unlink(targetPath);
      } catch (err) {
        if (!isErrnoCode(err, 'ENOENT')) {
          throw err;
        }
      }
      await pruneEmptyParents(path.dirname(targetPath));
    },
  };
}

async function writeFullBuffer(handle: FileHandle, buffer: Buffer): Promise<void> {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, offset, buffer.length - offset);
    if (bytesWritten <= 0) {
      throw new AppError('INTERNAL_ERROR', 'Failed to write bytes to local storage');
    }
    offset += bytesWritten;
  }
}

async function* streamLocalFile(
  filePath: string,
  range?: ByteRange,
): AsyncGenerator<Buffer> {
  const readStream =
    range !== undefined
      ? createReadStream(filePath, { start: range.start, end: range.end })
      : createReadStream(filePath);

  try {
    for await (const chunk of readStream) {
      if (Buffer.isBuffer(chunk)) {
        yield chunk;
      } else if (typeof chunk === 'string') {
        yield Buffer.from(chunk, 'utf8');
      } else {
        yield Buffer.from(chunk as Uint8Array);
      }
    }
  } catch (err) {
    if (isErrnoCode(err, 'ENOENT')) {
      throw new AppError('NOT_FOUND');
    }
    throw err;
  } finally {
    if (!readStream.destroyed) {
      readStream.destroy();
    }
  }
}

async function* emptyBufferStream(): AsyncGenerator<Buffer> {
  // Intentionally yields zero chunks for 0-byte files.
}

function isErrnoCode(err: unknown, code: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === code
  );
}
