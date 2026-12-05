import { nanoid } from "nanoid";
import type {
  BublaDocument,
  BublaLocale,
  CharacterSheet,
  ComicBubble,
  ComicPanel,
} from "../types/comic";
import {
  buildLayoutFrameTree,
  createBlankDocument,
  createDefaultStyleOptions,
  DEFAULT_IMAGE_TRANSFORM,
  getComicTheme,
} from "./presets";

export { createBlankDocument };

export type StarterComicId =
  | "illustrated-science"
  | "wordless-first-aid"
  | "coloring-fable"
  | "worksheet-dialogue";

export interface StarterComicMeta {
  id: StarterComicId;
  workflow: "illustrated" | "wordless" | "coloring" | "worksheet";
  panelCount: number;
  recommendedGrades: string;
}

export const STARTER_COMICS: readonly StarterComicMeta[] = Object.freeze([
  Object.freeze({
    id: "illustrated-science",
    workflow: "illustrated",
    panelCount: 6,
    recommendedGrades: "4–7",
  }),
  Object.freeze({
    id: "wordless-first-aid",
    workflow: "wordless",
    panelCount: 4,
    recommendedGrades: "3–8",
  }),
  Object.freeze({
    id: "coloring-fable",
    workflow: "coloring",
    panelCount: 4,
    recommendedGrades: "1–4",
  }),
  Object.freeze({
    id: "worksheet-dialogue",
    workflow: "worksheet",
    panelCount: 6,
    recommendedGrades: "3–6",
  }),
]);

function svgDataUri(viewBox: string, body: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="100%" height="100%">${body}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ---------------------------------------------------------------------------
// Crisp Franco-Belgian ligne-claire inline SVG illustrations (text-free!)
// ---------------------------------------------------------------------------

const PHOTOSYNTHESIS_ART: readonly string[] = [
  // Panel 1: Warm sun shining down on a potted green sprout in a classroom window
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#e0f2fe"/>
    <rect y="270" width="400" height="110" fill="#fef3c7"/>
    <line x1="0" y1="270" x2="400" y2="270" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="325" cy="75" r="42" fill="#facc15" stroke="#1e1b18" stroke-width="3"/>
    <g stroke="#f59e0b" stroke-width="4" stroke-linecap="round">
      <line x1="265" y1="75" x2="245" y2="75"/>
      <line x1="280" y1="115" x2="255" y2="140"/>
      <line x1="325" y1="130" x2="325" y2="155"/>
      <line x1="280" y1="35" x2="262" y2="18"/>
    </g>
    <polygon points="150,275 250,275 235,345 165,345" fill="#d97706" stroke="#1e1b18" stroke-width="3" stroke-linejoin="round"/>
    <rect x="142" y="260" width="116" height="18" rx="4" fill="#ea580c" stroke="#1e1b18" stroke-width="3"/>
    <path d="M200 260 C200 215, 200 185, 200 160" fill="none" stroke="#15803d" stroke-width="7" stroke-linecap="round"/>
    <path d="M200 215 C160 205, 145 170, 175 160 C195 155, 205 185, 200 215 Z" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <path d="M200 195 C242 185, 260 150, 228 140 C208 135, 196 168, 200 195 Z" fill="#4ade80" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="95" cy="245" r="28" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M67 240 C70 212, 120 212, 123 240" fill="#7c2d12" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="88" cy="246" r="3" fill="#1e1b18"/>
    <circle cx="105" cy="246" r="3" fill="#1e1b18"/>
    <path d="M90 258 Q97 264 104 258" fill="none" stroke="#1e1b18" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M62 345 C65 292, 125 292, 128 345 Z" fill="#2563eb" stroke="#1e1b18" stroke-width="3"/>
    `,
  ),
  // Panel 2: Underground cross-section showing roots absorbing sparkling blue water droplets
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="110" fill="#dcfce7"/>
    <rect y="110" width="400" height="270" fill="#92400e"/>
    <rect y="110" width="400" height="36" fill="#78350f"/>
    <line x1="0" y1="110" x2="400" y2="110" stroke="#1e1b18" stroke-width="3"/>
    <path d="M200 20 L200 130" stroke="#16a34a" stroke-width="10" stroke-linecap="round"/>
    <path d="M200 120 C180 175, 145 215, 105 265" fill="none" stroke="#fde68a" stroke-width="7" stroke-linecap="round"/>
    <path d="M200 120 C215 185, 250 225, 295 275" fill="none" stroke="#fde68a" stroke-width="7" stroke-linecap="round"/>
    <path d="M200 120 C198 195, 195 255, 200 325" fill="none" stroke="#fde68a" stroke-width="8" stroke-linecap="round"/>
    <path d="M155 205 C135 220, 125 245, 145 280" fill="none" stroke="#fcd34d" stroke-width="4" stroke-linecap="round"/>
    <path d="M245 210 C268 230, 275 260, 250 295" fill="none" stroke="#fcd34d" stroke-width="4" stroke-linecap="round"/>
    <g fill="#38bdf8" stroke="#1e1b18" stroke-width="2.5">
      <path d="M90 295 C90 278, 105 278, 105 295 C105 304, 90 304, 90 295 Z"/>
      <path d="M165 330 C165 313, 180 313, 180 330 C180 339, 165 339, 165 330 Z"/>
      <path d="M275 315 C275 298, 290 298, 290 315 C290 324, 275 324, 275 315 Z"/>
      <path d="M315 240 C315 223, 330 223, 330 240 C330 249, 315 249, 315 240 Z"/>
      <path d="M120 225 C120 208, 135 208, 135 225 C135 234, 120 234, 120 225 Z"/>
    </g>
    `,
  ),
  // Panel 3: Magnified leaf underside with stomata breathing in gentle air swirls
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#ecfeff"/>
    <path d="M40 240 C80 120, 290 110, 360 225 C300 320, 105 335, 40 240 Z" fill="#4ade80" stroke="#1e1b18" stroke-width="3.5"/>
    <path d="M52 240 C145 215, 250 212, 348 225" fill="none" stroke="#15803d" stroke-width="4"/>
    <circle cx="210" cy="225" r="78" fill="#bbf7d0" stroke="#1e1b18" stroke-width="4"/>
    <ellipse cx="195" cy="225" rx="16" ry="34" fill="#16a34a" stroke="#1e1b18" stroke-width="3"/>
    <ellipse cx="225" cy="225" rx="16" ry="34" fill="#16a34a" stroke="#1e1b18" stroke-width="3"/>
    <ellipse cx="210" cy="225" rx="7" ry="22" fill="#064e3b"/>
    <g fill="#94a3b8" stroke="#1e1b18" stroke-width="2">
      <circle cx="115" cy="310" r="10"/>
      <circle cx="145" cy="290" r="8"/>
      <circle cx="295" cy="300" r="10"/>
      <circle cx="268" cy="276" r="8"/>
    </g>
    <path d="M122 302 Q155 268 188 242" fill="none" stroke="#0284c7" stroke-width="3" stroke-dasharray="6 5" stroke-linecap="round"/>
    <path d="M290 292 Q265 262 232 242" fill="none" stroke="#0284c7" stroke-width="3" stroke-dasharray="6 5" stroke-linecap="round"/>
    `,
  ),
  // Panel 4: Leaf cell chloroplast workshop glowing with solar energy
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#fef9c3"/>
    <rect x="42" y="128" width="316" height="214" rx="44" fill="#dcfce7" stroke="#15803d" stroke-width="8"/>
    <rect x="54" y="140" width="292" height="190" rx="34" fill="#bbf7d0" stroke="#1e1b18" stroke-width="3"/>
    <ellipse cx="145" cy="215" rx="58" ry="34" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <ellipse cx="260" cy="260" rx="58" ry="34" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <g fill="#15803d" stroke="#1e1b18" stroke-width="2">
      <rect x="115" y="200" width="26" height="9" rx="4"/>
      <rect x="115" y="212" width="26" height="9" rx="4"/>
      <rect x="150" y="204" width="26" height="9" rx="4"/>
      <rect x="150" y="216" width="26" height="9" rx="4"/>
      <rect x="230" y="246" width="26" height="9" rx="4"/>
      <rect x="230" y="258" width="26" height="9" rx="4"/>
      <rect x="266" y="250" width="26" height="9" rx="4"/>
      <rect x="266" y="262" width="26" height="9" rx="4"/>
    </g>
    <polygon points="295,120 265,175 288,175 268,218 320,160 296,160" fill="#facc15" stroke="#1e1b18" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="105" cy="292" r="14" fill="#38bdf8" stroke="#1e1b18" stroke-width="2.5"/>
    <circle cx="138" cy="300" r="10" fill="#94a3b8" stroke="#1e1b18" stroke-width="2.5"/>
    `,
  ),
  // Panel 5: Golden energy crystals flowing through the plant stem to grow buds
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#f0fdf4"/>
    <rect x="175" y="95" width="50" height="285" fill="#4ade80" stroke="#1e1b18" stroke-width="3.5"/>
    <line x1="200" y1="95" x2="200" y2="380" stroke="#15803d" stroke-width="2.5" stroke-dasharray="8 6"/>
    <path d="M175 220 C110 205, 80 155, 125 135 C158 122, 178 168, 175 220 Z" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <path d="M225 250 C295 235, 325 182, 278 162 C245 148, 224 196, 225 250 Z" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <g fill="#f59e0b" stroke="#1e1b18" stroke-width="2.5">
      <polygon points="200,150 214,162 208,178 192,178 186,162"/>
      <polygon points="200,210 214,222 208,238 192,238 186,222"/>
      <polygon points="200,275 214,287 208,303 192,303 186,287"/>
      <polygon points="200,330 214,342 208,358 192,358 186,342"/>
    </g>
    <circle cx="200" cy="92" r="24" fill="#f43f5e" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="200" cy="92" r="10" fill="#fde047" stroke="#1e1b18" stroke-width="2.5"/>
    `,
  ),
  // Panel 6: Blooming sunflower releasing sparkling oxygen bubbles into fresh blue sky
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#bae6fd"/>
    <rect y="295" width="400" height="85" fill="#86efac"/>
    <line x1="0" y1="295" x2="400" y2="295" stroke="#1e1b18" stroke-width="3"/>
    <path d="M200 315 L200 185" stroke="#15803d" stroke-width="9" stroke-linecap="round"/>
    <path d="M200 265 C155 255, 145 225, 175 218 C195 214, 202 242, 200 265 Z" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <path d="M200 250 C248 240, 260 210, 228 202 C208 198, 198 228, 200 250 Z" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <g fill="#facc15" stroke="#1e1b18" stroke-width="2.5">
      <ellipse cx="200" cy="140" rx="12" ry="22"/>
      <ellipse cx="200" cy="210" rx="12" ry="22"/>
      <ellipse cx="165" cy="175" rx="22" ry="12"/>
      <ellipse cx="235" cy="175" rx="22" ry="12"/>
      <ellipse cx="175" cy="150" rx="16" ry="11" transform="rotate(-45 175 150)"/>
      <ellipse cx="225" cy="150" rx="16" ry="11" transform="rotate(45 225 150)"/>
      <ellipse cx="175" cy="200" rx="16" ry="11" transform="rotate(45 175 200)"/>
      <ellipse cx="225" cy="200" rx="16" ry="11" transform="rotate(-45 225 200)"/>
    </g>
    <circle cx="200" cy="175" r="24" fill="#78350f" stroke="#1e1b18" stroke-width="3"/>
    <g fill="#ffffff" fill-opacity="0.85" stroke="#0284c7" stroke-width="2.5">
      <circle cx="95" cy="185" r="14"/>
      <circle cx="122" cy="145" r="10"/>
      <circle cx="305" cy="165" r="16"/>
      <circle cx="282" cy="122" r="11"/>
      <circle cx="330" cy="215" r="9"/>
    </g>
    `,
  ),
];

