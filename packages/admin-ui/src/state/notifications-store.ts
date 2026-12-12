import type { AlertBannerVariant } from '@ds/components/primitives/AlertBanner';
import { create } from 'zustand';

export interface ShellNotification {
  id: string;
  variant: AlertBannerVariant;
  message: string;
  action?: { label: string; onClick: () => void };
}

export interface NotificationsState {
  notifications: ShellNotification[];
  pushNotification: (notification: ShellNotification) => void;
  dismissNotification: (id: string) => void;
  clearNotifications: () => void;
}

export const useNotificationsStore = create<NotificationsState>()((set) => ({
  notifications: [],
  pushNotification: (notification) =>
    set((state) => {
      const filtered = state.notifications.filter((n) => n.id !== notification.id);
      return { notifications: [...filtered, notification] };
    }),
  dismissNotification: (id) =>
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    })),
  clearNotifications: () => set({ notifications: [] }),
}));
