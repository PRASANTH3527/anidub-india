/**
 * Adaptive Visibility-Aware Polling Scheduler (Cloudflare Free-Tier Protection)
 *
 * Dynamically backs off polling frequency during quiet/idle periods while staying
 * snappy (5s) during active conversations, and completely pauses (0 requests)
 * when the browser tab is hidden or offline.
 */

export const ADAPTIVE_POLL_ACTIVE_MS = 5_000;
export const ADAPTIVE_POLL_QUIET_MS = 12_000;
export const ADAPTIVE_POLL_DEEP_IDLE_MS = 28_000;
export const ADAPTIVE_QUIET_THRESHOLD_MS = 60_000;
export const ADAPTIVE_DEEP_IDLE_THRESHOLD_MS = 180_000;
export const DM_INBOX_POLL_INTERVAL_MS = 25_000;

export interface AdaptivePollScheduleConfig {
  activeIntervalMs?: number;
  quietIntervalMs?: number;
  deepIdleIntervalMs?: number;
  quietThresholdMs?: number;
  deepIdleThresholdMs?: number;
}

/**
 * Pure interval selector:
 * - < 60s since last message/interaction -> 5s
 * - 60s..180s idle                       -> 12s
 * - >= 180s deep idle                    -> 28s
 */
export function computeAdaptivePollIntervalMs(
  idleMs: number,
  config?: AdaptivePollScheduleConfig
): number {
  const activeMs = config?.activeIntervalMs ?? ADAPTIVE_POLL_ACTIVE_MS;
  const quietMs = config?.quietIntervalMs ?? ADAPTIVE_POLL_QUIET_MS;
  const deepIdleMs = config?.deepIdleIntervalMs ?? ADAPTIVE_POLL_DEEP_IDLE_MS;
  const quietThreshold = config?.quietThresholdMs ?? ADAPTIVE_QUIET_THRESHOLD_MS;
  const deepIdleThreshold = config?.deepIdleThresholdMs ?? ADAPTIVE_DEEP_IDLE_THRESHOLD_MS;

  const safeIdle = Number.isFinite(idleMs) ? Math.max(0, idleMs) : 0;
  if (safeIdle < quietThreshold) return activeMs;
  if (safeIdle < deepIdleThreshold) return quietMs;
  return deepIdleMs;
}

export interface AdaptivePollerOptions extends AdaptivePollScheduleConfig {
  /**
   * Poll callback. Return `true` if new messages/updates were received so the
   * scheduler resets its activity timestamp back to the fast 5s cadence.
   */
  onPoll: () => Promise<boolean | void> | boolean | void;
  now?: () => number;
  isHidden?: () => boolean;
  isOnline?: () => boolean;
  setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
}

export class AdaptivePoller {
  private readonly onPoll: AdaptivePollerOptions['onPoll'];
  private readonly config: AdaptivePollScheduleConfig;
  private readonly now: () => number;
  private readonly isHidden: () => boolean;
  private readonly isOnline: () => boolean;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (id: ReturnType<typeof setTimeout>) => void;

  private active = false;
  private inFlight = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastActivityAtMs: number;
  private scheduledDelayMs: number | null = null;

  constructor(options: AdaptivePollerOptions) {
    this.onPoll = options.onPoll;
    this.config = {
      activeIntervalMs: options.activeIntervalMs,
      quietIntervalMs: options.quietIntervalMs,
      deepIdleIntervalMs: options.deepIdleIntervalMs,
      quietThresholdMs: options.quietThresholdMs,
      deepIdleThresholdMs: options.deepIdleThresholdMs,
    };
    this.now = options.now ?? (() => Date.now());
    this.isHidden =
      options.isHidden ?? (() => (typeof document !== 'undefined' ? Boolean(document.hidden) : false));
    this.isOnline =
      options.isOnline ??
      (() => (typeof navigator !== 'undefined' ? navigator.onLine !== false : true));
    this.setTimeoutFn = options.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((id) => clearTimeout(id));
    this.lastActivityAtMs = this.now();
  }

  public start(runImmediately = false): void {
    if (this.active) return;
    this.active = true;
    this.lastActivityAtMs = this.now();

    if (this.isPaused()) {
      return;
    }

    if (runImmediately) {
      void this.executePoll();
    } else {
      this.scheduleNext();
    }
  }

  public stop(): void {
    this.active = false;
    this.cancelTimer();
  }

  public isPaused(): boolean {
    return !this.active || this.isHidden() || !this.isOnline();
  }

  public getCurrentIntervalMs(): number {
    const idleMs = Math.max(0, this.now() - this.lastActivityAtMs);
    return computeAdaptivePollIntervalMs(idleMs, this.config);
  }

  public getScheduledDelayMs(): number | null {
    return this.scheduledDelayMs;
  }

  /**
   * Resets backoff back to the active 5s interval (e.g., user typed, sent a message,
   * reacted, or focused the composer).
   */
  public recordActivity(options?: { syncNow?: boolean }): void {
    this.lastActivityAtMs = this.now();
    if (!this.active || this.isPaused()) return;

    const fastMs = this.config.activeIntervalMs ?? ADAPTIVE_POLL_ACTIVE_MS;
    if (options?.syncNow) {
      this.cancelTimer();
      void this.executePoll();
      return;
    }

    if (this.timer !== null && (this.scheduledDelayMs === null || this.scheduledDelayMs > fastMs)) {
      this.cancelTimer();
      this.scheduleNext();
    } else if (this.timer === null && !this.inFlight) {
      this.scheduleNext();
    }
  }

  public handleVisibilityChange(): void {
    if (!this.active) return;
    if (this.isHidden() || !this.isOnline()) {
      this.cancelTimer();
      return;
    }
    this.lastActivityAtMs = this.now();
    this.cancelTimer();
    void this.executePoll();
  }

  public handleOnline(): void {
    if (!this.active) return;
    if (this.isHidden() || !this.isOnline()) return;
    this.lastActivityAtMs = this.now();
    this.cancelTimer();
    void this.executePoll();
  }

  public handleOffline(): void {
    this.cancelTimer();
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
    this.scheduledDelayMs = null;
  }

  private scheduleNext(): void {
    this.cancelTimer();
    if (!this.active || this.isPaused()) return;
    const delay = this.getCurrentIntervalMs();
    this.scheduledDelayMs = delay;
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      this.scheduledDelayMs = null;
      void this.executePoll();
    }, delay);
  }

  private async executePoll(): Promise<void> {
    if (!this.active || this.isPaused() || this.inFlight) return;
    this.inFlight = true;
    try {
      const hadNewActivity = await this.onPoll();
      if (hadNewActivity === true) {
        this.lastActivityAtMs = this.now();
      }
    } catch {
      // Transient polling errors should not break scheduling
    } finally {
      this.inFlight = false;
      if (this.active && !this.isPaused()) {
        this.scheduleNext();
      }
    }
  }
}

/**
 * Helper to attach browser visibility, online/offline, and optional window focus listeners
 * to an AdaptivePoller instance and return a single cleanup function.
 */
export function attachAdaptivePollerListeners(
  poller: AdaptivePoller,
  options?: { resetOnFocus?: boolean }
): () => void {
  const onVisibility = () => poller.handleVisibilityChange();
  const onOnline = () => poller.handleOnline();
  const onOffline = () => poller.handleOffline();
  const onFocus = () => poller.recordActivity();

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if (options?.resetOnFocus !== false) {
      window.addEventListener('focus', onFocus);
    }
  }

  return () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (options?.resetOnFocus !== false) {
        window.removeEventListener('focus', onFocus);
      }
    }
  };
}
