import { isDocumentFormat, type AllowedTargetRule } from './config.js';
import { isSafeRoomSegment, type ParsedRoom } from './room-name.js';

export interface AuthorizeAndLoadResult {
  readonly allowed: boolean;
  readonly readOnly: boolean;
  readonly initialValue: unknown;
  readonly initialBytes?: Uint8Array;
}

export interface VerifyAccessResult {
  readonly allowed: boolean;
  readonly readOnly: boolean;
}

export interface SaveTargetPayload {
  readonly value: unknown;
  readonly bytes: Uint8Array;
  readonly format: string;
  readonly contentType: string;
}

export interface SaveTargetResult {
  readonly ok: boolean;
  readonly status: number;
}

export interface FreebaseClient {
  checkHealth(): Promise<boolean>;
  authorizeAndLoadTarget(
    room: ParsedRoom,
    token: string,
  ): Promise<AuthorizeAndLoadResult>;
  verifyAccess(room: ParsedRoom, token: string): Promise<VerifyAccessResult>;
  saveTarget(
    room: ParsedRoom,
    payload: SaveTargetPayload,
    token: string,
  ): Promise<SaveTargetResult>;
  fetchDynamicTargets(
    tableName: string,
    serviceToken: string,
  ): Promise<AllowedTargetRule[]>;
}

export interface FreebaseHttpClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: typeof fetch;
  readonly openApiCacheTtlMs?: number;
}

interface OpenApiCacheEntry {
  readonly spec: Record<string, unknown>;
  readonly expiresAt: number;
}

const DEFAULT_OPENAPI_CACHE_TTL_MS = 15_000;
const MAX_OPENAPI_CACHE_ENTRIES = 500;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidTargetPattern(target: string): boolean {
  const parts = target.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [left, right] = parts;
  if (left === undefined || right === undefined) {
    return false;
  }
  const leftValid = left === '*' || isSafeRoomSegment(left);
  const rightValid = right === '*' || isSafeRoomSegment(right);
  return leftValid && rightValid;
}

function extractRowRecord(body: unknown, column: string): Record<string, unknown> | null {
  if (!isPlainRecord(body)) {
    return null;
  }
  if (column in body) {
    return body;
  }
  const nestedData = body.data;
  if (isPlainRecord(nestedData)) {
    return nestedData;
  }
  return body;
}

function extractRowsArray(body: unknown): readonly unknown[] {
  if (Array.isArray(body)) {
    return body;
  }
  if (isPlainRecord(body)) {
    if (Array.isArray(body.data)) {
      return body.data;
    }
    if (Array.isArray(body.rows)) {
      return body.rows;
    }
    if (Array.isArray(body.items)) {
      return body.items;
    }
  }
  return [];
}

function resolveSchemaRef(
  schema: Record<string, unknown>,
  spec: Record<string, unknown>,
): Record<string, unknown> {
  const ref = schema.$ref;
  if (typeof ref !== 'string' || !ref.startsWith('#/components/schemas/')) {
    return schema;
  }
  const schemaName = ref.slice('#/components/schemas/'.length);
  const components = spec.components;
  if (!isPlainRecord(components)) {
    return schema;
  }
  const schemas = components.schemas;
  if (!isPlainRecord(schemas)) {
    return schema;
  }
  const resolved = schemas[schemaName];
  return isPlainRecord(resolved) ? resolved : schema;
}

function inspectPatchOperationAllowsColumn(
  patchOp: Record<string, unknown>,
  column: string,
  spec: Record<string, unknown>,
): boolean {
  const requestBody = patchOp.requestBody;
  if (!isPlainRecord(requestBody)) {
    return true;
  }
  const content = requestBody.content;
  if (!isPlainRecord(content)) {
    return true;
  }
  const jsonMedia = content['application/json'];
  if (!isPlainRecord(jsonMedia)) {
    return true;
  }
  const rawSchema = jsonMedia.schema;
  if (!isPlainRecord(rawSchema)) {
    return true;
  }

  const schema = resolveSchemaRef(rawSchema, spec);
  const properties = schema.properties;
  if (!isPlainRecord(properties)) {
    return true;
  }
  const keys = Object.keys(properties);
  if (keys.length === 0) {
    return true;
  }
  return column in properties;
}

function canWriteTableFromOpenApi(
  spec: Record<string, unknown>,
  table: string,
  column: string,
): boolean {
  const paths = spec.paths;
  if (!isPlainRecord(paths)) {
    return false;
  }

  const exactPathKey = `/${table}/{id}`;
  let pathItem: unknown = paths[exactPathKey];

  if (!isPlainRecord(pathItem)) {
    const prefix = `/${table}/{`;
    for (const [key, candidate] of Object.entries(paths)) {
      if (
        key.startsWith(prefix) &&
        key.endsWith('}') &&
        key.indexOf('/', prefix.length) === -1 &&
        isPlainRecord(candidate)
      ) {
        pathItem = candidate;
        break;
      }
    }
  }

  if (!isPlainRecord(pathItem)) {
    return false;
  }

  const patchOp = pathItem.patch;
  if (!isPlainRecord(patchOp)) {
    return false;
  }

  return inspectPatchOperationAllowsColumn(patchOp, column, spec);
}

