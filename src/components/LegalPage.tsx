import React, { useEffect, useState } from 'react';
import {
  Shield,
  FileText,
  Scale,
  ArrowLeft,
  Calendar,
  Mail,
  Clock,
  CheckCircle2,
  Sparkles,
  MessageSquare,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

export const LEGAL_EFFECTIVE_DATE = 'December 2026';

export type CanonicalLegalTab = 'privacy' | 'terms' | 'dmca';

export interface LegalPageProps {
  type?: 'privacy' | 'terms' | 'dmca' | 'copyright';
  page?: 'privacy' | 'copyright' | 'terms' | 'dmca' | string;
  onBack?: () => void;
  onNavigateHome?: () => void;
  onSwitchLegalPage?: (nextPage: 'privacy' | 'terms' | 'dmca' | 'copyright') => void;
  onOpenFeedback?: () => void;
}

export interface LegalSectionItem {
  id: string;
  number: string;
  title: string;
  tocLabel: string;
  paragraphs: React.ReactNode[];
  bullets?: React.ReactNode[];
}

export function normalizeLegalTab(raw?: string | null): CanonicalLegalTab {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'copyright' || val === 'dmca' || val === 'takedown') {
    return 'dmca';
  }
  if (val === 'terms' || val === 'terms-of-service') {
    return 'terms';
  }
  return 'privacy';
}

