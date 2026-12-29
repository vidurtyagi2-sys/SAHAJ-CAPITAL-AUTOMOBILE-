import React, { useState, useEffect } from 'react';
import { Wrench } from 'lucide-react';

interface ResilientImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  eager?: boolean;
  width?: number;
  height?: number;
}

export const ResilientImage: React.FC<ResilientImageProps> = ({
  src,
  alt,
  className = '',
  fallbackTitle = 'SAHAJ CAPITAL AUTOMOBILE',
  eager = false,
  width,
  height,
}) => {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  if (hasError || !src) {
    return (
      <div
        className={`bg-gradient-to-br from-red-500 via-[#DC2626] to-red-700 flex flex-col items-center justify-center p-6 text-white text-center ${className}`}
        role="img"
        aria-label={alt}
      >
        <Wrench className="w-10 h-10 text-white mb-2" />
        <span className="text-xs font-bold tracking-wide text-white">
          {fallbackTitle}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={className}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      fetchPriority={eager ? 'high' : 'auto'}
    />
  );
};
