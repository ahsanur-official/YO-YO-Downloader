import { Clock, DownloadCloud, ListChecks, Moon, Sun } from 'lucide-react';
import React from 'react';
import type { ThemeMode } from '../lib/storage';
import { PWAInstallButton } from './PWAInstallButton';

export type ActiveSection = 'downloader' | 'queue' | 'history';

interface HeaderProps {
  activeSection: ActiveSection;
  onSelectSection: (section: ActiveSection) => void;
  activeQueueCount: number;
  historyCount: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

const LOGO_SRC = '/src/assets/images/yoyo_downloader_logo_1796119217594.jpg';

export const Header: React.FC<HeaderProps> = ({
  activeSection,
  onSelectSection,
  activeQueueCount,
  historyCount,
  theme,
  onToggleTheme,
}) => {
  const navItems: Array<{
    id: ActiveSection;
    label: string;
    mobileLabel: string;
    count?: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'downloader', label: 'Downloader', mobileLabel: 'Download', icon: DownloadCloud },
    {
      id: 'queue',
      label: activeQueueCount > 0 ? `Queue (${activeQueueCount})` : 'Queue',
      mobileLabel: 'Queue',
      count: activeQueueCount,
      icon: ListChecks,
    },
    {
      id: 'history',
      label: historyCount > 0 ? `History (${historyCount})` : 'History',
      mobileLabel: 'History',
      count: historyCount,
      icon: Clock,
    },
  ];

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-white/[0.07] bg-[#F6F8FC]/90 dark:bg-[#0B1020]/85 backdrop-blur-xl pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 sm:h-16 max-w-6xl items-center justify-between gap-3 sm:gap-8 px-3.5 sm:px-6">
          {/* Zone 1: YO YO Downloader Brand Logo & Wordmark */}
          <button
            type="button"
            onClick={() => onSelectSection('downloader')}
            className="inline-flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-lg cursor-pointer"
            aria-label="YO YO Downloader home"
          >
            <img
              src={LOGO_SRC}
              alt="YO YO Downloader logo"
              referrerPolicy="no-referrer"
              className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl object-cover ring-1 ring-violet-500/30 shadow-[0_6px_18px_-6px_rgba(124,58,237,0.65)] shrink-0"
            />
            <span className="truncate max-w-[155px] sm:max-w-none">YO YO Downloader</span>
          </button>

          {/* Zone 2: Desktop Single-Line Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8 text-sm font-medium"
          >
            {navItems.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectSection(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded ${
                    isActive
                      ? 'text-slate-950 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="tabular-nums">{item.label}</span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-gradient-to-r from-[#7C3AED] to-[#06B6D4]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Install App & Theme Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.05] px-2.5 sm:px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.1] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-4 w-4 text-violet-600" aria-hidden="true" />
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Native-Style Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-slate-200/85 dark:border-white/[0.08] bg-[#F6F8FC]/95 dark:bg-[#0B1020]/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex min-h-[56px] flex-col items-center justify-center gap-1 px-2 py-2 text-[11px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'text-violet-600 dark:text-cyan-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-6 h-[2px] rounded-full bg-gradient-to-r from-[#7C3AED] to-[#06B6D4]"
                  />
                )}
                <span className="relative">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  {item.count !== undefined && item.count > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-gradient-to-r from-[#7C3AED] to-[#06B6D4] px-1 font-mono text-[10px] font-bold tabular-nums text-white">
                      {item.count > 99 ? '99+' : item.count}
                    </span>
                  )}
                </span>
                <span className="whitespace-nowrap">{item.mobileLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