export const LegalPage: React.FC<LegalPageProps> = ({
  type: typeProp,
  page,
  onBack: onBackProp,
  onNavigateHome,
  onSwitchLegalPage,
  onOpenFeedback,
}) => {
  const { t } = useTranslation(['forms', 'common']);
  const onBack = onBackProp || onNavigateHome || (() => {});
  const propTab = normalizeLegalTab(typeProp || page || 'privacy');
  const [activeType, setActiveType] = useState<CanonicalLegalTab>(propTab);

  useEffect(() => {
    setActiveType(propTab);
  }, [propTab]);

  const handleSelectTab = (nextTab: CanonicalLegalTab) => {
    setActiveType(nextTab);
    if (onSwitchLegalPage) {
      onSwitchLegalPage(nextTab);
    }
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleTocClick = (e: React.MouseEvent<HTMLAnchorElement>, sectionId: string) => {
    e.preventDefault();
    if (typeof document === 'undefined') return;
    const target = document.getElementById(sectionId.replace(/^#/, ''));
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const privacySections: LegalSectionItem[] = [
    {
      id: 'section-1',
      number: '01',
      title: 'Information We Collect',
      tocLabel: '01. Information We Collect',
      paragraphs: [
        <>
          AniDub India collects only the minimum information required to power regional anime dub discovery, personal watch progress, and community features across India.
        </>,
      ],
      bullets: [
        <>
          <strong className="text-[var(--text-primary)]">Guest Browser Storage:</strong> When you browse AniDub India without signing in, your watchlist bookmarks, per-season episode progress, theme mode, and preferred Indian dub language filters are stored locally in your device&apos;s browser storage (<span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[13px] text-[var(--text-primary)]">localStorage</span>) and never leave your browser unless you sign in.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Clerk Account Authentication:</strong> When you sign in or create an account via Clerk Authentication, we receive your verified email address, display name, profile avatar, and unique account identifier to authenticate your session securely.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Cloudflare D1 Synced Records:</strong> For signed-in members, we store your cloud-synced watchlist, episode progress, Website User Anime Ratings (1–10), regional dub ratings and reviews, and community chat messages in our Cloudflare D1 database.
        </>,
      ],
    },
    {
      id: 'section-2',
      number: '02',
      title: 'Private Personal Anime Tracker',
      tocLabel: '02. Private Personal Tracker',
      paragraphs: [
        <>
          AniDub India includes a dedicated <strong className="text-[var(--text-primary)]">Personal Anime Tracker</strong> (<span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[13px] text-[var(--text-primary)]">/personal-tracker</span>) designed for tracking Japanese Sub, English Dub, or other non-Indian-dubbed titles outside our main catalog.
        </>,
        <>
          All entries added to your Personal Anime Tracker—including custom titles, watch status, episode counts, personal ratings, and private notes—are stored in an isolated database table (<span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[13px] text-[var(--text-primary)]">user_personal_anime</span>) strictly scoped to your authenticated user ID (or local browser storage for guests). Your Personal Tracker list is <strong className="text-[var(--text-primary)]">100% private to you</strong> and is never displayed on Explore, Search, Schedule, Community Hub, or public user profiles.
        </>,
      ],
    },
    {
      id: 'section-3',
      number: '03',
      title: 'How We Use Your Data',
      tocLabel: '03. How We Use Your Data',
      paragraphs: [
        <>
          We process your information solely to operate, personalize, and safeguard the AniDub India platform:
        </>,
      ],
      bullets: [
        <>
          <strong className="text-[var(--text-primary)]">Cross-Device Synchronization:</strong> Syncing your watchlist, episode checkpoints, and private Personal Tracker across mobile and desktop devices.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Regional Language Personalization:</strong> Remembering your preferred Indian dub languages (Tamil, Hindi, Telugu, Malayalam, Kannada, and Bengali) and subscribed OTT platforms.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Community &amp; Ratings Attribution:</strong> Displaying the 1–10 anime ratings, regional dub quality reviews, watch party rooms, and community chat messages you explicitly choose to publish.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Zero Data Selling Commitment:</strong> We <strong className="text-[var(--text-primary)]">never sell, rent, or trade</strong> your personal data or email address to third-party data brokers or advertisers.
        </>,
      ],
    },
    {
      id: 'section-4',
      number: '04',
      title: 'Data Storage, Security & Retention',
      tocLabel: '04. Storage & Security',
      paragraphs: [
        <>
          AniDub India runs on Cloudflare Pages and Cloudflare D1 edge infrastructure protected by TLS/HTTPS encryption in transit and strict parameterized SQL queries at rest. Account credentials and session tokens are managed by Clerk using industry-standard cryptographic signatures.
        </>,
        <>
          We retain your account records for as long as your account remains active so your watchlist and ratings persist across sessions. You may modify or delete individual reviews, ratings, or tracker entries at any time with immediate effect.
        </>,
      ],
    },
    {
      id: 'section-5',
      number: '05',
      title: 'Your Privacy Rights & Account Deletion',
      tocLabel: '05. Your DPDP Privacy Rights',
      paragraphs: [
        <>
          In alignment with India&apos;s <strong className="text-[var(--text-primary)]">Digital Personal Data Protection Act (DPDP Act, 2023)</strong> principles, you maintain full control over your personal data:
        </>,
      ],
      bullets: [
        <>
          <strong className="text-[var(--text-primary)]">Right to Access &amp; Correction:</strong> View, update, or remove your watchlist items, Personal Anime Tracker entries, and submitted 1–10 ratings directly within the app.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Right to Erasure &amp; Account Deletion:</strong> You can clear local browser storage at any time, delete your account through your Clerk profile menu, or contact our team to request permanent deletion of all associated Cloudflare D1 records.
        </>,
      ],
    },
    {
      id: 'section-6',
      number: '06',
      title: 'Third-Party Services & Official OTT Links',
      tocLabel: '06. Official OTT Links',
      paragraphs: [
        <>
          AniDub India provides outbound watch links exclusively to verified, licensed streaming platforms operating in India—including <strong className="text-[var(--text-primary)]">Crunchyroll</strong>, <strong className="text-[var(--text-primary)]">Netflix India</strong>, <strong className="text-[var(--text-primary)]">Prime Video</strong>, <strong className="text-[var(--text-primary)]">JioHotstar</strong>, <strong className="text-[var(--text-primary)]">Muse India / Muse Asia</strong>, <strong className="text-[var(--text-primary)]">Anime Times</strong>, and <strong className="text-[var(--text-primary)]">Sony YAY!</strong>.
        </>,
        <>
          When you follow an external streaming link, you leave AniDub India and your interaction is governed by that OTT provider&apos;s respective privacy policy and terms of service.
        </>,
      ],
    },
    {
      id: 'section-7',
      number: '07',
      title: 'Policy Updates & Grievance Contact',
      tocLabel: '07. Updates & Grievance Contact',
      paragraphs: [
        <>
          Whenever we make material updates to our privacy practices, we revise the <strong className="text-[var(--text-primary)]">Effective Date</strong> at the top of this page (currently <strong className="text-[var(--text-primary)]">{LEGAL_EFFECTIVE_DATE}</strong>). For privacy inquiries, data deletion requests, or DPDP grievance redressal, please contact our compliance desk via the card below.
        </>,
      ],
    },
  ];

  const termsSections: LegalSectionItem[] = [
    {
      id: 'section-1',
      number: '01',
      title: 'Acceptance & Scope of Service',
      tocLabel: '01. Scope of Service',
      paragraphs: [
        <>
          By accessing or using AniDub India, you agree to comply with these Terms of Service. AniDub India operates strictly as an informational metadata directory, regional dub availability tracker, and community discovery platform built for anime fans in India.
        </>,
      ],
    },
    {
      id: 'section-2',
      number: '02',
      title: 'Zero Video Hosting & Strict Anti-Piracy Policy',
      tocLabel: '02. Strict Anti-Piracy Policy',
      paragraphs: [
        <>
          <strong className="text-[var(--text-primary)]">AniDub India does NOT host, stream, transcode, embed, or distribute any video or audio files.</strong> Every watch button in our catalog links exclusively to official, licensed OTT platforms and broadcasters in India (<strong className="text-[var(--text-primary)]">Crunchyroll</strong>, <strong className="text-[var(--text-primary)]">Netflix India</strong>, <strong className="text-[var(--text-primary)]">Prime Video</strong>, <strong className="text-[var(--text-primary)]">JioHotstar</strong>, <strong className="text-[var(--text-primary)]">Muse India / Muse Asia</strong>, <strong className="text-[var(--text-primary)]">Anime Times</strong>, and <strong className="text-[var(--text-primary)]">Sony YAY!</strong>).
        </>,
        <>
          Users are strictly prohibited from posting, sharing, or promoting pirated streaming websites, unauthorized Telegram download channels, or torrent links anywhere in Community Rooms, Feed posts, Reviews, or Watch Parties. Violations result in immediate content removal and account suspension.
        </>,
      ],
    },
    {
      id: 'section-3',
      number: '03',
      title: 'User Accounts & Personal Tracker',
      tocLabel: '03. Accounts & Tracker',
      paragraphs: [
        <>
          Authentication is powered by Clerk. You are responsible for maintaining the security of your signed-in account and for all activity conducted under your handle. The private Personal Anime Tracker (<span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[13px] text-[var(--text-primary)]">/personal-tracker</span>) is provided for personal, non-commercial tracking of your anime watch progress.
        </>,
      ],
    },
    {
      id: 'section-4',
      number: '04',
      title: 'Community Guidelines, Ratings & Watch Parties',
      tocLabel: '04. Community Guidelines',
      paragraphs: [
        <>
          To keep AniDub India welcoming and reliable across all regional lounges (Tamil, Hindi, Telugu, Malayalam, Kannada, and Bengali), all members must adhere to our community standards:
        </>,
      ],
      bullets: [
        <>
          <strong className="text-[var(--text-primary)]">Accurate Dub Reporting &amp; Fair Ratings:</strong> Submit honest 1–10 anime ratings, regional dub reviews, and metadata corrections backed by verifiable official OTT availability.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Mandatory Spoiler Etiquette:</strong> Always enable the spoiler toggle when discussing major plot twists, character deaths, or finale events in reviews and community posts.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Zero Harassment or Spam:</strong> Hate speech, regional language toxicity, impersonation, and automated rating manipulation are strictly forbidden. Moderators reserve the right to remove violating content and restrict offending accounts.
        </>,
      ],
    },
    {
      id: 'section-5',
      number: '05',
      title: 'Intellectual Property & Attribution',
      tocLabel: '05. IP & Attribution',
      paragraphs: [
        <>
          All anime titles, character names, synopses, promotional poster artwork, and streaming platform logos (<strong className="text-[var(--text-primary)]">Crunchyroll</strong>, <strong className="text-[var(--text-primary)]">Netflix India</strong>, <strong className="text-[var(--text-primary)]">Prime Video</strong>, <strong className="text-[var(--text-primary)]">JioHotstar</strong>, <strong className="text-[var(--text-primary)]">Muse India</strong>, <strong className="text-[var(--text-primary)]">Anime Times</strong>, and <strong className="text-[var(--text-primary)]">Sony YAY!</strong>) are the copyrighted property and registered trademarks of their respective Japanese animation studios, licensors, and Indian streaming partners.
        </>,
      ],
    },
    {
      id: 'section-6',
      number: '06',
      title: 'Metadata Accuracy & Service Disclaimer',
      tocLabel: '06. Service Disclaimer',
      paragraphs: [
        <>
          Regional dub availability, episode release schedules, and OTT licensing rights in India change frequently. While our moderators and community verify dub matrices continuously, catalog metadata is provided on an <strong className="text-[var(--text-primary)]">&ldquo;as-is&rdquo; informational basis</strong> without warranties of uninterrupted availability. AniDub India is an independent directory and is not officially affiliated with or endorsed by the listed OTT platforms.
        </>,
      ],
    },
    {
      id: 'section-7',
      number: '07',
      title: 'Account Enforcement, Changes & Governing Law',
      tocLabel: '07. Governing Law (India)',
      paragraphs: [
        <>
          We reserve the right to update these Terms of Service and to suspend or terminate access for accounts that violate our anti-piracy or community safety rules. These Terms are governed by and construed in accordance with the laws of India, including the <strong className="text-[var(--text-primary)]">Information Technology Act, 2000</strong> and applicable rules thereunder.
        </>,
      ],
    },
  ];

  const dmcaSections: LegalSectionItem[] = [
    {
      id: 'section-1',
      number: '01',
      title: 'Informational Directory & Good-Faith Attribution',
      tocLabel: '01. Informational Directory',
      paragraphs: [
        <>
          AniDub India is an editorial metadata index designed to help Indian viewers discover legal regional anime dubs on authorized platforms (<strong className="text-[var(--text-primary)]">Crunchyroll</strong>, <strong className="text-[var(--text-primary)]">Netflix India</strong>, <strong className="text-[var(--text-primary)]">Prime Video</strong>, <strong className="text-[var(--text-primary)]">JioHotstar</strong>, <strong className="text-[var(--text-primary)]">Muse India / Muse Asia</strong>, <strong className="text-[var(--text-primary)]">Anime Times</strong>, and <strong className="text-[var(--text-primary)]">Sony YAY!</strong>).
        </>,
        <>
          We respect the intellectual property rights of animation studios, distributors, and licensed Indian broadcasters in accordance with the <strong className="text-[var(--text-primary)]">Indian Copyright Act, 1957</strong>, the Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021, and international DMCA safe-harbor principles.
        </>,
      ],
    },
    {
      id: 'section-2',
      number: '02',
      title: 'Scope of Content Hosted',
      tocLabel: '02. Scope of Hosted Content',
      paragraphs: [
        <>
          AniDub India <strong className="text-[var(--text-primary)]">does not host, cache, stream, or link to unauthorized video or audio files</strong>. Our database stores factual catalog metadata (release years, regional dub language availability, episode counts, and direct deep-links to official OTT apps), user-written reviews, and low-resolution promotional poster references used strictly for nominative catalog identification.
        </>,
      ],
    },
    {
      id: 'section-3',
      number: '03',
      title: 'How to Submit a Takedown or Correction Notice',
      tocLabel: '03. Takedown Notice Checklist',
      paragraphs: [
        <>
          If you are a copyright owner, studio representative, or authorized Indian OTT licensee and wish to request the removal or replacement of any promotional image, synopsis, trademark reference, or user post, please submit a written notice containing:
        </>,
      ],
      bullets: [
        <>
          <strong className="text-[var(--text-primary)]">Exact AniDub India URL:</strong> The specific catalog page path (for example, <span className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[13px] text-[var(--text-primary)]">/anime/...</span>) or community post identifier.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Work or Trademark Identified:</strong> Clear identification of the copyrighted artwork, synopsis, or licensed title in question.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Proof of Authorization:</strong> Documentation or official corporate email domain verifying that you are authorized to act on behalf of the rights-holder or Indian licensee.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Good-Faith Statement:</strong> A statement confirming your good-faith belief that the disputed material requires removal or metadata correction.
        </>,
        <>
          <strong className="text-[var(--text-primary)]">Direct Contact Information:</strong> Your name, organization, role, and direct email address for confirmation once resolved.
        </>,
      ],
    },
    {
      id: 'section-4',
      number: '04',
      title: 'Expedited 24–48 Hour Resolution SLA',
      tocLabel: '04. 24–48 Hour Resolution SLA',
      paragraphs: [
        <>
          We treat rights-holder and OTT partner requests with top priority. Upon receiving a verifiable notice, our compliance team will remove or replace the specified poster asset, update official streaming links, or remove disputed user content within <strong className="text-[var(--text-primary)]">24 to 48 hours</strong> and send written confirmation.
        </>,
      ],
    },
    {
      id: 'section-5',
      number: '05',
      title: 'Repeat Infringer & Anti-Piracy Enforcement',
      tocLabel: '05. Repeat Infringer Policy',
      paragraphs: [
        <>
          AniDub India enforces a strict zero-tolerance policy against piracy. Any user who attempts to post unauthorized streaming links or copyrighted media in reviews, chat rooms, or watch parties will have their content deleted immediately, and repeat offenders are permanently banned from the platform.
        </>,
      ],
    },
  ];

  const pageConfig = {
    privacy: {
      title: t('forms:legal.privacyTitle', 'Privacy Policy'),
      badge: 'Data & Privacy Compliance',
      icon: Shield,
      summary:
        'In Plain English: Guest preferences stay in your local browser storage, your Personal Anime Tracker is 100% private to you, and we never sell your personal data.',
      sections: privacySections,
    },
    terms: {
      title: t('forms:legal.termsTitle', 'Terms of Service'),
      badge: 'Platform Rules & Anti-Piracy',
      icon: FileText,
      summary:
        'In Plain English: AniDub India is a 100% legal metadata directory linking only to official Indian OTT platforms—we never host video streams and strictly prohibit piracy or harassment.',
      sections: termsSections,
    },
    dmca: {
      title: t('forms:legal.dmcaTitle', 'DMCA & Rights-Holder Policy'),
      badge: 'Copyright & Rights-Holder SLA',
      icon: Scale,
      summary:
        'In Plain English: We respect studio and OTT licensor rights—we host zero video streams and action all verified rights-holder takedown or metadata correction requests within 24–48 hours.',
      sections: dmcaSections,
    },
  }[activeType];

  const Icon = pageConfig.icon;

  const LEGAL_TABS: { id: CanonicalLegalTab; label: string; shortLabel: string; icon: React.ElementType }[] = [
    { id: 'privacy', label: 'Privacy Policy', shortLabel: 'Privacy Policy', icon: Shield },
    { id: 'terms', label: 'Terms of Service', shortLabel: 'Terms of Service', icon: FileText },
    { id: 'dmca', label: 'DMCA & Copyright', shortLabel: 'DMCA & Copyright', icon: Scale },
  ];

  return (
    <article
      data-testid="legal-center-page"
      className="max-w-[760px] mx-auto px-4 sm:px-6 pt-3 sm:pt-5 pb-28 text-[var(--text-primary)]"
    >
      {/* Top Utility Row: Back Button & Effective / Last Updated Date Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3.5">
        <button
          type="button"
          onClick={onBack}
          data-testid="legal-back-btn"
          className="min-h-[42px] px-3.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] inline-flex items-center gap-2 text-[13px] font-semibold transition-colors duration-180 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-[var(--accent-primary)]" />
          <span>{t('common:back', 'Back')}</span>
        </button>

        <span
          data-testid="legal-effective-date"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)]"
        >
          <Calendar className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
          <span>
            Last updated: <strong className="text-[var(--text-primary)]">{LEGAL_EFFECTIVE_DATE}</strong>
          </span>
        </span>
      </div>

      {/* 3-Tab Legal Document Switcher Bar */}
      <div
        role="tablist"
        aria-label="Legal center documents"
        data-testid="legal-doc-switcher"
        className="grid grid-cols-3 gap-1.5 p-1.5 mb-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-sm"
      >
        {LEGAL_TABS.map((tab) => {
          const TabIcon = tab.icon;
          const isSelected = activeType === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-testid={`legal-tab-${tab.id}`}
              onClick={() => handleSelectTab(tab.id)}
              style={
                isSelected
                  ? { background: 'linear-gradient(135deg, #7C3AED 0%, #6D28D9 100%)' }
                  : undefined
              }
              className={`min-h-[42px] px-2.5 sm:px-3.5 py-2 rounded-xl text-[12px] sm:text-[13px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                isSelected
                  ? 'text-white shadow-md shadow-purple-900/20'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <TabIcon className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-white' : 'text-[var(--accent-primary)]'}`} />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Enterprise Editorial Card */}
      <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 sm:p-8 space-y-6 shadow-sm">
        {/* Executive Document Header */}
        <header className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 text-[var(--accent-primary)] text-[11px] font-bold uppercase tracking-wider">
              <Icon className="w-3.5 h-3.5" />
              <span>{pageConfig.badge}</span>
            </div>
            <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Effective: {LEGAL_EFFECTIVE_DATE}
            </span>
          </div>

          <h1 className="text-[26px] sm:text-[32px] font-extrabold text-[var(--text-primary)] leading-[1.2] tracking-[-0.02em]">
            {pageConfig.title}
          </h1>

          {/* 1-Sentence Executive Summary Callout ("In Plain English / Summary") */}
          <div
            data-testid="legal-executive-summary"
            className="rounded-r-xl rounded-l-sm border-l-4 border-l-[#7C3AED] bg-[var(--bg-elevated)]/90 border border-[var(--border-subtle)] p-3.5 sm:p-4 flex items-start gap-3"
          >
            <Sparkles className="w-4 h-4 text-[#7C3AED] shrink-0 mt-0.5" />
            <p className="text-[13px] sm:text-[14px] leading-relaxed text-[var(--text-primary)]/90 font-medium">
              {pageConfig.summary}
            </p>
          </div>
        </header>

        {/* Compact Table of Contents Jump Links */}
        <nav
          aria-label="Table of Contents"
          data-testid="legal-toc"
          className="rounded-xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] p-3.5 sm:p-4"
        >
          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-2.5">
            Table of Contents ({pageConfig.sections.length} Sections)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {pageConfig.sections.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                title={section.title}
                onClick={(e) => handleTocClick(e, section.id)}
                className="min-h-[38px] px-3 py-2 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/45 text-[12px] font-semibold flex items-start gap-2 transition-colors"
              >
                <span className="px-1.5 py-0.5 rounded bg-[var(--accent-primary)]/12 text-[var(--accent-primary)] font-mono text-[10px] font-extrabold shrink-0 mt-0.5">
                  {section.number}
                </span>
                <span className="leading-snug break-words">{section.title}</span>
              </a>
            ))}
          </div>
        </nav>

        {/* Numbered Editorial Sections */}
        <div className="divide-y divide-[var(--border-subtle)]/60">
          {pageConfig.sections.map((section, idx) => (
            <section
              key={section.id}
              id={section.id}
              data-testid={`legal-${activeType}-${section.id}`}
              className={`scroll-mt-24 space-y-3 ${idx === 0 ? 'pb-6' : 'py-6'}`}
            >
              <div className="flex items-center gap-2.5">
                <span className="px-2 py-0.5 rounded-md bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 font-mono text-[11px] font-extrabold text-[var(--accent-primary)] shrink-0">
                  {section.number}
                </span>
                <h2 className="text-[17px] sm:text-[19px] font-extrabold text-[var(--text-primary)] tracking-tight">
                  {section.title}
                </h2>
              </div>

              <div className="space-y-3 text-[var(--text-secondary)] text-[14px] sm:text-[15px] leading-relaxed">
                {section.paragraphs.map((para, pIdx) => (
                  <p key={pIdx}>{para}</p>
                ))}

                {section.bullets && section.bullets.length > 0 && (
                  <ul className="space-y-2.5 pt-1">
                    {section.bullets.map((bullet, bIdx) => (
                      <li key={bIdx} className="flex items-start gap-2.5">
                        <CheckCircle2 className="w-4 h-4 text-[#7C3AED] shrink-0 mt-1" />
                        <span className="flex-1">{bullet}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ))}
        </div>

        {/* Upgraded Compliance & Rights-Holder Contact Card */}
        <div
          data-testid="legal-compliance-card"
          className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-4 sm:p-5 flex flex-col gap-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-[11px] font-bold text-emerald-700 dark:text-[#34D399]">
                <Clock className="w-3 h-3 shrink-0" />
                <span>24–48 hours response SLA</span>
              </div>
              <h3 className="text-[16px] font-extrabold text-[var(--text-primary)] pt-1">
                Questions or Rights-Holder Inquiries?
              </h3>
              <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed max-w-xl">
                Contact our legal, DPDP privacy, and OTT catalog verification team at{' '}
                <a
                  href="mailto:legal@anidub.in?subject=AniDub%20India%20Legal%20%26%20Compliance%20Inquiry"
                  className="font-semibold text-[var(--accent-primary)] hover:underline"
                >
                  legal@anidub.in
                </a>{' '}
                or submit a direct ticket in-app.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <a
              href="mailto:legal@anidub.in?subject=AniDub%20India%20Legal%20%26%20Compliance%20Inquiry"
              data-testid="legal-contact-cta"
              style={{
                background: 'linear-gradient(135deg, #7C3AED 0%, #6D28D9 100%)',
                color: '#FFFFFF',
              }}
              className="min-h-[44px] px-4 py-2.5 rounded-xl font-bold text-[13px] text-white shadow-md shadow-purple-900/25 hover:opacity-95 inline-flex items-center justify-center gap-2 transition-opacity"
            >
              <Mail className="w-4 h-4 text-white shrink-0" />
              <span className="text-white">Contact Legal &amp; Compliance Team</span>
            </a>

            {onOpenFeedback && (
              <button
                type="button"
                onClick={onOpenFeedback}
                data-testid="legal-inapp-report-btn"
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--border-subtle)]/50 border border-[var(--border-subtle)] text-[var(--text-primary)] font-semibold text-[13px] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <MessageSquare className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                <span>Submit In-App Report</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};
