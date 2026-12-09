# Spec: Studio Inline Cell Editing & Shared Column Locks

> Context: Admins want to click into cells and edit data straight in the table (like Supabase & Convex), and toggle specific columns as read-only in Studio so nobody edits them by mistake.

## Core Design Principle

Freebase has **no shadow `system_columns` table**. Postgres itself is the source of truth for tables and columns. Studio-only preferences live in a single extensible `ui_config` JSONB column on the existing `system_tables` metadata table — matching how `websockets_enabled` works today.

## Data Model (`system_tables`)

```sql
ALTER TABLE system_tables
  ADD COLUMN IF NOT EXISTS ui_config jsonb NOT NULL DEFAULT '{}'::jsonb;
```

- Bootstrapping auto-adds `ui_config` on existing databases with zero manual migration.
- `ui_config` JSON shape:

```json
{
  "readonlyColumns": ["created_at", "updated_at"]
}
```

- Extensible object so future Studio preferences (hidden columns, column order, display formats) fit without new migrations.

## API Contract

No new routes. Reuses existing endpoints and access checks:

- **Read (`GET /system/schema` and `GET /system/schema/tables/:table`)**
  - Each table includes `uiConfig: { readonlyColumns?: string[] }` (and `systemTableId` when synced in `system_tables` so Studio can update it in one call).
- **Update (`PATCH /system/tables/:id`)**
  - Accepts `ui_config` alongside `websockets_enabled`.
  - Validates that `ui_config` is a plain JSON object and `readonlyColumns` (if present) is an array of non-empty strings.
  - Returns `400 VALIDATION_ERROR` on invalid shapes; standard `AccessGate` (`404` for non-admins).
- **Schema Manager Sync**
  - Renaming a column updates matching entries in `system_tables.ui_config.readonlyColumns`.
  - Deleting a column removes matching entries from `system_tables.ui_config.readonlyColumns`.
- **Dev → Prod Releases**
  - `SnapshotExporter` includes `uiConfig` on each `systemTables` entry (when non-empty).
  - `PlanEngine` and `ApplyEngine` diff and apply `ui_config` alongside `websockets_enabled`.

## Studio UX (`DataExplorerWidget`)

- **Click-to-edit inline cells**
  - Clicking an editable cell enters inline edit mode (or double-clicking if you prefer — single click on the cell value area feels instant like Convex; buttons/links/menus stop propagation).
  - Type-aware editors:
    - Text / number / date → inline input
    - Boolean → inline select (`true`, `false`, plus `null` if nullable)
    - Enum → inline select of enum values
    - JSON / object / array → inline input / popover editor
  - `Enter` or blur saves via `PATCH /:table/:id` (or `PATCH /system/settings`); `Escape` cancels.
  - Primary keys, system read-only columns, and locked columns stay non-editable.
- **Toggle column read-only lock**
  - Column header shows a lock icon when locked and a quick lock/unlock toggle in the header for synced tables.
  - Toggling updates `PATCH /system/tables/:id` with the updated `ui_config.readonlyColumns` and refreshes schema.

## Done When

- `ui_config` is bootstrapped, validated, synced on column rename/delete, exposed in `/system/schema`, and included in Dev → Prod releases.
- Admins can click into cells to edit inline and lock/unlock columns in Studio.
- Real-Postgres integration tests and docs are updated and green.
