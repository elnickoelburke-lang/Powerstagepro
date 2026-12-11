/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  AlertTriangle,
  Info,
  X,
  CheckCheck,
  Trash2,
  Send,
} from 'lucide-react';
import {
  useNotifications,
  NotificationType,
} from '../contexts/NotificationContext';

function getNotificationIcon(type: NotificationType) {
  switch (type) {
    case 'success':
      return <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />;
    case 'error':
      return <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />;
    case 'warning':
      return <AlertTriangle className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />;
    default:
      return <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />;
  }
}

export const NotificationBell: React.FC = () => {
  const {
    notifications,
    unreadCount,
    desktopPermission,
    desktopEnabled,
    markAsRead,
    markAllRead,
    clearAll,
    toggleDesktopNotifications,
    sendTestNotification,
  } = useNotifications();

  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className={`relative min-h-[34px] sm:min-h-[36px] px-1.5 sm:px-2.5 py-1 sm:py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 sm:gap-1.5 cursor-pointer transition-colors ${
          isOpen
            ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-400 dark:border-blue-800 text-blue-700 dark:text-blue-300'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
        }`}
        aria-label="User Notifications"
        aria-expanded={isOpen}
        title="Notifications & App Check"
      >
        <Bell className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${unreadCount > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}`} />
        <span className="hidden sm:inline">Alerts</span>
        {unreadCount > 0 && (
          <span className="min-w-[16px] sm:min-w-[18px] h-[16px] sm:h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Notifications Center"
          className="absolute right-0 mt-2 w-[min(22rem,calc(100vw-1rem))] sm:w-96 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                User Notifications
              </span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[10px] font-semibold tabular-nums">
                  {unreadCount} new
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="px-2 py-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-[11px] font-semibold text-blue-700 dark:text-blue-400 flex items-center gap-1 cursor-pointer"
                  title="Mark all as read"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Read</span>
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={clearAll}
                  className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  title="Clear notifications"
                  aria-label="Clear notifications"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={sendTestNotification}
              className="min-h-[34px] flex-1 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Test Notification</span>
            </button>

            {desktopPermission !== 'unsupported' && (
              <button
                type="button"
                onClick={() => void toggleDesktopNotifications()}
                className={`min-h-[34px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                  desktopEnabled
                    ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {desktopEnabled ? 'Desktop On' : 'Desktop Off'}
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                <p className="font-semibold text-slate-700 dark:text-slate-200">No notifications yet</p>
                <p>Click Test Notification above or connect a device to receive live confirmations.</p>
              </div>
            ) : (
              notifications.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => markAsRead(item.id)}
                  className={`w-full text-left px-4 py-3 flex items-start gap-2.5 transition-colors cursor-pointer ${
                    item.read
                      ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                      : 'bg-blue-50/40 dark:bg-blue-950/30 hover:bg-blue-50/70 dark:hover:bg-blue-950/50'
                  }`}
                >
                  {getNotificationIcon(item.type)}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                        {item.timestamp}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed break-words">
                      {item.message}
                    </p>
                    {item.category && (
                      <div className="text-[10px] font-mono text-blue-700 dark:text-blue-400 pt-0.5">
                        {item.category}
                      </div>
                    )}
                  </div>
                  {!item.read && (
                    <span
                      className="w-2 h-2 rounded-full bg-blue-600 shrink-0 mt-1.5"
                      aria-label="Unread"
                    />
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const NotificationToastViewport: React.FC = () => {
  const { activeToasts, dismissToast } = useNotifications();

  if (activeToasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Active User Notifications"
      className="fixed top-16 right-4 sm:right-6 z-50 flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
    >
      {activeToasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`pointer-events-auto rounded-2xl border shadow-lg p-3.5 flex items-start gap-2.5 transition-all ${
            toast.type === 'error'
              ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950 text-rose-950 dark:text-rose-100'
              : toast.type === 'success'
              ? 'border-blue-200 dark:border-blue-900/60 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
          }`}
        >
          {getNotificationIcon(toast.type)}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {toast.title}
              </span>
              <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                {toast.timestamp}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-snug break-words">
              {toast.message}
            </p>
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
