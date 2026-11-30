# Polymorphic Relations & Nested Writes Spec

> Status: Current Implementation (✅ Built) · Architecture: [`design-decisions.md`](design-decisions.md)

## 1. Goal

1. **Polymorphic ("many-to-any") links:** Let one record point to rows across multiple tables (for example, an `activity_logs` or `comments` row pointing to either `posts` or `projects`) — with per-table read permissions enforced and malformed IDs handled safely without crashing queries.
2. **Nested writes:** Let callers create, update, link, unlink, and delete related records inside a single `POST /:table`, `PATCH /:table/:id`, or `/system/batch` payload — compiled into one all-or-nothing transaction on top of the shared write path, reporting exact error paths like `posts.author` when anything fails.

---

## 2. Many-to-Any (Polymorphic) Relations

### Storage & Discovery

A many-to-any link uses two text columns on the source table:

- **`typeColumn`** (for example `subject_table`) — target table name (`"posts"`, `"projects"`).
- **`keyColumn`** (for example `subject_id`) — stringified primary key of the target row (`"42"` or a UUID).

Links are registered in `system_relations` via `POST /system/schema/relationships` (`kind: "many-to-any"`) — creating the columns, target-table check constraint, and `(typeColumn, keyColumn)` B-tree index automatically — or passed in server config when `system_*` tables are disabled.

```typescript
export interface CreateManyToAnyRelationshipRequest {
  kind: 'many-to-any';
  name: string; // e.g. "subject"
  sourceTable: string; // e.g. "activity_logs"
  typeColumn?: string; // default: "<name>_table"
  keyColumn?: string; // default: "<name>_id"
  allowedTables: string[]; // >= 1 non-internal tables with single-column primary keys
  nullable?: boolean; // default: true
}
```

### Reading, Filtering & Safety Rules

- **Inline reads (`fields=id,subject` or `fields=id,subject.title,subject.name`):**
  - Returns `{ "_table": "<targetTable>", ...allowedFields }` from the matching target table in the same single SQL query.
  - Selecting `subject` returns all readable columns on whichever target table each row points to; selecting `subject.<field>` picks matching columns on targets that have them (alongside `_table` and `id`).
- **Per-table & source-field permissions:** Reading or filtering `subject` requires read access to both `typeColumn` and `keyColumn` on the source table (respecting per-rule column masking), and each target table in `allowedTables` is checked against the caller's read rules (`allowedFields`, `rowFilter`, and per-rule column masking). If `typeColumn`/`keyColumn` is masked on a row or points to a table/record the caller isn't allowed to see, the relation resolves to `null` — never leaking existence or crashing the list.
- **Malformed-ID guard:** Target primary keys are matched only when `keyColumn` passes a safe format and range check for that target table's key type (`uuid`, `int2`, `int4`, `int8`, `numeric`, `enum`, `text`) — keeping primary-key index scans fast while returning `null` instead of crashing Postgres (`22P02` / `22003`) if dirty rows contain bad IDs. Writes to `typeColumn` / `keyColumn` also validate target table and key syntax (`422 VALIDATION_ERROR`).
- **Filtering (`filter={"subject":{"title":{"_containsInsensitive":"launch"}}}` or `{"subject":{"_table":{"_equals":"posts"}}}`):** Matches across allowed target tables that expose the filtered field and pass the caller's `rowFilter`.

---

## 3. Transactional Nested Writes

Any `POST /:table`, `PATCH /:table/:id`, or `/system/batch` `create`/`update` step can include nested relation fields alongside scalar columns (up to `MAX_NESTING_DEPTH`). Every step runs through the shared write executor inside **one transaction** — if any nested step fails validation or permissions, the entire request rolls back.

### Supported Nested Shapes

1. **Parent link (`many-to-one`, e.g. `posts.author`):** Runs **before** the parent-holding row so the foreign key is ready.
   - Create new & link: `{ "author": { "name": "Ada" } }` (or `{ "create": { ... } }`)
   - Update existing & link: `{ "author": { "id": "10", "name": "Ada Lovelace" } }` (or `{ "update": { "id": "10", ... } }`)
   - Unlink: `{ "author": null }`
2. **Child list (`one-to-many`, e.g. `posts.comments`):** Runs **after** the parent row saves, filling the child foreign key (`post_id`) automatically. Child updates and deletes verify the child row actually belongs to that parent (`404 NOT_FOUND` otherwise).
   - Array shorthand:
     - `{ "body": "New comment" }` → create child
     - `{ "id": "5", "body": "Edited" }` → update child `5`
     - `{ "id": "5", "_delete": true }` → delete child `5`
   - Explicit actions object: `{ "create": [...], "update": [...], "delete": ["5"] }`
3. **Join-table list (`many-to-many`, e.g. `posts.tags`):** Runs **after** the parent row saves, managing both target rows and join-table links.
   - Array shorthand:
     - `{ "name": "TypeScript" }` → create target row + link in join table
     - `{ "id": 10 }` → link existing target `10` in join table
     - `{ "id": 10, "name": "TS 5" }` → update target `10` (and ensure linked)
     - `{ "id": 10, "_disconnect": true }` → remove join-table link only (keep target `10`)
     - `{ "id": 10, "_delete": true }` → remove join-table link and delete target `10`
   - Explicit actions object: `{ "create": [...], "connect": [10], "update": [...], "disconnect": [10], "delete": [11] }`

### Nested Error Paths

When any nested operation fails (`400`, `404`, `409`, `422`), the entire transaction rolls back and the error response includes the exact path rooted at the request table in `error.details.path`:

- Parent link failure: `"posts.author"`
- Child array item failure: `"posts.comments[1]"` (or `"posts.comments.create[0]"`)
- Deep multi-hop failure: `"organizations.authors[0].posts[1]"`
