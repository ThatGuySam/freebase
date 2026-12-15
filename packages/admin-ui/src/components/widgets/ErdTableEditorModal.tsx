import { Dialog } from '@ds/components/primitives/Dialog';
import {
  ErdTableWidget,
  type ErdTableCommitPayload,
} from '@ds/components/widgets/ErdTableWidget';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { queryKeys } from '../../api/query-keys';
import type {
  ManagedColumnMetadata,
  ManagedTableMetadata,
} from '../../api/types';
import {
  buildErdColumns,
  buildNewErdTableColumns,
  canTableModifyColumns,
  commitErdCreateTable,
  commitErdTableChanges,
  getEligibleFkTargetOptions,
} from '../../utils/erd-schema';
import styles from './ErdTableEditorModal.module.css';

export type ErdTableEditorModalProps =
  | {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      allTables: ManagedTableMetadata[];
      mode: 'create-table';
      title?: string;
      onCreated?: (table: ManagedTableMetadata) => Promise<void> | void;
      table?: undefined;
      column?: undefined;
    }
  | {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      table: ManagedTableMetadata;
      allTables: ManagedTableMetadata[];
      mode: 'create' | 'edit';
      column?: ManagedColumnMetadata;
      title?: undefined;
      onCreated?: undefined;
    };

export function ErdTableEditorModal(props: ErdTableEditorModalProps) {
  const { open, onOpenChange, allTables, mode } = props;
  const table = mode === 'create-table' ? undefined : props.table;
  const column = mode === 'create-table' ? undefined : props.column;
  const isCreateTable = mode === 'create-table';

  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialColumns = useMemo(
    () => (table ? buildErdColumns(table) : buildNewErdTableColumns()),
    [table],
  );
  const fkTargetOptions = useMemo(
    () => getEligibleFkTargetOptions(allTables),
    [allTables],
  );
  const canEdit = isCreateTable || (table ? canTableModifyColumns(table) : false);

  const handleCommit = async (payload: ErdTableCommitPayload) => {
    setSaving(true);
    setError(null);
    try {
      if (isCreateTable) {
        const created = await commitErdCreateTable({
          name: payload.name,
          columns: payload.columns,
          indexes: payload.indexes,
        });
        await queryClient.invalidateQueries({ queryKey: queryKeys.schema });
        await props.onCreated?.(created);
        onOpenChange(false);
        return;
      }

      if (!table) {
        return;
      }

      const finalTableName = await commitErdTableChanges({
        table,
        initialColumns,
        nextName: payload.name,
        nextColumns: payload.columns,
        nextIndexes: payload.indexes,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.schema }),
        queryClient.invalidateQueries({
          queryKey: ['table-rows', finalTableName],
        }),
      ]);
      onOpenChange(false);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isCreateTable
            ? 'Failed to create table.'
            : 'Failed to save table changes.';
      setError(msg);
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const dialogTitle = isCreateTable
    ? (props.title ?? 'Create new table')
    : `Edit ${table?.name ?? ''}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!saving) {
          if (!nextOpen) {
            setError(null);
          }
          onOpenChange(nextOpen);
        }
      }}
      title={dialogTitle}
      maxWidth="760px"
      portal
    >
      <div className={styles.body}>
        <ErdTableWidget
          key={`${table?.name ?? 'new-table'}-${mode}-${column?.name ?? 'new'}-${open ? 'open' : 'closed'}`}
          name={table?.name ?? ''}
          namePlaceholder="Table name (e.g. projects)"
          autoFocusName={isCreateTable}
          initialColumns={initialColumns}
          readOnly={!canEdit}
          initialEditing={canEdit}
          autoAddColumn={mode === 'create'}
          initialExpandedColumnId={
            mode === 'edit' && column ? `col-${column.name}` : undefined
          }
          disableNameEdit={!isCreateTable && Boolean(table?.isSystem || table?.isView)}
          fkTargetOptions={fkTargetOptions}
          saving={saving}
          error={error}
          onCommit={handleCommit}
          onCancel={() => {
            setError(null);
            onOpenChange(false);
          }}
        />
      </div>
    </Dialog>
  );
}
