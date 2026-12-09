"use client";

import React from 'react';

/**
 * Pure architectural & cartographic vector geometry for EmptyState surfaces.
 * Strictly mathematical primitives (grids, vernier ticks, azimuth arcs, geodesic nodes)
 * styled with BeUI Graphite-on-Neutral CSS semantic tokens.
 */

export const CatalogDatumDiagram: React.FC = () => (
  <div className="sw-empty-diagram-wrap" aria-hidden="true">
    <svg
      className="sw-empty-diagram"
      width="144"
      height="92"
      viewBox="0 0 144 92"
      fill="none"
      focusable="false"
    >
      {/* Survey sheet & orthogonal coordinate grid */}
      <rect
        x="8"
        y="8"
        width="128"
        height="76"
        rx="6"
        fill="var(--card)"
        stroke="var(--border-strong)"
        strokeWidth="1"
      />
      <line x1="40" y1="9" x2="40" y2="83" stroke="var(--border)" strokeWidth="1" />
      <line x1="72" y1="9" x2="72" y2="83" stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="2 3" />
      <line x1="104" y1="9" x2="104" y2="83" stroke="var(--border)" strokeWidth="1" />
      <line x1="9" y1="28" x2="135" y2="28" stroke="var(--border)" strokeWidth="1" />
      <line x1="9" y1="46" x2="135" y2="46" stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="2 3" />
      <line x1="9" y1="64" x2="135" y2="64" stroke="var(--border)" strokeWidth="1" />

      {/* Precision corner registration L-marks */}
      <path d="M14 21V14H21" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />
      <path d="M123 14H130V21" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />
      <path d="M14 71V78H21" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />
      <path d="M123 78H130V71" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />

      {/* Concentric datum ring & upper azimuth arc */}
      <circle
        cx="72"
        cy="46"
        r="22"
        stroke="var(--foreground)"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
      <path
        d="M56.4 30.4A22 22 0 0 1 87.6 30.4"
        stroke="var(--foreground)"
        strokeWidth="1.35"
        strokeLinecap="butt"
      />

      {/* Cardinal vernier ticks */}
      <line x1="72" y1="19" x2="72" y2="25" stroke="var(--foreground)" strokeWidth="1.25" />
      <line x1="72" y1="67" x2="72" y2="73" stroke="var(--foreground)" strokeWidth="1.25" />
      <line x1="45" y1="46" x2="51" y2="46" stroke="var(--foreground)" strokeWidth="1.25" />
      <line x1="93" y1="46" x2="99" y2="46" stroke="var(--foreground)" strokeWidth="1.25" />

      {/* Secondary backup vectors & nodes */}
      <line
        x1="72"
        y1="46"
        x2="40"
        y2="60"
        stroke="var(--foreground)"
        strokeOpacity="0.42"
        strokeWidth="1"
        strokeDasharray="3 3"
      />
      <line
        x1="72"
        y1="46"
        x2="104"
        y2="32"
        stroke="var(--foreground)"
        strokeOpacity="0.42"
        strokeWidth="1"
        strokeDasharray="3 3"
      />
      <circle cx="40" cy="60" r="3" fill="var(--background)" stroke="var(--foreground)" strokeWidth="1.35" />
      <circle cx="104" cy="32" r="3" fill="var(--background)" stroke="var(--foreground)" strokeWidth="1.35" />

      {/* Focal primary coordinate datum (Graphite) */}
      <circle
        cx="72"
        cy="46"
        r="9"
        stroke="var(--primary)"
        strokeOpacity="0.35"
        strokeWidth="1.2"
      />
      <circle cx="72" cy="46" r="4.5" fill="var(--primary)" />
    </svg>
  </div>
);

