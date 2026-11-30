import type { ServerConfig } from '../config/server-config.js';
import {
  createLocalStorageAdapter,
  type LocalStorageAdapterOptions,
} from './local-storage-adapter.js';
import {
  buildS3ObjectUrl,
  createS3StorageAdapter,
  encodeRfc3986,
  encodeS3KeyPath,
  signAwsSigV4Headers,
  type S3StorageAdapterOptions,
  type SignedS3Request,
} from './s3-storage-adapter.js';
import type { StorageAdapter } from './storage-types.js';

export {
  buildS3ObjectUrl,
  createLocalStorageAdapter,
  createS3StorageAdapter,
  encodeRfc3986,
  encodeS3KeyPath,
  signAwsSigV4Headers,
  type LocalStorageAdapterOptions,
  type S3StorageAdapterOptions,
  type SignedS3Request,
};

export {
  parseAndStreamUpload,
  sanitizeDownloadFilename,
  sanitizeFilename,
  type ParsedUploadSummary,
  type ParseUploadOptions,
  type StreamedFilePart,
} from './multipart-parser.js';

export {
  buildContentDispositionHeader,
  createFileService,
  isSafeInlineMimeType,
  type FileService,
  type FileServiceDependencies,
} from './file-service.js';

export type {
  ByteRange,
  GetObjectResult,
  PutObjectInput,
  StorageAdapter,
  StorageDriver,
} from './storage-types.js';

export function createStorageAdapter(config: ServerConfig): StorageAdapter {
  if (config.storageDriver === 's3') {
    if (!config.s3Bucket || !config.s3AccessKeyId || !config.s3SecretAccessKey) {
      throw new Error(
        'S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY are required when STORAGE_DRIVER is "s3"',
      );
    }
    return createS3StorageAdapter({
      bucket: config.s3Bucket,
      region: config.s3Region,
      ...(config.s3Endpoint !== undefined ? { endpoint: config.s3Endpoint } : {}),
      accessKeyId: config.s3AccessKeyId,
      secretAccessKey: config.s3SecretAccessKey,
      forcePathStyle: config.s3ForcePathStyle,
    });
  }

  return createLocalStorageAdapter({
    localDir: config.storageLocalDir,
  });
}
