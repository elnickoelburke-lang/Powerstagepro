import React from 'react';

interface PowerStageLogoProps {
  className?: string;
}

export const PowerStageLogo: React.FC<PowerStageLogoProps> = ({ className = 'w-8 h-8' }) => {
  return (
    <svg
      viewBox="0 0 54 54"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${className} shrink-0`}
      aria-label="PowerStage Pro Emblem"
    >
      <defs>
        <linearGradient id="capeOuterGrad" x1="2" y1="16" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff2442" />
          <stop offset="25%" stopColor="#e11d48" />
          <stop offset="65%" stopColor="#be123c" />
          <stop offset="100%" stopColor="#881337" />
        </linearGradient>

        <linearGradient id="capeInnerShadow" x1="10" y1="20" x2="44" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4c0519" />
          <stop offset="50%" stopColor="#2b020c" />
          <stop offset="100%" stopColor="#150005" />
        </linearGradient>

        <linearGradient id="capeHighlight" x1="0" y1="20" x2="54" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fda4af" stopOpacity="0.8" />
          <stop offset="50%" stopColor="#f43f5e" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#9f1239" stopOpacity="0" />
        </linearGradient>

        <linearGradient id="claspGrad" x1="12" y1="16" x2="16" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>

        <linearGradient id="shieldGradRed" x1="10" y1="10" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1e0407" />
          <stop offset="50%" stopColor="#100204" />
          <stop offset="100%" stopColor="#000000" />
        </linearGradient>

        <linearGradient id="borderGradRed" x1="8" y1="8" x2="46" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff1e42" />
          <stop offset="45%" stopColor="#dc2626" />
          <stop offset="85%" stopColor="#991b1b" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>

        <linearGradient id="laserRedGrad" x1="18" y1="16" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff334b" />
          <stop offset="50%" stopColor="#ef4444" />
          <stop offset="100%" stopColor="#b91c1c" />
        </linearGradient>

        <linearGradient id="fireBoltGrad" x1="22" y1="20" x2="32" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff5757" />
          <stop offset="50%" stopColor="#ff002b" />
          <stop offset="100%" stopColor="#f97316" />
        </linearGradient>

        <filter id="angryGlow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="0" stdDeviation="2" floodColor="#ff0033" floodOpacity="0.85" />
        </filter>

        <filter id="intenseLaser" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="0" stdDeviation="0.8" floodColor="#ffffff" floodOpacity="0.9" />
          <feDropShadow dx="0" dy="0" stdDeviation="2.5" floodColor="#ff1a1a" floodOpacity="0.85" />
        </filter>

        <filter id="capeShadow" x="-25%" y="-20%" width="150%" height="150%">
          <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#4c0519" floodOpacity="0.75" />
        </filter>
      </defs>

      <g id="superhero-cape" filter="url(#capeShadow)">
        <path
          d="M 12 19 L 2 27 C 0 35 2 44 0.5 48 C 4 44 8 41 12 45 L 14 38 Z"
          fill="url(#capeInnerShadow)"
          opacity="0.95"
        />
        <path
          d="M 42 19 L 52 27 C 54 35 52 44 53.5 48 C 50 44 46 41 42 45 L 40 38 Z"
          fill="url(#capeInnerShadow)"
          opacity="0.95"
        />
        <path
          d="M 14 17 C 8 20 2 24 1 32 C 0 38 1.5 44 0.5 49 C 4.5 45 8 43 11 47 C 13.5 42 16 38 18 36 L 15 22 Z"
          fill="url(#capeOuterGrad)"
        />
        <path
          d="M 14 18 C 9 24 4 31 2 41 C 4.5 39 7 38 10 42"
          stroke="url(#capeHighlight)"
          strokeWidth="1.2"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M 40 17 C 46 20 52 24 53 32 C 54 38 52.5 44 53.5 49 C 49.5 45 46 43 43 47 C 40.5 42 38 38 36 36 L 39 22 Z"
          fill="url(#capeOuterGrad)"
        />
        <path
          d="M 40 18 C 45 24 50 31 52 41 C 49.5 39 47 38 44 42"
          stroke="url(#capeHighlight)"
          strokeWidth="1.2"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M 19 44 L 23 52 L 27 46 L 31 52 L 35 44 Z"
          fill="url(#capeOuterGrad)"
        />
        <path
          d="M 23 44 L 27 50 L 31 44"
          stroke="url(#capeInnerShadow)"
          strokeWidth="1.2"
          fill="none"
        />
      </g>

      <rect
        x="9"
        y="9"
        width="36"
        height="36"
        rx="9"
        fill="url(#shieldGradRed)"
        stroke="url(#borderGradRed)"
        strokeWidth="1.8"
      />

      <path
        d="M9 19L19 9M45 19L35 9M9 35L19 45M45 35L35 45"
        stroke="#7f1d1d"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.5"
      />

      <circle cx="12" cy="18" r="2.2" fill="url(#claspGrad)" stroke="#78350f" strokeWidth="0.8" />
      <circle cx="12" cy="18" r="0.9" fill="#fef08a" />
      <circle cx="42" cy="18" r="2.2" fill="url(#claspGrad)" stroke="#78350f" strokeWidth="0.8" />
      <circle cx="42" cy="18" r="0.9" fill="#fef08a" />

      <path
        d="M21 18L16 12"
        stroke="url(#laserRedGrad)"
        strokeWidth="2.5"
        strokeLinecap="round"
        filter="url(#angryGlow)"
      />
      <circle cx="16" cy="12" r="1.2" fill="#ff4d4d" filter="url(#intenseLaser)" />

      <path
        d="M33 18L38 12"
        stroke="url(#laserRedGrad)"
        strokeWidth="2.5"
        strokeLinecap="round"
        filter="url(#angryGlow)"
      />
      <circle cx="38" cy="12" r="1.2" fill="#ff4d4d" filter="url(#intenseLaser)" />

      <path
        d="M18 21.5C18 17.5 21.5 16 27 16C32.5 16 36 17.5 36 21.5"
        stroke="url(#laserRedGrad)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />

      <path
        d="M20 20L27 23.5L34 20"
        stroke="#ff1a35"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      <polygon
        points="20.5,21.5 25.5,23.8 24.6,25.2 19.6,22.8"
        fill="#ff002b"
        filter="url(#intenseLaser)"
      />
      <polygon
        points="33.5,21.5 28.5,23.8 29.4,25.2 34.4,22.8"
        fill="#ff002b"
        filter="url(#intenseLaser)"
      />

      <path
        d="M29.5 23L21.5 32.5H26.5L24 40.5L33.5 30H28.5L29.5 23Z"
        fill="url(#fireBoltGrad)"
        filter="url(#angryGlow)"
      />

      <circle cx="18" cy="34" r="0.8" fill="#ff334b" opacity="0.9" filter="url(#angryGlow)" />
      <circle cx="36" cy="35" r="0.8" fill="#f97316" opacity="0.9" filter="url(#angryGlow)" />
      <circle cx="37" cy="28" r="0.6" fill="#ef4444" opacity="0.8" />
    </svg>
  );
};

export const ProviShieldLogo = PowerStageLogo;