export const FilterReticleDiagram: React.FC = () => (
  <div className="sw-empty-diagram-wrap" aria-hidden="true">
    <svg
      className="sw-empty-diagram"
      width="144"
      height="92"
      viewBox="0 0 144 92"
      fill="none"
      focusable="false"
    >
      <rect
        x="8"
        y="8"
        width="128"
        height="76"
        rx="6"
        fill="var(--card)"
        stroke="var(--border-strong)"
        strokeWidth="1"
      />

      {/* Vernier axis hairlines & graduated scale ticks */}
      <line x1="20" y1="46" x2="124" y2="46" stroke="var(--border-strong)" strokeWidth="1" />
      <line x1="72" y1="16" x2="72" y2="76" stroke="var(--border-strong)" strokeWidth="1" />
      <line x1="32" y1="43" x2="32" y2="49" stroke="var(--muted-foreground)" strokeWidth="1" />
      <line x1="44" y1="44" x2="44" y2="48" stroke="var(--muted-foreground)" strokeWidth="1" />
      <line x1="100" y1="44" x2="100" y2="48" stroke="var(--muted-foreground)" strokeWidth="1" />
      <line x1="112" y1="43" x2="112" y2="49" stroke="var(--muted-foreground)" strokeWidth="1" />

      {/* Outer dashed sector ring & inner optical reticle */}
      <circle
        cx="72"
        cy="46"
        r="27"
        stroke="var(--border-strong)"
        strokeWidth="1"
        strokeDasharray="3 3"
      />
      <circle cx="72" cy="46" r="16" stroke="var(--foreground)" strokeWidth="1.25" />

      {/* Precision quadrant brackets */}
      <path d="M52 33V27H58" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />
      <path d="M86 27H92V33" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />
      <path d="M52 59V65H58" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />
      <path d="M86 65H92V59" stroke="var(--foreground)" strokeWidth="1.25" strokeLinecap="square" />

      {/* Off-sector candidate points outside current filter window */}
      <circle cx="34" cy="26" r="2.5" fill="var(--muted-foreground)" />
      <circle cx="110" cy="28" r="2.5" fill="var(--muted-foreground)" />
      <circle cx="106" cy="66" r="2.5" fill="var(--muted-foreground)" />

      {/* Unpopulated hollow focal ring */}
      <circle cx="72" cy="46" r="4" fill="var(--card)" stroke="var(--primary)" strokeWidth="1.6" />
    </svg>
  </div>
);

export const RouteSheetDiagram: React.FC = () => (
  <div className="sw-empty-diagram-wrap" aria-hidden="true">
    <svg
      className="sw-empty-diagram"
      width="152"
      height="94"
      viewBox="0 0 152 94"
      fill="none"
      focusable="false"
    >
      {/* Architectural daily route plotting sheet */}
      <rect
        x="6"
        y="6"
        width="140"
        height="82"
        rx="6"
        fill="var(--card)"
        stroke="var(--border-strong)"
        strokeWidth="1"
      />
      <line x1="38" y1="7" x2="38" y2="74" stroke="var(--border)" strokeWidth="1" />
      <line x1="76" y1="7" x2="76" y2="74" stroke="var(--border)" strokeWidth="1" />
      <line x1="114" y1="7" x2="114" y2="74" stroke="var(--border)" strokeWidth="1" />
      <line x1="7" y1="28" x2="145" y2="28" stroke="var(--border)" strokeWidth="1" />
      <line x1="7" y1="50" x2="145" y2="50" stroke="var(--border)" strokeWidth="1" />

      {/* Compass azimuth calibration arc in upper-right sector */}
      <path
        d="M104 17A24 24 0 0 1 131 41"
        stroke="var(--foreground)"
        strokeOpacity="0.28"
        strokeWidth="1.15"
      />
      <line x1="118" y1="21" x2="121" y2="18" stroke="var(--foreground)" strokeOpacity="0.45" strokeWidth="1.1" />
      <line x1="127" y1="30" x2="130" y2="28" stroke="var(--foreground)" strokeOpacity="0.45" strokeWidth="1.1" />

      {/* Geodesic route polyline awaiting scheduled stops */}
      <path
        d="M38 56L76 30L114 44"
        stroke="var(--foreground)"
        strokeWidth="1.5"
        strokeDasharray="4 4"
      />

      {/* Anchor node 1 (Graphite) + awaiting waypoint nodes 2 & 3 */}
      <circle
        cx="38"
        cy="56"
        r="8.5"
        stroke="var(--primary)"
        strokeOpacity="0.35"
        strokeWidth="1.2"
      />
      <circle cx="38" cy="56" r="4.5" fill="var(--primary)" />
      <circle cx="76" cy="30" r="4.25" fill="var(--background)" stroke="var(--foreground)" strokeWidth="1.5" />
      <circle cx="114" cy="44" r="4.25" fill="var(--background)" stroke="var(--foreground)" strokeWidth="1.5" />

      {/* Bottom chronological scale rule */}
      <line x1="20" y1="74" x2="132" y2="74" stroke="var(--border-strong)" strokeWidth="1" />
      <line x1="38" y1="71" x2="38" y2="77" stroke="var(--primary)" strokeWidth="1.35" />
      <line x1="57" y1="72.5" x2="57" y2="75.5" stroke="var(--muted-foreground)" strokeWidth="1" />
      <line x1="76" y1="71" x2="76" y2="77" stroke="var(--foreground)" strokeWidth="1.25" />
      <line x1="95" y1="72.5" x2="95" y2="75.5" stroke="var(--muted-foreground)" strokeWidth="1" />
      <line x1="114" y1="71" x2="114" y2="77" stroke="var(--foreground)" strokeWidth="1.25" />
    </svg>
  </div>
);

