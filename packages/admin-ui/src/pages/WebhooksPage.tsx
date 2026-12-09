import { Button } from '@ds/components/primitives/Button';
import { Icon } from '@ds/components/primitives/Icon';
import { IconButton } from '@ds/components/primitives/IconButton';
import { ModuleSidebar, type SidebarRow } from '@ds/components/widgets/ModuleSidebar';
import {
  RecordFormWidget,
  type RecordFieldDef,
} from '@ds/components/widgets/RecordFormWidget';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { listUsers } from '../api/access';
import { queryKeys } from '../api/query-keys';
import { fetchSchema } from '../api/schema';
import { listTriggers, retryJob } from '../api/triggers';
import type { SystemJobRecord, TriggerKind } from '../api/types';
import { CreateTriggerModal } from '../components/inputs/CreateTriggerModal';
import { AdminAppShell } from '../components/shells/AdminAppShell';
import {
  WebhooksWorkspaceWidget,
  formatTriggerDateTime,
  getJobStatusTone,
  getTriggerKindIcon,
} from '../components/widgets/WebhooksWorkspaceWidget';
import { useAdminShellProps } from '../hooks/useAdminShellProps';
import { useNotificationsStore } from '../state/notifications-store';

export interface WebhooksPageProps {
  triggerId?: string;
  onSelectTrigger: (triggerId: string | undefined) => void;
}

type TriggerKindTab = 'all' | TriggerKind;

const TRIGGER_TABS: { id: TriggerKindTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'data', label: 'Data' },
  { id: 'auth', label: 'Auth' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'endpoint', label: 'Endpoint' },
];

const INSPECTOR_TABS = [{ id: 'details', label: 'Delivery', icon: 'activity' }];

function formatJsonBlock(value: Record<string, unknown> | null): string {
  if (!value) {
    return '—';
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '—';
  }
}

