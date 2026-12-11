/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export type NotificationType = 'info' | 'success' | 'warning' | 'error';

export interface UserNotificationItem {
  id: string;
  title: string;
  message: string;
  type: NotificationType;
  category?: string;
  timestamp: string;
  read: boolean;
}

export interface NotifyOptions {
  title: string;
  message: string;
  type?: NotificationType;
  category?: string;
  durationMs?: number;
  showDesktop?: boolean;
}

interface NotificationContextValue {
  notifications: UserNotificationItem[];
  activeToasts: UserNotificationItem[];
  unreadCount: number;
  desktopPermission: NotificationPermission | 'unsupported';
  desktopEnabled: boolean;
  notify: (options: NotifyOptions) => string;
  dismissToast: (id: string) => void;
  markAsRead: (id: string) => void;
  markAllRead: () => void;
  clearAll: () => void;
  enableDesktopNotifications: () => Promise<boolean>;
  toggleDesktopNotifications: () => Promise<void>;
  sendTestNotification: () => void;
}

const NotificationContext = createContext<NotificationContextValue>({
  notifications: [],
  activeToasts: [],
  unreadCount: 0,
  desktopPermission: 'unsupported',
  desktopEnabled: false,
  notify: () => '',
  dismissToast: () => {},
  markAsRead: () => {},
  markAllRead: () => {},
  clearAll: () => {},
  enableDesktopNotifications: async () => false,
  toggleDesktopNotifications: async () => {},
  sendTestNotification: () => {},
});

function getInitialDesktopPermission(): NotificationPermission | 'unsupported' {
  try {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      return 'unsupported';
    }
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const [activeToasts, setActiveToasts] = useState<UserNotificationItem[]>([]);
  const [desktopPermission, setDesktopPermission] = useState<NotificationPermission | 'unsupported'>(
    () => getInitialDesktopPermission()
  );
  const [desktopEnabled, setDesktopEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('powerstage_desktop_notifications_v1');
      if (saved === 'true' && getInitialDesktopPermission() === 'granted') {
        return true;
      }
    } catch {}
    return false;
  });

  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    return () => {
      toastTimersRef.current.forEach((timer) => clearTimeout(timer));
      toastTimersRef.current.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimersRef.current.get(id);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      toastTimersRef.current.delete(id);
    }
    setActiveToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (options: NotifyOptions): string => {
      const id = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const type: NotificationType = options.type || 'info';
      const item: UserNotificationItem = {
        id,
        title: options.title.trim() || 'Notification',
        message: options.message.trim(),
        type,
        category: options.category,
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        read: false,
      };

      setNotifications((prev) => [item, ...prev.slice(0, 39)]);
      setActiveToasts((prev) => [item, ...prev.slice(0, 3)]);

      const duration = options.durationMs ?? (type === 'error' ? 7000 : 4500);
      if (duration > 0) {
        const timer = setTimeout(() => {
          toastTimersRef.current.delete(id);
          setActiveToasts((prev) => prev.filter((t) => t.id !== id));
        }, duration);
        toastTimersRef.current.set(id, timer);
      }

      if ((options.showDesktop ?? desktopEnabled) && desktopPermission === 'granted') {
        try {
          if (typeof Notification !== 'undefined') {
            new Notification(item.title, {
              body: item.message,
              icon: '/icon.svg',
            });
          }
        } catch {
          // Ignore browser/iframe restrictions on Web Notification constructor
        }
      }

      return id;
    },
    [desktopEnabled, desktopPermission]
  );

  const markAsRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const clearAll = useCallback(() => {
    toastTimersRef.current.forEach((timer) => clearTimeout(timer));
    toastTimersRef.current.clear();
    setNotifications([]);
    setActiveToasts([]);
  }, []);

  const enableDesktopNotifications = useCallback(async (): Promise<boolean> => {
    try {
      if (typeof window === 'undefined' || typeof Notification === 'undefined') {
        setDesktopPermission('unsupported');
        notify({
          title: 'Desktop Alerts Unavailable',
          message: 'This browser view does not support system desktop notifications. In-app toast notifications remain active.',
          type: 'warning',
          category: 'Notifications',
        });
        return false;
      }

      const perm = await Notification.requestPermission();
      setDesktopPermission(perm);
      if (perm === 'granted') {
        setDesktopEnabled(true);
        try {
          localStorage.setItem('powerstage_desktop_notifications_v1', 'true');
        } catch {}
        notify({
          title: 'Desktop Alerts Enabled',
          message: 'Browser notifications are active alongside in-app toast alerts.',
          type: 'success',
          category: 'Notifications',
          showDesktop: true,
        });
        return true;
      }

      setDesktopEnabled(false);
      notify({
        title: 'Notification Permission Denied',
        message: 'Allow notifications in browser site settings if you want OS alerts. In-app alerts still work.',
        type: 'warning',
        category: 'Notifications',
      });
      return false;
    } catch {
      return false;
    }
  }, [notify]);

  const toggleDesktopNotifications = useCallback(async () => {
    if (desktopEnabled) {
      setDesktopEnabled(false);
      try {
        localStorage.setItem('powerstage_desktop_notifications_v1', 'false');
      } catch {}
      notify({
        title: 'Desktop Alerts Paused',
        message: 'In-app toast and notification bell alerts remain active.',
        type: 'info',
        category: 'Notifications',
        showDesktop: false,
      });
      return;
    }
    await enableDesktopNotifications();
  }, [desktopEnabled, enableDesktopNotifications, notify]);

  const sendTestNotification = useCallback(() => {
    notify({
      title: 'App Running Normally',
      message: `Notification check confirmed at ${new Date().toLocaleTimeString()} — UI, routing, and hardware hooks are responsive.`,
      type: 'success',
      category: 'Health Check',
      showDesktop: desktopEnabled,
    });
  }, [desktopEnabled, notify]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        activeToasts,
        unreadCount,
        desktopPermission,
        desktopEnabled,
        notify,
        dismissToast,
        markAsRead,
        markAllRead,
        clearAll,
        enableDesktopNotifications,
        toggleDesktopNotifications,
        sendTestNotification,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
};

export function useNotifications(): NotificationContextValue {
  return useContext(NotificationContext);
}
