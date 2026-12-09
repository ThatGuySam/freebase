import { FocusPointOverlay } from '@ds/components/containers/FocusPoint';
import { AlertBanner } from '@ds/components/primitives/AlertBanner';
import { Button } from '@ds/components/primitives/Button';
import { Icon } from '@ds/components/primitives/Icon';
import { ModuleSidebar, type SidebarRow } from '@ds/components/widgets/ModuleSidebar';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { queryKeys } from '../api/query-keys';
import { createTable, fetchSchema } from '../api/schema';
import type { ManagedColumnMetadata, ManagedTableMetadata } from '../api/types';
import { SchemaInspectorPane } from '../components/displays/SchemaInspectorPane';
import { DataColumnModal } from '../components/inputs/DataColumnModal';
import { DataRowFormDrawer } from '../components/inputs/DataRowFormDrawer';
import { InlineCreateTableFooter } from '../components/inputs/InlineCreateTableFooter';
import { SchemaCreateTableModal } from '../components/inputs/SchemaCreateTableModal';
import { SchemaRelationshipModal } from '../components/inputs/SchemaRelationshipModal';
import { AdminAppShell } from '../components/shells/AdminAppShell';
import { DataExplorerWidget } from '../components/widgets/DataExplorerWidget';
import { SchemaCanvasWidget } from '../components/widgets/SchemaCanvasWidget';
import { useAdminShellProps } from '../hooks/useAdminShellProps';

export interface SchemaPageProps {
  table?: string;
  onSelectTable: (table: string | undefined) => void;
  onOpenTableData: (table: string) => void;
}

type SchemaSidebarTab = 'user' | 'all';

const SIDEBAR_TABS: { id: SchemaSidebarTab; label: string }[] = [
  { id: 'user', label: 'User Tables' },
  { id: 'all', label: 'All (+ System)' },
];