const FIRST_AID_ART: readonly string[] = [
  // Panel 1: Cyclist scrapes knee on park path while friend rushes calmly to help
  svgDataUri(
    "0 0 600 330",
    `
    <rect width="600" height="220" fill="#dbeafe"/>
    <rect y="220" width="600" height="110" fill="#86efac"/>
    <polygon points="0,255 600,235 600,330 0,330" fill="#e5e7eb" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="135" cy="268" r="34" fill="none" stroke="#1e1b18" stroke-width="5"/>
    <circle cx="235" cy="272" r="34" fill="none" stroke="#1e1b18" stroke-width="5"/>
    <path d="M135 268 L185 235 L235 272 M185 235 L175 210 L195 210" fill="none" stroke="#dc2626" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="315" cy="215" r="22" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M293 210 C295 186, 335 186, 337 210 Z" fill="#2563eb" stroke="#1e1b18" stroke-width="3"/>
    <path d="M295 240 L335 240 L345 292 L285 292 Z" fill="#f97316" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="465" cy="175" r="22" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M443 172 C446 146, 488 148, 488 175" fill="#451a03" stroke="#1e1b18" stroke-width="3"/>
    <path d="M442 200 L488 200 L495 265 L435 265 Z" fill="#0d9488" stroke="#1e1b18" stroke-width="3"/>
    <line x1="435" y1="220" x2="395" y2="235" stroke="#1e1b18" stroke-width="6" stroke-linecap="round"/>
    `,
  ),
  // Panel 2: Sitting safely on a park bench off the path, calm check-in
  svgDataUri(
    "0 0 600 330",
    `
    <rect width="600" height="230" fill="#e0f2fe"/>
    <rect y="230" width="600" height="100" fill="#86efac"/>
    <rect x="120" y="185" width="360" height="22" rx="4" fill="#b45309" stroke="#1e1b18" stroke-width="3"/>
    <rect x="120" y="220" width="360" height="22" rx="4" fill="#d97706" stroke="#1e1b18" stroke-width="3"/>
    <line x1="150" y1="242" x2="150" y2="305" stroke="#1e1b18" stroke-width="6"/>
    <line x1="450" y1="242" x2="450" y2="305" stroke="#1e1b18" stroke-width="6"/>
    <circle cx="240" cy="145" r="24" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M216 140 C220 114, 260 114, 264 140 Z" fill="#2563eb" stroke="#1e1b18" stroke-width="3"/>
    <rect x="214" y="172" width="52" height="62" rx="10" fill="#f97316" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="355" cy="145" r="24" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M331 142 C335 114, 378 114, 380 145" fill="#451a03" stroke="#1e1b18" stroke-width="3"/>
    <rect x="329" y="172" width="52" height="62" rx="10" fill="#0d9488" stroke="#1e1b18" stroke-width="3"/>
    <path d="M329 195 L286 198" stroke="#0d9488" stroke-width="10" stroke-linecap="round"/>
    `,
  ),
  // Panel 3: Rinsing scrape with clean water and placing a clean adhesive bandage
  svgDataUri(
    "0 0 600 330",
    `
    <rect width="600" height="330" fill="#f0f9ff"/>
    <rect x="380" y="185" width="140" height="98" rx="12" fill="#ffffff" stroke="#1e1b18" stroke-width="3.5"/>
    <rect x="425" y="165" width="50" height="22" rx="6" fill="none" stroke="#1e1b18" stroke-width="3.5"/>
    <rect x="438" y="210" width="24" height="50" rx="3" fill="#ef4444"/>
    <rect x="425" y="223" width="50" height="24" rx="3" fill="#ef4444"/>
    <path d="M75 245 Q175 180 280 235 L260 310 L65 310 Z" fill="#fed7aa" stroke="#1e1b18" stroke-width="3.5"/>
    <rect x="155" y="206" width="76" height="26" rx="12" fill="#fde68a" stroke="#1e1b18" stroke-width="3" transform="rotate(-8 193 219)"/>
    <rect x="180" y="209" width="26" height="20" rx="4" fill="#ffffff" stroke="#1e1b18" stroke-width="2" transform="rotate(-8 193 219)"/>
    <g fill="#38bdf8" stroke="#1e1b18" stroke-width="2.5">
      <path d="M185 128 C185 106, 204 106, 204 128 C204 140, 185 140, 185 128 Z"/>
      <path d="M216 156 C216 138, 232 138, 232 156 C232 166, 216 166, 216 156 Z"/>
    </g>
    `,
  ),
  // Panel 4: Calling an adult/teacher who arrives warmly; friend gives reassuring smile
  svgDataUri(
    "0 0 600 330",
    `
    <rect width="600" height="230" fill="#fef9c3"/>
    <rect y="230" width="600" height="100" fill="#bbf7d0"/>
    <circle cx="170" cy="140" r="28" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M142 136 C146 105, 195 105, 198 136" fill="#334155" stroke="#1e1b18" stroke-width="3"/>
    <path d="M132 174 L208 174 L218 282 L122 282 Z" fill="#7c3aed" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="325" cy="175" r="22" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M303 170 C306 146, 344 146, 347 170 Z" fill="#2563eb" stroke="#1e1b18" stroke-width="3"/>
    <rect x="301" y="200" width="48" height="72" rx="10" fill="#f97316" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="435" cy="172" r="22" fill="#fed7aa" stroke="#1e1b18" stroke-width="3"/>
    <path d="M413 170 C416 144, 456 144, 458 172" fill="#451a03" stroke="#1e1b18" stroke-width="3"/>
    <rect x="411" y="198" width="48" height="74" rx="10" fill="#0d9488" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="515" cy="122" r="26" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <path d="M502 122 L512 132 L530 112" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    `,
  ),
];

