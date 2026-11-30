export type StorageDriver = 'local' | 's3';

export interface ByteRange {
  start: number;
  end: number;
}

export interface PutObjectInput {
  storageKey: string;
  body: Buffer | AsyncIterable<Buffer>;
  contentType: string;
  contentLength?: number;
}

export interface GetObjectResult {
  stream: AsyncIterable<Buffer>;
  contentLength: number;
}

export interface StorageAdapter {
  readonly driver: StorageDriver;
  putObject(input: PutObjectInput): Promise<void>;
  getObject(storageKey: string, range?: ByteRange): Promise<GetObjectResult>;
  deleteObject(storageKey: string): Promise<void>;
}
