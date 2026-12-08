import React, { useState } from 'react';
import {
  MessageSquare,
  Send,
  CheckCircle2,
  Heart,
  Bug,
  Sparkles,
  Database,
  Eye,
  HelpCircle,
  ShieldCheck,
  ArrowUp,
  ChevronRight,
} from 'lucide-react';
import { cloudflareApi } from '../services/cloudflareApi';
import { useTranslation } from 'react-i18next';
import { FOOTER_POPULAR_DUB_HUBS } from '../utils/dubHubs';
import { recordSoftFilterAffinity } from '../utils/tasteEngine';

export interface FeedbackSectionProps {
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
  onOpenLegal?: (page: 'privacy' | 'terms' | 'dmca') => void;
  mode?: 'full' | 'footer';
  showDirectory?: boolean;
  onSubmitDub?: () => void;
  onNavigateLanguage?: (language: string) => void;
  onNavigateDubHub?: (path: string) => void;
  onOpenFeedbackPage?: () => void;
  onOpenPrivacy?: () => void;
  onOpenCopyright?: () => void;
}

export function shouldShowFullFooterDirectory(options: {
  showDirectory?: boolean;
  activeTab?: string;
  isDetailRouteActive?: boolean;
  pathname?: string;
}): boolean {
  if (options.isDetailRouteActive) return false;
  if (typeof options.showDirectory === 'boolean') return options.showDirectory;
  if (typeof options.activeTab === 'string') {
    const tab = options.activeTab.trim().toLowerCase();
    return tab === 'explore' || tab === 'catalog';
  }
  const rawPath =
    typeof options.pathname === 'string'
      ? options.pathname
      : typeof window !== 'undefined'
        ? window.location.pathname
        : '/';
  const normalizedPath = (rawPath.split('?')[0].replace(/\/+$/, '') || '/').toLowerCase();
  return (
    normalizedPath === '/' ||
    normalizedPath === '/explore' ||
    normalizedPath === '/catalog' ||
    normalizedPath === '/home'
  );
}

const FEEDBACK_CATEGORIES = [
  { id: 'bug', label: 'Report a bug', icon: Bug },
  { id: 'feature', label: 'Suggest a feature', icon: Sparkles },
  { id: 'data', label: 'Incorrect anime data', icon: Database },
  { id: 'accessibility', label: 'Accessibility issue', icon: Eye },
  { id: 'other', label: 'Other feedback', icon: HelpCircle },
] as const;

const REGIONAL_FOOTER_LANGUAGES = [
  { name: 'Tamil', slug: 'tamil', native: 'தமிழ்' },
  { name: 'Hindi', slug: 'hindi', native: 'हिन्दी' },
  { name: 'Telugu', slug: 'telugu', native: 'తెలుగు' },
  { name: 'Malayalam', slug: 'malayalam', native: 'മലയാളം' },
  { name: 'Bengali', slug: 'bengali', native: 'বাংলা' },
  { name: 'Kannada', slug: 'kannada', native: 'ಕನ್ನಡ' },
] as const;