const COLORING_FABLE_ART: readonly string[] = [
  // Panel 1 (Hero wide): Crisp B&W coloring art — Oak tree, crow holding cheese on branch, fox looking up
  svgDataUri(
    "0 0 740 460",
    `
    <rect width="740" height="460" fill="#ffffff"/>
    <path d="M0 370 Q180 340 370 365 T740 355 L740 460 L0 460 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="645" cy="82" r="42" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <path d="M115 365 L125 140 L190 140 L205 365 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <path d="M185 190 L420 175 L418 198 L190 218 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <path d="M75 155 C45 100, 105 52, 165 65 C205 35, 290 55, 295 115 C340 135, 315 195, 255 188 C215 205, 115 200, 75 155 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <ellipse cx="350" cy="150" rx="38" ry="26" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="385" cy="132" r="18" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="402,130 434,136 402,144" fill="#ffffff" stroke="#000000" stroke-width="3.5"/>
    <polygon points="418,136 456,144 438,165 415,154" fill="#ffffff" stroke="#000000" stroke-width="3.5"/>
    <circle cx="390" cy="128" r="3.5" fill="#000000"/>
    <ellipse cx="525" cy="340" rx="56" ry="30" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <path d="M578 335 C635 305, 650 355, 595 368 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="472" cy="296" r="24" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="452,278 462,252 474,274" fill="#ffffff" stroke="#000000" stroke-width="3.5"/>
    <polygon points="478,274 494,254 494,282" fill="#ffffff" stroke="#000000" stroke-width="3.5"/>
    <polygon points="448,298 424,306 452,312" fill="#ffffff" stroke="#000000" stroke-width="3.5"/>
    <circle cx="464" cy="292" r="3.5" fill="#000000"/>
    `,
  ),
  // Panel 2: Fox flattering politely beneath the branch (B&W coloring line art)
  svgDataUri(
    "0 0 240 590",
    `
    <rect width="240" height="590" fill="#ffffff"/>
    <line x1="0" y1="490" x2="240" y2="490" stroke="#000000" stroke-width="4"/>
    <ellipse cx="120" cy="435" rx="58" ry="44" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <path d="M172 440 C220 405, 224 475, 168 478 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="112" cy="350" r="34" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="84,326 92,286 112,318" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="118,318 142,288 144,328" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="80,352 46,364 84,372" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="102" cy="346" r="4" fill="#000000"/>
    <path d="M105 366 Q116 376 126 364" fill="none" stroke="#000000" stroke-width="3.5" stroke-linecap="round"/>
    `,
  ),
  // Panel 3: Crow opening beak to sing, cheese tumbling down (B&W coloring line art)
  svgDataUri(
    "0 0 240 590",
    `
    <rect width="240" height="590" fill="#ffffff"/>
    <path d="M0 300 L220 278 L220 302 L0 326 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <ellipse cx="112" cy="248" rx="46" ry="34" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="152" cy="212" r="24" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="172,202 212,190 176,214" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="174,218 208,236 170,228" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="156" cy="206" r="4" fill="#000000"/>
    <polygon points="145,425 200,440 178,478 136,458" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="164" cy="452" r="5" fill="#ffffff" stroke="#000000" stroke-width="3"/>
    <line x1="175" y1="345" x2="175" y2="395" stroke="#000000" stroke-width="3" stroke-dasharray="8 8"/>
    `,
  ),
  // Panel 4: Fox trotting away with the cheese, lesson learned (B&W coloring line art)
  svgDataUri(
    "0 0 240 590",
    `
    <rect width="240" height="590" fill="#ffffff"/>
    <line x1="0" y1="490" x2="240" y2="490" stroke="#000000" stroke-width="4"/>
    <ellipse cx="115" cy="435" rx="56" ry="34" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <path d="M58 432 C12 396, 16 466, 68 468 Z" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <circle cx="165" cy="382" r="28" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="144,360 152,326 168,354" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="172,356 190,328 190,364" fill="#ffffff" stroke="#000000" stroke-width="4"/>
    <polygon points="188,386 226,396 194,412 182,398" fill="#ffffff" stroke="#000000" stroke-width="3.5"/>
    <circle cx="172" cy="378" r="4" fill="#000000"/>
    <line x1="88" y1="468" x2="80" y2="515" stroke="#000000" stroke-width="4"/>
    <line x1="142" y1="468" x2="152" y2="515" stroke="#000000" stroke-width="4"/>
    `,
  ),
];

