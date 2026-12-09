"use client";

import React, { useEffect, useId, useRef, useState } from 'react';
import type { GuideCategory } from '../domain/types';

interface Props {
  onSelectCategory: (category: GuideCategory) => void;
  menuLayout?: 'dropdown' | 'radial';
}

// Exact BeUI Magnetic Button Spring Physics (Trigger Pill)
const STIFFNESS = 200;
const DAMPING = 15;
const MASS = 0.3;
const STRENGTH = 0.38;

// Secondary softer follow-spring so stickers subtly lag & sway with cursor pull
const LAG_K = 108;
const LAG_C = 11.5;
const LAG_M = 0.36;
const SUBSTEP = 1 / 240;

// Companion magnetic spring for floating sticker menu capsules
const OPT_STIFFNESS = 220;
const OPT_DAMPING = 16;
const OPT_MASS = 0.28;
const OPT_STRENGTH = 0.2;

// Hover-intent dwell & close grace timings (prevent brush-past flicker, allow seamless cursor bridge)
const HOVER_OPEN_DELAY_MS = 160;
const HOVER_CLOSE_DELAY_MS = 220;
const HOVER_TO_CLICK_GRACE_MS = 380;

const STICKER_CONFIG = [
  { key: 'bag', px: 0.9, py: 0.86, sway: 0.28 },
  { key: 'cat', px: 1.05, py: 1.02, sway: 0.34 },
  { key: 'ticket', px: 0.92, py: 0.86, sway: 0.28 },
] as const;

interface ToteStickerSvgProps {
  width?: number;
  height?: number;
  className?: string;
}