export const ItinerarySheetDiagram: React.FC = () => (
  <div className="sw-empty-diagram-wrap" aria-hidden="true">
    <svg
      className="sw-empty-diagram"
      width="152"
      height="96"
      viewBox="0 0 152 96"
      fill="none"
      focusable="false"
    >
      {/* Architectural daily itinerary sheet */}
      <rect
        x="6"
        y="6"
        width="140"
        height="84"
        rx="8"
        fill="var(--card)"
        stroke="var(--border-strong)"
        strokeWidth="1"
      />

      {/* Subtle chronological horizontal guides */}
      <line x1="20" y1="31" x2="134" y2="31" stroke="var(--border)" strokeWidth="1" />
      <line x1="20" y1="53" x2="134" y2="53" stroke="var(--border)" strokeWidth="1" />
      <line x1="20" y1="75" x2="134" y2="75" stroke="var(--border)" strokeWidth="1" />

      {/* Vertical timeline spine */}
      <line
        x1="34"
        y1="22"
        x2="34"
        y2="76"
        stroke="var(--foreground)"
        strokeOpacity="0.26"
        strokeWidth="1.35"
        strokeDasharray="3 3"
      />

      {/* Stop 1: SpotWay warm coral origin anchor + primary card bar */}
      <circle
        cx="34"
        cy="24"
        r="7"
        fill="#E85D3F"
        fillOpacity="0.14"
      />
      <circle cx="34" cy="24" r="3.6" fill="#E85D3F" />
      <rect
        x="48"
        y="16"
        width="82"
        height="16"
        rx="4"
        fill="var(--background)"
        stroke="var(--foreground)"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
      <rect x="55" y="21.5" width="32" height="3" rx="1.5" fill="var(--foreground)" fillOpacity="0.72" />
      <rect x="55" y="26.5" width="18" height="2" rx="1" fill="var(--muted-foreground)" fillOpacity="0.55" />
      <rect x="112" y="21.5" width="12" height="3" rx="1.5" fill="#E85D3F" fillOpacity="0.65" />

      {/* Stop 2: Hollow awaiting node + subtle outline slot */}
      <circle
        cx="34"
        cy="47"
        r="3.5"
        fill="var(--background)"
        stroke="var(--foreground)"
        strokeOpacity="0.52"
        strokeWidth="1.4"
      />
      <rect
        x="48"
        y="39"
        width="74"
        height="16"
        rx="4"
        fill="var(--background)"
        stroke="var(--border-strong)"
        strokeWidth="1"
        strokeDasharray="3 2.5"
      />
      <rect x="55" y="45.5" width="26" height="2.6" rx="1.3" fill="var(--muted-foreground)" fillOpacity="0.45" />

      {/* Stop 3: Hollow awaiting node + compact slot */}
      <circle
        cx="34"
        cy="70"
        r="3.5"
        fill="var(--background)"
        stroke="var(--foreground)"
        strokeOpacity="0.34"
        strokeWidth="1.4"
      />
      <rect
        x="48"
        y="62"
        width="56"
        height="16"
        rx="4"
        fill="var(--background)"
        stroke="var(--border-strong)"
        strokeOpacity="0.72"
        strokeWidth="1"
        strokeDasharray="3 2.5"
      />
      <rect x="55" y="68.5" width="20" height="2.6" rx="1.3" fill="var(--muted-foreground)" fillOpacity="0.32" />
    </svg>
  </div>
);