export const FeedbackSection: React.FC<FeedbackSectionProps> = ({
  onShowToast,
  onOpenLegal,
  onNavigateLanguage,
  onNavigateDubHub,
  onOpenFeedbackPage,
  onOpenPrivacy,
  onOpenCopyright,
  mode = 'footer',
  showDirectory,
}) => {
  const { t } = useTranslation(['common', 'forms']);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [category, setCategory] = useState<string>('Report a bug');
  const [message, setMessage] = useState('');
  const [isSubmitted, setIsSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;

    const debugContext =
      typeof window !== 'undefined'
        ? `\n\n[Category: ${category} | Page: ${window.location.pathname}]`
        : `\n\n[Category: ${category}]`;

    try {
      await cloudflareApi.submitFeedback({
        name: name || 'Anonymous',
        email,
        feedback: `${message.trim()}${debugContext}`,
        message: `${message.trim()}${debugContext}`,
      });
    } catch (error) {
      console.error('Failed to submit feedback to Cloudflare:', error);
    }

    const feedbacks = JSON.parse(localStorage.getItem('user_feedbacks') || '[]');
    feedbacks.push({
      id: Date.now().toString(),
      name: name || 'Anonymous',
      email,
      category,
      message,
      date: new Date().toISOString(),
    });
    localStorage.setItem('user_feedbacks', JSON.stringify(feedbacks));

    setIsSubmitted(true);
    setName('');
    setEmail('');
    setMessage('');

    if (onShowToast) {
      onShowToast('Thank you for your feedback!', 'success');
    }

    setTimeout(() => {
      setIsSubmitted(false);
    }, 5000);
  };

  if (mode === 'footer') {
    const showFullDirectory = shouldShowFullFooterDirectory({ showDirectory });
    const handleScrollToTop = () => {
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };

    return (
      <footer
        data-testid="anidub-site-footer"
        data-footer-variant={showFullDirectory ? 'full' : 'compact'}
        className={`relative border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] pb-[calc(7.75rem+env(safe-area-inset-bottom,0px))] overflow-hidden ${
          showFullDirectory ? 'mt-16 md:pb-12' : 'mt-10 md:pb-8'
        }`}
      >
        <div
          className={`relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 ${
            showFullDirectory ? 'pt-8 sm:pt-10 space-y-7' : 'pt-5 sm:pt-6'
          }`}
        >
          {/* Top Multi-Section Directory Grid — Shown ONLY on Explore / Home page */}
          {showFullDirectory && (
            <div
              data-testid="footer-directory-section"
              className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 pb-7 border-b border-[var(--border-subtle)]/70"
            >
              {/* 1. Brand Column */}
              <div
                data-testid="footer-brand-column"
                className="lg:col-span-4 flex flex-col justify-between gap-4"
              >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="anidub-logo-wrap shrink-0">
                      <img
                        src="/logo.png?v=2"
                        alt="AniDub India"
                        loading="lazy"
                        className="h-8 w-auto object-contain"
                      />
                    </span>
                    <span className="text-[16px] font-extrabold tracking-tight text-[var(--text-primary)]">
                      AniDub India
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleScrollToTop}
                    aria-label="Back to top"
                    data-testid="footer-back-to-top"
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/45 text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <span>Top</span>
                    <ArrowUp className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  </button>
                </div>

                <p className="text-[13px] leading-relaxed text-[var(--text-secondary)] max-w-md">
                  {t(
                    'common:footer.mission',
                    "India's verified regional anime dub directory — metadata & official OTT links only."
                  )}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <span
                    data-testid="footer-trust-pill"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-bold text-emerald-700 dark:text-[#34D399]"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>100%</span>
                    <span>Legal OTT Directory</span>
                  </span>
                </div>
              </div>
            </div>

            {/* 2. Regional Dubbed Anime Languages (Uniform 2-Col / 3-Col Grid) */}
            <nav
              aria-label={t('common:footer.regionalHeading', 'Regional Dubbed Anime Languages')}
              className="lg:col-span-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  {t('common:footer.regionalHeading', 'Regional Dubbed Anime Languages')}
                </span>
                <a
                  href="/free-dubbed-anime"
                  data-testid="footer-dub-hub-free"
                  onClick={(e) => {
                    if (onNavigateDubHub) {
                      e.preventDefault();
                      onNavigateDubHub('/free-dubbed-anime');
                    }
                  }}
                  className="min-h-[30px] px-2.5 py-1 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/35 text-[11px] font-bold text-emerald-700 dark:text-[#34D399] inline-flex items-center gap-1 transition-colors"
                >
                  <span>Free Official Dubs</span>
                  <ChevronRight className="w-3 h-3" />
                </a>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2">
                {REGIONAL_FOOTER_LANGUAGES.map((lang) => (
                  <a
                    key={lang.slug}
                    href={`/dubs/${lang.slug}`}
                    data-testid={`footer-dub-hub-${lang.slug}`}
                    data-legacy-seo-path={`/dubbed-anime/${lang.slug}`}
                    onClick={(e) => {
                      recordSoftFilterAffinity({ language: lang.slug });
                      if (onNavigateDubHub) {
                        e.preventDefault();
                        onNavigateDubHub(`/dubs/${lang.slug}`);
                      } else if (onNavigateLanguage) {
                        e.preventDefault();
                        onNavigateLanguage(lang.name);
                      }
                    }}
                    className="min-h-[40px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/45 text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-between gap-2 transition-colors"
                  >
                    <span className="truncate">
                      {t('common:footer.dubbedAnimeSuffix', {
                        language: t(`common:languages.${lang.slug}`, lang.name),
                        defaultValue: `${lang.name} Dubbed Anime`,
                      })}
                    </span>
                    <span className="text-[10px] font-bold text-[var(--accent-primary)]/80 shrink-0">
                      {lang.native}
                    </span>
                  </a>
                ))}
              </div>
            </nav>

            {/* 3. Popular Dub Hubs (Structured Uniform Grid) */}
            <nav
              aria-label={t('common:footer.popularDubHubsHeading', 'Popular Dub Hubs')}
              data-testid="footer-popular-dub-hubs"
              className="lg:col-span-4 space-y-3"
            >
              <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                {t('common:footer.popularDubHubsHeading', 'Popular Dub Hubs')}
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-2">
                {FOOTER_POPULAR_DUB_HUBS.map((hub) => {
                  const isFree = hub.path === '/free-dubbed-anime';
                  return (
                    <a
                      key={hub.path}
                      href={hub.path}
                      data-testid={`footer-popular-hub-${hub.path.replace(/\//g, '-').replace(/^-/, '')}`}
                      onClick={(e) => {
                        const segments = hub.path.split('/').filter(Boolean);
                        if (segments[0] === 'dubs' && segments[1]) {
                          recordSoftFilterAffinity({ language: segments[1] });
                        } else if (segments[0] === 'ott' && segments[1]) {
                          recordSoftFilterAffinity({
                            platform: segments[1].replace(/-/g, ' '),
                            language: segments[2] || undefined,
                          });
                        }
                        if (onNavigateDubHub) {
                          e.preventDefault();
                          onNavigateDubHub(hub.path);
                        }
                      }}
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-[12px] font-semibold flex items-center gap-2 border transition-colors cursor-pointer ${
                        isFree
                          ? 'bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-700 dark:text-[#34D399] border-emerald-500/35 font-bold'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/45'
                      }`}
                    >
                      <span
                        className={`w-7 h-5 rounded-md text-[9px] font-extrabold leading-none inline-flex items-center justify-center shrink-0 ${
                          isFree
                            ? 'bg-emerald-500/20 text-emerald-800 dark:text-[#34D399]'
                            : 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                        }`}
                      >
                        {hub.badge}
                      </span>
                      <span className="truncate">{hub.label}</span>
                    </a>
                  );
                })}
              </div>
            </nav>
          </div>
          )}

          {/* Bottom Legal & Meta Bar (with pr-14/pr-16 right clearance so floating ↑ button never overlaps text) */}
          <div
            data-testid="footer-legal-bar"
            className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 md:gap-4 pr-14 sm:pr-16 text-[12px] text-[var(--text-secondary)]"
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <button
                type="button"
                data-testid="footer-link-privacy"
                onClick={() => (onOpenLegal ? onOpenLegal('privacy') : onOpenPrivacy?.())}
                className="min-h-[38px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {t('common:footer.privacy', 'Privacy Policy')}
              </button>
              <button
                type="button"
                data-testid="footer-link-terms"
                onClick={() => (onOpenLegal ? onOpenLegal('terms') : onOpenCopyright?.())}
                className="min-h-[38px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {t('common:footer.terms', 'Terms of Service')}
              </button>
              <button
                type="button"
                data-testid="footer-link-dmca"
                onClick={() => (onOpenLegal ? onOpenLegal('dmca') : onOpenCopyright?.())}
                className="min-h-[38px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {t('common:footer.dmca', 'DMCA & Rights-Holder')}
              </button>
              <button
                type="button"
                data-testid="footer-link-feedback"
                onClick={() => {
                  if (onOpenFeedbackPage) {
                    onOpenFeedbackPage();
                  } else if (typeof window !== 'undefined') {
                    window.location.href = '/feedback';
                  }
                }}
                className="min-h-[38px] font-semibold text-[var(--accent-primary)] hover:text-[var(--accent-hover)] transition-colors cursor-pointer"
              >
                {t('common:footer.feedback', 'Feedback / Report')}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 text-[11px] sm:text-[12px] text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]/90">
                © 2026 AniDub India. All rights reserved.
              </span>
              {showFullDirectory && (
                <>
                  <span className="hidden sm:inline text-[var(--border-subtle)]">•</span>
                  <span className="inline-flex items-center gap-1.5">
                    <Heart className="w-3.5 h-3.5 text-[var(--accent-primary)] fill-current shrink-0" />
                    <span>
                      {t(
                        'common:footer.madeForFans',
                        'Rights-holder metadata directory built for Indian anime fans'
                      )}
                    </span>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <section className="max-w-3xl mx-auto px-4 sm:px-6 pt-5 pb-24 text-[var(--text-primary)]">
      <div className="rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 sm:p-7">
        <div className="mb-6">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 text-[var(--accent-hover)] text-[11px] font-bold uppercase tracking-wider mb-2">
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Help &amp; Feedback</span>
          </div>
          <h1 className="text-[24px] sm:text-[30px] font-bold text-[var(--text-primary)] leading-[1.2] tracking-[-0.02em]">
            {t('forms:feedback.title', 'Send Feedback')}
          </h1>
          <p className="text-[14px] text-[var(--text-secondary)] mt-1">
            {t('forms:feedback.subtitle', 'Share ideas, report UI bugs, or request new languages')}
          </p>
        </div>

        {isSubmitted ? (
          <div className="rounded-[14px] bg-emerald-500/10 border border-emerald-500/30 p-6 flex flex-col items-center justify-center text-center">
            <div className="w-12 h-12 bg-emerald-500/20 rounded-full flex items-center justify-center mb-3 text-[#34D399]">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 className="text-[18px] font-bold text-[var(--text-primary)] mb-1">Feedback Received!</h2>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Thank you for helping us keep regional dub discovery accurate and fast.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Selectable 44px+ Feedback Category Cards */}
            <div>
              <label className="block text-[12px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-2">
                Feedback Category
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {FEEDBACK_CATEGORIES.map((cat) => {
                  const Icon = cat.icon;
                  const isSelected = category === cat.label;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.label)}
                      className={`min-h-[44px] px-3.5 py-2.5 rounded-[12px] border text-left flex items-center gap-2.5 text-[13px] font-semibold transition-all duration-180 ${
                        isSelected
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{cat.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
                  Name (Optional)
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] px-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="your@email.com"
                  className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] px-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
                Details <span className="text-[var(--accent-primary)]">*</span>
              </label>
              <textarea
                required
                rows={4}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={t('forms:feedback.messagePlaceholder', `Describe your "${category}" feedback...`)}
                className="w-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] p-3.5 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] resize-none"
              />
              <p className="text-[11px] text-[var(--text-secondary)] mt-1.5">
                Current page route and browser viewport context are automatically attached to help diagnose issues faster.
              </p>
            </div>

            <button
              type="submit"
              className="w-full sm:w-auto min-h-[44px] px-6 bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold rounded-[12px] transition-colors flex items-center justify-center gap-2 text-[14px]"
            >
              <Send className="w-4 h-4" />
              <span>{t('forms:feedback.submitCta', 'Submit Feedback')}</span>
            </button>
          </form>
        )}
      </div>
    </section>
  );
};
