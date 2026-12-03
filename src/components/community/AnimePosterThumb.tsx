import React, { useState, useMemo } from 'react';
import {
  getPosterFallbackGradient,
  resolveCatalogAnimePoster,
} from '../../utils/communityPosterMatch';

export interface AnimePosterThumbProps {
  catalogList?: any[];
  catalog?: any[];
  id?: string | number | null;
  animeId?: string | number | null;
  slug?: string | null;
  title: string;
  image?: string | null;
  posterUrl?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}

export const AnimePosterThumb: React.FC<AnimePosterThumbProps> = ({
  catalogList,
  catalog,
  id,
  animeId,
  slug,
  title,
  image,
  posterUrl,
  size = 'md',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const effectiveCatalog = catalogList ?? catalog;
  const effectiveImage = image ?? posterUrl;

  const resolvedUrl = useMemo(
    () =>
      resolveCatalogAnimePoster(effectiveCatalog, {
        id: animeId ?? id,
        slug,
        title,
        image: effectiveImage,
      }),
    [effectiveCatalog, animeId, id, slug, title, effectiveImage]
  );

  const fallback = useMemo(() => getPosterFallbackGradient(title), [title]);
  const sizeClass = size === 'sm' ? 'w-10 h-[54px]' : 'w-11 h-[60px]';

  if (resolvedUrl && !imgFailed) {
    return (
      <img
        src={resolvedUrl}
        alt={title}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-lg object-cover shrink-0 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] ${className}`}
      />
    );
  }

  return (
    <div
      aria-label={title}
      className={`${sizeClass} rounded-lg shrink-0 bg-gradient-to-br ${fallback.gradient} flex flex-col items-center justify-center text-[var(--accent-on-primary)] select-none border border-[var(--border-subtle)] shadow-inner ${className}`}
    >
      <span className="text-[12px] font-black tracking-tight leading-none drop-shadow-xs">
        {fallback.monogram}
      </span>
      <span className="text-[8px] font-bold uppercase tracking-wider opacity-80 mt-1">
        DUB
      </span>
    </div>
  );
};
