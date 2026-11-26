# Schema Builder API Spec

> Status: Current Implementation (✅ Built) · Architecture: [`design-decisions.md`](design-decisions.md)

## 1. Goal

Let admins, scripts, and AI agents inspect, create, edit, and delete **tables**, **fields**, and **relationships** over HTTP — no raw SQL, no server restarts.

Every change updates Postgres, swaps in live REST routes (`/:table`), and refreshes OpenAPI docs (`/system/openapi.json`) in the same call.

---

## 2. Core Rules & Safety Rails

1. **Standard Postgres tables, one source of truth:** Creates normal Postgres tables, columns, indexes, and foreign keys. Change schema over `/system/schema/*` or in `psql` — everything stays in sync.
2. **Admin-only, same front door:** Every `/system/schema/*` route clears the central access check (`schema:manage`). Non-admins get `404 NOT_FOUND`, identical to an unknown route.
3. **`system_*` stays off-limits:** Creating, renaming, editing, or dropping a `system_*` table returns `403 RESERVED_TABLE`. Views stay read-only (`403 READ_ONLY_VIEW`).
4. **Brake on non-empty drops:** Dropping a table with rows — or dropping a column when rows exist — stops with `409 CONFLICT` and `{ rowCount }` unless the caller passes `confirmDelete: true`.
5. **Fast joins from day one:** Creating a foreign key or join table indexes the link column in the same transaction. No slow unindexed joins later.
6. **All-or-nothing + instant live reload:** Each change runs in one Postgres transaction under the per-request query timeout, then reloads live routes and OpenAPI docs before returning. Missing DB permissions return `403 INSUFFICIENT_DB_PRIVILEGES`.

---

## 3. HTTP Endpoints (`/system/schema/*`)

### Read Full Schema: `GET /system/schema`

Returns the live schema: tables, views, columns (types, nullability, defaults, primary keys, unique rules, indexes, enum options), foreign keys, discovered relationships, and missing-index warnings. Hides internal `system_*` tables and write-only secret columns.

### Create Table: `POST /system/schema/tables`

Creates a user table with an `id` primary key, optional timestamps, initial fields, and optional foreign keys.

```typescript
export interface CreateTableRequest {
  name: string; // e.g. "projects" (1..63 chars, [a-zA-Z_][a-zA-Z0-9_]*, never system_*)
  primaryKey?: 'bigint' | 'uuid'; // default: 'bigint' (64-bit auto ID) or 'uuid' (gen_random_uuid())
  timestamps?: boolean; // default: true -> adds created_at & updated_at (timestamptz default now())
  fields?: CreateFieldInput[];
}
```

### Rename Table: `PATCH /system/schema/tables/:table`

- Body: `{ newName: string }`
- Renames the table in Postgres and moves its live route (`/:table` → `/:newName`).

### Delete Table: `DELETE /system/schema/tables/:table`

- Query or body: `{ confirmDelete?: boolean, cascade?: boolean }`
- Checks live row count first. Non-empty tables return `409 CONFLICT` `{ rowCount }` unless `confirmDelete: true`.

### Add Field: `POST /system/schema/tables/:table/fields`

```typescript
export type ManagedFieldType =
  | 'text'
  | 'integer'
  | 'bigint'
  | 'numeric'
  | 'boolean'
  | 'uuid'
  | 'timestamptz'
  | 'date'
  | 'jsonb'
  | 'enum';

export interface CreateFieldInput {
  name: string;
  type: ManagedFieldType;
  nullable?: boolean; // default: true when adding to an existing table
  defaultValue?: string | number | boolean | Record<string, unknown> | unknown[] | null; // or "$NOW" for timestamptz/date, "$UUID" for uuid
  unique?: boolean;
  indexed?: boolean;
  enumValues?: string[]; // required when type === 'enum'
  references?: {
    table: string;
    column?: string; // defaults to target table's single primary key
    onDelete?: 'restrict' | 'cascade' | 'set_null'; // default: 'restrict'
  };
}
```

### Update Field: `PATCH /system/schema/tables/:table/fields/:field`

```typescript
export interface UpdateFieldRequest {
  newName?: string;
  type?: ManagedFieldType;
  nullable?: boolean;
  defaultValue?: string | number | boolean | Record<string, unknown> | unknown[] | null; // undefined = unchanged, null = drop default
  unique?: boolean;
  indexed?: boolean;
  enumValues?: string[]; // replaces allowed values when updating or converting to an enum
}
```

### Delete Field: `DELETE /system/schema/tables/:table/fields/:field`

- Query or body: `{ confirmDelete?: boolean }`
- Primary key columns can't be dropped (`400 BAD_REQUEST`).
- Non-empty tables return `409 CONFLICT` `{ rowCount }` unless `confirmDelete: true`.

### Create Relationship: `POST /system/schema/relationships`

Wires a **many-to-one** foreign key (adding the source column if missing, plus constraint and index) or a **many-to-many** join table in one step:

```typescript
export type CreateRelationshipRequest =
  | {
      kind: 'many-to-one';
      sourceTable: string; // e.g. "posts"
      sourceColumn: string; // e.g. "author_id" (created automatically with matching PK type if missing)
      targetTable: string; // e.g. "authors"
      targetColumn?: string; // defaults to target primary key ("id")
      nullable?: boolean; // default: true
      onDelete?: 'restrict' | 'cascade' | 'set_null'; // default: 'restrict'
    }
  | {
      kind: 'many-to-many';
      sourceTable: string; // e.g. "posts"
      targetTable: string; // e.g. "tags"
      junctionTable?: string; // default: "<sourceTable>_<targetTable>" (e.g. "posts_tags")
      sourceColumn?: string; // default: "<singularSource>_id"
      targetColumn?: string; // default: "<singularTarget>_id"
    };
```

### Delete Relationship: `DELETE /system/schema/relationships/:table/:constraintName`

- Query or body: `{ dropColumn?: boolean, confirmDelete?: boolean }`
- Drops the foreign key (and drops its column too when `dropColumn: true`, subject to the row-count check). Drop many-to-many join tables directly via `DELETE /system/schema/tables/:junctionTable`.
