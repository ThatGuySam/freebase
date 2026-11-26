import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestPostgres, type TestPostgresInstance } from '@baas/test-harness';
import {
  createBaasServer,
  type BaasServerInstance,
  type CreateRelationshipResult,
  type DeleteFieldResult,
  type DeleteRelationshipResult,
  type DeleteTableResult,
  type ManagedColumnMetadata,
  type ManagedSchemaSnapshot,
  type ManagedTableMetadata,
} from '../index.js';

interface ApiItemResponse<T = Record<string, unknown>> {
  data: T;
}

interface ApiListResponse<T = Record<string, unknown>> {
  data: T[];
  meta?: Record<string, unknown>;
}

interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

interface LoginPayload {
  access_token: string;
  refresh_token: string;
  user: {
    id: string;
    email: string;
    kind: string;
    is_admin: boolean;
  };
}

interface OpenApiSchemaProperty {
  type?: string | string[];
  enum?: unknown[];
  format?: string;
}

interface OpenApiSchemaObject {
  properties?: Record<string, OpenApiSchemaProperty>;
  required?: string[];
}

interface OpenApiDocument {
  openapi: string;
  paths: Record<string, Record<string, unknown>>;
  components?: {
    schemas?: Record<string, OpenApiSchemaObject>;
  };
}

