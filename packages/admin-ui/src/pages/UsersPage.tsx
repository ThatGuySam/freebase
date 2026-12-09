import { FocusPointOverlay } from '@ds/components/containers/FocusPoint';
import { AlertBanner } from '@ds/components/primitives/AlertBanner';
import { Icon } from '@ds/components/primitives/Icon';
import { IconButton } from '@ds/components/primitives/IconButton';
import { ModuleSidebar, type SidebarRow } from '@ds/components/widgets/ModuleSidebar';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { listUsers } from '../api/access';
import { queryKeys } from '../api/query-keys';
import type { SystemUserRecord } from '../api/types';
import { CreateUserModal } from '../components/inputs/CreateUserModal';
import { AdminAppShell } from '../components/shells/AdminAppShell';
import { UsersBrowserWidget } from '../components/widgets/UsersBrowserWidget';
import { UsersWorkspaceWidget } from '../components/widgets/UsersWorkspaceWidget';
import { useAdminShellProps } from '../hooks/useAdminShellProps';
import { useNotificationsStore } from '../state/notifications-store';

export interface UsersPageProps {
  userId?: string;
  onSelectUser: (userId: string | undefined) => void;
}

type UserCategory = 'all' | 'human' | 'ai' | 'admin' | 'suspended';

const CATEGORY_LABELS: Record<UserCategory, string> = {
  all: 'All users',
  human: 'Humans',
  ai: 'AI Agents',
  admin: 'Admins',
  suspended: 'Suspended',
};

function matchesCategory(
  user: SystemUserRecord,
  category: UserCategory,
): boolean {
  switch (category) {
    case 'all':
      return true;
    case 'human':
      return user.kind === 'human';
    case 'ai':
      return user.kind === 'ai';
    case 'admin':
      return user.is_admin;
    case 'suspended':
      return user.status === 'suspended';
  }
}

