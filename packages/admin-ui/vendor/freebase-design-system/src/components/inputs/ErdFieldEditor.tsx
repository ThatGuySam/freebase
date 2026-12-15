import { useState } from "react";
import { Input } from "../primitives/Input";
import { Select } from "../primitives/Select";
import { Chip } from "../primitives/Chip";
import { Icon } from "../primitives/Icon";
import { IconButton } from "../primitives/IconButton";
import { Text } from "../primitives/Text";
import { Textarea } from "../primitives/Textarea";
import { Tooltip } from "../primitives/Tooltip";
import { InputTags } from "./InputTags";
import {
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

const ERD_PK_TYPE_OPTIONS = [
  { label: "uuid", value: "uuid" },
  { label: "bigint", value: "bigint" },
];

const ON_DELETE_OPTIONS = [
  { label: "restrict", value: "restrict" },
  { label: "cascade", value: "cascade" },
  { label: "set_null", value: "set_null" },
];

interface SegmentedOption<T extends string> {
  label: string;
  value: T;
}

function SegmentedChoice<T extends string>({
  value,
  options,
  ariaLabel,
  onChange,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  ariaLabel: string;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: 2,
        border: "1px solid var(--border-default)",
        borderRadius: "var(--radius-md)",
        background: "var(--bg-normal)",
        width: "fit-content",
      }}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            onClick={() => onChange(opt.value)}
            style={{
              height: 26,
              padding: "0 12px",
              border: 0,
              borderRadius: "calc(var(--radius-md) - 2px)",
              background: isActive ? "var(--bg-page)" : "transparent",
              color: isActive ? "var(--fg-default)" : "var(--fg-muted)",
              fontFamily: "var(--font-sans)",
              fontSize: "var(--font-size-xs)",
              fontWeight: isActive ? "var(--font-weight-semibold)" : "var(--font-weight-medium)",
              boxShadow: isActive ? "0 1px 2px var(--bg-subtle)" : "none",
              cursor: "pointer",
              transition: "background 120ms ease, color 120ms ease",
              whiteSpace: "nowrap",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function isNowDefault(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return (
    normalized === "$now" ||
    normalized === "now()" ||
    normalized === "current_timestamp" ||
    normalized === "current_date"
  );
}

function isAutoUuidDefault(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return (
    normalized === "$uuid" ||
    normalized === "gen_random_uuid()" ||
    normalized === "uuid_generate_v4()"
  );
}

function normalizeBooleanDefault(raw: string | null | undefined): "false" | "" | "true" {
  if (!raw) return "";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") return "true";
  if (normalized === "false") return "false";
  return "";
}

function normalizeEnumDefault(raw: string | null | undefined, enumValues: string[]): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (enumValues.includes(trimmed)) return trimmed;
  const match = trimmed.match(/^'([^']*)'(?:::[a-zA-Z0-9_."]+)?$/);
  if (match && match[1] && enumValues.includes(match[1])) {
    return match[1];
  }
  return "";
}

function normalizeJsonDefault(raw: string | null | undefined): string {
  if (!raw) return "";
  const match = raw.trim().match(/^'([\s\S]*)'::jsonb?$/i);
  if (match && match[1] !== undefined) {
    return match[1].replace(/''/g, "'");
  }
  return raw;
}

function getJsonDefaultError(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "object" && parsed !== null) {
      return null;
    }
    return "Must be a JSON object ({}) or array ([]).";
  } catch {
    return "Must be valid JSON.";
  }
}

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

  // Locked columns (existing PKs, built-in system columns) and create-mode PKs
  // render in the exact same 5-column editor grid with inert controls so every row aligns vertically.
  if (column.locked || column.keyKind === "pk") {
    const isEditablePkType = column.keyKind === "pk" && !column.locked;
    const isPk = column.keyKind === "pk";
    const isFk = column.keyKind === "fk";
    const hasInertDefault = Boolean(
      column.defaultValue && column.defaultValue.trim().length > 0,
    );

    return (
      <div
        className="nodrag"
        style={{
          display: "grid",
          gridTemplateColumns:
            "60px minmax(100px, 1.3fr) minmax(96px, 1fr) 240px 32px",
          alignItems: "center",
          columnGap: 8,
          padding: "10px 16px",
          boxSizing: "border-box",
          background: "var(--bg-page)",
        }}
      >
        {/* 1. Key Kind */}
        <div style={{ display: "flex", alignItems: "center" }}>
          {isPk ? (
            <Chip label="PK" tone="primary" small />
          ) : isFk ? (
            <Chip label="FK" tone="warning" small />
          ) : (
            <Chip label="Col" tone="neutral" outlined small />
          )}
        </div>

        {/* 2. Column Name (inert Input) */}
        <Input
          small
          value={column.name}
          disabled
          aria-label="Column name"
        />

        {/* 3. Column Type (Select for create-mode PK, inert Input otherwise) */}
        {isEditablePkType ? (
          <Select
            small
            value={resolvedType === "bigint" ? "bigint" : "uuid"}
            options={ERD_PK_TYPE_OPTIONS}
            ariaLabel="Primary key type"
            onChange={(val) => onChange({ type: val })}
          />
        ) : (
          <Input
            small
            value={resolvedType}
            disabled
            aria-label="Column type"
          />
        )}

        {/* 4. Inert Nullable, Unique, Indexed & Default chips */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "46px 62px 56px 64px",
            alignItems: "center",
            gap: 4,
            justifyItems: "stretch",
            pointerEvents: "none",
          }}
        >
          <div style={{ opacity: column.optional ? 0.85 : 0.45, display: "flex", justifyContent: "center" }}>
            <Chip
              small
              label="null?"
              tone={column.optional ? "primary" : "neutral"}
              outlined={!column.optional}
            />
          </div>
          <div style={{ opacity: column.unique || isPk ? 0.85 : 0.45, display: "flex", justifyContent: "center" }}>
            <Chip
              small
              label="unique"
              tone={column.unique || isPk ? "primary" : "neutral"}
              outlined={!(column.unique || isPk)}
            />
          </div>
          <div style={{ opacity: column.indexed || isPk ? 0.85 : 0.45, display: "flex", justifyContent: "center" }}>
            <Chip
              small
              label="index"
              tone={column.indexed || isPk ? "primary" : "neutral"}
              outlined={!(column.indexed || isPk)}
            />
          </div>
          <div style={{ opacity: hasInertDefault ? 0.85 : 0.45, display: "flex", justifyContent: "center" }}>
            <Chip
              small
              label="default"
              tone={hasInertDefault ? "primary" : "neutral"}
              outlined={!hasInertDefault}
            />
          </div>
        </div>

        {/* 5. Lock indicator aligned with delete icon slot */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--fg-muted)",
          }}
        >
          <Tooltip content={isPk ? "Primary key" : "Locked system column"}>
            <span style={{ display: "inline-flex", alignItems: "center" }}>
              <Icon name="lock" size={14} color="currentColor" />
            </span>
          </Tooltip>
        </div>
      </div>
    );
  }

  const canConfigureFk = Boolean(column.isNew) && fkTargetOptions.length > 0;
  const keyOptions = canConfigureFk ? ERD_EDITABLE_KEY_OPTIONS : [{ label: column.keyKind === "fk" ? "FK" : "Col", value: column.keyKind }];
  const supportsDefault = !(column.keyKind === "fk" && resolvedType === "uuid");
  const hasDefaultValue =
    supportsDefault &&
    !column.clearDefault &&
    Boolean(column.defaultValue && column.defaultValue.trim().length > 0);

  const showDetails =
    (expanded && supportsDefault) ||
    resolvedType === "enum" ||
    (column.keyKind === "fk" && Boolean(column.isNew));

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
            "60px minmax(100px, 1.3fr) minmax(96px, 1fr) 240px 32px",
          alignItems: "center",
          columnGap: 8,
          padding: "10px 16px",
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

        {/* 4. Uniform Nullable, Unique, Indexed & Default Toggles (L5 Chip) */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "46px 62px 56px 64px",
            alignItems: "center",
            gap: 4,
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
              label="unique"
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
          <div style={{ display: "flex", justifyContent: "center" }}>
            {supportsDefault ? (
              <Tooltip content="Set default value">
                <Chip
                  small
                  label="default"
                  tone={expanded || hasDefaultValue ? "primary" : "neutral"}
                  outlined={!(expanded || hasDefaultValue)}
                  active={expanded || hasDefaultValue}
                  onClick={() => setExpanded((prev) => !prev)}
                />
              </Tooltip>
            ) : null}
          </div>
        </div>

        {/* 5. Delete (L5 IconButton) */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
          {onDelete && (
            <Tooltip content="Delete column">
              <IconButton
                icon="trash-2"
                size="sm"
                variant="ghost"
                label={`Delete ${column.name || "column"}`}
                onClick={onDelete}
              />
            </Tooltip>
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
              <InputTags
                small
                value={column.enumValues ?? []}
                placeholder="Type option and press Enter…"
                ariaLabel="Enum values"
                onChange={(vals) => {
                  const currentDefault = normalizeEnumDefault(
                    column.defaultValue,
                    column.enumValues ?? [],
                  );
                  const shouldClearDefault =
                    Boolean(currentDefault) && !vals.includes(currentDefault);
                  onChange({
                    enumValues: vals,
                    ...(shouldClearDefault
                      ? { defaultValue: null, clearDefault: !column.isNew }
                      : {}),
                  });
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

          {/* Default value (type-aware) */}
          {!(column.keyKind === "fk" && resolvedType === "uuid") && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "96px 1fr",
                alignItems: resolvedType === "jsonb" ? "start" : "center",
                gap: 8,
              }}
            >
              <div style={{ paddingTop: resolvedType === "jsonb" ? 6 : 0 }}>
                <Text size="xs" color="subdued">
                  Default
                </Text>
              </div>
              {resolvedType === "boolean" ? (
                <SegmentedChoice
                  ariaLabel="Boolean default value"
                  value={
                    column.clearDefault
                      ? ""
                      : normalizeBooleanDefault(column.defaultValue)
                  }
                  options={[
                    { label: "False", value: "false" },
                    { label: "None", value: "" },
                    { label: "True", value: "true" },
                  ]}
                  onChange={(v) =>
                    onChange({
                      defaultValue: v || null,
                      clearDefault: !v && !column.isNew,
                    })
                  }
                />
              ) : resolvedType === "uuid" ? (
                <SegmentedChoice
                  ariaLabel="UUID default value"
                  value={
                    !column.clearDefault && isAutoUuidDefault(column.defaultValue)
                      ? "$UUID"
                      : ""
                  }
                  options={[
                    { label: "None", value: "" },
                    { label: "Auto-generate", value: "$UUID" },
                  ]}
                  onChange={(v) =>
                    onChange({
                      defaultValue: v || null,
                      clearDefault: !v && !column.isNew,
                    })
                  }
                />
              ) : resolvedType === "timestamptz" || resolvedType === "date" ? (
                <SegmentedChoice
                  ariaLabel="Timestamp default value"
                  value={
                    !column.clearDefault && isNowDefault(column.defaultValue)
                      ? "$NOW"
                      : ""
                  }
                  options={[
                    { label: "None", value: "" },
                    {
                      label: resolvedType === "date" ? "Current date" : "Current time",
                      value: "$NOW",
                    },
                  ]}
                  onChange={(v) =>
                    onChange({
                      defaultValue: v || null,
                      clearDefault: !v && !column.isNew,
                    })
                  }
                />
              ) : resolvedType === "enum" ? (
                <Select
                  small
                  value={
                    column.clearDefault
                      ? ""
                      : normalizeEnumDefault(
                          column.defaultValue,
                          column.enumValues ?? [],
                        )
                  }
                  options={[
                    { label: "No default", value: "" },
                    ...(column.enumValues ?? []).map((val) => ({
                      label: val,
                      value: val,
                    })),
                  ]}
                  ariaLabel="Enum default value"
                  onChange={(v) =>
                    onChange({
                      defaultValue: v || null,
                      clearDefault: !v && !column.isNew,
                    })
                  }
                />
              ) : resolvedType === "jsonb" ? (
                (() => {
                  const jsonVal = column.clearDefault
                    ? ""
                    : normalizeJsonDefault(column.defaultValue);
                  const jsonError = getJsonDefaultError(jsonVal);
                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <div style={{ display: "flex", alignItems: "flex-start", gap: 4 }}>
                        <Textarea
                          rows={3}
                          spellCheck={false}
                          value={jsonVal}
                          placeholder={'{\n  "key": "value"\n}'}
                          aria-label="Default JSON value"
                          aria-invalid={Boolean(jsonError)}
                          style={{
                            flex: 1,
                            minHeight: 72,
                            padding: "8px 10px",
                            borderWidth: 1,
                            borderRadius: "var(--radius-sm)",
                            fontFamily: "var(--font-mono)",
                            fontSize: "var(--font-size-xs)",
                            lineHeight: 1.5,
                            ...(jsonError
                              ? { borderColor: "var(--semantic-danger)" }
                              : {}),
                          }}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            const isEmpty = nextVal.trim().length === 0;
                            onChange({
                              defaultValue: isEmpty ? null : nextVal,
                              clearDefault: isEmpty && !column.isNew,
                            });
                          }}
                        />
                        {hasDefaultValue && (
                          <Tooltip content="Clear default">
                            <IconButton
                              icon="close"
                              size="sm"
                              variant="ghost"
                              label="Clear default value"
                              onClick={() =>
                                onChange({
                                  defaultValue: null,
                                  clearDefault: !column.isNew,
                                })
                              }
                            />
                          </Tooltip>
                        )}
                      </div>
                      {jsonError && (
                        <span
                          role="alert"
                          style={{
                            fontSize: "var(--font-size-xs)",
                            color: "var(--semantic-danger)",
                          }}
                        >
                          {jsonError}
                        </span>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Input
                      small
                      value={column.clearDefault ? "" : (column.defaultValue ?? "")}
                      placeholder={
                        resolvedType === "integer" ||
                        resolvedType === "bigint" ||
                        resolvedType === "numeric"
                          ? "0"
                          : "No default"
                      }
                      aria-label="Default value"
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        const isEmpty = nextVal.trim().length === 0;
                        onChange({
                          defaultValue: isEmpty ? null : nextVal,
                          clearDefault: isEmpty && !column.isNew,
                        });
                      }}
                    />
                  </div>
                  {hasDefaultValue && (
                    <Tooltip content="Clear default">
                      <IconButton
                        icon="close"
                        size="sm"
                        variant="ghost"
                        label="Clear default value"
                        onClick={() =>
                          onChange({
                            defaultValue: null,
                            clearDefault: !column.isNew,
                          })
                        }
                      />
                    </Tooltip>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
