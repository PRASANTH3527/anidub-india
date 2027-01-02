import React from 'react';
import {
  Command,
  ExternalLink,
  LogOut,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Terminal,
  Zap,
} from 'lucide-react';
import type { AdminActiveTab } from './types';

export interface AdminSidebarGroup {
  groupLabel: string;
  items: Array<{
    id: AdminActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }>;
}

interface AdminDesktopSidebarProps {
  isSidebarCollapsed: boolean;
  onToggleCollapse: () => void;
  d1Connected: boolean;
  sidebarGroups: AdminSidebarGroup[];
  effectiveTab: AdminActiveTab;
  onSelectNavTab: (tab: AdminActiveTab) => void;
  onOpenDiagnostics: () => void;
  onNavigateHome?: () => void;
  onLogout?: () => void;
}

export const AdminDesktopSidebar: React.FC<AdminDesktopSidebarProps> = ({
  isSidebarCollapsed,
  onToggleCollapse,
  d1Connected,
  sidebarGroups,
  effectiveTab,
  onSelectNavTab,
  onOpenDiagnostics,
  onNavigateHome,
  onLogout,
}) => (
  <aside
    data-testid="admin-desktop-sidebar"
    className={`hidden lg:flex flex-col shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-all duration-200 ${
      isSidebarCollapsed ? 'w-[72px]' : 'w-[240px]'
    }`}
  >
    <div className="h-[52px] px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
      {!isSidebarCollapsed && (
        <div className="flex items-center gap-2 min-w-0">
          <img src="/logo.png" alt="AniDub India" className="w-6 h-6 rounded-md object-contain shrink-0" />
          <span className="text-sm font-extrabold text-[var(--text-primary)] truncate">AniDub Admin</span>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${d1Connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
            title={d1Connected ? 'Cloudflare D1 Connected' : 'D1 Local Runtime'}
          />
        </div>
      )}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-label={isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center mx-auto"
      >
        {isSidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
      </button>
    </div>

    <nav className="flex-1 overflow-y-auto p-3 space-y-5">
      {sidebarGroups.map((group) => (
        <div key={group.groupLabel} className="space-y-1">
          {!isSidebarCollapsed && (
            <div className="px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
              {group.groupLabel}
            </div>
          )}
          {group.items.map((item) => {
            const Icon = item.icon;
            const isActive = effectiveTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`admin-nav-${item.id}`}
                onClick={() => onSelectNavTab(item.id)}
                title={item.label}
                className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2.5 transition-all ${
                  isActive
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  {!isSidebarCollapsed && <span className="truncate">{item.label}</span>}
                </div>
                {!isSidebarCollapsed && item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                      isActive
                        ? 'bg-black/20 text-[var(--accent-on-primary,#fff)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </nav>

    <div className="p-3 border-t border-[var(--border-subtle)] space-y-1.5">
      <button
        type="button"
        data-testid="admin-diagnostics-trigger"
        onClick={onOpenDiagnostics}
        title="Open Diagnostics Drawer"
        className="w-full min-h-[44px] px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-2.5 cursor-pointer"
      >
        <Terminal className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
        {!isSidebarCollapsed && <span>Diagnostics</span>}
      </button>
      {onNavigateHome && (
        <button
          type="button"
          onClick={onNavigateHome}
          title="Exit to Site"
          className="w-full min-h-[44px] px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] flex items-center gap-2.5 cursor-pointer"
        >
          <ExternalLink className="w-4 h-4 shrink-0" />
          {!isSidebarCollapsed && <span>Exit to Site</span>}
        </button>
      )}
      {onLogout && (
        <button
          type="button"
          onClick={onLogout}
          title="Lock Admin"
          className="w-full min-h-[44px] px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-2.5 cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!isSidebarCollapsed && <span>Lock Admin</span>}
        </button>
      )}
    </div>
  </aside>
);

interface AdminTopBarProps {
  d1Connected: boolean;
  isCatalogLoading: boolean;
  themeDisplayName: string;
  onGoOverview: () => void;
  onOpenCommandPalette: () => void;
  onToggleDiagnostics: () => void;
  onRefreshLiveD1: () => void;
  onOpenAppearance: () => void;
  onOpenAddAnime: () => void;
  onNavigateHome?: () => void;
}

export const AdminTopBar: React.FC<AdminTopBarProps> = ({
  d1Connected,
  isCatalogLoading,
  themeDisplayName,
  onGoOverview,
  onOpenCommandPalette,
  onToggleDiagnostics,
  onRefreshLiveD1,
  onOpenAppearance,
  onOpenAddAnime,
  onNavigateHome,
}) => (
  <header
    data-testid="admin-top-bar"
    className="sticky top-0 z-30 min-h-[60px] px-3 sm:px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md flex items-center justify-between gap-2"
  >
    <div className="flex items-center gap-2.5 min-w-0">
      <button
        type="button"
        onClick={onGoOverview}
        className="flex items-center gap-3 min-h-[44px] pr-1 cursor-pointer group text-left"
        aria-label="Admin Command Console Home"
      >
        <div className="w-11 h-11 rounded-2xl bg-[#0e1526] border border-cyan-500/35 shadow-md shadow-cyan-500/15 flex items-center justify-center shrink-0">
          <Zap className="w-5 h-5 text-cyan-400" />
        </div>
        <div className="flex flex-col items-start leading-tight">
          <span className="text-sm sm:text-base font-black text-[var(--text-primary)] tracking-tight whitespace-nowrap">
            Admin Command
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-sm sm:text-base font-black text-[var(--text-primary)] tracking-tight whitespace-nowrap">
              Console
            </span>
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${d1Connected ? 'bg-emerald-500' : 'bg-amber-500'}`}
              title={d1Connected ? 'D1 Live Connected' : 'D1 Local Runtime'}
            />
          </div>
        </div>
      </button>
    </div>

    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        data-testid="admin-quick-search-trigger"
        onClick={onOpenCommandPalette}
        className="min-w-[44px] min-h-[44px] sm:w-auto sm:px-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        aria-label="Command Palette (Ctrl+K)"
        title="Command Palette (Ctrl+K)"
      >
        <Command className="w-4 h-4 text-slate-300 shrink-0" />
        <span className="hidden md:inline whitespace-nowrap">Search</span>
        <kbd className="hidden md:inline-block px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-mono leading-none">
          ⌘K
        </kbd>
      </button>

      <button
        type="button"
        data-testid="admin-topbar-terminal-btn"
        onClick={onToggleDiagnostics}
        className="relative min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-cyan-400 inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
        aria-label="Open Live System Terminal"
        title="Live System Terminal (>_)"
      >
        <Terminal className="w-4 h-4 shrink-0" />
        <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400/80" />
      </button>

      <button
        type="button"
        data-testid="admin-topbar-refresh-btn"
        onClick={onRefreshLiveD1}
        className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center cursor-pointer transition-colors"
        aria-label="Refresh Live D1 Records"
        title="Refresh Live D1 Records"
      >
        <RefreshCw className={`w-4 h-4 shrink-0 ${isCatalogLoading ? 'animate-spin text-purple-400' : ''}`} />
      </button>

      <button
        type="button"
        data-testid="admin-theme-toggle"
        onClick={onOpenAppearance}
        className="hidden sm:inline-flex min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] items-center justify-center cursor-pointer transition-colors"
        aria-label={`Switch Theme (${themeDisplayName})`}
        title={`Theme: ${themeDisplayName}`}
      >
        <Palette className="w-4 h-4 shrink-0" />
      </button>

      <button
        type="button"
        data-testid="admin-header-add-anime-btn"
        onClick={onOpenAddAnime}
        className="hidden sm:inline-flex min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-extrabold items-center justify-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors shadow-sm shadow-purple-600/25"
        aria-label="Add Anime"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span>Add</span>
      </button>

      {onNavigateHome && (
        <button
          type="button"
          data-testid="admin-exit-to-site-btn"
          onClick={onNavigateHome}
          className="min-w-[44px] min-h-[44px] rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-400 inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          aria-label="Exit to Site"
          title="Exit to Site"
        >
          <LogOut className="w-4 h-4 shrink-0" />
        </button>
      )}
    </div>
  </header>
);
