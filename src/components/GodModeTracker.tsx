import React, { useEffect, useRef, useState } from 'react';
import { useUser } from '../lib/clerk';
import {
  getOrCreateSessionId,
  sendAnalyticsPayload,
  calculateScrollDepth,
  trackAnalyticsEvent,
  flushAnalyticsEventQueue,
  isAdminAnalyticsPath,
  setAnalyticsAdminSessionActive,
} from '../utils/analytics';

export interface GodModeTrackerProps {
  currentPath?: string;
  activeAnimeSlug?: string | null;
  activeTab?: string;
  isAdminSession?: boolean;
}

export const GodModeTracker: React.FC<GodModeTrackerProps> = ({
  currentPath,
  activeAnimeSlug,
  activeTab,
  isAdminSession = false,
}) => {
  const { user } = useUser();
  const clerkUserId = user?.id || null;
  const [trackerReady, setTrackerReady] = useState(false);

  // Sync admin session exclusion flag globally so all telemetry calls skip admin sessions
  useEffect(() => {
    setAnalyticsAdminSessionActive(Boolean(isAdminSession || activeTab === 'admin'));
  }, [isAdminSession, activeTab]);

  // Resolve current active effective route path
  const effectivePath = React.useMemo(() => {
    if (activeTab === 'admin') return '/admin';
    if (activeAnimeSlug) return `/anime/${activeAnimeSlug}`;
    if (currentPath) return currentPath;
    if (activeTab && activeTab !== 'home' && activeTab !== 'catalog') return `/${activeTab}`;
    if (typeof window !== 'undefined') return window.location.pathname || '/';
    return '/';
  }, [currentPath, activeAnimeSlug, activeTab]);

  const activePathRef = useRef<string>(effectivePath);
  const lastTrackedPathRef = useRef<string | null>(null);
  const maxScrollRef = useRef<number>(0);
  const clerkUserIdRef = useRef<string | null>(clerkUserId);

  useEffect(() => {
    clerkUserIdRef.current = clerkUserId;
  }, [clerkUserId]);

  // Flush only queued UI interaction events (never send duplicate pageview_update D1 row inserts)
  const flushQueuedEventsOnly = (isBeacon: boolean = false) => {
    if (isAdminSession || isAdminAnalyticsPath(activePathRef.current)) return;
    flushAnalyticsEventQueue(isBeacon);
  };

  // 1. Fire analytics pageview beacon STRICTLY ONCE per page navigation (deferred until idle)
  useEffect(() => {
    if (!trackerReady) return;

    if (activePathRef.current !== effectivePath && !isAdminAnalyticsPath(activePathRef.current)) {
      flushQueuedEventsOnly(false);
    }

    activePathRef.current = effectivePath;
    maxScrollRef.current = calculateScrollDepth();

    // Never register pageviews on /admin* or when admin session is active
    if (isAdminSession || isAdminAnalyticsPath(effectivePath)) {
      return;
    }

    // Deduplicate against re-renders on the exact same route
    if (lastTrackedPathRef.current === effectivePath) {
      return;
    }
    lastTrackedPathRef.current = effectivePath;

    const sessionId = getOrCreateSessionId();
    sendAnalyticsPayload({
      sessionId,
      clerkUserId: clerkUserIdRef.current,
      type: 'pageview',
      path: effectivePath,
      timeSpentSeconds: 0,
      maxScrollDepth: maxScrollRef.current,
    });
  }, [effectivePath, trackerReady, isAdminSession]);

  // 2. Scroll depth passive listener
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let ticking = false;
    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const depth = calculateScrollDepth();
          if (depth > maxScrollRef.current) {
            maxScrollRef.current = depth;
          }
          ticking = false;
        });
        ticking = true;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  // 3. Tab Visibility & Page Unload Listeners (flushes queued click events only — zero extra pageview writes)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushQueuedEventsOnly(true);
      }
    };

    const handleBeforeUnload = () => {
      flushQueuedEventsOnly(true);
    };

    const handlePageHide = () => {
      flushQueuedEventsOnly(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [isAdminSession]);

  // 4. Automatic Outbound Link & Click Tracker (batched into event queue)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleGlobalClick = (e: MouseEvent) => {
      if (isAdminSession || isAdminAnalyticsPath(window.location.pathname)) return;

      const target = (e.target as HTMLElement)?.closest('a, button');
      if (!target) return;

      const href = target.getAttribute('href') || target.getAttribute('data-href');
      const actionTitle =
        target.getAttribute('title') ||
        target.getAttribute('data-track') ||
        target.textContent?.trim().slice(0, 30);

      const animeContainer = target.closest('[data-anime-title], [data-anime-id]');
      const animeId =
        target.getAttribute('data-anime-id') ||
        animeContainer?.getAttribute('data-anime-id') ||
        null;
      const animeTitle =
        target.getAttribute('data-anime-title') ||
        animeContainer?.getAttribute('data-anime-title') ||
        null;

      // Detect outbound streaming platform clicks
      if (href && (href.startsWith('http://') || href.startsWith('https://'))) {
        try {
          const url = new URL(href);
          const currentHost = window.location.host;

          if (url.host !== currentHost) {
            let eventType = 'outbound_click';
            const lowerHost = url.host.toLowerCase();
            if (lowerHost.includes('crunchyroll')) eventType = 'clicked_crunchyroll';
            else if (lowerHost.includes('netflix')) eventType = 'clicked_netflix';
            else if (
              lowerHost.includes('jiocinema') ||
              lowerHost.includes('hotstar') ||
              lowerHost.includes('jiohotstar')
            ) {
              eventType = 'clicked_jiocinema';
            } else if (
              lowerHost.includes('primevideo') ||
              lowerHost.includes('amazon.in') ||
              lowerHost.includes('amazon.com')
            ) {
              eventType = 'clicked_prime_video';
            } else if (lowerHost.includes('sonyliv')) {
              eventType = 'clicked_sonyliv';
            } else if (lowerHost.includes('youtube') || lowerHost.includes('youtu.be')) {
              eventType = 'clicked_youtube';
            } else if (lowerHost.includes('bilibili')) {
              eventType = 'clicked_bilibili';
            }

            trackAnalyticsEvent(eventType, href, clerkUserIdRef.current, {
              animeId,
              animeTitle,
            });
          }
        } catch {}
      } else if (target.getAttribute('data-track-event')) {
        const customEvent = target.getAttribute('data-track-event');
        if (customEvent) {
          trackAnalyticsEvent(customEvent, actionTitle || '', clerkUserIdRef.current, {
            animeId,
            animeTitle,
          });
        }
      }
    };

    document.addEventListener('click', handleGlobalClick, { capture: true });
    return () => {
      document.removeEventListener('click', handleGlobalClick, { capture: true });
    };
  }, [isAdminSession]);

  // 5. Defer tracker activation until browser is idle after load (non-blocking)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;

    const activate = () => setTrackerReady(true);
    const scheduleIdle = () => {
      if ('requestIdleCallback' in window) {
        idleId = (window as any).requestIdleCallback(activate, { timeout: 3500 });
      } else {
        timerId = setTimeout(activate, 1200);
      }
    };

    if (document.readyState === 'complete') {
      scheduleIdle();
    } else {
      window.addEventListener('load', scheduleIdle, { once: true });
    }

    return () => {
      window.removeEventListener('load', scheduleIdle);
      if (timerId !== null) clearTimeout(timerId);
      if (idleId !== null && 'cancelIdleCallback' in window) {
        (window as any).cancelIdleCallback(idleId);
      }
    };
  }, []);

  return null;
};
