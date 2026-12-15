import { useState } from "react";
import { Input } from "../primitives/Input";
import { Select } from "../primitives/Select";
import { Chip } from "../primitives/Chip";
import { Checkbox } from "../primitives/Checkbox";
import { IconButton } from "../primitives/IconButton";
import { Text } from "../primitives/Text";
import {
  ErdFieldRow,
  normalizeErdType,
  type ErdColumnDef,
  type ErdForeignKeyTargetOption,
} from "../displays/ErdFieldRow";

export const ERD_TYPE_OPTIONS = [
  { label: "text", value: "text" },
  { label: "uuid", value: "uuid" },
  { label: "integer", value: "integer" },
  { label: "bigint", value: "bigint" },
  { label: "numeric", value: "numeric" },
  { label: "boolean", value: "boolean" },
  { label: "jsonb", value: "jsonb" },
  { label: "timestamptz", value: "timestamptz" },
  { label: "date", value: "date" },
  { label: "enum", value: "enum" },
];

export const ERD_KEY_OPTIONS = [
  { label: "Col", value: "none" },
  { label: "PK", value: "pk" },
  { label: "FK", value: "fk" },
];

const ERD_EDITABLE_KEY_OPTIONS = [
  { label: "Col", value: "none" },
  { label: "FK", value: "fk" },
];

const ON_DELETE_OPTIONS = [
  { label: "restrict", value: "restrict" },
  { label: "cascade", value: "cascade" },
  { label: "set_null", value: "set_null" },
];

const BOOLEAN_DEFAULT_OPTIONS = [
  { label: "None", value: "" },
  { label: "true", value: "true" },
  { label: "false", value: "false" },
];

export interface ErdFieldEditorProps {
  column: ErdColumnDef;
  tableName?: string;
  autoFocusName?: boolean;
  defaultExpanded?: boolean;
  fkTargetOptions?: ErdForeignKeyTargetOption[];
  onChange: (patch: Partial<ErdColumnDef>) => void;
  onDelete?: () => void;
}

/**
 * L4 Input: Schema column row editor composed strictly from L5 Primitives
 * (`Select`, `Input`, `Chip`, `Checkbox`, `IconButton`).
 * Includes a collapsible sub-row for defaults, enum values, and foreign key targets.
 */