const BEES_WORKSHEET_ART: readonly string[] = [
  // Panel 1: Warm meadow beehive with cheerful honeybee setting off
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="270" fill="#e0f2fe"/>
    <rect y="270" width="400" height="110" fill="#86efac"/>
    <line x1="0" y1="270" x2="400" y2="270" stroke="#1e1b18" stroke-width="3"/>
    <path d="M75 280 C75 185, 195 185, 195 280 Z" fill="#f59e0b" stroke="#1e1b18" stroke-width="3.5"/>
    <line x1="84" y1="225" x2="186" y2="225" stroke="#1e1b18" stroke-width="3"/>
    <line x1="78" y1="252" x2="192" y2="252" stroke="#1e1b18" stroke-width="3"/>
    <circle cx="135" cy="264" r="14" fill="#451a03"/>
    <ellipse cx="285" cy="215" rx="26" ry="18" fill="#facc15" stroke="#1e1b18" stroke-width="3"/>
    <line x1="276" y1="198" x2="276" y2="232" stroke="#1e1b18" stroke-width="5"/>
    <line x1="292" y1="198" x2="292" y2="232" stroke="#1e1b18" stroke-width="5"/>
    <ellipse cx="282" cy="192" rx="14" ry="10" fill="#ffffff" fill-opacity="0.85" stroke="#1e1b18" stroke-width="2.5"/>
    <circle cx="305" cy="212" r="3" fill="#1e1b18"/>
    `,
  ),
  // Panel 2: Honeybee landing on a bright white-and-gold daisy
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#ecfeff"/>
    <path d="M200 380 L200 245" stroke="#16a34a" stroke-width="9"/>
    <g fill="#ffffff" stroke="#1e1b18" stroke-width="3">
      <ellipse cx="200" cy="185" rx="18" ry="38"/>
      <ellipse cx="200" cy="305" rx="18" ry="38"/>
      <ellipse cx="140" cy="245" rx="38" ry="18"/>
      <ellipse cx="260" cy="245" rx="38" ry="18"/>
      <ellipse cx="158" cy="203" rx="28" ry="16" transform="rotate(-45 158 203)"/>
      <ellipse cx="242" cy="203" rx="28" ry="16" transform="rotate(45 242 203)"/>
      <ellipse cx="158" cy="287" rx="28" ry="16" transform="rotate(45 158 287)"/>
      <ellipse cx="242" cy="287" rx="28" ry="16" transform="rotate(-45 242 287)"/>
    </g>
    <circle cx="200" cy="245" r="32" fill="#facc15" stroke="#1e1b18" stroke-width="3"/>
    <ellipse cx="220" cy="212" rx="22" ry="15" fill="#facc15" stroke="#1e1b18" stroke-width="3"/>
    <line x1="214" y1="198" x2="214" y2="226" stroke="#1e1b18" stroke-width="4"/>
    <line x1="226" y1="198" x2="226" y2="226" stroke="#1e1b18" stroke-width="4"/>
    `,
  ),
  // Panel 3: Close-up of golden pollen grains sticking to the bee's fuzzy legs
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#fef9c3"/>
    <circle cx="200" cy="260" r="105" fill="#fde047" stroke="#1e1b18" stroke-width="3.5"/>
    <ellipse cx="200" cy="225" rx="68" ry="44" fill="#facc15" stroke="#1e1b18" stroke-width="3.5"/>
    <line x1="175" y1="184" x2="175" y2="266" stroke="#1e1b18" stroke-width="10"/>
    <line x1="212" y1="182" x2="212" y2="268" stroke="#1e1b18" stroke-width="10"/>
    <ellipse cx="195" cy="172" rx="34" ry="20" fill="#ffffff" fill-opacity="0.85" stroke="#1e1b18" stroke-width="3"/>
    <g fill="#f59e0b" stroke="#1e1b18" stroke-width="2">
      <circle cx="155" cy="278" r="9"/>
      <circle cx="176" cy="288" r="8"/>
      <circle cx="222" cy="284" r="9"/>
      <circle cx="242" cy="272" r="8"/>
      <circle cx="198" cy="295" r="7"/>
    </g>
    `,
  ),
  // Panel 4: Bee flying across meadow to a pink apple blossom carrying pollen
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#dbeafe"/>
    <path d="M55 255 Q185 160 285 245" fill="none" stroke="#f59e0b" stroke-width="4" stroke-dasharray="8 8"/>
    <g fill="#fbcfe8" stroke="#1e1b18" stroke-width="3">
      <circle cx="305" cy="225" r="24"/>
      <circle cx="338" cy="248" r="24"/>
      <circle cx="324" cy="286" r="24"/>
      <circle cx="286" cy="286" r="24"/>
      <circle cx="272" cy="248" r="24"/>
    </g>
    <circle cx="305" cy="258" r="18" fill="#facc15" stroke="#1e1b18" stroke-width="3"/>
    <ellipse cx="175" cy="205" rx="26" ry="18" fill="#facc15" stroke="#1e1b18" stroke-width="3"/>
    <line x1="168" y1="188" x2="168" y2="222" stroke="#1e1b18" stroke-width="5"/>
    <line x1="182" y1="188" x2="182" y2="222" stroke="#1e1b18" stroke-width="5"/>
    <ellipse cx="174" cy="182" rx="14" ry="9" fill="#ffffff" stroke="#1e1b18" stroke-width="2.5"/>
    `,
  ),
  // Panel 5: Pollinated blossom growing into a ripe red apple on a green branch
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#f0fdf4"/>
    <path d="M20 195 Q200 175 380 205" fill="none" stroke="#78350f" stroke-width="14" stroke-linecap="round"/>
    <path d="M200 192 L200 228" stroke="#78350f" stroke-width="6" stroke-linecap="round"/>
    <path d="M200 212 C238 195, 258 218, 226 232 C210 238, 200 226, 200 212 Z" fill="#22c55e" stroke="#1e1b18" stroke-width="3"/>
    <path d="M200 228 C148 216, 128 282, 165 326 C182 344, 198 338, 200 330 C202 338, 218 344, 235 326 C272 282, 252 216, 200 228 Z" fill="#ef4444" stroke="#1e1b18" stroke-width="3.5"/>
    <ellipse cx="176" cy="266" rx="10" ry="20" fill="#fca5a5" opacity="0.65" transform="rotate(-15 176 266)"/>
    `,
  ),
  // Panel 6: Honeycomb cells glowing golden back at the hive
  svgDataUri(
    "0 0 400 380",
    `
    <rect width="400" height="380" fill="#fef3c7"/>
    <g fill="#fbbf24" stroke="#1e1b18" stroke-width="3">
      <polygon points="150,200 178,216 178,248 150,264 122,248 122,216"/>
      <polygon points="206,200 234,216 234,248 206,264 178,248 178,216"/>
      <polygon points="262,200 290,216 290,248 262,264 234,248 234,216"/>
      <polygon points="178,248 206,264 206,296 178,312 150,296 150,264"/>
      <polygon points="234,248 262,264 262,296 234,312 206,296 206,264"/>
    </g>
    <ellipse cx="205" cy="165" rx="26" ry="18" fill="#facc15" stroke="#1e1b18" stroke-width="3"/>
    <line x1="198" y1="148" x2="198" y2="182" stroke="#1e1b18" stroke-width="5"/>
    <line x1="212" y1="148" x2="212" y2="182" stroke="#1e1b18" stroke-width="5"/>
    <ellipse cx="204" cy="142" rx="14" ry="9" fill="#ffffff" stroke="#1e1b18" stroke-width="2.5"/>
    `,
  ),
];

// ---------------------------------------------------------------------------
// Localized educational copy (en, cs, sk, pl)
// ---------------------------------------------------------------------------

interface ScienceCopy {
  title: string;
  description: string;
  subject: string;
  pageTitle: string;
  teacherName: string;
  studentName: string;
  teacherDesc: string;
  studentDesc: string;
  captions: readonly [string, string, string, string, string, string];
  bubbles: readonly [string, string, string, string, string, string];
}

const SCIENCE_COPY: Readonly<Record<BublaLocale, ScienceCopy>> = {
  en: {
    title: "Photosynthesis: The Leaf's Solar Kitchen",
    description: "Six-panel illustrated biology comic explaining how plants turn sunlight, water, and carbon dioxide into glucose and oxygen.",
    subject: "Biology",
    pageTitle: "How Plants Make Food",
    teacherName: "Prof. Flora",
    studentName: "Kuba",
    teacherDesc: "Friendly biology teacher with round glasses and a green leaf badge.",
    studentDesc: "Curious fifth-grade student wearing a blue sweater.",
    captions: [
      "1. Sunlight arrives",
      "2. Roots drink water",
      "3. Leaves breathe in CO₂",
      "4. Chloroplasts at work",
      "5. Sugar feeds the plant",
      "6. Fresh oxygen for us!",
    ],
    bubbles: [
      "Plants don't visit a grocery store—they cook their own food using sunlight!",
      "Tiny root hairs pull water and minerals up from the damp soil.",
      "Under the leaf, microscopic pores called stomata let carbon dioxide inside.",
      "Inside green chloroplasts, solar energy powers the chemical recipe!",
      "Sweet glucose travels through the stem to help leaves and flowers grow.",
      "And as a gift to us, the plant releases fresh oxygen into the air!",
    ],
  },
  cs: {
    title: "Fotosyntéza: Sluneční kuchyně listu",
    description: "Šestipanelový přírodopisný komiks vysvětlující, jak rostliny mění sluneční světlo, vodu a oxid uhličitý na cukr a kyslík.",
    subject: "Přírodopis",
    pageTitle: "Jak si rostliny vyrábí potravu",
    teacherName: "Prof. Flóra",
    studentName: "Kuba",
    teacherDesc: "Přátelská učitelka přírodopisu s kulatými brýlemi a odznakem listu.",
    studentDesc: "Zvídavý žák páté třídy v modrém svetru.",
    captions: [
      "1. Přichází sluneční světlo",
      "2. Kořeny nasávají vodu",
      "3. Listy přijímají CO₂",
      "4. Chloroplasty v akci",
      "5. Cukr vyživuje rostlinu",
      "6. Čerstvý kyslík pro nás!",
    ],
    bubbles: [
      "Rostliny nechodí do obchodu — vaří si vlastní potravu ze slunečního světla!",
      "Jemné kořenové vlásky nasávají vodu a minerály z vlhké půdy.",
      "Na spodní straně listu vpouštějí drobné průduchy dovnitř oxid uhličitý.",
      "V zelených chloroplastech dodává sluneční energie sílu chemické reakci!",
      "Sladká glukóza proudí stonkem a pomáhá růst listům i květům.",
      "A jako dar pro nás uvolňuje rostlina do vzduchu čerstvý kyslík!",
    ],
  },
  sk: {
    title: "Fotosyntéza: Slnečná kuchyňa listu",
    description: "Šesťpanelový prírodovedný komiks vysvetľujúci, ako rastliny premieňajú slnečné svetlo, vodu a oxid uhličitý na cukor a kyslík.",
    subject: "Biológia",
    pageTitle: "Ako si rastliny vyrábajú potravu",
    teacherName: "Prof. Flóra",
    studentName: "Kubo",
    teacherDesc: "Priateľská učiteľka biológie s okrúhlymi okuliarmi a odznakom listu.",
    studentDesc: "Zvedavý žiak piateho ročníka v modrom svetri.",
    captions: [
      "1. Prichádza slnečné svetlo",
      "2. Korene nasávajú vodu",
      "3. Listy prijímajú CO₂",
      "4. Chloroplasty v akcii",
      "5. Cukor vyživuje rastlinu",
      "6. Čerstvý kyslík pre nás!",
    ],
    bubbles: [
      "Rastliny nechodia do obchodu — varia si vlastnú potravu zo slnečného svetla!",
      "Jemné koreňové vlásky nasávajú vodu a minerály z vlhkej pôdy.",
      "Na spodnej strane listu vpúšťajú drobné prieduchy dnu oxid uhličitý.",
      "V zelených chloroplastoch poháňa slnečná energia chemickú reakciu!",
      "Sladká glukóza prúdi stonkou a pomáha rásť listom aj kvetom.",
      "A ako dar pre nás uvoľňuje rastlina do vzduchu čerstvý kyslík!",
    ],
  },
  pl: {
    title: "Fotosynteza: Słoneczna kuchnia liścia",
    description: "Sześciokadrowy komiks przyrodniczy wyjaśniający, jak rośliny zamieniają światło słoneczne, wodę i dwutlenek węgla w glukozę i tlen.",
    subject: "Biologia",
    pageTitle: "Jak rośliny wytwarzają pokarm",
    teacherName: "Prof. Flora",
    studentName: "Kuba",
    teacherDesc: "Życzliwa nauczycielka biologii w okrągłych okularach z przypinką liścia.",
    studentDesc: "Ciekawski uczeń piątej klasy w niebieskim swetrze.",
    captions: [
      "1. Dociera światło słoneczne",
      "2. Korzenie pobierają wodę",
      "3. Liście wchłaniają CO₂",
      "4. Chloroplasty przy pracy",
      "5. Cukier odżywia roślinę",
      "6. Świeży tlen dla nas!",
    ],
    bubbles: [
      "Rośliny nie chodzą do sklepu — same przygotowują pokarm ze światła słonecznego!",
      "Drobne włośniki korzeniowe pobierają wodę i sole mineralne z wilgotnej gleby.",
      "Na spodzie liścia mikroskopijne aparaty szparkowe wpuszczają dwutlenek węgla.",
      "W zielonych chloroplastach energia słońca napędza chemiczny przepis!",
      "Słodka glukoza płynie łodygą, aby rosły liście i kwiaty.",
      "A w prezencie dla nas roślina uwalnia do powietrza świeży tlen!",
    ],
  },
};

interface FirstAidCopy {
  title: string;
  description: string;
  subject: string;
  pageTitle: string;
  emaDesc: string;
  tomDesc: string;
  prompts: readonly [string, string, string, string];
  hiddenDialogue: readonly [string, string, string, string];
}

const FIRST_AID_COPY: Readonly<Record<BublaLocale, FirstAidCopy>> = {
  en: {
    title: "First Aid: Helping a Friend Safely",
    description: "Wordless four-panel classroom sequence for discussion, storytelling, and first-aid step ordering.",
    subject: "Health & Safety",
    pageTitle: "Tell the Story in Your Own Words",
    emaDesc: "Calm classmate in a teal jacket who checks safety first.",
    tomDesc: "Young cyclist wearing a blue helmet who scraped his knee.",
    prompts: [
      "Describe what happened on the bike path and how Ema reacts.",
      "Why do they move to the park bench before checking the scrape?",
      "Which two steps keep a scraped knee clean and protected?",
      "Why is calling a trusted adult the important final step?",
    ],
    hiddenDialogue: [
      "Wait, Tom! Stay calm—I'm right here.",
      "Let's sit safely off the path and take a slow breath.",
      "First clean water, then a fresh bandage from the kit.",
      "I called Ms. Novak—she's here to check on you!",
    ],
  },
  cs: {
    title: "První pomoc: Jak bezpečně pomoci kamarádovi",
    description: "Čtyřpanelový němý komiks pro společnou diskusi, vyprávění a nácvik kroků první pomoci.",
    subject: "Výchova ke zdraví",
    pageTitle: "Vyprávěj příběh vlastními slovy",
    emaDesc: "Klidná spolužačka v tyrkysové bundě, která nejprve zkontroluje bezpečí.",
    tomDesc: "Mladý cyklista s modrou helmou, který si odřel koleno.",
    prompts: [
      "Popiš, co se stalo na cyklostezce a jak Ema reaguje.",
      "Proč se přesunuli na lavičku mimo cestu, než ránu prohlédli?",
      "Které dva kroky udrží odřené koleno čisté a chráněné?",
      "Proč je přivolání dospělého důležitý závěrečný krok?",
    ],
    hiddenDialogue: [
      "Počkej, Tome! Zůstaň v klidu — hned jsem u tebe.",
      "Sedneme si bezpečně stranou a zhluboka se nadechni.",
      "Nejdřív čistá voda, potom čistá náplast z lékárničky.",
      "Zavolala jsem paní učitelku — už je tady!",
    ],
  },
  sk: {
    title: "Prvá pomoc: Ako bezpečne pomôcť kamarátovi",
    description: "Štvorpanelový nemý komiks na triednu diskusiu, rozprávanie a nácvik krokov prvej pomoci.",
    subject: "Výchova k zdraviu",
    pageTitle: "Vyrozprávaj príbeh vlastnými slovami",
    emaDesc: "Pokojná spolužiačka v tyrkysovej bunde, ktorá najprv skontroluje bezpečnosť.",
    tomDesc: "Mladý cyklista s modrou prilbou, ktorý si odrel koleno.",
    prompts: [
      "Opíš, čo sa stalo na cyklotrase a ako Ema reaguje.",
      "Prečo sa presunuli na lavičku mimo cesty pred ošetrením?",
      "Ktoré dva kroky udržia odreté koleno čisté a chránené?",
      "Prečo je privolanie dospelého dôležitým posledným krokom?",
    ],
    hiddenDialogue: [
      "Počkaj, Tomáš! Zostaň pokojný — hneď som pri tebe.",
      "Sadnime si bezpečne nabok a zhlboka sa nadýchni.",
      "Najprv čistá voda, potom čistá náplasť z lekárničky.",
      "Zavolala som pani učiteľku — už ide!",
    ],
  },
  pl: {
    title: "Pierwsza pomoc: Jak bezpiecznie pomóc koledze",
    description: "Czterokadrowy komiks niemy do rozmowy w klasie, opowiadania historii i utrwalania zasad pierwszej pomocy.",
    subject: "Edukacja dla bezpieczeństwa",
    pageTitle: "Opowiedz historię własnymi słowami",
    emaDesc: "Spokojna koleżanka w turkusowej kurtce, która najpierw sprawdza bezpieczeństwo.",
    tomDesc: "Młody rowerzysta w niebieskim kasku, który otarł kolano.",
    prompts: [
      "Opisz, co stało się na ścieżce rowerowej i jak reaguje Ema.",
      "Dlaczego najpierw siadają na ławce z dala od ścieżki?",
      "Jakie dwa kroki pomagają oczyścić i zabezpieczyć otarcie?",
      "Dlaczego wezwanie dorosłego jest ważnym ostatnim krokiem?",
    ],
    hiddenDialogue: [
      "Spokojnie, Tomku! Już do ciebie biegnę.",
      "Usiądźmy bezpiecznie na ławce i weź głęboki oddech.",
      "Najpierw czysta woda, potem świeży plaster z apteczki.",
      "Zawołałam panią nauczycielkę — już tu jest!",
    ],
  },
};

interface FableCopy {
  title: string;
  description: string;
  subject: string;
  pageTitle: string;
  crowName: string;
  foxName: string;
  crowDesc: string;
  foxDesc: string;
  bubbles: readonly [string, string, string, string];
  moralCaption: string;
}

const FABLE_COPY: Readonly<Record<BublaLocale, FableCopy>> = {
  en: {
    title: "The Fox and the Crow (Coloring Fable)",
    description: "Printable black-and-white coloring comic adapting Aesop's classic fable for early readers.",
    subject: "Reading & Literature",
    pageTitle: "Color the Story & Discuss the Moral",
    crowName: "Crow",
    foxName: "Fox",
    crowDesc: "Proud black crow perched high on an oak branch holding a wedge of cheese.",
    foxDesc: "Clever woodland fox with a bushy tail.",
    bubbles: [
      "What a shiny feast I found! I will keep this cheese safe up here.",
      "Good morning, lovely Crow! Surely your voice is as grand as your feathers?",
      "CAW! CAW! Listen to my royal song!",
      "Thank you for the cheese—and beware of empty flattery!",
    ],
    moralCaption: "Moral: Do not trust flattery without thinking.",
  },
  cs: {
    title: "Liška a vrána (Komiks k vybarvení)",
    description: "Černobílý komiks k vybarvení na motivy Ezopovy bajky pro čtenáře na 1. stupni.",
    subject: "Český jazyk a čtení",
    pageTitle: "Vybarvi příběh a povídej si o ponaučení",
    crowName: "Vrána",
    foxName: "Liška",
    crowDesc: "Pyšná černá vrána sedící vysoko na dubové větvi s kouskem sýra.",
    foxDesc: "Mazaná lesní liška s huňatým ocasem.",
    bubbles: [
      "Jakou dobrotu jsem našla! Tady nahoře je sýr v bezpečí.",
      "Dobré ráno, krásná vráno! Určitě máš i ten nejkrásnější hlas v lese?",
      "KRÁ! KRÁ! Poslechni si můj královský zpěv!",
      "Děkuji za sýr — a příště nevěř každé lichotce!",
    ],
    moralCaption: "Ponaučení: Nevěř planým lichotkám bez rozmyslu.",
  },
  sk: {
    title: "Líška a vrana (Komiks na vyfarbenie)",
    description: "Čiernobiely komiks na vyfarbenie podľa Ezopovej bájky pre mladších čitateľov.",
    subject: "Slovenský jazyk a čítanie",
    pageTitle: "Vyfarbi príbeh a porozprávaj sa o ponaučení",
    crowName: "Vrana",
    foxName: "Líška",
    crowDesc: "Pyšná čierna vrana sediaca vysoko na dubovom konári s kúskom syra.",
    foxDesc: "Prefíkaná lesná líška s huňatým chvostom.",
    bubbles: [
      "Akú dobrotu som našla! Tu hore je syr v bezpečí.",
      "Dobré ráno, krásna vrana! Určite máš aj najkrajší hlas v lese?",
      "KRÁ! KRÁ! Vypočuj si môj kráľovský spev!",
      "Ďakujem za syr — a nabudúce never každej lichôtke!",
    ],
    moralCaption: "Ponaučenie: Never prázdnym lichôtkam bez rozmyslu.",
  },
  pl: {
    title: "Lis i kruk (Komiks do kolorowania)",
    description: "Czarno-biały komiks do kolorowania na podstawie bajki Ezopa dla młodszych uczniów.",
    subject: "Język polski i czytanie",
    pageTitle: "Pokoloruj historię i omów morał",
    crowName: "Kruk",
    foxName: "Lis",
    crowDesc: "Dumny czarny kruk siedzący na dębowej gałęzi z kawałkiem sera.",
    foxDesc: "Sprytny leśny lis z puszystym ogonem.",
    bubbles: [
      "Jaki pyszny ser znalazłem! Tutaj na górze jest bezpieczny.",
      "Dzień dobry, piękny kruku! Na pewno masz najcudowniejszy głos w lesie?",
      "KRA! KRA! Posłuchaj mojej królewskiej pieśni!",
      "Dziękuję za ser — i uważaj na puste pochlebstwa!",
    ],
    moralCaption: "Morał: Nie wierz bezmyślnie pochlebstwom.",
  },
};

interface WorksheetCopy {
  title: string;
  description: string;
  subject: string;
  pageTitle: string;
  beeName: string;
  beeDesc: string;
  prompts: readonly [string, string, string, string, string, string];
  captions: readonly [string, string, string, string, string, string];
}

const WORKSHEET_COPY: Readonly<Record<BublaLocale, WorksheetCopy>> = {
  en: {
    title: "How Bees Help Flowers (Fill-in-the-Blanks Worksheet)",
    description: "Six-panel student worksheet with ruled blank speech bubbles for writing the story of pollination.",
    subject: "Science Worksheet",
    pageTitle: "Write what the honeybee discovers in each panel!",
    beeName: "Maja the Bee",
    beeDesc: "Hardworking striped honeybee exploring the spring orchard.",
    prompts: [
      "Step 1: Why does the bee leave the hive on a sunny morning?",
      "Step 2: What attracts the bee to the daisy flower?",
      "Step 3: What yellow powder sticks to the bee's fuzzy legs?",
      "Step 4: What happens when the bee visits an apple blossom?",
      "Step 5: What grows from the pollinated blossom in autumn?",
      "Step 6: What sweet food do bees make back at the hive?",
    ],
    captions: [
      "1. Morning at the hive",
      "2. First flower",
      "3. Golden pollen",
      "4. Apple blossom",
      "5. Fruit grows",
      "6. Back at the hive",
    ],
  },
  cs: {
    title: "Jak včely pomáhají květinám (Pracovní list)",
    description: "Šestipanelový pracovní list s prázdnými linkovanými bublinami k doplnění příběhu o opylování.",
    subject: "Prvouka / Přírodověda",
    pageTitle: "Doplň do bublin, co včelka v každém obrázku objeví!",
    beeName: "Včelka Mája",
    beeDesc: "Pilná pruhovaná včelka objevující jarní louku a sad.",
    prompts: [
      "Krok 1: Proč včelka za slunečného rána vylétá z úlu?",
      "Krok 2: Co přiláká včelku na rozkvetlou kopretinu?",
      "Krok 3: Jaký žlutý prášek se nalepí na chlupaté nožky?",
      "Krok 4: Co se stane, když včelka přiletí na květ jabloně?",
      "Krok 5: Co vyroste z opyleného květu do podzimu?",
      "Krok 6: Jakou sladkou zásobu vyrábějí včely v úlu?",
    ],
    captions: [
      "1. Ráno u úlu",
      "2. První květ",
      "3. Zlatý pyl",
      "4. Květ jabloně",
      "5. Roste plod",
      "6. Zpátky v úlu",
    ],
  },
  sk: {
    title: "Ako včely pomáhajú kvetom (Pracovný list)",
    description: "Šesťpanelový pracovný list s prázdnymi linajkovanými bublinami na doplnenie príbehu o opeľovaní.",
    subject: "Prírodoveda",
    pageTitle: "Doplň do bublín, čo včielka v každom obrázku objaví!",
    beeName: "Včielka Maja",
    beeDesc: "Usilovná pruhovaná včielka skúmajúca jarnú lúku a sad.",
    prompts: [
      "Krok 1: Prečo včielka za slnečného rána vyletí z úľa?",
      "Krok 2: Čo priláka včielku na rozkvitnutú margarétu?",
      "Krok 3: Aký žltý prášok sa nalepí na chĺpky jej nožičiek?",
      "Krok 4: Čo sa stane, keď včielka priletí na kvet jablone?",
      "Krok 5: Čo vyrastie z opeleného kvetu do jesene?",
      "Krok 6: Akú sladkú zásobu vyrábajú včely v úli?",
    ],
    captions: [
      "1. Ráno pri úli",
      "2. Prvý kvet",
      "3. Zlatý peľ",
      "4. Kvet jablone",
      "5. Rastie plod",
      "6. Späť v úli",
    ],
  },
  pl: {
    title: "Jak pszczoły pomagają kwiatom (Karta pracy)",
    description: "Sześciokadrowa karta pracy z pustymi liniowanymi dymkami do wpisania historii zapylania.",
    subject: "Przyroda",
    pageTitle: "Wpisz w dymki, co pszczółka odkrywa w każdym kadrze!",
    beeName: "Pszczółka Maja",
    beeDesc: "Pracowita pasiasta pszczoła odkrywająca wiosenny sad.",
    prompts: [
      "Krok 1: Dlaczego pszczoła wylatuje z ula w słoneczny poranek?",
      "Krok 2: Co przyciąga pszczołę do białego kwiatu stokrotki?",
      "Krok 3: Jaki żółty proszek przykleja się do jej nóżek?",
      "Krok 4: Co dzieje się, gdy pszczoła odwiedza kwiat jabłoni?",
      "Krok 5: Co wyrasta z zapylonego kwiatu jesienią?",
      "Krok 6: Jaki słodki zapas pszczoły tworzą w ulu?",
    ],
    captions: [
      "1. Poranek w ulu",
      "2. Pierwszy kwiat",
      "3. Złoty pyłek",
      "4. Kwiat jabłoni",
      "5. Rośnie owoc",
      "6. Powrót do ula",
    ],
  },
};

// ---------------------------------------------------------------------------
// Document builders
// ---------------------------------------------------------------------------

function buildIllustratedScience(locale: BublaLocale): BublaDocument {
  const copy = SCIENCE_COPY[locale];
  const theme = getComicTheme("franco-belgian");
  const panelIds = [
    "sci_p1",
    "sci_p2",
    "sci_p3",
    "sci_p4",
    "sci_p5",
    "sci_p6",
  ] as const;

  const { frameTree } = buildLayoutFrameTree("six-grid", (i) => panelIds[i] ?? `sci_p${i + 1}`);

  const characters: CharacterSheet[] = [
    {
      id: "char_flora",
      name: copy.teacherName,
      description: copy.teacherDesc,
      palette: ["#15803d", "#facc15", "#2563eb"],
    },
    {
      id: "char_kuba",
      name: copy.studentName,
      description: copy.studentDesc,
      palette: ["#2563eb", "#ea580c", "#fed7aa"],
    },
  ];

  const panels: Record<string, ComicPanel> = {};
  panelIds.forEach((panelId, i) => {
    panels[panelId] = {
      id: panelId,
      imageUrl: PHOTOSYNTHESIS_ART[i],
      imageTransform: { ...DEFAULT_IMAGE_TRANSFORM },
      backgroundColor: theme.panelBackground,
      caption: copy.captions[i],
      captionPosition: "bottom",
      characterIds: i === 0 ? ["char_flora", "char_kuba"] : ["char_flora"],
      altText: copy.captions[i],
    };
  });

  // Panel origins for a4-portrait (794x1123, margin 28, gutter 14) six-grid (3x2)
  const origins: readonly [number, number][] = [
    [28, 28],
    [404, 28],
    [28, 388],
    [404, 388],
    [28, 748],
    [404, 748],
  ];

  const bubbles: ComicBubble[] = panelIds.map((panelId, i) => {
    const [px, py] = origins[i]!;
    return {
      id: `sci_b${i + 1}`,
      panelId,
      variant: i === 3 ? "caption" : "speech",
      x: px + 14,
      y: py + 14,
      width: 248,
      height: 86,
      text: copy.bubbles[i]!,
      speaker: copy.teacherName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 13,
      textAlign: "center",
      fill: i === 3 ? theme.captionFill : theme.bubbleFill,
      stroke: theme.bubbleStroke,
      strokeWidth: theme.bubbleStrokeWidth,
      textColor: i === 3 ? theme.captionTextColor : theme.bubbleTextColor,
      tail:
        i === 3
          ? { enabled: false, tipX: px + 140, tipY: py + 135, bend: 0, style: "curved" }
          : {
              enabled: true,
              tipX: px + 140,
              tipY: py + 146,
              bend: i % 2 === 0 ? 18 : -18,
              baseWidth: 20,
              style: "curved",
            },
      zIndex: i + 1,
    };
  });

  return {
    version: 1,
    id: `starter_science_${nanoid(6)}`,
    title: copy.title,
    description: copy.description,
    subject: copy.subject,
    gradeLevel: "4–7",
    locale,
    format: "a4-portrait",
    themeId: "franco-belgian",
    readingDirection: "ltr",
    styleOptions: createDefaultStyleOptions("franco-belgian"),
    characters,
    pages: [
      {
        id: "page_science_1",
        title: copy.pageTitle,
        backgroundColor: theme.pageBackground,
        margin: 28,
        gutter: 14,
        layoutId: "six-grid",
        frameTree,
        panels,
        bubbles,
        stickers: [],
        inkStrokes: [],
      },
    ],
    meta: { starterId: "illustrated-science", workflow: "illustrated" },
  };
}

function buildWordlessFirstAid(locale: BublaLocale): BublaDocument {
  const copy = FIRST_AID_COPY[locale];
  const theme = getComicTheme("classroom-clean");
  const panelIds = ["fa_p1", "fa_p2", "fa_p3", "fa_p4"] as const;

  const { frameTree } = buildLayoutFrameTree("four-grid", (i) => panelIds[i] ?? `fa_p${i + 1}`);

  const characters: CharacterSheet[] = [
    {
      id: "char_ema",
      name: "Ema",
      description: copy.emaDesc,
      palette: ["#0d9488", "#451a03", "#fed7aa"],
    },
    {
      id: "char_tom",
      name: "Tom",
      description: copy.tomDesc,
      palette: ["#f97316", "#2563eb", "#fed7aa"],
    },
  ];

  const panels: Record<string, ComicPanel> = {};
  panelIds.forEach((panelId, i) => {
    panels[panelId] = {
      id: panelId,
      imageUrl: FIRST_AID_ART[i],
      imageTransform: { ...DEFAULT_IMAGE_TRANSFORM },
      backgroundColor: theme.panelBackground,
      placeholderPrompt: copy.prompts[i],
      characterIds: ["char_ema", "char_tom"],
      altText: copy.prompts[i],
    };
  });

  // Panel origins for classroom-16x9 (1280x720, margin 28, gutter 14) four-grid (2x2)
  const origins: readonly [number, number][] = [
    [28, 28],
    [647, 28],
    [28, 367],
    [647, 367],
  ];

  // Included so teacher can toggle wordlessMode off to reveal sample dialogue
  const bubbles: ComicBubble[] = panelIds.map((panelId, i) => {
    const [px, py] = origins[i]!;
    return {
      id: `fa_b${i + 1}`,
      panelId,
      variant: "speech",
      x: px + 22,
      y: py + 18,
      width: 268,
      height: 78,
      text: copy.hiddenDialogue[i]!,
      speaker: "Ema",
      fontFamily: theme.defaultFontFamily,
      fontSize: 15,
      textAlign: "center",
      fill: theme.bubbleFill,
      stroke: theme.bubbleStroke,
      strokeWidth: theme.bubbleStrokeWidth,
      textColor: theme.bubbleTextColor,
      tail: {
        enabled: true,
        tipX: px + 240,
        tipY: py + 148,
        bend: 20,
        baseWidth: 20,
        style: "curved",
      },
      zIndex: i + 1,
    };
  });

  const styleOptions = {
    ...createDefaultStyleOptions("classroom-clean"),
    wordlessMode: true,
  };

  return {
    version: 1,
    id: `starter_firstaid_${nanoid(6)}`,
    title: copy.title,
    description: copy.description,
    subject: copy.subject,
    gradeLevel: "3–8",
    locale,
    format: "classroom-16x9",
    themeId: "classroom-clean",
    readingDirection: "ltr",
    styleOptions,
    characters,
    pages: [
      {
        id: "page_firstaid_1",
        title: copy.pageTitle,
        backgroundColor: theme.pageBackground,
        margin: 28,
        gutter: 14,
        layoutId: "four-grid",
        frameTree,
        panels,
        bubbles,
        stickers: [],
        inkStrokes: [],
      },
    ],
    meta: { starterId: "wordless-first-aid", workflow: "wordless" },
  };
}

function buildColoringFable(locale: BublaLocale): BublaDocument {
  const copy = FABLE_COPY[locale];
  const theme = getComicTheme("coloring-book");
  const panelIds = ["fab_p1", "fab_p2", "fab_p3", "fab_p4"] as const;

  const { frameTree } = buildLayoutFrameTree("four-hero-top", (i) => panelIds[i] ?? `fab_p${i + 1}`);

  const characters: CharacterSheet[] = [
    {
      id: "char_crow",
      name: copy.crowName,
      description: copy.crowDesc,
      palette: ["#000000", "#ffffff"],
    },
    {
      id: "char_fox",
      name: copy.foxName,
      description: copy.foxDesc,
      palette: ["#000000", "#ffffff"],
    },
  ];

  const panels: Record<string, ComicPanel> = {};
  panelIds.forEach((panelId, i) => {
    panels[panelId] = {
      id: panelId,
      imageUrl: COLORING_FABLE_ART[i],
      imageTransform: { ...DEFAULT_IMAGE_TRANSFORM },
      backgroundColor: "#ffffff",
      ...(i === 3 ? { caption: copy.moralCaption, captionPosition: "bottom" as const } : {}),
      characterIds: i === 0 ? ["char_crow", "char_fox"] : i === 2 ? ["char_crow"] : ["char_fox"],
      filter: "coloring",
      altText: copy.bubbles[i],
    };
  });

  // Panel bounds for a4-portrait (794x1123, margin 28, gutter 14) four-hero-top
  const bubbles: ComicBubble[] = [
    {
      id: "fab_b1",
      panelId: "fab_p1",
      variant: "thought",
      x: 44,
      y: 44,
      width: 270,
      height: 88,
      text: copy.bubbles[0],
      speaker: copy.crowName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 14,
      textAlign: "center",
      fill: "#ffffff",
      stroke: "#000000",
      strokeWidth: 2.5,
      textColor: "#000000",
      tail: {
        enabled: true,
        tipX: 356,
        tipY: 148,
        bend: 16,
        baseWidth: 20,
        style: "thought",
      },
      zIndex: 1,
    },
    {
      id: "fab_b2",
      panelId: "fab_p2",
      variant: "speech",
      x: 42,
      y: 522,
      width: 208,
      height: 112,
      text: copy.bubbles[1],
      speaker: copy.foxName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 13,
      textAlign: "center",
      fill: "#ffffff",
      stroke: "#000000",
      strokeWidth: 2.5,
      textColor: "#000000",
      tail: {
        enabled: true,
        tipX: 132,
        tipY: 715,
        bend: -14,
        baseWidth: 18,
        style: "curved",
      },
      zIndex: 2,
    },
    {
      id: "fab_b3",
      panelId: "fab_p3",
      variant: "shout",
      x: 292,
      y: 522,
      width: 208,
      height: 102,
      text: copy.bubbles[2],
      speaker: copy.crowName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 14,
      textAlign: "center",
      fill: "#ffffff",
      stroke: "#000000",
      strokeWidth: 2.5,
      textColor: "#000000",
      tail: {
        enabled: true,
        tipX: 430,
        tipY: 678,
        bend: 10,
        baseWidth: 18,
        style: "straight",
      },
      zIndex: 3,
    },
    {
      id: "fab_b4",
      panelId: "fab_p4",
      variant: "speech",
      x: 544,
      y: 522,
      width: 208,
      height: 106,
      text: copy.bubbles[3],
      speaker: copy.foxName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 13,
      textAlign: "center",
      fill: "#ffffff",
      stroke: "#000000",
      strokeWidth: 2.5,
      textColor: "#000000",
      tail: {
        enabled: true,
        tipX: 682,
        tipY: 740,
        bend: 14,
        baseWidth: 18,
        style: "curved",
      },
      zIndex: 4,
    },
  ];

  return {
    version: 1,
    id: `starter_fable_${nanoid(6)}`,
    title: copy.title,
    description: copy.description,
    subject: copy.subject,
    gradeLevel: "1–4",
    locale,
    format: "a4-portrait",
    themeId: "coloring-book",
    readingDirection: "ltr",
    styleOptions: createDefaultStyleOptions("coloring-book"),
    characters,
    pages: [
      {
        id: "page_fable_1",
        title: copy.pageTitle,
        backgroundColor: "#ffffff",
        margin: 28,
        gutter: 14,
        layoutId: "four-hero-top",
        frameTree,
        panels,
        bubbles,
        stickers: [],
        inkStrokes: [],
      },
    ],
    meta: { starterId: "coloring-fable", workflow: "coloring" },
  };
}

function buildWorksheetDialogue(locale: BublaLocale): BublaDocument {
  const copy = WORKSHEET_COPY[locale];
  const theme = getComicTheme("warm-notebook");
  const panelIds = ["ws_p1", "ws_p2", "ws_p3", "ws_p4", "ws_p5", "ws_p6"] as const;

  const { frameTree } = buildLayoutFrameTree("six-grid", (i) => panelIds[i] ?? `ws_p${i + 1}`);

  const characters: CharacterSheet[] = [
    {
      id: "char_bee",
      name: copy.beeName,
      description: copy.beeDesc,
      palette: ["#facc15", "#1e1b18", "#f59e0b"],
    },
  ];

  const panels: Record<string, ComicPanel> = {};
  panelIds.forEach((panelId, i) => {
    panels[panelId] = {
      id: panelId,
      imageUrl: BEES_WORKSHEET_ART[i],
      imageTransform: { ...DEFAULT_IMAGE_TRANSFORM },
      backgroundColor: theme.panelBackground,
      caption: copy.captions[i],
      captionPosition: "bottom",
      placeholderPrompt: copy.prompts[i],
      characterIds: ["char_bee"],
      altText: copy.captions[i],
    };
  });

  const origins: readonly [number, number][] = [
    [28, 28],
    [404, 28],
    [28, 388],
    [404, 388],
    [28, 748],
    [404, 748],
  ];

  const bubbles: ComicBubble[] = panelIds.map((panelId, i) => {
    const [px, py] = origins[i]!;
    return {
      id: `ws_b${i + 1}`,
      panelId,
      variant: "blank-fill",
      x: px + 16,
      y: py + 14,
      width: 248,
      height: 86,
      text: "",
      speaker: copy.beeName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 14,
      textAlign: "left",
      fill: "#ffffff",
      stroke: theme.bubbleStroke,
      strokeWidth: theme.bubbleStrokeWidth,
      textColor: theme.bubbleTextColor,
      tail: {
        enabled: true,
        tipX: px + 178,
        tipY: py + 150,
        bend: i % 2 === 0 ? 16 : -16,
        baseWidth: 18,
        style: "curved",
      },
      zIndex: i + 1,
    };
  });

  const styleOptions = {
    ...createDefaultStyleOptions("warm-notebook"),
    worksheetBlankBubbles: true,
  };

  return {
    version: 1,
    id: `starter_worksheet_${nanoid(6)}`,
    title: copy.title,
    description: copy.description,
    subject: copy.subject,
    gradeLevel: "3–6",
    locale,
    format: "a4-portrait",
    themeId: "warm-notebook",
    readingDirection: "ltr",
    styleOptions,
    characters,
    pages: [
      {
        id: "page_worksheet_1",
        title: copy.pageTitle,
        backgroundColor: theme.pageBackground,
        margin: 28,
        gutter: 14,
        layoutId: "six-grid",
        frameTree,
        panels,
        bubbles,
        stickers: [],
        inkStrokes: [],
      },
    ],
    meta: { starterId: "worksheet-dialogue", workflow: "worksheet" },
  };
}

const STARTER_ALIASES: Readonly<Record<string, StarterComicId>> = {
  photosynthesis: "illustrated-science",
  "velvet-revolution": "illustrated-science",
  "first-aid": "wordless-first-aid",
  "bees-worksheet": "worksheet-dialogue",
};

function resolveStarterId(id: string): StarterComicId {
  if (
    id === "illustrated-science" ||
    id === "wordless-first-aid" ||
    id === "coloring-fable" ||
    id === "worksheet-dialogue"
  ) {
    return id;
  }
  return STARTER_ALIASES[id] ?? "illustrated-science";
}

export function createStarterDocument(
  id: StarterComicId,
  locale: BublaLocale = "en",
): BublaDocument {
  const canonical = resolveStarterId(id);
  switch (canonical) {
    case "illustrated-science":
      return buildIllustratedScience(locale);
    case "wordless-first-aid":
      return buildWordlessFirstAid(locale);
    case "coloring-fable":
      return buildColoringFable(locale);
    case "worksheet-dialogue":
      return buildWorksheetDialogue(locale);
  }
}
