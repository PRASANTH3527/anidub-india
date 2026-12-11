import React from 'react';
import { Tv, Play, Youtube, Film } from 'lucide-react';

export interface PlatformIconProps {
  platform: string;
  className?: string;
}

import { isLinearTvBroadcastChannel } from '../utils/ottHub';

export const PlatformIcon: React.FC<PlatformIconProps> = ({ platform, className = 'w-4 h-4' }) => {
  const lower = (platform || '').toLowerCase();

  if (isLinearTvBroadcastChannel(platform)) {
    return <Tv className={className} />;
  }
  if (lower.includes('youtube') || lower.includes('muse') || lower.includes('ani-one') || lower.includes('anione')) {
    return <Youtube className={className} />;
  }
  if (lower.includes('netflix') || lower.includes('prime') || lower.includes('sony') || lower.includes('anime times')) {
    return <Film className={className} />;
  }
  if (
    lower.includes('crunchyroll') ||
    lower.includes('hotstar') ||
    lower.includes('jio') ||
    lower.includes('zee5') ||
    lower.includes('mx player') ||
    lower.includes('bilibili')
  ) {
    return <Play className={className} />;
  }
  return <Play className={className} />;
};

export default PlatformIcon;
