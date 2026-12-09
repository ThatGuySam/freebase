import { type ReactNode } from "react";
import { Checkbox } from "../primitives/Checkbox";
import { DropdownItem, DropdownMenu } from "../primitives/DropdownMenu";
import { Icon } from "../primitives/Icon";
import { IconButton } from "../primitives/IconButton";
import styles from "./DataTable.module.css";

export interface DataColumn<T = Record<string, unknown>> {
  key: string;
  label: string;
  width?: string;
  sortable?: boolean;
  render?: (row: T, index: number) => ReactNode;
  headerRender?: () => ReactNode;
  headerClassName?: string;
  cellClassName?: string;
  align?: "left" | "center" | "right";
}

export interface DataTableProps<T = Record<string, unknown>> {
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  selectable?: boolean;
  selectedKeys?: Set<string>;
  onSelectChange?: (keys: Set<string>) => void;
  sortColumn?: string;
  sortDirection?: "asc" | "desc";
  onSort?: (column: string) => void;
  onSortChange?: (column: string, direction: "asc" | "desc") => void;
  onRowClick?: (row: T) => void;
  stickyHeader?: boolean;
  bleed?: boolean;
  activeRowKey?: string;
  onRowDoubleClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  emptyState?: ReactNode;
}

function getAlignClass(align?: "left" | "center" | "right"): string | undefined {
  if (align === "center") return styles.alignCenter;
  if (align === "right") return styles.alignRight;
  return undefined;
}

export function DataTable<T extends Record<string, unknown>>({
  columns,
  rows,
  rowKey,
  selectable = false,
  selectedKeys,
  onSelectChange,
  sortColumn,
  sortDirection,
  onSort,
  onSortChange,
  onRowClick,
  stickyHeader = false,
  bleed = false,
  activeRowKey,
  onRowDoubleClick,
  rowClassName,
  emptyState,
}: DataTableProps<T>) {
  const selectedCount = selectedKeys
    ? rows.reduce((count, row) => count + (selectedKeys.has(rowKey(row)) ? 1 : 0), 0)
    : 0;
  const allSelected = rows.length > 0 && selectedCount === rows.length;
  const someSelected = selectedCount > 0;
  const indeterminate = someSelected && !allSelected;

  const toggleAll = () => {
    if (!onSelectChange) return;
    if (allSelected) {
      onSelectChange(new Set());
    } else {
      onSelectChange(new Set(rows.map(rowKey)));
    }
  };

  const toggleRow = (key: string) => {
    if (!onSelectChange || !selectedKeys) return;
    const next = new Set(selectedKeys);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    onSelectChange(next);
  };

  const wrapCls = [
    styles.wrap,
    bleed && styles.bleed,
    stickyHeader && styles.stickyHeader,
  ]
    .filter(Boolean)
    .join(" ");

  const totalColSpan = columns.length + (selectable ? 1 : 0);

  return (
    <div className={wrapCls}>
      <table className={styles.table}>
        <thead>
          <tr className={styles.headerRow}>
            {selectable && (
              <th className={`${styles.th} ${styles.checkCol}`}>
                <Checkbox
                  checked={allSelected}
                  indeterminate={indeterminate}
                  onChange={toggleAll}
                />
              </th>
            )}
            {columns.map((col) => {
              const headerContent = col.headerRender ? col.headerRender() : col.label;
              const thCls = [
                styles.th,
                col.sortable && styles.sortable,
                getAlignClass(col.align),
                col.headerClassName,
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <th
                  key={col.key}
                  className={thCls}
                  style={col.width ? { width: col.width } : undefined}
                  onClick={col.sortable && onSort && !onSortChange ? () => onSort(col.key) : undefined}
                >
                  {col.sortable && onSortChange ? (
                    <DropdownMenu
                      trigger={
                        <span className={styles.thLabel}>
                          {headerContent}
                          {sortColumn === col.key ? (
                            <Icon name={sortDirection === "asc" ? "sort-asc" : "sort-desc"} size={14} />
                          ) : null}
                        </span>
                      }
                    >
                      <DropdownItem onClick={() => onSortChange(col.key, "asc")}>
                        <span className={styles.thLabel}>
                          Sort ascending
                          {sortColumn === col.key && sortDirection === "asc" ? <Icon name="check" size={14} /> : null}
                        </span>
                      </DropdownItem>
                      <DropdownItem onClick={() => onSortChange(col.key, "desc")}>
                        <span className={styles.thLabel}>
                          Sort descending
                          {sortColumn === col.key && sortDirection === "desc" ? <Icon name="check" size={14} /> : null}
                        </span>
                      </DropdownItem>
                    </DropdownMenu>
                  ) : (
                    <span className={styles.thLabel}>
                      {headerContent}
                      {col.sortable && sortColumn === col.key && (
                        <IconButton
                          icon={sortDirection === "asc" ? "sort-asc" : "sort-desc"}
                          size="sm"
                          variant="ghost"
                          label={`Sort ${sortDirection}`}
                        />
                      )}
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && emptyState ? (
            <tr>
              <td colSpan={totalColSpan} className={styles.emptyCell}>
                {emptyState}
              </td>
            </tr>
          ) : (
            rows.map((row, i) => {
              const key = rowKey(row);
              const selected = selectedKeys?.has(key) ?? false;
              const active = activeRowKey !== undefined && key === activeRowKey;
              const trCls = [
                styles.row,
                onRowClick && styles.rowClickable,
                selected && styles.rowSelected,
                active && styles.rowActive,
                rowClassName?.(row),
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <tr
                  key={key}
                  className={trCls}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onDoubleClick={onRowDoubleClick ? () => onRowDoubleClick(row) : undefined}
                >
                  {selectable && (
                    <td
                      className={`${styles.td} ${styles.checkCol}`}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        checked={selected}
                        onChange={() => toggleRow(key)}
                      />
                    </td>
                  )}
                  {columns.map((col) => {
                    const tdCls = [
                      styles.td,
                      getAlignClass(col.align),
                      col.cellClassName,
                    ]
                      .filter(Boolean)
                      .join(" ");
                    return (
                      <td key={col.key} className={tdCls}>
                        {col.render
                          ? col.render(row, i)
                          : String(row[col.key] ?? "")}
                      </td>
                    );
                  })}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
