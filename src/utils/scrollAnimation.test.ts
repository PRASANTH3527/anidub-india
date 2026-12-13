import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

describe('Lightweight Mobile-First CSS Micro-Animations', () => {
  it('AnimeCard uses lightweight pure CSS tactile press feedback and static poster background while SkeletonGrid uses animate-shimmer', () => {
    const cardPath = path.resolve(process.cwd(), 'src/components/AnimeCard.tsx');
    const content = fs.readFileSync(cardPath, 'utf-8');
    const skeletonContent = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/SkeletonGrid.tsx'),
      'utf-8'
    );

    assert.ok(
      !content.includes('<motion.div'),
      'AnimeCard must not wrap each of 340+ cards in a heavy motion.div wrapper'
    );
    assert.ok(
      content.includes('transition-transform duration-150 active:scale-[0.97]'),
      'AnimeCard must include crisp transition-transform duration-150 active:scale-[0.97] tap feedback'
    );
    assert.ok(
      content.includes('bg-zinc-200/70 dark:bg-white/5') && !content.includes('animate-shimmer'),
      'AnimeCard poster container must use static zero-cost background without per-card continuous shimmer'
    );
    assert.ok(
      skeletonContent.includes('animate-shimmer'),
      'Initial API catalog SkeletonGrid must use animate-shimmer'
    );
    assert.ok(
      content.includes('animate-micro-pop'),
      'AnimeCard watchlist bookmark must trigger animate-micro-pop when saved'
    );
  });

  it('PublicHomeView cards use lightweight CSS tactile press feedback without per-card motion.div wrappers', () => {
    const homePath = path.resolve(process.cwd(), 'src/components/PublicHomeView.tsx');
    const content = fs.readFileSync(homePath, 'utf-8');

    assert.ok(
      !content.includes('<motion.div'),
      'PublicHomeView must not wrap cards in motion.div'
    );
    assert.ok(
      content.includes('transition-transform duration-150 active:scale-[0.97]'),
      'PublicHomeView cards must include tactile press feedback'
    );
  });

  it('Global CSS defines GPU-accelerated micro-animations and respects prefers-reduced-motion', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const css = fs.readFileSync(cssPath, 'utf-8');

    assert.ok(
      css.includes('@keyframes sheet-slide-up') &&
        css.includes('220ms cubic-bezier(0.16, 1, 0.3, 1)'),
      'index.css must define 220ms cubic-bezier(0.16, 1, 0.3, 1) sheet-slide-up animation'
    );
    assert.ok(
      css.includes('@keyframes micro-pop') && css.includes('.animate-micro-pop'),
      'index.css must define .animate-micro-pop spring pop animation'
    );
    assert.ok(
      css.includes('.tab-pill-transition') && css.includes('200ms ease-out'),
      'index.css must define 200ms ease-out tab/pill transition helper'
    );
    assert.ok(
      css.includes('@media (prefers-reduced-motion: reduce)'),
      'index.css must respect prefers-reduced-motion: reduce'
    );
  });

  it('Interactive 1-10 ratings, Watchlist save, and Personal Tracker +1 Ep trigger animate-micro-pop and smooth sheet modals', () => {
    const userRatings = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/details/AnimeUserRatingsSection.tsx'),
      'utf-8'
    );
    const ratingPicker = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/details/HalfPointRatingPicker.tsx'),
      'utf-8'
    );
    const dubReviews = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/details/RegionalDubReviewsPanel.tsx'),
      'utf-8'
    );
    const tracker = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PersonalAnimeTrackerView.tsx'),
      'utf-8'
    );
    const reportModal = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ReportModal.tsx'),
      'utf-8'
    );

    assert.ok(
      userRatings.includes('HalfPointRatingPicker') && ratingPicker.includes('animate-micro-pop'),
      '1-10 half-point anime score chips must pop on tap'
    );
    assert.ok(
      dubReviews.includes('HalfPointRatingPicker') && ratingPicker.includes('animate-micro-pop'),
      '1-10 dub score chips must pop on tap'
    );
    assert.ok(
      tracker.includes('animate-micro-pop') && tracker.includes('animate-sheet-up'),
      'Personal tracker +1 Ep must pop and modals must slide up smoothly'
    );
    assert.ok(
      reportModal.includes('animate-sheet-up') && reportModal.includes('animate-backdrop-fade'),
      'ReportModal must slide up with backdrop fade'
    );
  });
});
