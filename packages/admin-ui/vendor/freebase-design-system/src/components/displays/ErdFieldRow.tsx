import { Chip } from "../primitives/Chip";
import { Icon } from "../primitives/Icon";
import { Text } from "../primitives/Text";

export interface ErdForeignKeyTargetOption {
  table: string;
  pkType?: string;
  isSystem?: boolean;
}

export interface ErdColumnDef {
  id: string;
  name: string;
  type: string;
  keyKind: "pk" | "fk" | "none";
  fkTarget?: string;
  fkOnDelete?: "restrict" | "cascade" | "set_null";
  optional: boolean;
  unique?: boolean;
  indexed: boolean;
  defaultValue?: string | null;
  clearDefault?: boolean;
  enumValues?: string[];
  /** Locked columns (primary keys or built-in system columns) cannot be edited or deleted. */
  locked?: boolean;
  /** True for newly added unsaved columns. */
  isNew?: boolean;
}

export interface ErdFieldRowProps {
  column: ErdColumnDef;
  active?: boolean;
}

const LEGACY_TYPE_ALIASES: Record<string, string> = {
  string: "text",
  varchar: "text",
  int: "integer",
  int4: "integer",
  int8: "bigint",
  number: "numeric",
  float: "numeric",
  float64: "numeric",
  bool: "boolean",
  timestamp: "timestamptz",
  json: "jsonb",
  array: "jsonb",
  id: "uuid",
};

export function normalizeErdType(rawType: string): string {
  const cleaned = rawType
    .trim()
    .replace(/^v\./, "")
    .replace(/\(\)$/, "")
    .toLowerCase();
  if (!cleaned) return "text";
  return LEGACY_TYPE_ALIASES[cleaned] ?? cleaned;
}

/**
 * L4 Display: Read-only ERD schema column row composed strictly from L5 Primitives (`Chip`, `Icon`, `Text`).
 * Uses fixed column widths and renders uniform constraint chips so all columns align vertically.
 */
export function ErdFieldRow({
  column,
  active = false,
}: ErdFieldRowProps) {
  const displayType =
    column.keyKind === "fk" && column.fkTarget
      ? `ref → ${column.fkTarget}`
      : normalizeErdType(column.type);

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "64px minmax(110px, 1.3fr) minmax(96px, 1fr) 172px",
        alignItems: "center",
        columnGap: 10,
        padding: "10px 20px",
        boxSizing: "border-box",
        fontFamily: "var(--font-mono)",
        background: active ? "var(--tint-primary)" : "var(--bg-page)",
      }}
    >
      {/* 1. Key badge slot */}
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        {column.keyKind === "pk" && <Chip label="PK" tone="primary" small />}
        {column.keyKind === "fk" && <Chip label="FK" tone="warning" small />}
        {column.keyKind === "none" && <Chip label="Col" tone="neutral" outlined small />}
      </div>

      {/* 2. Field name */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        <Text
          size="xs"
          weight={column.keyKind !== "none" ? "bold" : "medium"}
          truncate="ellipsis"
        >
          {column.name}
        </Text>
        {column.locked && (
          <Icon name="lock" size={11} color="var(--fg-subdued)" />
        )}
      </div>

      {/* 3. Data type */}
      <Text size="xs" color="subdued" truncate="ellipsis">
        {displayType}
      </Text>

      {/* 4. Uniform Optional, Unique & Indexed chips on every row */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "46px 62px 56px",
          alignItems: "center",
          gap: 5,
          justifyItems: "stretch",
        }}
      >
        <div style={{ opacity: column.optional ? 1 : 0.4, display: "flex", justifyContent: "center" }}>
          <Chip
            small
            label="null?"
            tone={column.optional ? "primary" : "neutral"}
            outlined={!column.optional}
          />
        </div>
        <div style={{ opacity: column.unique ? 1 : 0.4, display: "flex", justifyContent: "center" }}>
          <Chip
            small
            label="unique"
            tone={column.unique ? "primary" : "neutral"}
            outlined={!column.unique}
          />
        </div>
        <div style={{ opacity: column.indexed ? 1 : 0.4, display: "flex", justifyContent: "center" }}>
          <Chip
            small
            label="index"
            tone={column.indexed ? "primary" : "neutral"}
            outlined={!column.indexed}
          />
        </div>
      </div>
    </div>
  );
}
