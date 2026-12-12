import { useId } from 'react';
import bronze from '../../../assets/tier-crests/bronze.webp';
import silver from '../../../assets/tier-crests/silver.webp';
import gold from '../../../assets/tier-crests/gold.webp';
import platinum from '../../../assets/tier-crests/platinum.webp';
import master from '../../../assets/tier-crests/master.webp';

function PersonalCrest({ id }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-gold`} x1="14%" y1="10%" x2="86%" y2="90%">
          <stop offset="0%" stopColor="#fbe6ba" />
          <stop offset="50%" stopColor="#d69f54" />
          <stop offset="100%" stopColor="#7f5422" />
        </linearGradient>
        <linearGradient id={`${id}-field`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#32233c" />
          <stop offset="100%" stopColor="#191122" />
        </linearGradient>
      </defs>
      {/* Octagonal grimoire seal */}
      <path
        d="M21 10H43L54 21V47L43 60H21L10 47V21Z"
        fill={`url(#${id}-gold)`}
        stroke="#362110"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M23 14.5H41L49.5 23V45L41 55.5H23L14.5 45V23Z"
        fill={`url(#${id}-field)`}
        stroke="#9b703a"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Glowing star spark above book */}
      <path d="M32 17.5 33.8 22.2 38.5 24 33.8 25.8 32 30.5 30.2 25.8 25.5 24 30.2 22.2Z" fill="#ffe6a3" />
      {/* Open spellbook */}
      <path
        d="M19.5 32.5C24.5 31 29 32 32 35 35 32 39.5 31 44.5 32.5V47.5C39.5 46 35 47 32 49.5 29 47 24.5 46 19.5 47.5Z"
        fill="#f7eed8"
        stroke="#4f3319"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M32 35V49.5" stroke="#8f6737" strokeWidth="1.5" />
      {/* Bookmark ribbon */}
      <path d="M36 46.8V54L38.2 52 40.4 54V46.6Z" fill="#e06f56" stroke="#471d16" strokeWidth="0.9" strokeLinejoin="round" />
    </>
  );
}

const SCHOOL_CRESTS = { bronze, silver, gold, platinum, master };

export default function TierCrest({ tier = 'bronze', small = false }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const className = `tier-crest tier-${tier}${small ? ' is-small' : ''}`;
  if (tier !== 'personal') {
    const src = Object.hasOwn(SCHOOL_CRESTS, tier) ? SCHOOL_CRESTS[tier] : bronze;
    return <img className={className} src={src} alt="" decoding="async" draggable={false} />;
  }
  return (
    <svg className={className} viewBox="0 0 64 72" shapeRendering="geometricPrecision" aria-hidden="true">
      <PersonalCrest id={`tc-${uid}`} />
    </svg>
  );
}