interface CustomerRow {
  id: string;
  name: string;
  tier: string;
  email: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

interface InvoiceRow {
  id: string;
  amount?: number | string;
  vendor_note?: string | null;
  retry_count?: number | null;
  attempt_count?: number | string | null;
  invoice_code?: string | null;
  customer_id?: string | null;
  customer?: {
    name: string;
    tier: string;
  } | null;
  labels?: Array<{
    name: string;
  }>;
}

interface LabelRow {
  id: string;
  name: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readBody<T>(res: { body: T }): T {
  return res.body;
}

describe('Schema Builder API (/system/schema/*) Real-Postgres Integration', () => {
  let pg: TestPostgresInstance;
  let server: BaasServerInstance;

  let adminToken = '';
  let memberToken = '';

  let customerId = '';
  let primaryInvoiceId = '';
  let customerFkConstraintName = '';

  beforeAll(async () => {
    pg = await startTestPostgres();

    // Ensure system_jobs exists alongside system_sessions and system_password_resets
    // so internal table concealment is verified against all internal system tables.
    await pg.pool.query(`
      CREATE TABLE system_jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        job_type text NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    server = await createBaasServer({
      config: {
        databaseUrl: pg.connectionString,
        enableSystemTables: true,
        bootstrapOpenAccess: false,
        adminEmail: 'schema-admin@example.com',
        adminPassword: 'admin-strong-password-123',
        emailTransport: 'log',
        logRequests: false,
      },
    });

    const adminLoginRes = await request(server.app).post('/system/login').send({
      email: 'schema-admin@example.com',
      password: 'admin-strong-password-123',
    });
    expect(adminLoginRes.status).toBe(200);
    adminToken = readBody<ApiItemResponse<LoginPayload>>(adminLoginRes).data.access_token;

    const createMemberRes = await request(server.app)
      .post('/system/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        email: 'member@example.com',
        password: 'member-strong-password-123',
        is_admin: false,
      });
    expect(createMemberRes.status).toBe(201);

    const memberLoginRes = await request(server.app).post('/system/login').send({
      email: 'member@example.com',
      password: 'member-strong-password-123',
    });
    expect(memberLoginRes.status).toBe(200);
    memberToken =
      readBody<ApiItemResponse<LoginPayload>>(memberLoginRes).data.access_token;
  });

  afterAll(async () => {
    try {
      await (server as BaasServerInstance | undefined)?.stop();
    } finally {
      await (pg as TestPostgresInstance | undefined)?.stop();
    }
  });

  describe('1. Access Control & Concealment', () => {
    it('returns 404 NOT_FOUND to anonymous and non-admin authenticated callers across all /system/schema/* routes', async () => {
      const authHeaders: Array<Record<string, string>> = [
        {},
        { Authorization: `Bearer ${memberToken}` },
      ];

      for (const headers of authHeaders) {
        const responses = await Promise.all([
          request(server.app).get('/system/schema').set(headers),
          request(server.app)
            .post('/system/schema/tables')
            .set(headers)
            .send({ name: 'unauthorized_table' }),
          request(server.app)
            .patch('/system/schema/tables/unauthorized_table')
            .set(headers)
            .send({ newName: 'renamed_table' }),
          request(server.app)
            .delete('/system/schema/tables/unauthorized_table')
            .set(headers),
          request(server.app)
            .post('/system/schema/tables/unauthorized_table/fields')
            .set(headers)
            .send({ name: 'title', type: 'text' }),
          request(server.app)
            .patch('/system/schema/tables/unauthorized_table/fields/title')
            .set(headers)
            .send({ nullable: false }),
          request(server.app)
            .delete('/system/schema/tables/unauthorized_table/fields/title')
            .set(headers),
          request(server.app).post('/system/schema/relationships').set(headers).send({
            kind: 'many-to-one',
            sourceTable: 'a',
            sourceColumn: 'b_id',
            targetTable: 'b',
          }),
          request(server.app)
            .delete('/system/schema/relationships/a/a_b_id_fkey')
            .set(headers),
        ]);

        for (const res of responses) {
          expect(res.status).toBe(404);
          expect(readBody<ApiErrorResponse>(res).error.code).toBe('NOT_FOUND');
        }
      }
    });

    it('returns 200 on admin GET /system/schema while concealing internal system_* tables and password_hash', async () => {
      const res = await request(server.app)
        .get('/system/schema')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const snapshot = readBody<ApiItemResponse<ManagedSchemaSnapshot>>(res).data;
      expect(snapshot.schemaName).toBe('public');

      const tableNames = snapshot.tables.map((t) => t.name);
      expect(tableNames).not.toContain('system_sessions');
      expect(tableNames).not.toContain('system_password_resets');
      expect(tableNames).not.toContain('system_jobs');

      const systemUsers = snapshot.tables.find((t) => t.name === 'system_users');
      expect(systemUsers).toBeDefined();
      const columnNames = (systemUsers?.columns ?? []).map((c) => c.name);
      expect(columnNames).toContain('id');
      expect(columnNames).toContain('email');
      expect(columnNames).not.toContain('password_hash');
    });

    it('rejects creating, renaming, altering, or deleting system_* tables with 403 RESERVED_TABLE', async () => {
      const createSysRes = await request(server.app)
        .post('/system/schema/tables')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'system_audit_trail' });
      expect(createSysRes.status).toBe(403);
      expect(readBody<ApiErrorResponse>(createSysRes).error.code).toBe('RESERVED_TABLE');

      const renameSysRes = await request(server.app)
        .patch('/system/schema/tables/system_users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newName: 'regular_users' });
      expect(renameSysRes.status).toBe(403);
      expect(readBody<ApiErrorResponse>(renameSysRes).error.code).toBe('RESERVED_TABLE');

      const addFieldSysRes = await request(server.app)
        .post('/system/schema/tables/system_users/fields')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'nickname', type: 'text' });
      expect(addFieldSysRes.status).toBe(403);
      expect(readBody<ApiErrorResponse>(addFieldSysRes).error.code).toBe(
        'RESERVED_TABLE',
      );

      const updateFieldSysRes = await request(server.app)
        .patch('/system/schema/tables/system_users/fields/email')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ nullable: false });
      expect(updateFieldSysRes.status).toBe(403);
      expect(readBody<ApiErrorResponse>(updateFieldSysRes).error.code).toBe(
        'RESERVED_TABLE',
      );

      const deleteFieldSysRes = await request(server.app)
        .delete('/system/schema/tables/system_users/fields/email?confirmDelete=true')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(deleteFieldSysRes.status).toBe(403);
      expect(readBody<ApiErrorResponse>(deleteFieldSysRes).error.code).toBe(
        'RESERVED_TABLE',
      );

      const deleteSysRes = await request(server.app)
        .delete('/system/schema/tables/system_users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ confirmDelete: true, cascade: true });
      expect(deleteSysRes.status).toBe(403);
      expect(readBody<ApiErrorResponse>(deleteSysRes).error.code).toBe('RESERVED_TABLE');
    });
  });

  describe('2. Table Lifecycle + Immediate Live CRUD & OpenAPI Sync', () => {
    it('creates customers (uuid PK, timestamps, enum, unique email, jsonb default) and syncs CRUD + OpenAPI immediately', async () => {
      const createTableRes = await request(server.app)
        .post('/system/schema/tables')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'customers',
          primaryKey: 'uuid',
          timestamps: true,
          fields: [
            { name: 'name', type: 'text', nullable: false },
            {
              name: 'tier',
              type: 'enum',
              enumValues: ['free', 'pro', 'enterprise'],
              defaultValue: 'free',
            },
            { name: 'email', type: 'text', unique: true },
            {
              name: 'metadata',
              type: 'jsonb',
              defaultValue: { source: 'api' },
            },
          ],
        });

      expect(createTableRes.status).toBe(201);
      const tableMeta =
        readBody<ApiItemResponse<ManagedTableMetadata>>(createTableRes).data;
      expect(tableMeta.name).toBe('customers');
      expect(tableMeta.routePath).toBe('/customers');
      expect(tableMeta.primaryKey).toEqual(['id']);

      const tierCol = tableMeta.columns.find((c) => c.name === 'tier');
      expect(tierCol?.isEnum).toBe(true);
      expect(tierCol?.enumValues).toEqual(['free', 'pro', 'enterprise']);

      const emailCol = tableMeta.columns.find((c) => c.name === 'email');
      expect(emailCol?.unique).toBe(true);

      // Immediately insert a row via POST /customers without calling /system/schema/refresh
      const insertRes = await request(server.app)
        .post('/customers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Acme Corporation',
          email: 'billing@acme.example',
        });

      expect(insertRes.status).toBe(201);
      const createdCustomer = readBody<ApiItemResponse<CustomerRow>>(insertRes).data;
      expect(createdCustomer.id).toMatch(UUID_REGEX);
      expect(createdCustomer.name).toBe('Acme Corporation');
      expect(createdCustomer.tier).toBe('free');
      expect(createdCustomer.email).toBe('billing@acme.example');
      expect(createdCustomer.metadata).toEqual({ source: 'api' });
      expect(typeof createdCustomer.created_at).toBe('string');
      expect(Number.isNaN(Date.parse(createdCustomer.created_at))).toBe(false);
      customerId = createdCustomer.id;

      // Immediately read via GET /customers
      const listRes = await request(server.app)
        .get('/customers')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(listRes.status).toBe(200);
      const listed = readBody<ApiListResponse<CustomerRow>>(listRes).data;
      expect(listed).toHaveLength(1);
      expect(listed[0]?.id).toBe(customerId);

      // Duplicate unique email returns 409 CONFLICT
      const dupRes = await request(server.app)
        .post('/customers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'Acme Duplicate',
          email: 'billing@acme.example',
        });
      expect(dupRes.status).toBe(409);
      expect(readBody<ApiErrorResponse>(dupRes).error.code).toBe('CONFLICT');

      // Verify /customers is live in Admin GET /system/openapi.json without manual refresh
      const openApiRes = await request(server.app)
        .get('/system/openapi.json')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(openApiRes.status).toBe(200);
      const openApi = readBody<OpenApiDocument>(openApiRes);
      expect(openApi.paths['/customers']).toBeDefined();
      expect(openApi.paths['/customers/{id}']).toBeDefined();
      expect(openApi.components?.schemas?.CustomersRow?.properties?.tier?.enum).toEqual([
        'free',
        'pro',
        'enterprise',
        null,
      ]);
    });

    it('creates invoices (bigint PK) with 64-bit string IDs and renames it to billing_invoices seamlessly', async () => {
      const createInvoicesRes = await request(server.app)
        .post('/system/schema/tables')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'invoices',
          primaryKey: 'bigint',
          fields: [{ name: 'amount', type: 'numeric', nullable: false }],
        });

      expect(createInvoicesRes.status).toBe(201);

      const postInvoiceRes = await request(server.app)
        .post('/invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 199.95 });

      expect(postInvoiceRes.status).toBe(201);
      const createdInvoice = readBody<ApiItemResponse<InvoiceRow>>(postInvoiceRes).data;
      expect(typeof createdInvoice.id).toBe('string');
      expect(createdInvoice.id).toMatch(/^\d+$/);
      expect(createdInvoice.amount).toBe('199.95');
      primaryInvoiceId = createdInvoice.id;

      // Reject renaming user table to a reserved system_* name
      const badRenameRes = await request(server.app)
        .patch('/system/schema/tables/invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newName: 'system_invoices' });
      expect(badRenameRes.status).toBe(403);
      expect(readBody<ApiErrorResponse>(badRenameRes).error.code).toBe('RESERVED_TABLE');

      // Rename invoices -> billing_invoices
      const renameRes = await request(server.app)
        .patch('/system/schema/tables/invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newName: 'billing_invoices' });

      expect(renameRes.status).toBe(200);
      const renamedMeta = readBody<ApiItemResponse<ManagedTableMetadata>>(renameRes).data;
      expect(renamedMeta.name).toBe('billing_invoices');
      expect(renamedMeta.routePath).toBe('/billing_invoices');

      // Old route /invoices is now 404
      const oldRouteRes = await request(server.app)
        .get('/invoices')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(oldRouteRes.status).toBe(404);
      expect(readBody<ApiErrorResponse>(oldRouteRes).error.code).toBe('NOT_FOUND');

      // New route /billing_invoices returns the existing row
      const newRouteRes = await request(server.app)
        .get('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(newRouteRes.status).toBe(200);
      const rows = readBody<ApiListResponse<InvoiceRow>>(newRouteRes).data;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(primaryInvoiceId);
      expect(Number(rows[0]?.amount)).toBe(199.95);
    });
  });

  describe('3. Field Lifecycle + SQL Injection Safety', () => {
    it('safely escapes hostile SQL injection default values when adding text fields', async () => {
      const hostileDefault = "O'Reilly'; DROP TABLE customers; --";

      const addFieldRes = await request(server.app)
        .post('/system/schema/tables/billing_invoices/fields')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'vendor_note',
          type: 'text',
          defaultValue: hostileDefault,
        });

      expect(addFieldRes.status).toBe(201);
      const colMeta = readBody<ApiItemResponse<ManagedColumnMetadata>>(addFieldRes).data;
      expect(colMeta.name).toBe('vendor_note');
      expect(colMeta.hasDefault).toBe(true);

      // Verify customers table was NOT dropped or harmed
      const customersRes = await request(server.app)
        .get('/customers')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(customersRes.status).toBe(200);
      expect(readBody<ApiListResponse<CustomerRow>>(customersRes).data).toHaveLength(1);

      // Insert a new invoice omitting vendor_note and verify exact literal default value
      const createInvoiceRes = await request(server.app)
        .post('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 49.5 });
      expect(createInvoiceRes.status).toBe(201);
      const created = readBody<ApiItemResponse<InvoiceRow>>(createInvoiceRes).data;
      expect(created.vendor_note).toBe(hostileDefault);
    });

    it('supports renaming fields, toggling nullable/unique/indexed, changing & dropping defaultValue, and integer -> bigint conversion', async () => {
      const addRetryRes = await request(server.app)
        .post('/system/schema/tables/billing_invoices/fields')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'retry_count',
          type: 'integer',
          nullable: true,
          defaultValue: 0,
        });
      expect(addRetryRes.status).toBe(201);

      const addCodeRes = await request(server.app)
        .post('/system/schema/tables/billing_invoices/fields')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'invoice_code',
          type: 'text',
          nullable: true,
        });
      expect(addCodeRes.status).toBe(201);

      // 1. Rename retry_count -> attempt_count, set nullable: false, update defaultValue -> 3
      const renameAndUpdateRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/retry_count')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          newName: 'attempt_count',
          nullable: false,
          defaultValue: 3,
        });
      expect(renameAndUpdateRes.status).toBe(200);
      const renamedCol =
        readBody<ApiItemResponse<ManagedColumnMetadata>>(renameAndUpdateRes).data;
      expect(renamedCol.name).toBe('attempt_count');
      expect(renamedCol.nullable).toBe(false);
      expect(renamedCol.hasDefault).toBe(true);

      const rowWithDefault3Res = await request(server.app)
        .post('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 15 });
      expect(rowWithDefault3Res.status).toBe(201);
      expect(
        readBody<ApiItemResponse<InvoiceRow>>(rowWithDefault3Res).data.attempt_count,
      ).toBe(3);

      // 2. Toggle nullable -> true and drop default via defaultValue: null
      const dropDefaultRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/attempt_count')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          nullable: true,
          defaultValue: null,
        });
      expect(dropDefaultRes.status).toBe(200);
      const droppedDefaultCol =
        readBody<ApiItemResponse<ManagedColumnMetadata>>(dropDefaultRes).data;
      expect(droppedDefaultCol.nullable).toBe(true);
      expect(droppedDefaultCol.hasDefault).toBe(false);
      expect(droppedDefaultCol.defaultValue).toBeNull();

      const rowWithoutDefaultRes = await request(server.app)
        .post('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 25 });
      expect(rowWithoutDefaultRes.status).toBe(201);
      expect(
        readBody<ApiItemResponse<InvoiceRow>>(rowWithoutDefaultRes).data.attempt_count,
      ).toBeNull();

      // 3. Toggle unique: true -> false on invoice_code
      const enableUniqueRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/invoice_code')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ unique: true });
      expect(enableUniqueRes.status).toBe(200);
      expect(
        readBody<ApiItemResponse<ManagedColumnMetadata>>(enableUniqueRes).data.unique,
      ).toBe(true);

      const codeRow1Res = await request(server.app)
        .post('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 30, invoice_code: 'INV-001' });
      expect(codeRow1Res.status).toBe(201);

      const codeRowDupRes = await request(server.app)
        .post('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 35, invoice_code: 'INV-001' });
      expect(codeRowDupRes.status).toBe(409);

      const disableUniqueRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/invoice_code')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ unique: false });
      expect(disableUniqueRes.status).toBe(200);
      expect(
        readBody<ApiItemResponse<ManagedColumnMetadata>>(disableUniqueRes).data.unique,
      ).toBe(false);

      const codeRowAllowedRes = await request(server.app)
        .post('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 35, invoice_code: 'INV-001' });
      expect(codeRowAllowedRes.status).toBe(201);

      // 4. Toggle indexed: true -> false on attempt_count
      const enableIndexRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/attempt_count')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ indexed: true });
      expect(enableIndexRes.status).toBe(200);
      expect(
        readBody<ApiItemResponse<ManagedColumnMetadata>>(enableIndexRes).data.indexed,
      ).toBe(true);

      const disableIndexRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/attempt_count')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ indexed: false });
      expect(disableIndexRes.status).toBe(200);
      expect(
        readBody<ApiItemResponse<ManagedColumnMetadata>>(disableIndexRes).data.indexed,
      ).toBe(false);

      // 5. Safe type conversion: integer -> bigint
      const convertBigintRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/attempt_count')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ type: 'bigint' });
      expect(convertBigintRes.status).toBe(200);
      const bigintCol =
        readBody<ApiItemResponse<ManagedColumnMetadata>>(convertBigintRes).data;
      expect(bigintCol.type).toBe('bigint');
      expect(bigintCol.isLargeInteger).toBe(true);

      const largeIntRowRes = await request(server.app)
        .post('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: 99, attempt_count: '9007199254740993' });
      expect(largeIntRowRes.status).toBe(201);
      expect(
        readBody<ApiItemResponse<InvoiceRow>>(largeIntRowRes).data.attempt_count,
      ).toBe('9007199254740993');
    });

    it('rejects altering or dropping primary key column id with 400 BAD_REQUEST', async () => {
      const patchPkRes = await request(server.app)
        .patch('/system/schema/tables/billing_invoices/fields/id')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newName: 'invoice_pk' });
      expect(patchPkRes.status).toBe(400);
      expect(readBody<ApiErrorResponse>(patchPkRes).error.code).toBe('BAD_REQUEST');

      const deletePkRes = await request(server.app)
        .delete('/system/schema/tables/billing_invoices/fields/id?confirmDelete=true')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(deletePkRes.status).toBe(400);
      expect(readBody<ApiErrorResponse>(deletePkRes).error.code).toBe('BAD_REQUEST');
    });
  });

  describe('4. Relationships (many-to-one & many-to-many) + Automatic Foreign-Key Indexing', () => {
    it('creates a many-to-one FK (billing_invoices.customer_id -> customers.id) with automatic covering index and instant relational queries', async () => {
      const createRelRes = await request(server.app)
        .post('/system/schema/relationships')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          kind: 'many-to-one',
          sourceTable: 'billing_invoices',
          sourceColumn: 'customer_id',
          targetTable: 'customers',
          onDelete: 'cascade',
        });

      expect(createRelRes.status).toBe(201);
      const relResult =
        readBody<ApiItemResponse<CreateRelationshipResult>>(createRelRes).data;
      expect(relResult.kind).toBe('many-to-one');
      if (relResult.kind !== 'many-to-one') {
        throw new Error('Expected many-to-one relationship result');
      }
      expect(relResult.sourceTable).toBe('billing_invoices');
      expect(relResult.sourceColumn).toBe('customer_id');
      expect(relResult.targetTable).toBe('customers');
      expect(relResult.targetColumn).toBe('id');
      expect(relResult.onDelete).toBe('cascade');
      customerFkConstraintName = relResult.constraintName;

      // Verify customer_id (uuid) was created WITH a covering B-tree index and 0 MISSING_FK_INDEX warnings
      const schemaRes = await request(server.app)
        .get('/system/schema')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(schemaRes.status).toBe(200);
      const snapshot = readBody<ApiItemResponse<ManagedSchemaSnapshot>>(schemaRes).data;

      const missingFkWarnings = snapshot.warnings.filter((w) => {
        const code: string = w.code;
        return code === 'MISSING_FK_INDEX';
      });
      expect(missingFkWarnings).toEqual([]);

      const invoicesTable = snapshot.tables.find((t) => t.name === 'billing_invoices');
      const customerIdCol = invoicesTable?.columns.find((c) => c.name === 'customer_id');
      expect(customerIdCol?.type).toBe('uuid');
      expect(customerIdCol?.indexed).toBe(true);

      const fkEntry = invoicesTable?.foreignKeys.find(
        (fk) => fk.constraintName === customerFkConstraintName,
      );
      expect(fkEntry).toMatchObject({
        columns: ['customer_id'],
        referencedTable: 'customers',
        referencedColumns: ['id'],
        hasCoveringIndex: true,
        onDelete: 'cascade',
      });

      // Immediately link primaryInvoiceId -> customerId and run a relational query
      const patchRes = await request(server.app)
        .patch(`/billing_invoices/${primaryInvoiceId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ customer_id: customerId });
      expect(patchRes.status).toBe(200);

      const filterParam = encodeURIComponent(
        JSON.stringify({ id: { _equals: primaryInvoiceId } }),
      );
      const queryRes = await request(server.app)
        .get(
          `/billing_invoices?fields=id,amount,customer.name,customer.tier&filter=${filterParam}`,
        )
        .set('Authorization', `Bearer ${adminToken}`);

      expect(queryRes.status).toBe(200);
      const rows = readBody<ApiListResponse<InvoiceRow>>(queryRes).data;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({
        id: primaryInvoiceId,
        amount: 199.95,
        customer: {
          name: 'Acme Corporation',
          tier: 'free',
        },
      });
    });

    it('creates a many-to-many join table (billing_invoices <-> labels) with composite PK, zero FK warnings, and live relational reads', async () => {
      const createLabelsRes = await request(server.app)
        .post('/system/schema/tables')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: 'labels',
          primaryKey: 'uuid',
          fields: [{ name: 'name', type: 'text', nullable: false, unique: true }],
        });
      expect(createLabelsRes.status).toBe(201);

      const createM2mRes = await request(server.app)
        .post('/system/schema/relationships')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          kind: 'many-to-many',
          sourceTable: 'billing_invoices',
          targetTable: 'labels',
        });

