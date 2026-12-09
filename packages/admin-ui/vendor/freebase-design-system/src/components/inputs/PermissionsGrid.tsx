import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Icon } from "../primitives/Icon";
import styles from "./PermissionsGrid.module.css";

export type GridAction = "read" | "create" | "update" | "delete";

export interface GridPermission {
  _id: string;
  policyId?: string;
  collection: string;
  action: GridAction | "share" | "*";
  permissionRule: unknown;
}

export interface PermissionsGridAction {
  id: string;
  label: string;
  icon?: string;
}

export interface PermissionsGridGroup {
  id: string;
  label: string;
  collections: ReadonlyArray<string>;
  collapsible?: boolean;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  badge?: ReactNode;
}

export interface PermissionsGridProps {
  collections?: ReadonlyArray<string>;
  permissions?: ReadonlyArray<GridPermission>;
  onCellClick?: (args: {
    collection: string;
    action: GridAction;
    existing: GridPermission | null;
  }) => void;
  actions?: ReadonlyArray<PermissionsGridAction>;
  groups?: ReadonlyArray<PermissionsGridGroup>;
  collectionHeader?: string;
  renderCollection?: (collection: string) => ReactNode;
  renderCell?: (collection: string, actionId: string) => ReactNode;
  renderRowActions?: (collection: string) => ReactNode;
  highlightedCollection?: string;
  loading?: boolean;
  loadingMessage?: string;
  emptyMessage?: string;
}

const DEFAULT_ACTIONS: ReadonlyArray<PermissionsGridAction> = [
  { id: "read", label: "Read" },
  { id: "create", label: "Create" },
  { id: "update", label: "Update" },
  { id: "delete", label: "Delete" },
];

function isWildcard(rule: unknown): boolean {
  return (
    rule !== null &&
    typeof rule === "object" &&
    Object.keys(rule as Record<string, unknown>).length === 0
  );
}

const DEFAULT_COLLECTIONS = ["nodes", "profiles", "connections", "entries"];
const DEFAULT_PERMISSIONS: GridPermission[] = [
  { _id: "p1", collection: "nodes", action: "read", permissionRule: {} },
  { _id: "p2", collection: "nodes", action: "create", permissionRule: { authorId: "$SELF" } },
  { _id: "p3", collection: "profiles", action: "read", permissionRule: {} },
];

