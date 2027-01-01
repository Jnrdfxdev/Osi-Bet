import React from 'react';

export const OsiBetLogo: React.FC<{ size?: number; className?: string }> = ({
  size = 36,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`shrink-0 ${className}`}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="osibet-bg" x1="17" y1="2" x2="47" y2="62" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#10C479" />
        <stop offset="100%" stopColor="#048A58" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#osibet-bg)" />
    <g transform="translate(32 32) skewX(-8.53) translate(-32 -32)" fill="#FFFFFF" fillRule="evenodd">
      <path d="M19.8 17H21.2C26.06 17 30 20.94 30 25.8V38.2C30 43.06 26.06 47 21.2 47H19.8C14.94 47 11 43.06 11 38.2V25.8C11 20.94 14.94 17 19.8 17ZM20.1 22.6H20.9C22.833 22.6 24.4 24.167 24.4 26.1V37.9C24.4 39.833 22.833 41.4 20.9 41.4H20.1C18.167 41.4 16.6 39.833 16.6 37.9V26.1C16.6 24.167 18.167 22.6 20.1 22.6Z" />
      <path d="M35.0 17H44.0C48.197 17 51.6 20.403 51.6 24.6V25.8C51.6 28.4 50.25 30.65 48.2 31.8C50.95 32.7 52.8 35.25 52.8 38.3V39.2C52.8 43.508 49.308 47 45.0 47H35.0C34.227 47 33.6 46.373 33.6 45.6V18.4C33.6 17.627 34.227 17 35.0 17ZM39.7 22.1H43.2C44.857 22.1 46.2 23.443 46.2 25.1V26.6C46.2 28.146 44.946 29.4 43.4 29.4H39.7C39.369 29.4 39.1 29.131 39.1 28.8V22.7C39.1 22.369 39.369 22.1 39.7 22.1ZM39.7 34.0H44.2C45.857 34.0 47.2 35.343 47.2 37.0V38.7C47.2 40.467 45.767 41.9 44.0 41.9H39.7C39.369 41.9 39.1 41.631 39.1 41.3V34.6C39.1 34.269 39.369 34.0 39.7 34.0Z" />
    </g>
  </svg>
);

export type PlatformKey = '1xbet' | 'betano' | 'footballcom' | 'sportybet';

export const ALLOWED_PLATFORMS: {
  key: PlatformKey;
  label: string;
  logo: string;
  logoBg: string;
  sportmonksKey: string | null;
}[] = [
  { key: '1xbet', label: '1xBet', logo: '/images/platforms/1xbet.png', logoBg: 'bg-transparent', sportmonksKey: '1xbet' },
  { key: 'betano', label: 'Betano', logo: '/images/platforms/betano.png', logoBg: 'bg-white p-[2px]', sportmonksKey: null },
  { key: 'footballcom', label: 'Football.com', logo: '/images/platforms/footballcom.png', logoBg: 'bg-[#221F3B]', sportmonksKey: null },
  { key: 'sportybet', label: 'SportyBet', logo: '/images/platforms/sportybet.png', logoBg: 'bg-transparent', sportmonksKey: null },
];

export const PlatformIcon: React.FC<{ platform: PlatformKey; size?: number }> = ({
  platform,
  size = 20,
}) => {
  const meta = ALLOWED_PLATFORMS.find(p => p.key === platform) || ALLOWED_PLATFORMS[0];
  return (
    <img
      src={meta.logo}
      alt={`${meta.label} logo`}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded-[5px] object-contain ${meta.logoBg}`}
    />
  );
};

export const formatPlatformName = (name: string) => {
  const lower = name.trim().toLowerCase();
  if (lower === '1xbet') return '1xBet';
  if (lower === 'betano') return 'Betano';
  if (lower === 'football.com' || lower === 'footballcom') return 'Football.com';
  if (lower === 'sportybet') return 'SportyBet';
  return name;
};