      expect(createM2mRes.status).toBe(201);
      const m2mResult =
        readBody<ApiItemResponse<CreateRelationshipResult>>(createM2mRes).data;
      expect(m2mResult.kind).toBe('many-to-many');
      if (m2mResult.kind !== 'many-to-many') {
        throw new Error('Expected many-to-many relationship result');
      }
      expect(m2mResult.junctionTable).toBe('billing_invoices_labels');
      expect(m2mResult.sourceColumn).toBe('billing_invoice_id');
      expect(m2mResult.targetColumn).toBe('label_id');

      // Verify composite PK and 0 MISSING_FK_INDEX warnings in GET /system/schema
      const schemaRes = await request(server.app)
        .get('/system/schema')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(schemaRes.status).toBe(200);
      const snapshot = readBody<ApiItemResponse<ManagedSchemaSnapshot>>(schemaRes).data;

      expect(
        snapshot.warnings.filter((w) => {
          const code: string = w.code;
          return code === 'MISSING_FK_INDEX';
        }),
      ).toEqual([]);

      const junctionMeta = snapshot.tables.find(
        (t) => t.name === 'billing_invoices_labels',
      );
      expect(junctionMeta).toBeDefined();
      expect(junctionMeta?.primaryKey).toEqual(['billing_invoice_id', 'label_id']);
      expect(junctionMeta?.foreignKeys).toHaveLength(2);
      for (const fk of junctionMeta?.foreignKeys ?? []) {
        expect(fk.hasCoveringIndex).toBe(true);
        expect(fk.onDelete).toBe('cascade');
      }

