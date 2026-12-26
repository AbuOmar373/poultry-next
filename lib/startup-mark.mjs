// Inline, static artwork so both entry points can paint it before scripts or images load.
export const startupMark = `<svg viewBox="0 0 240 240" width="216" height="216" aria-hidden="true" fill="none">
  <defs>
    <path id="startup-chart" d="m95 137 17-17 14 10 19-25" pathLength="100"/>
    <radialGradient id="startup-shell" cx="30%" cy="18%" r="82%">
      <stop stop-color="#509574"/>
      <stop offset=".58" stop-color="#26634c"/>
      <stop offset="1" stop-color="#123e32"/>
    </radialGradient>
    <linearGradient id="startup-trail">
      <stop stop-color="#247356" stop-opacity="0"/>
      <stop offset="1" stop-color="#247356"/>
    </linearGradient>
    <linearGradient id="startup-gold">
      <stop stop-color="#fff2cb"/>
      <stop offset="1" stop-color="#f2bd64"/>
    </linearGradient>
    <radialGradient id="startup-shadow">
      <stop stop-color="#194f39" stop-opacity=".21"/>
      <stop offset="1" stop-color="#194f39" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <circle cx="120" cy="120" r="110" fill="#e6efe3" fill-opacity=".42"/>
  <circle cx="120" cy="120" r="94" fill="#fff" fill-opacity=".78" stroke="#d4e5d8" stroke-width="2"/>
  <g class="startup-orbit">
    <path d="M26 120a94 94 0 0 1 160.47-66.47" stroke="url(#startup-trail)" stroke-width="3.5"/>
    <circle cx="186.47" cy="53.53" r="5.5" fill="#247356" stroke="#fff" stroke-width="2"/>
    <path d="M120 214a94 94 0 0 1-66.47-27.53" stroke="#dfac55" stroke-width="3.5" stroke-linecap="round"/>
  </g>
  <ellipse cx="120" cy="183" rx="44" ry="7" fill="url(#startup-shadow)"/>
  <g class="startup-egg">
    <path d="M120 61c-23 0-46 43-46 67a46 46 0 0 0 92 0c0-24-23-67-46-67Z" fill="url(#startup-shell)"/>
    <path d="M89 105q8-23 24-33" stroke="#fff" stroke-opacity=".32" stroke-width="4" stroke-linecap="round"/>
    <g stroke-linecap="round" stroke-linejoin="round" stroke-width="7">
      <use href="#startup-chart" stroke="url(#startup-gold)"/>
      <use href="#startup-chart" class="startup-glint" stroke="white" stroke-dasharray="16 100" opacity="0"/>
    </g>
    <circle cx="145" cy="105" r="6" fill="#f5c474"/>
  </g>
</svg>`;
