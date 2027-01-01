import React from 'react';

export const SkeletonCard: React.FC = () => {
  return (
    <div
      data-testid="eclipse-skeleton-card"
      className="relative h-full rounded-[12px] overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col transition-opacity duration-180 motion-reduce:transition-none"
    >
      {/* STRICT 2:3 POSTER AREA MATCHING ANIMECARD DIMENSIONS */}
      <div className="aspect-[2/3] w-full bg-[var(--bg-elevated)] animate-shimmer motion-reduce:animate-none relative overflow-hidden shrink-0">
        <div className="absolute top-2 left-2">
          <div className="w-11 h-5 rounded-[8px] bg-[var(--border-subtle)] animate-shimmer motion-reduce:animate-none" />
        </div>
        <div className="absolute top-1.5 right-1.5">
          <div className="w-9 h-9 rounded-[10px] bg-[var(--border-subtle)] animate-shimmer motion-reduce:animate-none" />
        </div>
      </div>

      {/* METADATA FOOTER MATCHING 12PX PADDING & 40PX TITLE MIN-HEIGHT */}
      <div className="p-3 flex flex-col flex-1 justify-between gap-2 bg-[var(--bg-surface)]">
        <div className="space-y-1.5">
          <div className="min-h-[40px] space-y-1.5">
            <div className="h-4 bg-[var(--bg-elevated)] rounded-md w-[88%] animate-shimmer motion-reduce:animate-none" />
            <div className="h-4 bg-[var(--bg-elevated)] rounded-md w-[60%] animate-shimmer motion-reduce:animate-none" />
          </div>
          <div className="h-5 bg-[var(--bg-elevated)] rounded-md w-[72%] animate-shimmer motion-reduce:animate-none" />
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between min-h-[36px]">
          <div className="w-20 h-3.5 rounded bg-[var(--bg-elevated)] animate-shimmer motion-reduce:animate-none" />
          <div className="w-8 h-8 rounded-[10px] bg-[var(--bg-elevated)] animate-shimmer motion-reduce:animate-none" />
        </div>
      </div>
    </div>
  );
};

export interface SkeletonGridProps {
  count?: number;
}

export const SkeletonGrid: React.FC<SkeletonGridProps> = ({ count = 8 }) => {
  return (
    <div
      data-testid="eclipse-skeleton-grid"
      className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 lg:gap-5"
    >
      {Array.from({ length: count }).map((_, index) => (
        <SkeletonCard key={`skeleton_card_${index}`} />
      ))}
    </div>
  );
};

export const DetailModalSkeleton: React.FC = () => (
  <div
    data-testid="eclipse-detail-skeleton"
    className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 animate-backdrop-fade"
  >
    <div className="w-full max-w-4xl rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden p-4 sm:p-6 space-y-5 animate-sheet-up">
      <div className="flex flex-col sm:flex-row gap-4 sm:gap-6">
        <div className="w-28 sm:w-40 aspect-[2/3] rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] animate-shimmer shrink-0" />
        <div className="flex-1 space-y-3">
          <div className="h-6 w-2/3 rounded-lg bg-[var(--bg-elevated)] animate-shimmer" />
          <div className="h-4 w-1/3 rounded-lg bg-[var(--bg-elevated)] animate-shimmer" />
          <div className="h-20 w-full rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] animate-shimmer" />
        </div>
      </div>
      <div className="flex gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div className="h-9 w-24 rounded-[12px] bg-[var(--bg-elevated)] animate-shimmer" />
        <div className="h-9 w-28 rounded-[12px] bg-[var(--bg-elevated)] animate-shimmer" />
        <div className="h-9 w-28 rounded-[12px] bg-[var(--bg-elevated)] animate-shimmer" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="h-28 rounded-[12px] bg-[var(--bg-elevated)] animate-shimmer" />
        <div className="h-28 rounded-[12px] bg-[var(--bg-elevated)] animate-shimmer" />
      </div>
    </div>
  </div>
);

export const SchedulePageSkeleton: React.FC = () => (
  <div
    data-testid="eclipse-schedule-skeleton"
    className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-4"
  >
    <div className="h-16 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 animate-shimmer" />
    <div className="flex gap-2 overflow-hidden">
      {Array.from({ length: 7 }).map((_, idx) => (
        <div key={idx} className="h-11 w-24 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-shimmer shrink-0" />
      ))}
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {Array.from({ length: 6 }).map((_, idx) => (
        <div key={idx} className="h-32 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 animate-shimmer" />
      ))}
    </div>
  </div>
);

