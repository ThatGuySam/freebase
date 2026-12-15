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
  canTableModifyColumns,
  commitErdTableChanges,
  getEligibleFkTargetOptions,
} from '../../utils/erd-schema';
import styles from './ErdTableEditorModal.module.css';

export interface ErdTableEditorModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  table: ManagedTableMetadata;
  allTables: ManagedTableMetadata[];
  mode: 'create' | 'edit';
  column?: ManagedColumnMetadata;
}

export function ErdTableEditorModal({
  open,
  onOpenChange,
  table,
  allTables,
  mode,
  column,
}: ErdTableEditorModalProps) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialColumns = useMemo(() => buildErdColumns(table), [table]);
  const fkTargetOptions = useMemo(
    () => getEligibleFkTargetOptions(allTables),
    [allTables],
  );
  const canEdit = canTableModifyColumns(table);

  const handleCommit = async (payload: ErdTableCommitPayload) => {
    setSaving(true);
    setError(null);
    try {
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
        err instanceof Error ? err.message : 'Failed to save table changes.';
      setError(msg);
      throw err;
    } finally {
      setSaving(false);
    }
  };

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
      title={mode === 'create' ? `Edit ${table.name} columns` : `Edit ${table.name} schema`}
      maxWidth="760px"
      portal
    >
      <div className={styles.body}>
        <ErdTableWidget
          key={`${table.name}-${mode}-${column?.name ?? 'new'}-${open ? 'open' : 'closed'}`}
          name={table.name}
          initialColumns={initialColumns}
          readOnly={!canEdit}
          initialEditing={canEdit}
          autoAddColumn={mode === 'create'}
          initialExpandedColumnId={
            mode === 'edit' && column ? `col-${column.name}` : undefined
          }
          disableNameEdit={table.isSystem || table.isView}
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