      // Create a label, link via POST /billing_invoices_labels, and query GET /billing_invoices?fields=id,labels.name
      const labelRes = await request(server.app)
        .post('/labels')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'priority-q4' });
      expect(labelRes.status).toBe(201);
      const labelId = readBody<ApiItemResponse<LabelRow>>(labelRes).data.id;

      const linkRes = await request(server.app)
        .post('/billing_invoices_labels')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billing_invoice_id: primaryInvoiceId,
          label_id: labelId,
        });
      expect(linkRes.status).toBe(201);

      const filterParam = encodeURIComponent(
        JSON.stringify({ id: { _equals: primaryInvoiceId } }),
      );
      const queryRes = await request(server.app)
        .get(`/billing_invoices?fields=id,labels.name&filter=${filterParam}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(queryRes.status).toBe(200);
      const rows = readBody<ApiListResponse<InvoiceRow>>(queryRes).data;
      expect(rows).toEqual([
        {
          id: primaryInvoiceId,
          labels: [{ name: 'priority-q4' }],
        },
      ]);
    });

    it('drops a foreign-key constraint cleanly via DELETE /system/schema/relationships/:table/:constraintName', async () => {
      const deleteRelRes = await request(server.app)
        .delete(
          `/system/schema/relationships/billing_invoices/${customerFkConstraintName}`,
        )
        .set('Authorization', `Bearer ${adminToken}`);

      expect(deleteRelRes.status).toBe(200);
      const deletedRel =
        readBody<ApiItemResponse<DeleteRelationshipResult>>(deleteRelRes).data;
      expect(deletedRel).toEqual({
        deleted: true,
        table: 'billing_invoices',
        constraintName: customerFkConstraintName,
        droppedColumn: null,
      });

      const schemaRes = await request(server.app)
        .get('/system/schema')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(schemaRes.status).toBe(200);
      const snapshot = readBody<ApiItemResponse<ManagedSchemaSnapshot>>(schemaRes).data;
      const invoicesTable = snapshot.tables.find((t) => t.name === 'billing_invoices');
      expect(invoicesTable?.foreignKeys).toEqual([]);
      expect(invoicesTable?.columns.some((c) => c.name === 'customer_id')).toBe(true);
    });
  });

  describe('5. Row-Count Destructive Delete Brake + Insufficient DB Privileges', () => {
    it('blocks dropping a field on a non-empty table with 409 CONFLICT { rowCount } until ?confirmDelete=true is passed', async () => {
      const blockedFieldDelRes = await request(server.app)
        .delete('/system/schema/tables/billing_invoices/fields/amount')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(blockedFieldDelRes.status).toBe(409);
      const blockedErr = readBody<ApiErrorResponse>(blockedFieldDelRes).error;
      expect(blockedErr.code).toBe('CONFLICT');
      expect(typeof blockedErr.details?.rowCount).toBe('number');
      expect(Number(blockedErr.details?.rowCount)).toBeGreaterThanOrEqual(1);

      const confirmedFieldDelRes = await request(server.app)
        .delete('/system/schema/tables/billing_invoices/fields/amount?confirmDelete=true')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(confirmedFieldDelRes.status).toBe(200);
      expect(
        readBody<ApiItemResponse<DeleteFieldResult>>(confirmedFieldDelRes).data,
      ).toEqual({
        deleted: true,
        table: 'billing_invoices',
        field: 'amount',
      });
    });

    it('blocks dropping a non-empty table with 409 CONFLICT { rowCount } until { confirmDelete: true, cascade: true } is passed', async () => {
      const blockedTableDelRes = await request(server.app)
        .delete('/system/schema/tables/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(blockedTableDelRes.status).toBe(409);
      const blockedErr = readBody<ApiErrorResponse>(blockedTableDelRes).error;
      expect(blockedErr.code).toBe('CONFLICT');
      expect(typeof blockedErr.details?.rowCount).toBe('number');
      expect(Number(blockedErr.details?.rowCount)).toBeGreaterThanOrEqual(1);

      const confirmedTableDelRes = await request(server.app)
        .delete('/system/schema/tables/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ confirmDelete: true, cascade: true });

      expect(confirmedTableDelRes.status).toBe(200);
      expect(
        readBody<ApiItemResponse<DeleteTableResult>>(confirmedTableDelRes).data,
      ).toEqual({
        deleted: true,
        table: 'billing_invoices',
      });

      const afterDropRes = await request(server.app)
        .get('/billing_invoices')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(afterDropRes.status).toBe(404);
      expect(readBody<ApiErrorResponse>(afterDropRes).error.code).toBe('NOT_FOUND');
    });

    it('maps PostgreSQL SQLSTATE 42501 to 403 INSUFFICIENT_DB_PRIVILEGES for a SELECT-only database role', async () => {
      await pg.pool.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'baas_readonly_tester') THEN
            CREATE ROLE baas_readonly_tester LOGIN PASSWORD 'readonly_test_pw_123';
          END IF;
        END
        $$;
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        GRANT ALL ON SCHEMA public TO CURRENT_USER;
        REVOKE CREATE ON SCHEMA public FROM baas_readonly_tester;
        GRANT USAGE ON SCHEMA public TO baas_readonly_tester;
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO baas_readonly_tester;
      `);

      const restrictedUrl = new URL(pg.connectionString);
      restrictedUrl.username = 'baas_readonly_tester';
      restrictedUrl.password = 'readonly_test_pw_123';

      let restrictedServer: BaasServerInstance | undefined;
      try {
        restrictedServer = await createBaasServer({
          config: {
            databaseUrl: restrictedUrl.toString(),
            enableSystemTables: false,
            bootstrapOpenAccess: true,
            logRequests: false,
          },
        });

        const createTableRes = await request(restrictedServer.app)
          .post('/system/schema/tables')
          .send({
            name: 'unprivileged_table',
            fields: [{ name: 'title', type: 'text' }],
          });

        expect(createTableRes.status).toBe(403);
        expect(readBody<ApiErrorResponse>(createTableRes).error.code).toBe(
          'INSUFFICIENT_DB_PRIVILEGES',
        );

        const alterTableRes = await request(restrictedServer.app)
          .post('/system/schema/tables/customers/fields')
          .send({
            name: 'unprivileged_col',
            type: 'text',
          });

        expect(alterTableRes.status).toBe(403);
        expect(readBody<ApiErrorResponse>(alterTableRes).error.code).toBe(
          'INSUFFICIENT_DB_PRIVILEGES',
        );
      } finally {
        await restrictedServer?.stop();
      }
    });
  });
});