export function PermissionsGrid({
  collections = DEFAULT_COLLECTIONS,
  permissions = DEFAULT_PERMISSIONS,
  onCellClick,
  actions = DEFAULT_ACTIONS,
  groups,
  collectionHeader = "Collection",
  renderCollection,
  renderCell,
  renderRowActions,
  highlightedCollection,
  loading = false,
  loadingMessage = "Loading permissions…",
  emptyMessage = "No collections available.",
}: PermissionsGridProps) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState<
    Record<string, boolean>
  >({});

  const byCell = useMemo(() => {
    const map = new Map<string, GridPermission>();
    for (const p of permissions) {
      if (p.action === "*") {
        for (const a of actions) {
          map.set(`${p.collection}:${a.id}`, p);
        }
        continue;
      }
      map.set(`${p.collection}:${p.action}`, p);
    }
    return map;
  }, [permissions, actions]);

  const colCount = 1 + actions.length + (renderRowActions ? 1 : 0);

  const hasAnyCollections = groups
    ? groups.some((g) => g.collections.length > 0)
    : collections.length > 0;

  const isGroupExpanded = (group: PermissionsGridGroup): boolean => {
    if (!group.collapsible) return true;
    if (group.expanded !== undefined) return group.expanded;
    return uncontrolledExpanded[group.id] ?? group.defaultExpanded ?? true;
  };

  const toggleGroup = (group: PermissionsGridGroup) => {
    const next = !isGroupExpanded(group);
    if (group.expanded === undefined) {
      setUncontrolledExpanded((prev) => ({ ...prev, [group.id]: next }));
    }
    group.onExpandedChange?.(next);
  };

  const renderCollectionRow = (collection: string) => {
    const isHighlighted =
      highlightedCollection !== undefined &&
      highlightedCollection === collection;

    return (
      <tr
        key={collection}
        className={
          isHighlighted
            ? `${styles.row} ${styles.rowHighlighted}`
            : styles.row
        }
      >
        <td
          className={
            renderCollection
              ? styles.cellCollectionCustom
              : styles.cellCollection
          }
        >
          {renderCollection ? renderCollection(collection) : collection}
        </td>
        {actions.map((action) => {
          if (renderCell) {
            return (
              <td key={action.id} className={styles.cellAction}>
                {renderCell(collection, action.id)}
              </td>
            );
          }

          const existing = byCell.get(`${collection}:${action.id}`) ?? null;
          const wildcard = existing && isWildcard(existing.permissionRule);
          let toneClass = styles.cellEmpty;
          let glyph = "–";
          let label = "No access";
          if (wildcard) {
            toneClass = styles.cellWildcard;
            glyph = "✓";
            label = "Unconditional access";
          } else if (existing) {
            toneClass = styles.cellCustom;
            glyph = "●";
            label = "Custom rule";
          }

          return (
            <td key={action.id} className={styles.cellAction}>
              <button
                type="button"
                className={`${styles.cellBtn} ${toneClass}`}
                onClick={() =>
                  onCellClick?.({
                    collection,
                    action: action.id as GridAction,
                    existing,
                  })
                }
                aria-label={`${collection} → ${action.id}: ${label}`}
                title={label}
              >
                <span aria-hidden>{glyph}</span>
              </button>
            </td>
          );
        })}
        {renderRowActions ? (
          <td className={styles.cellRowActions}>
            {renderRowActions(collection)}
          </td>
        ) : null}
      </tr>
    );
  };

  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <colgroup>
          <col className={styles.colCollection} />
          {actions.map((a) => (
            <col key={a.id} className={styles.colAction} />
          ))}
          {renderRowActions ? <col className={styles.colRowActions} /> : null}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={styles.headCollection}>
              {collectionHeader}
            </th>
            {actions.map((a) => (
              <th
                key={a.id}
                scope="col"
                className={styles.headAction}
                title={a.icon ? a.label : undefined}
              >
                {a.icon ? (
                  <>
                    <span className={styles.headIconWrap} aria-hidden>
                      <Icon name={a.icon} size={15} />
                    </span>
                    <span className={styles.srOnly}>{a.label}</span>
                  </>
                ) : (
                  a.label
                )}
              </th>
            ))}
            {renderRowActions ? (
              <th scope="col" className={styles.headRowActions}>
                <span className={styles.srOnly}>Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={colCount} className={styles.stateCell}>
                {loadingMessage}
              </td>
            </tr>
          ) : !hasAnyCollections ? (
            <tr>
              <td colSpan={colCount} className={styles.stateCell}>
                {emptyMessage}
              </td>
            </tr>
          ) : groups ? (
            groups.map((group) => {
              const expanded = isGroupExpanded(group);
              const showHeader = Boolean(group.collapsible || group.label);

              return (
                <Fragment key={group.id}>
                  {showHeader ? (
                    <tr className={styles.groupRow}>
                      <td colSpan={colCount} className={styles.groupCell}>
                        {group.collapsible ? (
                          <button
                            type="button"
                            className={styles.groupToggleBtn}
                            aria-expanded={expanded}
                            onClick={() => toggleGroup(group)}
                          >
                            <span className={styles.groupToggleLeft}>
                              <span
                                className={
                                  expanded
                                    ? `${styles.groupChevron} ${styles.groupChevronOpen}`
                                    : styles.groupChevron
                                }
                                aria-hidden
                              >
                                <Icon name="chevron-right" size={14} />
                              </span>
                              <span>{group.label}</span>
                            </span>
                            {group.badge !== undefined ? (
                              <span className={styles.groupBadge}>
                                {group.badge}
                              </span>
                            ) : null}
                          </button>
                        ) : (
                          <div className={styles.groupHeader}>
                            <span>{group.label}</span>
                            {group.badge !== undefined ? (
                              <span className={styles.groupBadge}>
                                {group.badge}
                              </span>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : null}
                  {expanded
                    ? group.collections.map((collection) =>
                        renderCollectionRow(collection),
                      )
                    : null}
                </Fragment>
              );
            })
          ) : (
            collections.map((collection) => renderCollectionRow(collection))
          )}
        </tbody>
      </table>
    </div>
  );
}