export const LibraryPageSkeleton: React.FC = () => (
  <div
    data-testid="eclipse-library-skeleton"
    className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-4"
  >
    <div className="h-16 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 animate-shimmer" />
    <div className="flex gap-2 overflow-hidden">
      {Array.from({ length: 6 }).map((_, idx) => (
        <div key={idx} className="h-11 w-28 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-shimmer shrink-0" />
      ))}
    </div>
    <SkeletonGrid count={6} />
  </div>
);

export const ProfilePageSkeleton: React.FC = () => (
  <div
    data-testid="eclipse-profile-skeleton"
    className="w-full max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-4"
  >
    <div className="h-32 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 animate-shimmer" />
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {Array.from({ length: 4 }).map((_, idx) => (
        <div key={idx} className="h-24 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 animate-shimmer" />
      ))}
    </div>
    <div className="h-64 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 animate-shimmer" />
  </div>
);

export const ChatPageSkeleton: React.FC = () => (
  <div
    data-testid="eclipse-chat-skeleton"
    className="w-full max-w-5xl mx-auto px-3 sm:px-6 py-4 space-y-3"
  >
    <div className="h-14 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-shimmer" />
    <div className="h-[55vh] rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-3">
      {Array.from({ length: 5 }).map((_, idx) => (
        <div key={idx} className="h-14 rounded-[12px] bg-[var(--bg-elevated)] animate-shimmer" />
      ))}
    </div>
  </div>
);

export const LegalPageSkeleton: React.FC = () => (
  <div
    data-testid="legal-page-skeleton"
    className="w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6"
  >
    <div className="space-y-3">
      <div className="h-4 w-36 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-shimmer" />
      <div className="h-9 w-2/3 max-w-md rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-shimmer" />
      <div className="h-4 w-full max-w-xl rounded-[8px] bg-[var(--bg-elevated)] animate-shimmer" />
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6">
      <div className="hidden lg:block rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-2.5 h-fit">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="h-4 rounded-[6px] bg-[var(--bg-elevated)] animate-shimmer" />
        ))}
      </div>
      <div className="rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 sm:p-8 space-y-5">
        {Array.from({ length: 4 }).map((_, sectionIdx) => (
          <div key={sectionIdx} className="space-y-2.5">
            <div className="h-5 w-48 rounded-[8px] bg-[var(--bg-elevated)] animate-shimmer" />
            <div className="h-3.5 w-full rounded-[6px] bg-[var(--bg-elevated)]/80 animate-shimmer" />
            <div className="h-3.5 w-11/12 rounded-[6px] bg-[var(--bg-elevated)]/80 animate-shimmer" />
            <div className="h-3.5 w-4/5 rounded-[6px] bg-[var(--bg-elevated)]/80 animate-shimmer" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

export const PageViewSkeleton: React.FC<{ tab?: string }> = ({ tab }) => {
  switch (tab) {
    case 'schedule':
      return <SchedulePageSkeleton />;
    case 'watchlist':
    case 'library':
      return <LibraryPageSkeleton />;
    case 'profile':
      return <ProfilePageSkeleton />;
    case 'chat':
      return <ChatPageSkeleton />;
    case 'privacy':
    case 'terms':
    case 'copyright':
    case 'dmca':
    case 'legal':
      return <LegalPageSkeleton />;
    default:
      return (
        <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 space-y-4">
          <div className="h-14 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-shimmer" />
          <SkeletonGrid count={6} />
        </div>
      );
  }
};

export const AdminSkeleton: React.FC = () => {
  return (
    <div className="space-y-6 font-sans">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="h-20 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-4 animate-shimmer" />
        <div className="h-20 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-4 animate-shimmer" />
        <div className="h-20 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-4 animate-shimmer" />
        <div className="h-20 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-4 animate-shimmer" />
      </div>

      <div className="space-y-3">
        <div className="h-40 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-4 flex gap-4 animate-shimmer" />
        <div className="h-40 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-4 flex gap-4 animate-shimmer" />
        <div className="h-40 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-4 flex gap-4 animate-shimmer" />
      </div>
    </div>
  );
};

