import { useState } from 'react';

interface AvatarProps {
  name: string;
  url?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-5 w-5 text-[10px]',
  sm: 'h-7 w-7 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-12 w-12 text-base',
};

const PALETTE = [
  'bg-orange-100 text-orange-700',
  'bg-amber-100 text-amber-800',
  'bg-emerald-100 text-emerald-700',
  'bg-sky-100 text-sky-700',
  'bg-rose-100 text-rose-700',
  'bg-violet-100 text-violet-700',
] as const;

function pickTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) % PALETTE.length;
  }
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

export function Avatar({ name, url, size = 'sm', className = '' }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const trimmed = name.trim() || '友';
  const initial = Array.from(trimmed)[0] ?? '友';
  const sizeClass = SIZE_CLASSES[size];

  if (url && !imgFailed) {
    return (
      <img
        src={url}
        alt={trimmed}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} shrink-0 rounded-full object-cover ring-1 ring-stone-200/80 ${className}`}
      />
    );
  }

  return (
    <span
      aria-label={trimmed}
      className={`${sizeClass} ${pickTone(trimmed)} inline-flex shrink-0 items-center justify-center rounded-full font-semibold ring-1 ring-black/5 ${className}`}
    >
      {initial}
    </span>
  );
}