export function WebhooksPage({ triggerId, onSelectTrigger }: WebhooksPageProps) {
  const shellProps = useAdminShellProps('webhooks');
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<TriggerKindTab>('all');
  const [search, setSearch] = useState('');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [selectedJob, setSelectedJob] = useState<SystemJobRecord | null>(null);
  const [retryingJob, setRetryingJob] = useState(false);

  const triggersQuery = useQuery({
    queryKey: queryKeys.triggers,
    queryFn: listTriggers,
  });

  const schemaQuery = useQuery({
    queryKey: queryKeys.schema,
    queryFn: fetchSchema,
  });

  const usersQuery = useQuery({
    queryKey: queryKeys.users(),
    queryFn: () => listUsers(),
  });

  const allTriggers = useMemo(() => triggersQuery.data ?? [], [triggersQuery.data]);
  const allTables = useMemo(() => schemaQuery.data?.tables ?? [], [schemaQuery.data]);
  const allUsers = useMemo(() => usersQuery.data?.data ?? [], [usersQuery.data]);

  const firstTriggerId = allTriggers.at(0)?.id;

  useEffect(() => {
    if (triggerId === undefined && firstTriggerId !== undefined) {
      onSelectTrigger(firstTriggerId);
    }
  }, [triggerId, firstTriggerId, onSelectTrigger]);

  const selectedTrigger = useMemo(() => {
    if (triggerId !== undefined) {
      return allTriggers.find((t) => t.id === triggerId) ?? null;
    }
    return allTriggers.at(0) ?? null;
  }, [allTriggers, triggerId]);

  useEffect(() => {
    setSelectedJob(null);
  }, [selectedTrigger?.id]);

  const filteredTriggers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return allTriggers.filter((t) => {
      if (activeTab !== 'all' && t.kind !== activeTab) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
      const inName = t.name.toLowerCase().includes(query);
      const inSlug = (t.slug ?? '').toLowerCase().includes(query);
      const inTable = (t.table_name ?? '').toLowerCase().includes(query);
      const inUrl = t.target_url.toLowerCase().includes(query);
      return inName || inSlug || inTable || inUrl;
    });
  }, [allTriggers, activeTab, search]);

  const sidebarRows = useMemo<SidebarRow[]>(
    () =>
      filteredTriggers.map((t) => ({
        id: t.id,
        icon: <Icon name={getTriggerKindIcon(t.kind)} size={14} />,
        label: t.name,
        active: t.id === selectedTrigger?.id,
        onClick: () => onSelectTrigger(t.id),
      })),
    [filteredTriggers, selectedTrigger?.id, onSelectTrigger],
  );

  const handleTriggerDeleted = (deletedTriggerId: string) => {
    const nextTrigger = allTriggers.find((t) => t.id !== deletedTriggerId);
    setSelectedJob(null);
    onSelectTrigger(nextTrigger?.id);
  };

  const handleInspectorRetry = async () => {
    if (!selectedJob || retryingJob) {
      return;
    }
    setRetryingJob(true);
    try {
      const updated = await retryJob(selectedJob.id);
      setSelectedJob(updated);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.jobs(selectedTrigger?.id),
      });
      useNotificationsStore.getState().pushNotification({
        id: 'job-retry',
        variant: 'info',
        message: `Queued retry for job ${selectedJob.id.slice(0, 8)}.`,
      });
    } catch (err) {
      useNotificationsStore.getState().pushNotification({
        id: 'job-retry-error',
        variant: 'warning',
        message:
          err instanceof Error ? `Retry failed: ${err.message}` : 'Retry failed.',
      });
    } finally {
      setRetryingJob(false);
    }
  };

  const jobInspectorFields = useMemo<RecordFieldDef[]>(() => {
    if (!selectedJob) {
      return [];
    }
    return [
      {
        name: 'job_id',
        label: 'Job ID',
        type: 'text',
        value: selectedJob.id,
        mono: true,
        copyable: true,
        width: 'full',
      },
      {
        name: 'status',
        label: 'Status',
        type: 'badge',
        value: selectedJob.status,
        badgeTone: getJobStatusTone(selectedJob.status),
        width: 'half',
      },
      {
        name: 'event_type',
        label: 'Event Type',
        type: 'text',
        value: selectedJob.event_type,
        mono: true,
        width: 'half',
      },
      {
        name: 'http_status',
        label: 'HTTP Status',
        type: 'text',
        value:
          selectedJob.last_status_code !== null
            ? String(selectedJob.last_status_code)
            : '—',
        mono: true,
        width: 'half',
      },
      {
        name: 'attempts',
        label: 'Attempts',
        type: 'text',
        value: `${selectedJob.attempts} / ${selectedJob.max_attempts}`,
        mono: true,
        width: 'half',
      },
      {
        name: 'created_at',
        label: 'Created',
        type: 'text',
        value: formatTriggerDateTime(selectedJob.created_at),
        width: 'full',
      },
      {
        name: 'last_error',
        label: 'Last Error',
        type: 'textarea',
        value: selectedJob.last_error ?? '—',
        rows: 3,
        width: 'full',
      },
      {
        name: 'payload',
        label: 'Payload JSON',
        type: 'json',
        value: formatJsonBlock(selectedJob.payload),
        rows: 7,
        width: 'full',
      },
      {
        name: 'response_body',
        label: 'Response JSON',
        type: 'json',
        value: formatJsonBlock(selectedJob.response_body),
        rows: 6,
        width: 'full',
      },
    ];
  }, [selectedJob]);

  const triggersErrorMessage = triggersQuery.error
    ? triggersQuery.error.message
    : null;

  return (
    <AdminAppShell
      {...shellProps}
      sideBar={
        <ModuleSidebar
          title="Webhooks"
          headerAction={
            <IconButton
              icon="plus"
              size="sm"
              variant="ghost"
              label="New trigger"
              onClick={() => setCreateModalOpen(true)}
            />
          }
          tabs={TRIGGER_TABS}
          activeTab={activeTab}
          onTabChange={(id) => {
            if (
              id === 'all' ||
              id === 'data' ||
              id === 'auth' ||
              id === 'schedule' ||
              id === 'endpoint'
            ) {
              setActiveTab(id);
            }
          }}
          searchPlaceholder="Search triggers…"
          searchValue={search}
          onSearchChange={setSearch}
          rows={sidebarRows}
          emptyMessage={
            triggersQuery.isLoading
              ? 'Loading triggers…'
              : triggersQuery.isError
                ? 'Failed to load triggers'
                : 'No matching triggers'
          }
        />
      }
      inspectorTitle={
        selectedJob ? `Delivery ${selectedJob.id.slice(0, 8)}` : 'Delivery'
      }
      inspectorOpen={Boolean(selectedJob)}
      onInspectorOpenChange={(open) => {
        if (!open) {
          setSelectedJob(null);
        }
      }}
      inspectorTabs={INSPECTOR_TABS}
      inspectorPanels={
        selectedJob
          ? {
              details: (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--space-md)',
                  }}
                >
                  {selectedJob.status === 'failed' ? (
                    <div>
                      <Button
                        type="button"
                        kind="primary"
                        small
                        disabled={retryingJob}
                        onClick={() => void handleInspectorRetry()}
                      >
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 'var(--space-xs)',
                          }}
                        >
                          <Icon
                            name={retryingJob ? 'loader' : 'rotate-cw'}
                            size={14}
                          />
                          <span>{retryingJob ? 'Retrying…' : 'Retry Job'}</span>
                        </span>
                      </Button>
                    </div>
                  ) : null}
                  <RecordFormWidget fields={jobInspectorFields} readOnly />
                </div>
              ),
            }
          : undefined
      }
    >
      <WebhooksWorkspaceWidget
        trigger={selectedTrigger}
        tables={allTables}
        users={allUsers}
        isLoading={triggersQuery.isLoading}
        loadError={triggersErrorMessage}
        onRetryLoad={() => void triggersQuery.refetch()}
        onCreateTriggerClick={() => setCreateModalOpen(true)}
        onTriggerDeleted={handleTriggerDeleted}
        selectedJobId={selectedJob?.id}
        onSelectJob={(job) => setSelectedJob(job)}
        onJobUpdated={(updated) => {
          setSelectedJob((prev) => (prev?.id === updated.id ? updated : prev));
        }}
        onJobDeleted={(deletedId) => {
          setSelectedJob((prev) => (prev?.id === deletedId ? null : prev));
        }}
      />

      <CreateTriggerModal
        open={createModalOpen}
        onOpenChange={setCreateModalOpen}
        tables={allTables}
        users={allUsers}
        onCreated={(created) => {
          onSelectTrigger(created.id);
        }}
      />
    </AdminAppShell>
  );
}