export function UsersPage({ userId, onSelectUser }: UsersPageProps) {
  const shellProps = useAdminShellProps('users');
  const [activeCategory, setActiveCategory] = useState<UserCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const usersQuery = useQuery({
    queryKey: queryKeys.users(),
    queryFn: () => listUsers(),
  });

  const allUsers = useMemo(() => usersQuery.data?.data ?? [], [usersQuery.data]);

  const userStats = useMemo(() => {
    let human = 0;
    let ai = 0;
    let admin = 0;
    let suspended = 0;
    for (const user of allUsers) {
      if (user.kind === 'ai') {
        ai += 1;
      } else {
        human += 1;
      }
      if (user.is_admin) {
        admin += 1;
      }
      if (user.status === 'suspended') {
        suspended += 1;
      }
    }
    return {
      all: allUsers.length,
      human,
      ai,
      admin,
      suspended,
    };
  }, [allUsers]);

  const filteredUsers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return allUsers.filter((user) => {
      if (!matchesCategory(user, activeCategory)) {
        return false;
      }
      if (query.length === 0) {
        return true;
      }
      const emailMatch = (user.email ?? '').toLowerCase().includes(query);
      const idMatch = user.id.toLowerCase().includes(query);
      const kindMatch = user.kind.toLowerCase().includes(query);
      return emailMatch || idMatch || kindMatch;
    });
  }, [allUsers, activeCategory, searchQuery]);

  const selectedUser = useMemo(() => {
    if (!userId) {
      return null;
    }
    return allUsers.find((u) => u.id === userId) ?? null;
  }, [allUsers, userId]);

  const categoryRows = useMemo<SidebarRow[]>(
    () => [
      {
        id: 'all',
        label: 'All users',
        icon: <Icon name="users" size={14} />,
        badge: userStats.all,
        active: activeCategory === 'all',
        onClick: () => setActiveCategory('all'),
      },
      {
        id: 'human',
        label: 'Humans',
        icon: <Icon name="user" size={14} />,
        badge: userStats.human,
        active: activeCategory === 'human',
        onClick: () => setActiveCategory('human'),
      },
      {
        id: 'ai',
        label: 'AI Agents',
        icon: <Icon name="sparkles" size={14} />,
        badge: userStats.ai,
        active: activeCategory === 'ai',
        onClick: () => setActiveCategory('ai'),
      },
      {
        id: 'admin',
        label: 'Admins',
        icon: <Icon name="shield" size={14} />,
        badge: userStats.admin,
        active: activeCategory === 'admin',
        onClick: () => setActiveCategory('admin'),
      },
      {
        id: 'suspended',
        label: 'Suspended',
        icon: <Icon name="user-x" size={14} />,
        badge: userStats.suspended,
        active: activeCategory === 'suspended',
        onClick: () => setActiveCategory('suspended'),
      },
    ],
    [userStats, activeCategory],
  );

  const handleUserDeletedFromOverlay = (deletedUserId: string) => {
    const deleted = allUsers.find((u) => u.id === deletedUserId);
    onSelectUser(undefined);
    useNotificationsStore.getState().pushNotification({
      id: 'user-delete',
      variant: 'info',
      message: `Deleted ${deleted?.email ?? deletedUserId.slice(0, 8)}.`,
    });
  };

  const handleUserDeletedFromBrowser = (deletedUserId: string) => {
    if (userId === deletedUserId) {
      onSelectUser(undefined);
    }
  };

  const usersErrorMessage = usersQuery.error ? usersQuery.error.message : null;
  const hasActiveFilters =
    activeCategory !== 'all' || searchQuery.trim().length > 0;

  const focusOverlayNode = selectedUser ? (
    <FocusPointOverlay
      open
      fullWidth
      backLabel="Back to Users"
      ariaLabel={`Edit ${selectedUser.email ?? selectedUser.id.slice(0, 8)}`}
      onClose={() => onSelectUser(undefined)}
    >
      <UsersWorkspaceWidget
        user={selectedUser}
        isLoading={usersQuery.isLoading}
        loadError={usersErrorMessage}
        onRetryLoad={() => void usersQuery.refetch()}
        onCreateUserClick={() => setCreateModalOpen(true)}
        onUserDeleted={handleUserDeletedFromOverlay}
      />
    </FocusPointOverlay>
  ) : undefined;

  return (
    <AdminAppShell
      {...shellProps}
      topBarBanner={
        usersErrorMessage ? (
          <AlertBanner
            variant="warning"
            action={{
              label: 'Retry',
              onClick: () => {
                void usersQuery.refetch();
              },
            }}
          >
            Failed to load users: {usersErrorMessage}
          </AlertBanner>
        ) : undefined
      }
      sideBar={
        <ModuleSidebar
          title="Users"
          headerAction={
            <IconButton
              icon="user-plus"
              size="sm"
              variant="ghost"
              label="New user or AI agent"
              onClick={() => setCreateModalOpen(true)}
            />
          }
          rows={categoryRows}
        />
      }
      focusOverlay={focusOverlayNode}
    >
      <UsersBrowserWidget
        users={filteredUsers}
        totalUsersCount={allUsers.length}
        categoryLabel={CATEGORY_LABELS[activeCategory]}
        activeUserId={selectedUser?.id}
        isLoading={usersQuery.isPending}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        hasActiveFilters={hasActiveFilters}
        onClearFilters={() => {
          setActiveCategory('all');
          setSearchQuery('');
        }}
        onSelectUser={(nextUserId) => onSelectUser(nextUserId)}
        onCreateUserClick={() => setCreateModalOpen(true)}
        onDeletedUser={handleUserDeletedFromBrowser}
      />

      <CreateUserModal
        open={createModalOpen}
        onOpenChange={setCreateModalOpen}
        onCreated={(created) => {
          onSelectUser(created.id);
        }}
      />
    </AdminAppShell>
  );
}