export function SchemaPage({
  table: selectedTableName,
  onSelectTable,
  onOpenTableData,
}: SchemaPageProps) {
  const shellProps = useAdminShellProps('schema');
  const queryClient = useQueryClient();

  const schemaQuery = useQuery({
    queryKey: queryKeys.schema,
    queryFn: fetchSchema,
  });

  const allTables = useMemo<ManagedTableMetadata[]>(
    () => schemaQuery.data?.tables ?? [],
    [schemaQuery.data?.tables],
  );
  const warnings = useMemo(
    () => schemaQuery.data?.warnings ?? [],
    [schemaQuery.data?.warnings],
  );

  const [sidebarTab, setSidebarTab] = useState<SchemaSidebarTab>('user');
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(Boolean(selectedTableName));
  const [focusRequestCounter, setFocusRequestCounter] = useState(0);

  const [createTableModalOpen, setCreateTableModalOpen] = useState(false);
  const [relModalState, setRelModalState] = useState<{
    open: boolean;
    sourceTable?: string;
    targetTable?: string;
    sourceColumn?: string;
  }>({ open: false });

  const [columnModalState, setColumnModalState] = useState<{
    open: boolean;
    tableName: string | null;
    mode: 'create' | 'edit';
    column?: ManagedColumnMetadata;
  }>({ open: false, tableName: null, mode: 'create' });

  const [dataOverlayState, setDataOverlayState] = useState<{
    tableName: string;
    filter?: string;
  } | null>(null);

  const [rowDrawerState, setRowDrawerState] = useState<
    { mode: 'create' } | { mode: 'edit'; row: Record<string, unknown> } | null
  >(null);

  const overlayTable = useMemo(
    () =>
      dataOverlayState
        ? allTables.find((t) => t.name === dataOverlayState.tableName)
        : undefined,
    [allTables, dataOverlayState],
  );

  const handleOpenTableDataOverlay = useCallback((tableName: string) => {
    setRowDrawerState(null);
    setDataOverlayState({ tableName });
  }, []);

  const handleCloseTableDataOverlay = useCallback(() => {
    setRowDrawerState(null);
    setDataOverlayState(null);
  }, []);

  useEffect(() => {
    if (selectedTableName) {
      setInspectorOpen(true);
    }
  }, [selectedTableName]);

  const invalidateSchema = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.schema });
  }, [queryClient]);

  const selectedTable = useMemo(
    () =>
      selectedTableName ? allTables.find((t) => t.name === selectedTableName) : undefined,
    [allTables, selectedTableName],
  );

  const columnModalTable = useMemo(
    () =>
      columnModalState.tableName
        ? allTables.find((t) => t.name === columnModalState.tableName)
        : undefined,
    [allTables, columnModalState.tableName],
  );

  const handleOpenAddColumnModal = useCallback((targetTable: ManagedTableMetadata) => {
    setColumnModalState({
      open: true,
      tableName: targetTable.name,
      mode: 'create',
    });
  }, []);

  const handleOpenEditColumnModal = useCallback(
    (targetTable: ManagedTableMetadata, column: ManagedColumnMetadata) => {
      setColumnModalState({
        open: true,
        tableName: targetTable.name,
        mode: 'edit',
        column,
      });
    },
    [],
  );

  // Sidebar table list filtered by tab + search query
  const sidebarRows = useMemo<SidebarRow[]>(() => {
    const query = sidebarSearch.trim().toLowerCase();
    const tabFiltered =
      sidebarTab === 'all' ? allTables : allTables.filter((t) => !t.isSystem);
    const searchFiltered = query
      ? tabFiltered.filter((t) => t.name.toLowerCase().includes(query))
      : tabFiltered;

    return searchFiltered.map((t) => ({
      id: t.name,
      label: t.name,
      icon: <Icon name={t.isView ? 'eye' : t.isSystem ? 'shield' : 'table'} size={14} />,
      active: t.name === selectedTableName,
      sortable: false,
      onClick: () => {
        onSelectTable(t.name);
        setInspectorOpen(true);
        setFocusRequestCounter((c) => c + 1);
      },
    }));
  }, [allTables, sidebarTab, sidebarSearch, selectedTableName, onSelectTable]);

  // Visible tables on ERD canvas:
  // - 'all': all tables
  // - 'user': all user tables + selected table (if system) + any system_* table referenced by a visible FK or relation
  const visibleCanvasTables = useMemo<ManagedTableMetadata[]>(() => {
    if (sidebarTab === 'all') {
      return allTables;
    }

    const baseSet = new Set<string>();
    for (const t of allTables) {
      if (!t.isSystem || t.name === selectedTableName) {
        baseSet.add(t.name);
      }
    }

    // Pull in any system_* table referenced by a visible table's FK or relation
    const referencedNames = new Set<string>();
    for (const t of allTables) {
      if (!baseSet.has(t.name)) {
        continue;
      }
      for (const fk of t.foreignKeys) {
        referencedNames.add(fk.referencedTable);
      }
      for (const rel of t.relations) {
        if (rel.kind === 'polymorphic') {
          for (const allowed of rel.allowedTables) {
            referencedNames.add(allowed);
          }
        } else if (rel.kind === 'many-to-many') {
          referencedNames.add(rel.targetTable);
          referencedNames.add(rel.junctionTable);
        }
      }
    }

    return allTables.filter((t) => baseSet.has(t.name) || referencedNames.has(t.name));
  }, [allTables, sidebarTab, selectedTableName]);

  const handleInlineCreateTable = useCallback(
    async (name: string) => {
      const created = await createTable({
        name,
        primaryKey: 'uuid',
        timestamps: true,
      });
      await invalidateSchema();
      onSelectTable(created.name);
      setInspectorOpen(true);
      setFocusRequestCounter((c) => c + 1);
    },
    [invalidateSchema, onSelectTable],
  );

  const handleCanvasSelectTable = useCallback(
    (nextTable: string | undefined) => {
      onSelectTable(nextTable);
      setInspectorOpen(Boolean(nextTable));
    },
    [onSelectTable],
  );

  const handleOpenRelationshipModal = useCallback(
    (sourceTable?: string, targetTable?: string, sourceColumn?: string) => {
      setRelModalState({
        open: true,
        sourceTable,
        targetTable,
        sourceColumn,
      });
    },
    [],
  );

  const loadErrorMessage = schemaQuery.error ? schemaQuery.error.message : null;

  const sideBarNode = (
    <ModuleSidebar
      title="Schema"
      tabs={SIDEBAR_TABS}
      activeTab={sidebarTab}
      onTabChange={(id) => setSidebarTab(id === 'all' ? 'all' : 'user')}
      searchPlaceholder="Search tables..."
      searchValue={sidebarSearch}
      onSearchChange={setSidebarSearch}
      rows={sidebarRows}
      emptyMessage={
        schemaQuery.isLoading
          ? 'Loading tables…'
          : schemaQuery.isError
            ? 'Failed to load tables.'
            : sidebarSearch.trim()
              ? 'No tables match your search.'
              : sidebarTab === 'user'
                ? 'No user tables yet. Create one below.'
                : 'No tables found.'
      }
      footer={<InlineCreateTableFooter onCreateTable={handleInlineCreateTable} />}
    />
  );

  const inspectorNode = selectedTable ? (
    <SchemaInspectorPane
      table={selectedTable}
      allTables={allTables}
      warnings={warnings}
      onOpenTableData={handleOpenTableDataOverlay}
      onAddColumn={() => handleOpenAddColumnModal(selectedTable)}
      onEditColumn={(col) => handleOpenEditColumnModal(selectedTable, col)}
      onOpenRelationshipModal={(source) => handleOpenRelationshipModal(source)}
      onSchemaChanged={invalidateSchema}
      onTableDeleted={(deleted) => {
        if (selectedTableName === deleted) {
          onSelectTable(undefined);
          setInspectorOpen(false);
        }
        if (dataOverlayState?.tableName === deleted) {
          handleCloseTableDataOverlay();
        }
      }}
    />
  ) : undefined;

  const isRowDrawerActive = Boolean(overlayTable && rowDrawerState);

  const focusOverlayNode = overlayTable ? (
    <FocusPointOverlay
      open
      fullWidth
      backLabel="Back to Schema"
      ariaLabel={`${overlayTable.name} table data`}
      onClose={handleCloseTableDataOverlay}
      headerActions={
        <Button
          kind="info"
          outlined
          small
          onClick={() => {
            const target = overlayTable.name;
            handleCloseTableDataOverlay();
            onOpenTableData(target);
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Icon name="external-link" size={12} />
            <span>Open in Data</span>
          </span>
        </Button>
      }
    >
      <DataExplorerWidget
        table={overlayTable}
        allTables={allTables}
        filter={dataOverlayState?.filter}
        onChangeFilter={(nextFilter) =>
          setDataOverlayState((prev) => (prev ? { ...prev, filter: nextFilter } : null))
        }
        onNavigateTable={(targetTable, targetFilter) => {
          setRowDrawerState(null);
          setDataOverlayState({ tableName: targetTable, filter: targetFilter });
        }}
        onOpenCreateRow={() => setRowDrawerState({ mode: 'create' })}
        onOpenEditRow={(row) => setRowDrawerState({ mode: 'edit', row })}
      />
    </FocusPointOverlay>
  ) : undefined;

  return (
    <>
      <AdminAppShell
        {...shellProps}
        sideBar={sideBarNode}
        topBarBanner={
          loadErrorMessage ? (
            <AlertBanner
              variant="warning"
              action={{
                label: 'Retry',
                onClick: () => {
                  void schemaQuery.refetch();
                },
              }}
            >
              Failed to load schema: {loadErrorMessage}
            </AlertBanner>
          ) : undefined
        }
        focusOverlay={focusOverlayNode}
        inspectorTitle={
          isRowDrawerActive && rowDrawerState
            ? rowDrawerState.mode === 'create'
              ? `New ${overlayTable?.name ?? ''} row`
              : `Edit ${overlayTable?.name ?? ''} row`
            : 'Inspector'
        }
        inspectorTabs={
          isRowDrawerActive
            ? [
                {
                  id: 'row',
                  label: rowDrawerState?.mode === 'create' ? 'New row' : 'Edit row',
                  icon: 'edit-2',
                },
              ]
            : selectedTable
              ? [{ id: 'details', label: selectedTable.name, icon: 'table' }]
              : undefined
        }
        inspectorPanels={
          isRowDrawerActive && overlayTable && rowDrawerState
            ? {
                row: (
                  <DataRowFormDrawer
                    table={overlayTable}
                    mode={rowDrawerState.mode}
                    initialRow={
                      rowDrawerState.mode === 'edit' ? rowDrawerState.row : undefined
                    }
                    onClose={() => setRowDrawerState(null)}
                  />
                ),
              }
            : selectedTable && inspectorNode
              ? { details: inspectorNode }
              : undefined
        }
        inspectorOpen={isRowDrawerActive || (Boolean(selectedTable) && inspectorOpen)}
        onInspectorOpenChange={(open) => {
          if (isRowDrawerActive) {
            if (!open) {
              setRowDrawerState(null);
            }
            return;
          }
          setInspectorOpen(open);
          if (!open) {
            onSelectTable(undefined);
          }
        }}
      >
        <SchemaCanvasWidget
          visibleTables={visibleCanvasTables}
          isLoading={schemaQuery.isLoading}
          loadError={loadErrorMessage}
          onRetry={() => void schemaQuery.refetch()}
          selectedTable={selectedTableName}
          focusRequestCounter={focusRequestCounter}
          onSelectTable={handleCanvasSelectTable}
          onOpenTableData={handleOpenTableDataOverlay}
          onOpenCreateTableModal={() => setCreateTableModalOpen(true)}
          onOpenRelationshipModal={handleOpenRelationshipModal}
          onSchemaChanged={invalidateSchema}
        />
      </AdminAppShell>

      <SchemaCreateTableModal
        open={createTableModalOpen}
        onOpenChange={setCreateTableModalOpen}
        onCreated={async (created) => {
          await invalidateSchema();
          onSelectTable(created.name);
          setInspectorOpen(true);
          setFocusRequestCounter((c) => c + 1);
        }}
      />

      <SchemaRelationshipModal
        open={relModalState.open}
        onOpenChange={(open) => setRelModalState((prev) => ({ ...prev, open }))}
        tables={allTables}
        defaultSourceTable={relModalState.sourceTable}
        defaultTargetTable={relModalState.targetTable}
        defaultSourceColumn={relModalState.sourceColumn}
        onCreated={invalidateSchema}
      />

      {columnModalTable ? (
        <DataColumnModal
          open={columnModalState.open}
          onOpenChange={(open) => setColumnModalState((prev) => ({ ...prev, open }))}
          table={columnModalTable}
          allTables={allTables}
          mode={columnModalState.mode}
          column={columnModalState.column}
        />
      ) : null}
    </>
  );
}