export function ErdFieldEditor({
  column,
  tableName = "nodes",
  autoFocusName = false,
  defaultExpanded = false,
  fkTargetOptions = [],
  onChange,
  onDelete,
}: ErdFieldEditorProps) {
  const resolvedType = normalizeErdType(column.type);
  const [expanded, setExpanded] = useState(
    () =>
      defaultExpanded ||
      resolvedType === "enum" ||
      (column.keyKind === "fk" && Boolean(column.isNew)),
  );

  // Locked columns (primary keys & built-in system columns) stay read-only
  if (column.locked || column.keyKind === "pk") {
    return <ErdFieldRow column={{ ...column, locked: true }} />;
  }

  const canConfigureFk = Boolean(column.isNew) && fkTargetOptions.length > 0;
  const keyOptions = canConfigureFk ? ERD_EDITABLE_KEY_OPTIONS : [{ label: column.keyKind === "fk" ? "FK" : "Col", value: column.keyKind }];
  const hasAdvancedConfig =
    resolvedType === "enum" ||
    (column.keyKind === "fk" && Boolean(column.isNew)) ||
    Boolean(column.defaultValue && column.defaultValue.length > 0) ||
    Boolean(column.clearDefault);

  const showDetails =
    expanded || resolvedType === "enum" || (column.keyKind === "fk" && Boolean(column.isNew));

  const targetSelectOptions = fkTargetOptions.map((opt) => ({
    label: opt.table,
    value: opt.table,
  }));

  const handleKeyChange = (nextVal: string) => {
    const next = nextVal as ErdColumnDef["keyKind"];
    if (next === "fk" && canConfigureFk) {
      const firstTarget = fkTargetOptions[0];
      const nextTarget = column.fkTarget ?? firstTarget?.table ?? tableName;
      const targetMeta = fkTargetOptions.find((t) => t.table === nextTarget) ?? firstTarget;
      const nextOnDelete =
        targetMeta?.isSystem && !column.fkOnDelete
          ? column.optional
            ? "set_null"
            : "cascade"
          : (column.fkOnDelete ?? "restrict");
      onChange({
        keyKind: "fk",
        fkTarget: nextTarget,
        fkOnDelete: nextOnDelete,
        indexed: true,
        ...(targetMeta?.pkType ? { type: normalizeErdType(targetMeta.pkType) } : {}),
      });
      setExpanded(true);
      return;
    }
    onChange({
      keyKind: next,
      fkTarget: next === "fk" ? (column.fkTarget ?? tableName) : undefined,
      fkOnDelete: next === "fk" ? (column.fkOnDelete ?? "restrict") : undefined,
    });
  };

  const handleTargetTableChange = (nextTarget: string) => {
    const targetMeta = fkTargetOptions.find((t) => t.table === nextTarget);
    const nextOnDelete =
      targetMeta?.isSystem && (column.fkOnDelete ?? "restrict") === "restrict"
        ? column.optional
          ? "set_null"
          : "cascade"
        : (column.fkOnDelete ?? "restrict");
    onChange({
      fkTarget: nextTarget,
      fkOnDelete: nextOnDelete,
      ...(targetMeta?.pkType ? { type: normalizeErdType(targetMeta.pkType) } : {}),
    });
  };

  return (
    <div
      className="nodrag"
      style={{
        display: "flex",
        flexDirection: "column",
        background: "var(--bg-page)",
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns:
            "64px minmax(110px, 1.3fr) minmax(104px, 1fr) 172px 60px",
          alignItems: "center",
          columnGap: 10,
          padding: "10px 20px",
          boxSizing: "border-box",
        }}
      >
        {/* 1. Key Kind (L5 Select for new columns with FK targets, Chip otherwise) */}
        {canConfigureFk ? (
          <Select
            small
            value={column.keyKind}
            options={keyOptions}
            onChange={handleKeyChange}
          />
        ) : (
          <div style={{ display: "flex", alignItems: "center" }}>
            {column.keyKind === "fk" ? (
              <Chip label="FK" tone="warning" small />
            ) : (
              <Chip label="Col" tone="neutral" outlined small />
            )}
          </div>
        )}

        {/* 2. Field Name (L5 Input) */}
        <Input
          small
          value={column.name}
          autoFocus={autoFocusName}
          placeholder="column_name"
          aria-label="Column name"
          onChange={(e) => onChange({ name: e.target.value })}
        />

        {/* 3. Exact Postgres Type (L5 Select) */}
        <Select
          small
          value={resolvedType}
          options={ERD_TYPE_OPTIONS}
          onChange={(v) => {
            onChange({ type: v });
            if (v === "enum") {
              setExpanded(true);
            }
          }}
        />

        {/* 4. Uniform Nullable, Unique & Indexed Toggles (L5 Chip) */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "46px 54px 62px",
            alignItems: "center",
            gap: 5,
            justifyItems: "stretch",
          }}
        >
          <div style={{ display: "flex", justifyContent: "center" }}>
            <Chip
              small
              label="null?"
              tone={column.optional ? "primary" : "neutral"}
              outlined={!column.optional}
              active={column.optional}
              onClick={() => onChange({ optional: !column.optional })}
            />
          </div>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <Chip
              small
              label="uniq"
              tone={column.unique ? "primary" : "neutral"}
              outlined={!column.unique}
              active={Boolean(column.unique)}
              onClick={() => onChange({ unique: !column.unique })}
            />
          </div>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <Chip
              small
              label="index"
              tone={column.indexed ? "primary" : "neutral"}
              outlined={!column.indexed}
              active={column.indexed}
              onClick={() => onChange({ indexed: !column.indexed })}
            />
          </div>
        </div>

        {/* 5. Details & Delete (L5 IconButton) */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 2 }}>
          <IconButton
            icon="sliders"
            size="sm"
            variant={showDetails || hasAdvancedConfig ? "default" : "ghost"}
            label={`Configure ${column.name || "column"} options`}
            onClick={() => setExpanded((prev) => !prev)}
          />
          {onDelete && (
            <IconButton
              icon="trash-2"
              size="sm"
              variant="ghost"
              label={`Delete ${column.name || "column"}`}
              onClick={onDelete}
            />
          )}
        </div>
      </div>

      {/* Collapsible sub-row for default value, enum values, and FK target */}
      {showDetails && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: "8px 20px 12px 94px",
            background: "var(--bg-subtle)",
            borderTop: "1px solid var(--border-subtle)",
            boxSizing: "border-box",
          }}
        >
          {/* Enum values */}
          {resolvedType === "enum" && (
            <div style={{ display: "grid", gridTemplateColumns: "96px 1fr", alignItems: "center", gap: 8 }}>
              <Text size="xs" color="subdued">
                Enum values
              </Text>
              <Input
                small
                value={(column.enumValues ?? []).join(", ")}
                placeholder="draft, published, archived"
                aria-label="Enum values"
                onChange={(e) => {
                  const vals = e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean);
                  onChange({ enumValues: vals });
                }}
              />
            </div>
          )}

          {/* Foreign key reference (new columns) */}
          {column.keyKind === "fk" && canConfigureFk && (
            <div style={{ display: "grid", gridTemplateColumns: "96px 1fr 124px", alignItems: "center", gap: 8 }}>
              <Text size="xs" color="subdued">
                References
              </Text>
              <Select
                small
                value={column.fkTarget ?? targetSelectOptions[0]?.value ?? ""}
                options={targetSelectOptions}
                onChange={handleTargetTableChange}
              />
              <Select
                small
                value={column.fkOnDelete ?? "restrict"}
                options={ON_DELETE_OPTIONS}
                onChange={(v) =>
                  onChange({
                    fkOnDelete: v as "restrict" | "cascade" | "set_null",
                  })
                }
              />
            </div>
          )}

          {/* Default value */}
          <div style={{ display: "grid", gridTemplateColumns: "96px 1fr auto", alignItems: "center", gap: 8 }}>
            <Text size="xs" color="subdued">
              Default
            </Text>
            {resolvedType === "boolean" ? (
              <Select
                small
                value={column.clearDefault ? "" : (column.defaultValue ?? "")}
                options={BOOLEAN_DEFAULT_OPTIONS}
                onChange={(v) =>
                  onChange({
                    defaultValue: v || null,
                    clearDefault: !v && !column.isNew,
                  })
                }
              />
            ) : (
              <Input
                small
                value={column.clearDefault ? "" : (column.defaultValue ?? "")}
                disabled={Boolean(column.clearDefault)}
                placeholder={
                  resolvedType === "jsonb"
                    ? '{"key": "value"}'
                    : resolvedType === "integer" || resolvedType === "bigint" || resolvedType === "numeric"
                      ? "0"
                      : "Leave empty for no default"
                }
                aria-label="Default value"
                onChange={(e) =>
                  onChange({
                    defaultValue: e.target.value,
                    clearDefault: false,
                  })
                }
              />
            )}
            {!column.isNew && (
              <Checkbox
                label="Clear"
                checked={Boolean(column.clearDefault)}
                onChange={(checked) =>
                  onChange({
                    clearDefault: checked,
                    ...(checked ? { defaultValue: null } : {}),
                  })
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
