/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Persistent Floating Corner Navigation Control rendered across every screen:
 * Back (history stack) + Home (toggles Home Screen / Sub-Menu Hub) + Menu Drawer toggle,
 * with mobile collapse support so scrolled buttons underneath can be revealed cleanly in one tap.
 */

import React, { useState } from 'react';
import { ArrowLeft, ChevronRight, Compass, Home, LayoutGrid, Menu, Terminal } from 'lucide-react';

export interface FloatingCornerNavProps {
  canGoBack: boolean;
  isOnHomeScreen: boolean;
  isOnMasterMenu?: boolean;
  isBridgeLocked: boolean;
  hasBottomMobileDock: boolean;
  currentContextLabel: string;
  historyCount: number;
  onBack: () => void;
  onToggleHome: () => void;
  onOpenMasterMenu?: () => void;
  onToggleNavigationDrawer?: () => void;
}

export const FloatingCornerNav: React.FC<FloatingCornerNavProps> = ({
  canGoBack,
  isOnHomeScreen,
  isOnMasterMenu = false,
  isBridgeLocked,
  hasBottomMobileDock,
  currentContextLabel,
  historyCount,
  onBack,
  onToggleHome,
  onOpenMasterMenu,
  onToggleNavigationDrawer,
}) => {
  const [isCollapsed, setIsCollapsed] = useState(false);

  const positionClass = hasBottomMobileDock ? 'bottom-20' : 'bottom-3 sm:bottom-4';

  if (isCollapsed) {
    return (
      <button
        type="button"
        onClick={() => setIsCollapsed(false)}
        aria-label="Expand Back and Home navigation bar"
        title="Expand Navigation Controls"
        className={`fixed right-2.5 sm:right-5 z-50 min-h-[38px] min-w-[38px] p-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg text-blue-600 dark:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer transition-colors ${positionClass}`}
      >
        <Compass className="w-4 h-4" />
      </button>
    );
  }

  return (
    <div
      className={`fixed right-2 sm:right-5 max-w-[calc(100vw-1rem)] z-50 flex items-center gap-0.5 sm:gap-1 p-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg text-slate-900 dark:text-slate-100 transition-transform duration-150 ${positionClass}`}
      role="navigation"
      aria-label="Floating Back and Home Controls"
    >
      <button
        type="button"
        onClick={onBack}
        disabled={!canGoBack}
        title={canGoBack ? `Go back (${historyCount} step${historyCount === 1 ? '' : 's'})` : 'At start screen'}
        className="min-h-[34px] sm:min-h-[38px] px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Back</span>
      </button>

      <div className="w-px h-4 sm:h-5 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

      <button
        type="button"
        onClick={onToggleHome}
        title={
          isBridgeLocked
            ? 'Browse 5-Group Home Screen offline'
            : isOnHomeScreen
              ? `Return to ${currentContextLabel}`
              : 'Go to 5-Group Home Screen'
        }
        className={`min-h-[34px] sm:min-h-[38px] px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
          isOnHomeScreen && !isBridgeLocked
            ? 'bg-blue-600 text-white hover:bg-blue-700'
            : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100'
        }`}
      >
        {isBridgeLocked ? (
          <Home className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
        ) : isOnHomeScreen ? (
          <Terminal className="w-3.5 h-3.5" />
        ) : (
          <Home className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
        )}
        <span>{isOnHomeScreen && !isBridgeLocked ? 'Console' : 'Home'}</span>
      </button>

      {!isBridgeLocked && onOpenMasterMenu && (
        <>
          <div className="w-px h-4 sm:h-5 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
          <button
            type="button"
            onClick={onOpenMasterMenu}
            title="Open Central Command UI (All 135 App Functions & Foreman)"
            className={`min-h-[34px] sm:min-h-[38px] px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              isOnMasterMenu
                ? 'bg-blue-600 text-white hover:bg-blue-700'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100'
            }`}
          >
            <LayoutGrid className={`w-3.5 h-3.5 ${isOnMasterMenu ? 'text-white' : 'text-blue-600 dark:text-blue-400'}`} />
            <span className="hidden min-[380px]:inline">Central UI</span>
            <span className="min-[380px]:hidden">Menu</span>
          </button>
        </>
      )}

      {onToggleNavigationDrawer && (
        <>
          <div className="w-px h-4 sm:h-5 bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
          <button
            type="button"
            onClick={onToggleNavigationDrawer}
            aria-label="Toggle workspace navigation menu"
            title="Toggle Navigation Menu"
            className="min-h-[34px] min-w-[34px] sm:min-h-[38px] sm:min-w-[38px] px-2 py-1 sm:py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <Menu className="w-4 h-4" />
          </button>
        </>
      )}

      <div className="w-px h-4 sm:h-5 bg-slate-200 dark:bg-slate-700 sm:hidden" aria-hidden="true" />
      <button
        type="button"
        onClick={() => setIsCollapsed(true)}
        aria-label="Minimize floating navigation bar"
        title="Minimize floating bar"
        className="sm:hidden min-h-[34px] min-w-[30px] px-1.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 inline-flex items-center justify-center cursor-pointer transition-colors"
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