function canWriteFileFromOpenApi(spec: Record<string, unknown>): boolean {
  const paths = spec.paths;
  if (!isPlainRecord(paths)) {
    return false;
  }

  const fileItemPath = paths['/system/files/{id}'];
  if (isPlainRecord(fileItemPath) && isPlainRecord(fileItemPath.patch)) {
    return true;
  }

  const fileContentPath = paths['/system/files/{id}/content'];
  if (isPlainRecord(fileContentPath) && isPlainRecord(fileContentPath.put)) {
    return true;
  }

  const fileUploadPath = paths['/system/files/upload'];
  if (isPlainRecord(fileUploadPath) && isPlainRecord(fileUploadPath.post)) {
    return true;
  }

  return false;
}

export class FreebaseHttpClient implements FreebaseClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly openApiCacheTtlMs: number;
  private readonly openApiCache = new Map<string, OpenApiCacheEntry>();

  constructor(options: FreebaseHttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.openApiCacheTtlMs = options.openApiCacheTtlMs ?? DEFAULT_OPENAPI_CACHE_TTL_MS;
  }

  async checkHealth(): Promise<boolean> {
    try {
      const response = await this.fetchFn(`${this.baseUrl}/system/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async authorizeAndLoadTarget(
    room: ParsedRoom,
    token: string,
  ): Promise<AuthorizeAndLoadResult> {
    const trimmedToken = token.trim();
    if (trimmedToken.length === 0) {
      return { allowed: false, readOnly: true, initialValue: undefined };
    }

    if (room.type === 'table') {
      return this.authorizeAndLoadTable(room.table, room.id, room.column, trimmedToken);
    }

    return this.authorizeAndLoadFile(room.id, trimmedToken);
  }

  async verifyAccess(room: ParsedRoom, token: string): Promise<VerifyAccessResult> {
    const trimmedToken = token.trim();
    if (trimmedToken.length === 0) {
      return { allowed: false, readOnly: true };
    }

    try {
      const targetUrl =
        room.type === 'table'
          ? `${this.baseUrl}/${encodeURIComponent(room.table)}/${encodeURIComponent(room.id)}`
          : `${this.baseUrl}/system/files/${encodeURIComponent(room.id)}`;

      const response = await this.fetchFn(targetUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        return { allowed: false, readOnly: true };
      }

      const canWrite = await this.canWriteTarget(room, trimmedToken, true);
      return { allowed: true, readOnly: !canWrite };
    } catch {
      return { allowed: false, readOnly: true };
    }
  }

  async saveTarget(
    room: ParsedRoom,
    payload: SaveTargetPayload,
    token: string,
  ): Promise<SaveTargetResult> {
    const trimmedToken = token.trim();
    if (trimmedToken.length === 0) {
      return { ok: false, status: 401 };
    }

    if (room.type === 'table') {
      const url = `${this.baseUrl}/${encodeURIComponent(room.table)}/${encodeURIComponent(room.id)}`;
      const response = await this.fetchFn(url, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ [room.column]: payload.value }),
      });
      return { ok: response.ok, status: response.status };
    }

    return this.saveFileTarget(room.id, payload, trimmedToken);
  }

  async fetchDynamicTargets(
    tableName: string,
    serviceToken: string,
  ): Promise<AllowedTargetRule[]> {
    const trimmedToken = serviceToken.trim();
    if (trimmedToken.length === 0) {
      throw new Error('Service token is required to fetch dynamic targets');
    }

    const url = `${this.baseUrl}/${encodeURIComponent(tableName)}`;
    const response = await this.fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${trimmedToken}`,
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(
        `Failed to fetch dynamic targets from "${tableName}": HTTP ${response.status}`,
      );
    }

    const body: unknown = await response.json();
    const rows = extractRowsArray(body);
    const rules: AllowedTargetRule[] = [];

    for (const rawRow of rows) {
      if (!isPlainRecord(rawRow)) {
        continue;
      }

      const rawTarget = rawRow.target;
      const rawFormat = rawRow.format;
      const rawEnabled = rawRow.enabled;
      const rawMaxUsers = rawRow.max_users ?? rawRow.maxUsers;

      if (
        typeof rawTarget !== 'string' ||
        !isValidTargetPattern(rawTarget.trim()) ||
        typeof rawFormat !== 'string' ||
        !isDocumentFormat(rawFormat.trim())
      ) {
        continue;
      }

      const enabled = typeof rawEnabled === 'boolean' ? rawEnabled : true;
      const maxUsers =
        typeof rawMaxUsers === 'number' &&
        Number.isSafeInteger(rawMaxUsers) &&
        rawMaxUsers >= 1
          ? rawMaxUsers
          : undefined;

      rules.push({
        target: rawTarget.trim(),
        format: rawFormat.trim() as AllowedTargetRule['format'],
        enabled,
        ...(maxUsers !== undefined ? { maxUsers } : {}),
      });
    }

    return rules;
  }

  private async authorizeAndLoadTable(
    table: string,
    id: string,
    column: string,
    token: string,
  ): Promise<AuthorizeAndLoadResult> {
    try {
      const url = `${this.baseUrl}/${encodeURIComponent(table)}/${encodeURIComponent(id)}`;
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        return { allowed: false, readOnly: true, initialValue: undefined };
      }

      const body: unknown = await response.json();
      const row = extractRowRecord(body, column);
      const initialValue = row !== null ? row[column] : undefined;

      const canWrite = await this.canWriteTarget(
        { type: 'table', table, id, column, raw: `table:${table}:${id}:${column}` },
        token,
        false,
      );

      return {
        allowed: true,
        readOnly: !canWrite,
        initialValue,
      };
    } catch {
      return { allowed: false, readOnly: true, initialValue: undefined };
    }
  }

  private async authorizeAndLoadFile(
    id: string,
    token: string,
  ): Promise<AuthorizeAndLoadResult> {
    try {
      const metaUrl = `${this.baseUrl}/system/files/${encodeURIComponent(id)}`;
      const metaResponse = await this.fetchFn(metaUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      if (!metaResponse.ok) {
        return { allowed: false, readOnly: true, initialValue: undefined };
      }

      const contentUrl = `${this.baseUrl}/system/files/${encodeURIComponent(id)}/content`;
      const contentResponse = await this.fetchFn(contentUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      let initialBytes: Uint8Array;
      if (contentResponse.ok) {
        initialBytes = new Uint8Array(await contentResponse.arrayBuffer());
      } else if (contentResponse.status === 404) {
        initialBytes = new Uint8Array(0);
      } else {
        return { allowed: false, readOnly: true, initialValue: undefined };
      }

      const canWrite = await this.canWriteTarget(
        { type: 'file', id, raw: `file:${id}` },
        token,
        false,
      );

      return {
        allowed: true,
        readOnly: !canWrite,
        initialValue: undefined,
        initialBytes,
      };
    } catch {
      return { allowed: false, readOnly: true, initialValue: undefined };
    }
  }

  private async saveFileTarget(
    id: string,
    payload: SaveTargetPayload,
    token: string,
  ): Promise<SaveTargetResult> {
    const contentUrl = `${this.baseUrl}/system/files/${encodeURIComponent(id)}/content`;
    const bodyBytes = new Uint8Array(payload.bytes.byteLength);
    bodyBytes.set(payload.bytes);

    const putResponse = await this.fetchFn(contentUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': payload.contentType,
      },
      body: bodyBytes,
    });

    if (putResponse.status !== 404 && putResponse.status !== 405) {
      return { ok: putResponse.ok, status: putResponse.status };
    }

    const metaUrl = `${this.baseUrl}/system/files/${encodeURIComponent(id)}`;
    let existingMetadata: Record<string, unknown> = {};

    try {
      const existingResponse = await this.fetchFn(metaUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (existingResponse.ok) {
        const existingBody: unknown = await existingResponse.json();
        const existingRecord = extractRowRecord(existingBody, 'metadata');
        if (existingRecord !== null && isPlainRecord(existingRecord.metadata)) {
          existingMetadata = { ...existingRecord.metadata };
        }
      }
    } catch {
      // Proceed with fresh metadata object if read fails.
    }

    const patchResponse = await this.fetchFn(metaUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        metadata: {
          ...existingMetadata,
          realtime: {
            format: payload.format,
            byteLength: payload.bytes.byteLength,
            lastSyncedAt: new Date().toISOString(),
          },
        },
      }),
    });

    return { ok: patchResponse.ok, status: patchResponse.status };
  }

  private async canWriteTarget(
    room: ParsedRoom,
    token: string,
    bypassCache: boolean,
  ): Promise<boolean> {
    const spec = await this.fetchOpenApiSpec(token, bypassCache);
    if (spec === null) {
      return false;
    }

    if (room.type === 'table') {
      return canWriteTableFromOpenApi(spec, room.table, room.column);
    }

    return canWriteFileFromOpenApi(spec);
  }

  private async fetchOpenApiSpec(
    token: string,
    bypassCache: boolean,
  ): Promise<Record<string, unknown> | null> {
    const now = Date.now();
    if (!bypassCache && this.openApiCacheTtlMs > 0) {
      const cached = this.openApiCache.get(token);
      if (cached !== undefined && cached.expiresAt > now) {
        return cached.spec;
      }
    }

    try {
      const response = await this.fetchFn(`${this.baseUrl}/system/openapi.json`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        return null;
      }

      const parsed: unknown = await response.json();
      if (!isPlainRecord(parsed)) {
        return null;
      }

      if (this.openApiCacheTtlMs > 0) {
        if (this.openApiCache.size >= MAX_OPENAPI_CACHE_ENTRIES) {
          this.openApiCache.clear();
        }
        this.openApiCache.set(token, {
          spec: parsed,
          expiresAt: now + this.openApiCacheTtlMs,
        });
      }

      return parsed;
    } catch {
      return null;
    }
  }
}