const ShoppingToteStickerSvg: React.FC<ToteStickerSvgProps> = ({
  width = 40,
  height = 42,
  className = 'sw-sticker-svg',
}) => {
  const uid = useId().replace(/:/g, '');
  const bagSilId = `sw_bag_sil_${uid}`;
  const bagClipId = `sw_bag_clip_${uid}`;

  return (
    <svg className={className} width={width} height={height} viewBox="0 0 54 56" fill="none">
      <defs>
        <path
          id={bagSilId}
          d="M15.5 19.5 L19.8 19.5 C20.2 10.5 33.8 10.5 34.2 19.5 L38.5 19.5 C40.2 19.5 41.4 20.7 41.6 22.4 L43.4 42.2 C43.6 44.2 42.1 45.8 40.1 45.8 L13.9 45.8 C11.9 45.8 10.4 44.2 10.6 42.2 L12.4 22.4 C12.6 20.7 13.8 19.5 15.5 19.5 Z"
        />
        <clipPath id={bagClipId}>
          <path d="M15.5 19.5 L38.5 19.5 C40.2 19.5 41.4 20.7 41.6 22.4 L43.4 42.2 C43.6 44.2 42.1 45.8 40.1 45.8 L13.9 45.8 C11.9 45.8 10.4 44.2 10.6 42.2 L12.4 22.4 C12.6 20.7 13.8 19.5 15.5 19.5 Z" />
        </clipPath>
      </defs>
      <use href={`#${bagSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.6" strokeLinejoin="round" strokeLinecap="round" />
      <use href={`#${bagSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M21.2 20 C21.2 12.2 32.8 12.2 32.8 20" stroke="#1A1B1E" strokeWidth="2.8" strokeLinecap="round" fill="none" />
      <path d="M23.5 19.5 C23.7 15.2 30.3 15.2 30.5 19.5 Z" fill="#FFFFFF" />
      <g clipPath={`url(#${bagClipId})`}>
        <rect x="9" y="19" width="36" height="28" fill="#1A1B1E" />
        <rect x="9" y="19" width="36" height="6.8" fill="#3F3F46" />
      </g>
      <circle cx="21.2" cy="22.8" r="1.35" fill="#FFFFFF" />
      <circle cx="32.8" cy="22.8" r="1.35" fill="#FFFFFF" />
      <g transform="translate(33 22.4) rotate(16)">
        <rect x="-1.2" y="0.5" width="5.2" height="7.4" rx="1.4" fill="#F6CA47" />
        <circle cx="1.4" cy="2.3" r="0.8" fill="#FFFFFF" />
      </g>
      <rect x="19.5" y="29" width="15" height="12.4" rx="2.4" fill="#FFFDF6" />
      <path d="M27 31.3 L28.2 34 L30.9 35.2 L28.2 36.4 L27 39.1 L25.8 36.4 L23.1 35.2 L25.8 34 Z" fill="#DB2777" />
    </svg>
  );
};

/* Sticker 2: Kyoto Ramen & Ajitama Ceramic Bowl (美食) */
const RamenBowlStickerSvg: React.FC<ToteStickerSvgProps> = ({
  width = 42,
  height = 40,
  className = 'sw-sticker-option-svg',
}) => {
  const uid = useId().replace(/:/g, '');
  const bowlSilId = `sw_ramen_sil_${uid}`;
  const chopSilId = `sw_chop_sil_${uid}`;
  const bowlClipId = `sw_ramen_clip_${uid}`;

  return (
    <svg className={className} width={width} height={height} viewBox="0 0 56 54" fill="none">
      <defs>
        <path
          id={bowlSilId}
          d="M10.5 25 C10.5 18.6 16.5 14.5 28 14.5 C39.5 14.5 45.5 18.6 45.5 25 C45.5 36.2 38.6 42.8 34.4 43.6 L34.4 47 L21.6 47 L21.6 43.6 C17.4 42.8 10.5 36.2 10.5 25 Z"
        />
        <path id={chopSilId} d="M25 14.6 L47.5 9.2 M26.5 17.6 L48.5 13.4" />
        <clipPath id={bowlClipId}>
          <path d="M10.5 24.5 L45.5 24.5 C45.5 36.2 38.6 42.8 34.4 43.6 L34.4 47 L21.6 47 L21.6 43.6 C17.4 42.8 10.5 36.2 10.5 24.5 Z" />
        </clipPath>
      </defs>
      {/* Die-cut sticker border */}
      <use href={`#${chopSilId}`} stroke="#D4D4D8" strokeWidth="8.2" strokeLinecap="round" />
      <use href={`#${bowlSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.4" strokeLinejoin="round" strokeLinecap="round" />
      <use href={`#${chopSilId}`} stroke="#FFFFFF" strokeWidth="5.8" strokeLinecap="round" />
      <use href={`#${bowlSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.2" strokeLinejoin="round" strokeLinecap="round" />
      {/* Warm golden broth dome & toppings */}
      <ellipse cx="28" cy="24.2" rx="16.4" ry="9.4" fill="#FDE68A" />
      <ellipse cx="28" cy="24.5" rx="14.2" ry="7.4" fill="#FFF8E5" />
      {/* Narutomaki fishcake */}
      <circle cx="20.4" cy="20.4" r="4.3" fill="#FFFFFF" stroke="#E4E4E7" strokeWidth="0.8" />
      <path d="M20.4 18.6 C21.8 18.6 22.3 19.8 21.8 20.9 C21.2 22 19.4 22.2 18.9 21 C18.5 20 19.3 19.3 20.3 19.6" stroke="#DB2777" strokeWidth="1.25" strokeLinecap="round" fill="none" />
      {/* Ajitama soft-boiled egg */}
      <ellipse cx="34.5" cy="20.8" rx="4.9" ry="3.7" fill="#FFFFFF" />
      <circle cx="34.7" cy="20.9" r="2.2" fill="#D97706" />
      {/* Scallion rings */}
      <circle cx="27.4" cy="18.2" r="1.45" fill="#16A34A" />
      <circle cx="28.6" cy="21.6" r="1.3" fill="#22C55E" />
      {/* Cedar chopsticks */}
      <path d="M25 14.6 L47.5 9.2" stroke="#B45309" strokeWidth="2.3" strokeLinecap="round" />
      <path d="M26.5 17.6 L48.5 13.4" stroke="#D97706" strokeWidth="2.3" strokeLinecap="round" />
      {/* Glazed charcoal ceramic bowl + amber decorative band */}
      <g clipPath={`url(#${bowlClipId})`}>
        <rect x="9" y="24" width="38" height="24" fill="#1A1B1E" />
        <rect x="9" y="26.2" width="38" height="5.2" fill="#D97706" />
        <path d="M13 28.8 Q16 27.1 19 28.8 T25 28.8 T31 28.8 T37 28.8 T43 28.8" stroke="#F6CA47" strokeWidth="1.2" strokeLinecap="round" fill="none" />
        <rect x="20" y="43.2" width="16" height="4.2" fill="#3F3F46" />
      </g>
      <path d="M10.8 24.8 Q28 26.8 45.2 24.8" stroke="#3F3F46" strokeWidth="1.35" strokeLinecap="round" fill="none" />
    </svg>
  );
};

/* Sticker 3: Kyoto Sunlit Arch & Vermilion Torii Gate (景点) */
const ToriiShrineStickerSvg: React.FC<ToteStickerSvgProps> = ({
  width = 40,
  height = 42,
  className = 'sw-sticker-option-svg',
}) => {
  const uid = useId().replace(/:/g, '');
  const archSilId = `sw_torii_sil_${uid}`;
  const archClipId = `sw_torii_clip_${uid}`;

  return (
    <svg className={className} width={width} height={height} viewBox="0 0 54 56" fill="none">
      <defs>
        <path
          id={archSilId}
          d="M12 43.5 L12 24.5 A15 15 0 0 1 42 24.5 L42 43.5 Q42 46 39.5 46 L14.5 46 Q12 46 12 43.5 Z"
        />
        <clipPath id={archClipId}>
          <use href={`#${archSilId}`} />
        </clipPath>
      </defs>
      <use href={`#${archSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.6" strokeLinejoin="round" strokeLinecap="round" />
      <use href={`#${archSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round" />
      <g clipPath={`url(#${archClipId})`}>
        <rect x="10" y="8" width="34" height="40" fill="#FFFDF6" />
        {/* Sun disc */}
        <circle cx="34.5" cy="18.2" r="4.3" fill="#F6CA47" />
        {/* Lush temple hills */}
        <ellipse cx="18" cy="43.5" rx="14" ry="8.5" fill="#22C55E" />
        <ellipse cx="36" cy="44" rx="15" ry="9.5" fill="#16A34A" />
        <path d="M10 42.5 Q27 38.5 44 43 L44 48 L10 48 Z" fill="#15803D" />
      </g>
      {/* Crisp arch border */}
      <use href={`#${archSilId}`} stroke="#1A1B1E" strokeWidth="1.6" fill="none" />
      {/* Vermilion Kyoto Torii Gate */}
      <path d="M16.2 21.8 Q27 24.2 37.8 21.8" stroke="#1A1B1E" strokeWidth="3.3" strokeLinecap="round" fill="none" />
      <path d="M16.8 23.4 Q27 25.4 37.2 23.4" stroke="#C44225" strokeWidth="2.1" strokeLinecap="round" fill="none" />
      <line x1="18.5" y1="28.2" x2="35.5" y2="28.2" stroke="#C44225" strokeWidth="2.2" strokeLinecap="round" />
      <line x1="21.5" y1="24.2" x2="21" y2="41.5" stroke="#C44225" strokeWidth="2.7" strokeLinecap="round" />
      <line x1="32.5" y1="24.2" x2="33" y2="41.5" stroke="#C44225" strokeWidth="2.7" strokeLinecap="round" />
      <rect x="25.6" y="24.3" width="2.8" height="3.8" rx="0.7" fill="#F6CA47" stroke="#1A1B1E" strokeWidth="0.9" />
    </svg>
  );
};

/* Sticker 4: Boutique Hotel Diamond Room Key Fob (住宿) */
const HotelKeyTagStickerSvg: React.FC<ToteStickerSvgProps> = ({
  width = 40,
  height = 42,
  className = 'sw-sticker-option-svg',
}) => {
  const uid = useId().replace(/:/g, '');
  const tagSilId = `sw_key_sil_${uid}`;
  const ringSilId = `sw_ring_sil_${uid}`;

  return (
    <svg className={className} width={width} height={height} viewBox="0 0 54 56" fill="none">
      <defs>
        <circle id={ringSilId} cx="27" cy="11.8" r="4.6" />
        <path
          id={tagSilId}
          d="M23.5 16 L30.5 16 L41.5 26.8 C43 28.3 43 30.7 41.5 32.2 L30.5 46.2 C29.3 47.7 24.7 47.7 23.5 46.2 L12.5 32.2 C11 30.7 11 28.3 12.5 26.8 Z"
        />
      </defs>
      {/* Die-cut sticker border */}
      <use href={`#${ringSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.4" />
      <use href={`#${tagSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.4" strokeLinejoin="round" />
      <use href={`#${ringSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.2" />
      <use href={`#${tagSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.2" strokeLinejoin="round" />
      {/* Gold brass key ring */}
      <circle cx="27" cy="11.8" r="4.6" stroke="#D5981D" strokeWidth="2.8" fill="none" />
      <circle cx="27" cy="11.8" r="4.6" stroke="#F6CA47" strokeWidth="1.4" fill="none" />
      {/* Cobalt boutique key tag body */}
      <use href={`#${tagSilId}`} fill="#2563EB" />
      <path d="M24.2 17.5 L29.8 17.5 L39.4 27.2 C40.4 28.2 40.4 29.8 39.4 30.8 L29.8 43.4 C29 44.4 25 44.4 24.2 43.4 L14.6 30.8 C13.6 29.8 13.6 28.2 14.6 27.2 Z" stroke="#60A5FA" strokeWidth="1" fill="none" opacity="0.55" />
      {/* Brass eyelet */}
      <circle cx="27" cy="20" r="2.1" fill="#FFFDF6" stroke="#F6CA47" strokeWidth="1.35" />
      {/* Warm paper inner badge with crisp bed & crescent motif */}
      <rect x="17.8" y="25.2" width="18.4" height="12.6" rx="2.6" fill="#FFFDF6" />
      <path d="M20.6 34.4 V30.4 C20.6 29.5 21.3 28.8 22.2 28.8 H31.8 C32.7 28.8 33.4 29.5 33.4 30.4 V34.4" stroke="#1A1B1E" strokeWidth="1.6" strokeLinecap="round" fill="none" />
      <rect x="22.1" y="29.9" width="3.7" height="2" rx="0.9" fill="#2563EB" />
      <rect x="26.8" y="29.9" width="5" height="2" rx="0.9" fill="#93C5FD" />
      <line x1="19.8" y1="33.2" x2="34.2" y2="33.2" stroke="#1A1B1E" strokeWidth="1.7" strokeLinecap="round" />
      <circle cx="31.5" cy="27.2" r="1.25" fill="#F6CA47" />
    </svg>
  );
};

/* Sticker 5: Express Violet Boarding Pass / Rail Ticket (交通) */
const BoardingPassStickerSvg: React.FC<ToteStickerSvgProps> = ({
  width = 44,
  height = 36,
  className = 'sw-sticker-option-svg',
}) => {
  const uid = useId().replace(/:/g, '');
  const passSilId = `sw_pass_sil_${uid}`;
  const passClipId = `sw_pass_clip_${uid}`;

  return (
    <svg className={className} width={width} height={height} viewBox="0 0 60 46" fill="none">
      <defs>
        <path
          id={passSilId}
          d="M11 10 L49 10 Q52 10 52 13 L52 19.4 A3.6 3.6 0 0 0 52 26.6 L52 33 Q52 36 49 36 L11 36 Q8 36 8 33 L8 26.6 A3.6 3.6 0 0 0 8 19.4 L8 13 Q8 10 11 10 Z"
        />
        <clipPath id={passClipId}>
          <use href={`#${passSilId}`} />
        </clipPath>
      </defs>
      <use href={`#${passSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.6" strokeLinejoin="round" strokeLinecap="round" />
      <use href={`#${passSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round" />
      <g clipPath={`url(#${passClipId})`}>
        {/* Left main violet boarding body */}
        <rect x="7" y="9" width="31.5" height="28" fill="#7C3AED" />
        {/* Right cream tear stub */}
        <rect x="38.5" y="9" width="15" height="28" fill="#FFFDF6" />
        {/* Top obsidian header trim */}
        <rect x="7" y="9" width="31.5" height="4.8" fill="#1A1B1E" />
      </g>
      <use href={`#${passSilId}`} stroke="#1A1B1E" strokeWidth="1.5" fill="none" />
      {/* Perforation line */}
      <line x1="38.5" y1="11.5" x2="38.5" y2="34.5" stroke="#C4B5FD" strokeWidth="1.4" strokeDasharray="2.2 2.2" />
      {/* Crisp white jet silhouette taking off */}
      <path
        d="M15.4 26.5 L21.4 23.6 L23.4 17.4 L25.6 17.1 L25.2 22.4 L30.4 20.6 L32 18.4 L33.6 18.2 L32.8 22.1 L34.2 24.4 L32.6 24.9 L30.6 23.3 L25.5 25.1 L26.3 29.8 L24.1 30.1 L21.8 26.2 L16.2 28 Z"
        fill="#FFFFFF"
      />
      {/* Stub gold stamp + barcode stripes */}
      <circle cx="44.2" cy="16.8" r="2.3" fill="#F6CA47" stroke="#1A1B1E" strokeWidth="1" />
      <rect x="41.2" y="21.8" width="6.2" height="1.7" rx="0.85" fill="#1A1B1E" />
      <rect x="41.2" y="25.2" width="4.4" height="1.6" rx="0.8" fill="#7C3AED" />
      <rect x="41.2" y="28.5" width="5.8" height="1.6" rx="0.8" fill="#52525B" />
    </svg>
  );
};

export interface CategoryStickerMeta {
  id: GuideCategory;
  label: string;
  subtitle: string;
  accent: string;
  tint: string;
  shadowRgb: string;
}

export const CATEGORY_STICKER_LIST: ReadonlyArray<CategoryStickerMeta> = [
  {
    id: 'shopping',
    label: '购物',
    subtitle: '商店 · 买手店',
    accent: '#DB2777',
    tint: '#FDF2F8',
    shadowRgb: '219, 39, 119',
  },
  {
    id: 'food',
    label: '美食',
    subtitle: '餐厅 · 咖啡馆',
    accent: '#D97706',
    tint: '#FFFBEB',
    shadowRgb: '217, 119, 6',
  },
  {
    id: 'attraction',
    label: '景点',
    subtitle: '机位 · 地标',
    accent: '#16A34A',
    tint: '#F0FDF4',
    shadowRgb: '22, 163, 74',
  },
  {
    id: 'stay',
    label: '住宿',
    subtitle: '酒店 · 民宿',
    accent: '#2563EB',
    tint: '#EFF6FF',
    shadowRgb: '37, 99, 235',
  },
  {
    id: 'transport',
    label: '交通',
    subtitle: '航班 · 列车',
    accent: '#7C3AED',
    tint: '#F5F3FF',
    shadowRgb: '124, 58, 237',
  },
];

export const CategoryStickerGlyph: React.FC<{
  category: GuideCategory;
  size?: number;
  className?: string;
}> = ({ category, size = 32, className = 'sw-sticker-option-svg' }) => {
  switch (category) {
    case 'shopping':
      return <ShoppingToteStickerSvg width={size} height={Math.round(size * 1.05)} className={className} />;
    case 'food':
      return <RamenBowlStickerSvg width={Math.round(size * 1.05)} height={size} className={className} />;
    case 'attraction':
      return <ToriiShrineStickerSvg width={size} height={Math.round(size * 1.05)} className={className} />;
    case 'stay':
      return <HotelKeyTagStickerSvg width={size} height={Math.round(size * 1.05)} className={className} />;
    case 'transport':
      return <BoardingPassStickerSvg width={Math.round(size * 1.12)} height={Math.round(size * 0.9)} className={className} />;
  }
};

interface CategoryItemDef {
  id: GuideCategory;
  label: string;
  subtitle: string;
  accent: string;
  tint: string;
  hoverBg: string;
  shadowRgb: string;
  renderSticker: () => React.ReactNode;
  onSelect: () => void;
}

interface FloatingStickerOptionProps {
  item: CategoryItemDef;
  index: number;
  isOpen: boolean;
  isRadial: boolean;
  buttonRef: (el: HTMLButtonElement | null) => void;
  onHoverChange: (id: string | null) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
}

const FloatingStickerOption: React.FC<FloatingStickerOptionProps> = ({
  item,
  index,
  isOpen,
  isRadial,
  buttonRef,
  onHoverChange,
  onKeyDown,
}) => {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const magRef = useRef<HTMLDivElement | null>(null);
  const openRef = useRef(isOpen);
  openRef.current = isOpen;

  const simRef = useRef({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    tx: 0,
    ty: 0,
    rafId: null as number | null,
    lastTime: 0,
    acc: 0,
    inside: false,
  });

  useEffect(() => {
    const hoverFineMQ = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reducedMotionMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sim = simRef.current;

    const isActive = () => hoverFineMQ.matches && !reducedMotionMQ.matches;

    const clear = () => {
      sim.x = sim.y = sim.vx = sim.vy = sim.tx = sim.ty = 0;
      if (magRef.current) magRef.current.style.transform = '';
    };

    const apply = () => {
      if (magRef.current) {
        magRef.current.style.transform = `translate3d(${sim.x.toFixed(2)}px, ${sim.y.toFixed(2)}px, 0)`;
      }
    };

    const step = (now: number) => {
      if (!sim.lastTime) sim.lastTime = now;
      const dt = Math.min((now - sim.lastTime) / 1000, 0.05);
      sim.lastTime = now;
      sim.acc += dt;

      while (sim.acc >= SUBSTEP) {
        const ax = (OPT_STIFFNESS * (sim.tx - sim.x) - OPT_DAMPING * sim.vx) / OPT_MASS;
        const ay = (OPT_STIFFNESS * (sim.ty - sim.y) - OPT_DAMPING * sim.vy) / OPT_MASS;
        sim.vx += ax * SUBSTEP;
        sim.vy += ay * SUBSTEP;
        sim.x += sim.vx * SUBSTEP;
        sim.y += sim.vy * SUBSTEP;
        sim.acc -= SUBSTEP;
      }

      apply();

      const settled =
        !sim.inside &&
        Math.abs(sim.tx - sim.x) < 0.02 &&
        Math.abs(sim.ty - sim.y) < 0.02 &&
        Math.abs(sim.vx) < 0.05 &&
        Math.abs(sim.vy) < 0.05;

      if (settled) {
        clear();
        sim.rafId = null;
        sim.lastTime = 0;
        sim.acc = 0;
        return;
      }

      sim.rafId = window.requestAnimationFrame(step);
    };

    const ensureLoop = () => {
      if (sim.rafId === null) {
        sim.lastTime = 0;
        sim.acc = 0;
        sim.rafId = window.requestAnimationFrame(step);
      }
    };

    const updateTarget = (e: PointerEvent) => {
      if (!openRef.current || !isActive() || !slotRef.current) return;
      const rect = slotRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      sim.tx = Math.max(-7, Math.min(7, (e.clientX - cx) * OPT_STRENGTH));
      sim.ty = Math.max(-5, Math.min(5, (e.clientY - cy) * OPT_STRENGTH));
      ensureLoop();
    };

    const slot = slotRef.current;
    if (!slot) return undefined;

    const onEnter = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !openRef.current) return;
      sim.inside = true;
      onHoverChange(item.id);
      updateTarget(e);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !openRef.current) return;
      if (!sim.inside) {
        sim.inside = true;
        onHoverChange(item.id);
      }
      updateTarget(e);
    };

    const onLeave = () => {
      sim.inside = false;
      onHoverChange(null);
      sim.tx = 0;
      sim.ty = 0;
      if (isActive()) {
        ensureLoop();
      } else {
        clear();
      }
    };

    slot.addEventListener('pointerenter', onEnter);
    slot.addEventListener('pointermove', onMove);
    slot.addEventListener('pointerleave', onLeave);

    return () => {
      slot.removeEventListener('pointerenter', onEnter);
      slot.removeEventListener('pointermove', onMove);
      slot.removeEventListener('pointerleave', onLeave);
      if (sim.rafId !== null) {
        window.cancelAnimationFrame(sim.rafId);
        sim.rafId = null;
      }
    };
  }, [item.id, onHoverChange]);

  useEffect(() => {
    if (!isOpen) {
      const sim = simRef.current;
      sim.inside = false;
      sim.tx = 0;
      sim.ty = 0;
      sim.x = 0;
      sim.y = 0;
      sim.vx = 0;
      sim.vy = 0;
      if (sim.rafId !== null) {
        window.cancelAnimationFrame(sim.rafId);
        sim.rafId = null;
      }
      if (magRef.current) magRef.current.style.transform = '';
    }
  }, [isOpen]);

  const styleVars = {
    '--item-idx': index,
    '--cat-accent': item.accent,
    '--cat-tint': item.tint,
    '--cat-hover-bg': item.hoverBg,
    '--cat-shadow-rgb': item.shadowRgb,
  } as React.CSSProperties;

  return (
    <div
      ref={slotRef}
      className="sw-sticker-menu-slot"
      data-slot={index}
      style={styleVars}
    >
      <div ref={magRef} className="sw-sticker-option-mag">
        <button
          ref={buttonRef}
          type="button"
          role="menuitem"
          tabIndex={isOpen ? 0 : -1}
          className="sw-sticker-option-pill"
          data-cat={item.id}
          onFocus={() => onHoverChange(item.id)}
          onBlur={() => onHoverChange(null)}
          onKeyDown={onKeyDown}
          onClick={item.onSelect}
        >
          <span className="sw-sticker-option-art" aria-hidden="true">
            {item.renderSticker()}
          </span>
          <span className="sw-sticker-option-text">
            <span className="sw-sticker-option-label">{item.label}</span>
            <span className="sw-sticker-option-sub">{item.subtitle}</span>
          </span>
          {!isRadial && (
            <span className="sw-sticker-option-go" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                <path
                  d="M2.75 6.5H10.25M7 3.25L10.25 6.5L7 9.75"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          )}
        </button>
      </div>
    </div>
  );
};

export const MagneticStickerAddButton: React.FC<Props> = ({
  onSelectCategory,
  menuLayout = 'dropdown',
}) => {
  const isRadial = menuLayout === 'radial';
  const uid = useId().replace(/:/g, '');
  const menuId = `sw_sticker_menu_${uid}`;
  const [open, setOpen] = useState(false);
  const [engaged, setEngaged] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [hoveredCat, setHoveredCat] = useState<string | null>(null);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null);
  const magZoneRef = useRef<HTMLDivElement | null>(null);
  const carriageRef = useRef<HTMLDivElement | null>(null);
  const trackRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const menuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openRef = useRef(open);
  openRef.current = open;
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const openedViaRef = useRef<'hover' | 'click' | null>(null);
  const openedAtRef = useRef<number>(0);

  const clearHoverTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearHoverTimers();
    };
  }, []);

  // Mutable simulation state (zero React re-renders during 60/120fps spring motion)
  const simRef = useRef({
    btn: { x: 0, y: 0, vx: 0, vy: 0 },
    target: { x: 0, y: 0 },
    lag: { x: 0, y: 0, vx: 0, vy: 0 },
    rafId: null as number | null,
    lastTime: 0,
    accumulator: 0,
    pointerInside: false,
    ensureLoop: () => {},
  });

  useEffect(() => {
    const hoverFineMQ = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reducedMotionMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sim = simRef.current;

    const isMagneticActive = () => hoverFineMQ.matches && !reducedMotionMQ.matches;

    const clearTransforms = () => {
      sim.btn.x = sim.btn.y = sim.btn.vx = sim.btn.vy = 0;
      sim.lag.x = sim.lag.y = sim.lag.vx = sim.lag.vy = 0;
      sim.target.x = sim.target.y = 0;
      if (carriageRef.current) carriageRef.current.style.transform = '';
      for (const cfg of STICKER_CONFIG) {
        const el = trackRefs.current[cfg.key];
        if (el) el.style.transform = '';
      }
    };

    const applyTransforms = () => {
      if (carriageRef.current) {
        carriageRef.current.style.transform = `translate3d(${sim.btn.x.toFixed(2)}px, ${sim.btn.y.toFixed(2)}px, 0)`;
      }
      const diffX = sim.btn.x - sim.lag.x;
      for (const cfg of STICKER_CONFIG) {
        const el = trackRefs.current[cfg.key];
        if (!el) continue;
        const tx = sim.lag.x * cfg.px;
        const ty = sim.lag.y * cfg.py;
        const rawSway = sim.lag.x * (cfg.sway * 0.6) - diffX * (cfg.sway * 1.9);
        const swayDeg = Math.max(-7.5, Math.min(7.5, rawSway));
        el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${swayDeg.toFixed(2)}deg)`;
      }
    };

    const step = (now: number) => {
      if (!sim.lastTime) sim.lastTime = now;
      const dt = Math.min((now - sim.lastTime) / 1000, 0.05);
      sim.lastTime = now;
      sim.accumulator += dt;

      while (sim.accumulator >= SUBSTEP) {
        const ax = (STIFFNESS * (sim.target.x - sim.btn.x) - DAMPING * sim.btn.vx) / MASS;
        const ay = (STIFFNESS * (sim.target.y - sim.btn.y) - DAMPING * sim.btn.vy) / MASS;
        sim.btn.vx += ax * SUBSTEP;
        sim.btn.vy += ay * SUBSTEP;
        sim.btn.x += sim.btn.vx * SUBSTEP;
        sim.btn.y += sim.btn.vy * SUBSTEP;

        const lax = (LAG_K * (sim.btn.x - sim.lag.x) - LAG_C * sim.lag.vx) / LAG_M;
        const lay = (LAG_K * (sim.btn.y - sim.lag.y) - LAG_C * sim.lag.vy) / LAG_M;
        sim.lag.vx += lax * SUBSTEP;
        sim.lag.vy += lay * SUBSTEP;
        sim.lag.x += sim.lag.vx * SUBSTEP;
        sim.lag.y += sim.lag.vy * SUBSTEP;

        sim.accumulator -= SUBSTEP;
      }

      applyTransforms();

      const settled =
        (!sim.pointerInside || openRef.current) &&
        Math.abs(sim.target.x - sim.btn.x) < 0.02 &&
        Math.abs(sim.target.y - sim.btn.y) < 0.02 &&
        Math.abs(sim.btn.vx) < 0.05 &&
        Math.abs(sim.btn.vy) < 0.05 &&
        Math.abs(sim.lag.x) < 0.02 &&
        Math.abs(sim.lag.y) < 0.02 &&
        Math.abs(sim.lag.vx) < 0.05 &&
        Math.abs(sim.lag.vy) < 0.05;

      if (settled) {
        clearTransforms();
        sim.rafId = null;
        sim.lastTime = 0;
        sim.accumulator = 0;
        return;
      }

      sim.rafId = window.requestAnimationFrame(step);
    };

    const ensureLoop = () => {
      if (sim.rafId === null) {
        sim.lastTime = 0;
        sim.accumulator = 0;
        sim.rafId = window.requestAnimationFrame(step);
      }
    };
    sim.ensureLoop = ensureLoop;

    const updateTarget = (e: PointerEvent) => {
      if (!isMagneticActive() || !magZoneRef.current) return;
      if (openRef.current) {
        sim.target.x = 0;
        sim.target.y = 0;
        ensureLoop();
        return;
      }
      const rect = magZoneRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      sim.target.x = (e.clientX - cx) * STRENGTH;
      sim.target.y = (e.clientY - cy) * STRENGTH;
      ensureLoop();
    };

    const zone = magZoneRef.current;
    if (!zone) return undefined;

    const onEnter = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      sim.pointerInside = true;
      updateTarget(e);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (!sim.pointerInside) {
        sim.pointerInside = true;
      }
      updateTarget(e);
    };

    const onLeave = () => {
      sim.pointerInside = false;
      setPressed(false);
      sim.target.x = 0;
      sim.target.y = 0;
      if (isMagneticActive()) {
        ensureLoop();
      } else {
        clearTransforms();
      }
    };

    const onWinPointerUp = () => setPressed(false);

    const onMediaChange = () => {
      if (!isMagneticActive()) {
        if (sim.rafId !== null) {
          window.cancelAnimationFrame(sim.rafId);
          sim.rafId = null;
        }
        clearTransforms();
      }
    };

    zone.addEventListener('pointerenter', onEnter);
    zone.addEventListener('pointermove', onMove);
    zone.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointerup', onWinPointerUp);
    window.addEventListener('pointercancel', onWinPointerUp);
    hoverFineMQ.addEventListener?.('change', onMediaChange);
    reducedMotionMQ.addEventListener?.('change', onMediaChange);

    return () => {
      zone.removeEventListener('pointerenter', onEnter);
      zone.removeEventListener('pointermove', onMove);
      zone.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointerup', onWinPointerUp);
      window.removeEventListener('pointercancel', onWinPointerUp);
      hoverFineMQ.removeEventListener?.('change', onMediaChange);
      reducedMotionMQ.removeEventListener?.('change', onMediaChange);
      if (sim.rafId !== null) {
        window.cancelAnimationFrame(sim.rafId);
        sim.rafId = null;
      }
    };
  }, []);

  // When menu opens, smoothly settle the trigger pill back to exact alignment (0, 0)
  useEffect(() => {
    if (open) {
      const sim = simRef.current;
      sim.target.x = 0;
      sim.target.y = 0;
      const hoverFine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (hoverFine && !reduced) {
        sim.ensureLoop();
      } else if (carriageRef.current) {
        carriageRef.current.style.transform = '';
      }
    } else {
      setHoveredCat(null);
    }
  }, [open]);

  // Outside click & Escape dismissal
  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (e: PointerEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        clearHoverTimers();
        openedViaRef.current = null;
        setOpen(false);
        setEngaged(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        clearHoverTimers();
        openedViaRef.current = null;
        setOpen(false);
        setEngaged(false);
        triggerBtnRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const pickCategory = (category: GuideCategory) => {
    clearHoverTimers();
    openedViaRef.current = null;
    setOpen(false);
    setEngaged(false);
    onSelectCategory(category);
  };

  const handleAnchorPointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (openRef.current || openTimerRef.current !== null) return;
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      openedViaRef.current = 'hover';
      openedAtRef.current = Date.now();
      setEngaged(true);
      setOpen(true);
    }, HOVER_OPEN_DELAY_MS);
  };

  const handleAnchorPointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (openedViaRef.current === 'click') return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      openedViaRef.current = null;
      setOpen(false);
      setEngaged(false);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const handleTriggerClick = () => {
    clearHoverTimers();
    if (!open) {
      openedViaRef.current = 'click';
      openedAtRef.current = Date.now();
      setEngaged(true);
      setOpen(true);
      return;
    }
    if (
      openedViaRef.current === 'hover' &&
      Date.now() - openedAtRef.current < HOVER_TO_CLICK_GRACE_MS
    ) {
      openedViaRef.current = 'click';
      return;
    }
    openedViaRef.current = null;
    setOpen(false);
    setEngaged(false);
  };

  const categories: CategoryItemDef[] = [
    {
      id: 'shopping',
      label: '购物',
      subtitle: '商店 · 买手店',
      accent: '#DB2777',
      tint: '#FDF2F8',
      hoverBg: '#FFFFFF',
      shadowRgb: '219, 39, 119',
      renderSticker: () => (
        <ShoppingToteStickerSvg width={40} height={42} className="sw-sticker-option-svg" />
      ),
      onSelect: () => pickCategory('shopping'),
    },
    {
      id: 'food',
      label: '美食',
      subtitle: '餐厅 · 咖啡馆',
      accent: '#D97706',
      tint: '#FFFBEB',
      hoverBg: '#FFFFFF',
      shadowRgb: '217, 119, 6',
      renderSticker: () => (
        <RamenBowlStickerSvg width={42} height={40} className="sw-sticker-option-svg" />
      ),
      onSelect: () => pickCategory('food'),
    },
    {
      id: 'attraction',
      label: '景点',
      subtitle: '机位 · 地标',
      accent: '#16A34A',
      tint: '#F0FDF4',
      hoverBg: '#FFFFFF',
      shadowRgb: '22, 163, 74',
      renderSticker: () => (
        <ToriiShrineStickerSvg width={39} height={41} className="sw-sticker-option-svg" />
      ),
      onSelect: () => pickCategory('attraction'),
    },
    {
      id: 'stay',
      label: '住宿',
      subtitle: '酒店 · 民宿',
      accent: '#2563EB',
      tint: '#EFF6FF',
      hoverBg: '#FFFFFF',
      shadowRgb: '37, 99, 235',
      renderSticker: () => (
        <HotelKeyTagStickerSvg width={39} height={41} className="sw-sticker-option-svg" />
      ),
      onSelect: () => pickCategory('stay'),
    },
    {
      id: 'transport',
      label: '交通',
      subtitle: '航班 · 列车',
      accent: '#7C3AED',
      tint: '#F5F3FF',
      hoverBg: '#FFFFFF',
      shadowRgb: '124, 58, 237',
      renderSticker: () => (
        <BoardingPassStickerSvg width={43} height={35} className="sw-sticker-option-svg" />
      ),
      onSelect: () => pickCategory('transport'),
    },
  ];

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      clearHoverTimers();
      openedViaRef.current = 'click';
      setEngaged(true);
      setOpen(true);
      const targetIdx = e.key === 'ArrowUp' ? categories.length - 1 : 0;
      window.requestAnimationFrame(() => {
        menuItemRefs.current[targetIdx]?.focus();
      });
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (!open) {
        e.preventDefault();
        clearHoverTimers();
        openedViaRef.current = 'click';
        setEngaged(true);
        setOpen(true);
        window.requestAnimationFrame(() => {
          menuItemRefs.current[0]?.focus();
        });
      }
    }
  };

  const handleItemKeyDown = (idx: number) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || (isRadial && e.key === 'ArrowRight')) {
      e.preventDefault();
      menuItemRefs.current[(idx + 1) % categories.length]?.focus();
    } else if (e.key === 'ArrowUp' || (isRadial && e.key === 'ArrowLeft')) {
      e.preventDefault();
      menuItemRefs.current[(idx - 1 + categories.length) % categories.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      menuItemRefs.current[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      menuItemRefs.current[categories.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      clearHoverTimers();
      openedViaRef.current = null;
      setOpen(false);
      setEngaged(false);
    }
  };

  const catSilId = `sw_cat_sil_${uid}`;
  const catClipId = `sw_cat_clip_${uid}`;
  const ticketSilId = `sw_ticket_sil_${uid}`;

  return (
    <div
      ref={anchorRef}
      className="sw-mag-cta-anchor"
      data-layout={menuLayout}
      data-engaged={engaged ? 'true' : 'false'}
      data-open={open ? 'true' : 'false'}
      data-pressed={pressed ? 'true' : 'false'}
      data-menu-hover={hoveredCat ?? ''}
      onPointerEnter={handleAnchorPointerEnter}
      onPointerLeave={handleAnchorPointerLeave}
    >
      <div ref={magZoneRef} className="sw-mag-zone">
        <div className="sw-mag-stage">
          {/* 3 Bespoke Flat Die-Cut Travel Stickers (behind the flat pill) */}
          <div className="sw-sticker-fan" aria-hidden="true">
            {/* Sticker 1 (Left): Cobalt Editorial Shopping Tote */}
            <div
              ref={(el) => {
                trackRefs.current.bag = el;
              }}
              className="sw-sticker-track"
              data-sticker="bag"
            >
              <span className="sw-sticker-pop" data-sticker="bag">
                <ShoppingToteStickerSvg width={40} height={42} />
              </span>
            </div>

            {/* Sticker 2 (Center — Rest-State Peeker): Butter-Yellow Tabi-Neko Lucky Cat */}
            <div
              ref={(el) => {
                trackRefs.current.cat = el;
              }}
              className="sw-sticker-track"
              data-sticker="cat"
            >
              <span className="sw-sticker-pop" data-sticker="cat">
                <svg className="sw-sticker-svg" width="42" height="39" viewBox="0 0 56 52" fill="none">
                  <defs>
                    <path
                      id={catSilId}
                      d="M11.5 29 C10.5 24 11 19 12.2 11.5 C12.6 8.2 15.2 7.5 17.4 9.6 L21.8 14 C24 13.4 32 13.4 34.2 14 L38.6 9.6 C40.8 7.5 43.4 8.2 43.8 11.5 C45 19 45.5 24 44.5 29 C43.2 37.8 36.8 42.5 28 42.5 C19.2 42.5 12.8 37.8 11.5 29 Z"
                    />
                    <clipPath id={catClipId}>
                      <use href={`#${catSilId}`} />
                    </clipPath>
                  </defs>
                  <use href={`#${catSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.6" strokeLinejoin="round" strokeLinecap="round" />
                  <use href={`#${catSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round" />
                  <use href={`#${catSilId}`} fill="#F6CA47" />
                  <path d="M14.7 18.2 L15.4 11.9 L19.8 15.9 Z" fill="#C44225" stroke="#C44225" strokeWidth="1.4" strokeLinejoin="round" />
                  <path d="M41.3 18.2 L40.6 11.9 L36.2 15.9 Z" fill="#C44225" stroke="#C44225" strokeWidth="1.4" strokeLinejoin="round" />
                  <rect x="23.4" y="14.5" width="2.1" height="4.8" rx="1.05" fill="#D5981D" />
                  <rect x="26.95" y="13.8" width="2.1" height="5.8" rx="1.05" fill="#D5981D" />
                  <rect x="30.5" y="14.5" width="2.1" height="4.8" rx="1.05" fill="#D5981D" />
                  <ellipse cx="28" cy="31.5" rx="12.2" ry="8.2" fill="#FFF8E5" clipPath={`url(#${catClipId})`} />
                  <path d="M19.3 26.2 Q21.5 23.2 23.7 26.2" stroke="#1A1B1E" strokeWidth="2.1" strokeLinecap="round" fill="none" />
                  <path d="M32.3 26.2 Q34.5 23.2 36.7 26.2" stroke="#1A1B1E" strokeWidth="2.1" strokeLinecap="round" fill="none" />
                  <circle cx="16.8" cy="29.6" r="2.6" fill="#F29482" />
                  <circle cx="39.2" cy="29.6" r="2.6" fill="#F29482" />
                  <ellipse cx="28" cy="28.3" rx="1.7" ry="1.25" fill="#C44225" />
                  <path d="M25.2 30.8 Q26.6 32.4 28 30.8 Q29.4 32.4 30.8 30.8" stroke="#1A1B1E" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                  <path d="M18.2 38 Q28 41.2 37.8 38" stroke="#C44225" strokeWidth="3.6" strokeLinecap="round" fill="none" clipPath={`url(#${catClipId})`} />
                  <circle cx="28" cy="39.7" r="3" fill="#FFE066" stroke="#1A1B1E" strokeWidth="1.35" />
                  <circle cx="28" cy="40.3" r="0.75" fill="#1A1B1E" />
                </svg>
              </span>
            </div>

            {/* Sticker 3 (Right): SpotWay Obsidian & Warm Coral Notched Ticket / Stamp */}
            <div
              ref={(el) => {
                trackRefs.current.ticket = el;
              }}
              className="sw-sticker-track"
              data-sticker="ticket"
            >
              <span className="sw-sticker-pop" data-sticker="ticket">
                <svg className="sw-sticker-svg" width="45" height="33" viewBox="0 0 60 44" fill="none">
                  <defs>
                    <path
                      id={ticketSilId}
                      d="M12 10 L48 10 Q51 10 51 13 L51 18.6 A3.4 3.4 0 0 0 51 25.4 L51 31 Q51 34 48 34 L12 34 Q9 34 9 31 L9 25.4 A3.4 3.4 0 0 0 9 18.6 L9 13 Q9 10 12 10 Z"
                    />
                  </defs>
                  <use href={`#${ticketSilId}`} fill="#D4D4D8" stroke="#D4D4D8" strokeWidth="7.6" strokeLinejoin="round" strokeLinecap="round" />
                  <use href={`#${ticketSilId}`} fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round" />
                  <use href={`#${ticketSilId}`} fill="#1A1B1E" />
                  <rect x="14" y="13.5" width="32" height="17" rx="2" fill="#FFF9F6" />
                  <line x1="36.2" y1="14" x2="36.2" y2="30" stroke="#D4D4D8" strokeWidth="1.3" strokeDasharray="2.1 2.1" />
                  <path d="M17.6 17.7 Q25 19.3 32.4 17.7" stroke="#C44225" strokeWidth="2.1" strokeLinecap="round" fill="none" />
                  <line x1="19.3" y1="21.1" x2="30.7" y2="21.1" stroke="#C44225" strokeWidth="1.65" strokeLinecap="round" />
                  <line x1="21.7" y1="18.7" x2="21.3" y2="27.5" stroke="#1A1B1E" strokeWidth="1.85" strokeLinecap="round" />
                  <line x1="28.3" y1="18.7" x2="28.7" y2="27.5" stroke="#1A1B1E" strokeWidth="1.85" strokeLinecap="round" />
                  <rect x="24.2" y="18.5" width="1.6" height="2.7" rx="0.4" fill="#C44225" />
                  <circle cx="41.1" cy="18.2" r="2.35" fill="#C44225" />
                  <rect x="38.8" y="22.8" width="4.8" height="1.65" rx="0.8" fill="#1A1B1E" />
                  <rect x="38.8" y="25.9" width="3.5" height="1.65" rx="0.8" fill="#52525B" />
                </svg>
              </span>
            </div>
          </div>

          {/* 100% Flat Modern BeUI Magnetic Pill */}
          <div ref={carriageRef} className="sw-mag-carriage">
            <button
              ref={triggerBtnRef}
              type="button"
              className="sw-mag-add-btn"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls={menuId}
              onPointerDown={(e) => {
                if (e.pointerType !== 'touch') setPressed(true);
              }}
              onKeyDown={handleTriggerKeyDown}
              onClick={handleTriggerClick}
            >
              <span className="sw-mag-add-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path
                    d="M7 2.5V11.5M2.5 7H11.5"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              <span className="sw-mag-add-label">新增</span>
              {!isRadial && (
                <span className="sw-mag-add-caret" aria-hidden="true">
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <path
                      d="M2.25 3.65L5 6.4L7.75 3.65"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Floating Flat Die-Cut Sticker Capsule Menu (Zero Corporate Box Chrome) */}
      <div
        id={menuId}
        className="sw-sticker-menu-dock"
        role="menu"
        aria-label="新增清单类型"
        aria-hidden={!open}
        data-layout={menuLayout}
        data-open={open ? 'true' : 'false'}
      >
        {categories.map((item, idx) => (
          <FloatingStickerOption
            key={item.id}
            item={item}
            index={idx}
            isOpen={open}
            isRadial={isRadial}
            buttonRef={(el) => {
              menuItemRefs.current[idx] = el;
            }}
            onHoverChange={setHoveredCat}
            onKeyDown={handleItemKeyDown(idx)}
          />
        ))}
      </div>
    </div>
  );
};