/**
 * Full-bleed Swiss/Japanese archival topographic map plate for empty Route Map states.
 * Pure cartographic vector geometry (contours, graticule, river vein, ghost route spline,
 * SpotWay warm-coral origin beacon) — zero fake city names or placeholder coordinates.
 */
export const CartographicEmptyPlate: React.FC = () => (
  <svg
    className="sw-map-empty-plate"
    viewBox="0 0 560 520"
    preserveAspectRatio="xMidYMid slice"
    fill="none"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <radialGradient id="sw_atlas_paper" cx="50%" cy="46%" r="68%">
        <stop offset="0%" stopColor="#FDFDFD" />
        <stop offset="68%" stopColor="#F7F7F9" />
        <stop offset="100%" stopColor="#EFEFF3" />
      </radialGradient>
      <linearGradient id="sw_atlas_route_fade" x1="108" y1="388" x2="444" y2="112" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#E85D3F" stopOpacity="0.62" />
        <stop offset="32%" stopColor="#1A1B1E" stopOpacity="0.32" />
        <stop offset="100%" stopColor="#1A1B1E" stopOpacity="0.2" />
      </linearGradient>
    </defs>

    {/* Layer 1: Archival map paper wash */}
    <rect width="560" height="520" fill="url(#sw_atlas_paper)" />

    {/* Layer 2: Fine survey graticule */}
    <g stroke="#1A1B1E" strokeOpacity="0.045" strokeWidth="1">
      <line x1="80" y1="0" x2="80" y2="520" />
      <line x1="180" y1="0" x2="180" y2="520" />
      <line x1="280" y1="0" x2="280" y2="520" />
      <line x1="380" y1="0" x2="380" y2="520" />
      <line x1="480" y1="0" x2="480" y2="520" />
      <line x1="0" y1="86" x2="560" y2="86" />
      <line x1="0" y1="186" x2="560" y2="186" />
      <line x1="0" y1="286" x2="560" y2="286" />
      <line x1="0" y1="386" x2="560" y2="386" />
      <line x1="0" y1="466" x2="560" y2="466" />
    </g>

    {/* Crisp surveyor intersection crosshairs */}
    <g stroke="#1A1B1E" strokeOpacity="0.16" strokeWidth="1" strokeLinecap="round">
      <path d="M76 86H84M80 82V90" />
      <path d="M276 86H284M280 82V90" />
      <path d="M476 186H484M480 182V190" />
      <path d="M176 386H184M180 382V390" />
      <path d="M376 386H384M380 382V390" />
      <path d="M76 466H84M80 462V470" />
    </g>

    {/* Layer 3: Subtle soft waterway ribbon */}
    <path
      d="M-24 316 C 62 292, 134 328, 226 308 C 324 286, 404 228, 584 246"
      stroke="#DFE3EA"
      strokeOpacity="0.58"
      strokeWidth="12"
      strokeLinecap="round"
    />
    <path
      d="M-24 316 C 62 292, 134 328, 226 308 C 324 286, 404 228, 584 246"
      stroke="#1A1B1E"
      strokeOpacity="0.06"
      strokeWidth="1"
    />

    {/* Layer 4: Organic topographic contour reliefs (Upper-left ridge & lower-right hillock) */}
    <g stroke="#1A1B1E" fill="none">
      {/* Upper-left ridge */}
      <path
        d="M-40 168 C 28 198, 128 194, 186 142 C 232 100, 236 28, 198 -24"
        strokeOpacity="0.055"
        strokeWidth="1"
      />
      <path
        d="M-24 134 C 34 158, 112 152, 156 108 C 194 70, 196 14, 166 -22"
        strokeOpacity="0.075"
        strokeWidth="1.1"
      />
      <path
        d="M-10 98 C 36 118, 92 110, 124 78 C 150 52, 152 10, 128 -16"
        strokeOpacity="0.06"
        strokeWidth="1"
      />
      <path
        d="M8 62 C 38 74, 72 68, 92 48 C 106 34, 108 8, 92 -8"
        strokeOpacity="0.05"
        strokeWidth="1"
      />

      {/* Lower-right relief */}
      <path
        d="M284 540 C 304 454, 368 380, 456 352 C 508 335, 548 336, 586 348"
        strokeOpacity="0.055"
        strokeWidth="1"
      />
      <path
        d="M328 540 C 346 472, 398 412, 472 388 C 516 374, 550 376, 584 386"
        strokeOpacity="0.08"
        strokeWidth="1.15"
      />
      <path
        d="M374 540 C 390 488, 430 444, 488 424 C 522 412, 552 414, 582 422"
        strokeOpacity="0.06"
        strokeWidth="1"
      />
      <path
        d="M424 538 C 436 502, 464 472, 504 458 C 530 449, 556 452, 578 458"
        strokeOpacity="0.05"
        strokeWidth="1"
      />

      {/* Gentle secondary valley contour (top-right edge) */}
      <path
        d="M378 -18 C 392 42, 444 92, 514 106 C 542 112, 564 110, 582 106"
        strokeOpacity="0.05"
        strokeWidth="1"
      />
      <path
        d="M422 -14 C 434 28, 474 64, 526 74 C 548 78, 566 77, 582 74"
        strokeOpacity="0.065"
        strokeWidth="1"
      />
    </g>

    {/* Layer 5: Sweeping ghost dashed route framing the focal capsule */}
    <path
      className="sw-map-plate-route"
      d="M 106 396 C 142 326, 152 204, 232 162 C 308 122, 376 154, 442 114"
      stroke="url(#sw_atlas_route_fade)"
      strokeWidth="1.75"
      strokeDasharray="5 5.5"
      strokeLinecap="round"
    />

    {/* Subtle azimuth calibration arc near horizon waypoint */}
    <path
      d="M 416 94 A 34 34 0 0 1 464 138"
      stroke="#1A1B1E"
      strokeOpacity="0.16"
      strokeWidth="1"
      strokeDasharray="2 3"
    />

    {/* Waypoint 1 (Origin): SpotWay signature warm coral beacon */}
    <g transform="translate(106, 396)">
      <circle
        className="sw-map-plate-pulse"
        cx="0"
        cy="0"
        r="16"
        fill="#E85D3F"
        fillOpacity="0.12"
      />
      <circle
        cx="0"
        cy="0"
        r="9"
        fill="#FFFFFF"
        stroke="#E85D3F"
        strokeOpacity="0.4"
        strokeWidth="1.25"
      />
      <circle cx="0" cy="0" r="4.5" fill="#E85D3F" />
    </g>

    {/* Waypoint 2 (Mid-route hollow node) */}
    <g transform="translate(232, 162)">
      <circle
        cx="0"
        cy="0"
        r="7.5"
        fill="#FFFFFF"
        stroke="#1A1B1E"
        strokeOpacity="0.34"
        strokeWidth="1.5"
      />
      <circle cx="0" cy="0" r="2.2" fill="#1A1B1E" fillOpacity="0.52" />
    </g>

    {/* Waypoint 3 (Horizon target node) */}
    <g transform="translate(442, 114)">
      <circle
        cx="0"
        cy="0"
        r="8"
        fill="#FFFFFF"
        stroke="#1A1B1E"
        strokeOpacity="0.28"
        strokeWidth="1.4"
        strokeDasharray="3 2.5"
      />
      <circle cx="0" cy="0" r="2.5" fill="#E85D3F" fillOpacity="0.72" />
    </g>
  </svg>
);
