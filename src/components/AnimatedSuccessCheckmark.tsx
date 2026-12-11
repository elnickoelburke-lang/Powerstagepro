/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export interface AnimatedSuccessCheckmarkProps {
  variant?: 'emerald' | 'blue' | 'on-primary';
  sizeClass?: string;
  className?: string;
}

export const AnimatedSuccessCheckmark: React.FC<AnimatedSuccessCheckmarkProps> = ({
  variant = 'emerald',
  sizeClass = 'w-4 h-4',
  className = '',
}) => {
  const ringBg =
    variant === 'on-primary'
      ? 'bg-white/60'
      : variant === 'blue'
      ? 'bg-blue-400/60'
      : 'bg-emerald-400/60';

  const circleFill =
    variant === 'on-primary'
      ? 'fill-white/20 stroke-white'
      : variant === 'blue'
      ? 'fill-blue-600 stroke-blue-600'
      : 'fill-emerald-600 stroke-emerald-600';

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 ${sizeClass} ${className}`}
      aria-hidden="true"
    >
      <span
        className={`absolute inset-0 rounded-full animate-provision-ring pointer-events-none ${ringBg}`}
      />
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className="relative w-full h-full overflow-visible"
      >
        <circle
          cx="12"
          cy="12"
          r="10"
          className={`animate-provision-circle ${circleFill}`}
          strokeWidth="1.75"
        />
        <path
          d="M7.5 12.5l3 3 6-6.5"
          className="animate-provision-check stroke-white"
          strokeWidth="2.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
};
