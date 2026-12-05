import { nanoid } from "nanoid";
import {
  buildLayoutFrameTree,
  createBlankDocument,
  createDefaultStyleOptions,
  DEFAULT_IMAGE_TRANSFORM,
  getComicTheme,
} from "@/model/presets";
import { createStarterDocument } from "@/model/starterComics";
import type {
  BublaDocument,
  BublaLocale,
  CharacterSheet,
  ComicBubble,
  ComicPanel,
} from "@/types/comic";

export type DemoStarterId =
  | "photosynthesis"
  | "velvet-revolution"
  | "first-aid"
  | "bees-worksheet"
  | "coloring-fable"
  | "blank";

export const DEMO_STARTER_IDS: readonly DemoStarterId[] = [
  "photosynthesis",
  "velvet-revolution",
  "first-aid",
  "bees-worksheet",
] as const;

export interface DemoStarterOption {
  id: DemoStarterId;
  shortLabel: string;
  title: string;
  description: string;
  workflowLabel: string;
  formatLabel: string;
  panelCount: number;
  grades: string;
  previewImageUrl: string;
}

function svgDataUri(viewBox: string, body: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="100%" height="100%">${body}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ---------------------------------------------------------------------------
// Velvet Revolution (November 1989) — 16:9 Classroom Projection 4-Panel Comic
// Clean Franco-Belgian ligne-claire text-free SVG artwork
// ---------------------------------------------------------------------------

const VELVET_REVOLUTION_ART: readonly string[] = [
  // Panel 1: Evening student candlelit march along Prague street (17 Nov 1989)
  svgDataUri(
    "0 0 600 320",
    `
    <rect width="600" height="215" fill="#1e293b"/>
    <rect y="215" width="600" height="105" fill="#cbd5e1"/>
    <line x1="0" y1="215" x2="600" y2="215" stroke="#18181b" stroke-width="3"/>
    <rect x="24" y="68" width="110" height="147" fill="#475569" stroke="#18181b" stroke-width="3"/>
    <polygon points="18,68 79,28 140,68" fill="#991b1b" stroke="#18181b" stroke-width="3"/>
    <rect x="460" y="76" width="116" height="139" fill="#334155" stroke="#18181b" stroke-width="3"/>
    <polygon points="454,76 518,36 582,76" fill="#7f1d1d" stroke="#18181b" stroke-width="3"/>
    <g fill="#fef08a" stroke="#18181b" stroke-width="2">
      <rect x="44" y="96" width="22" height="28" rx="2"/>
      <rect x="86" y="96" width="22" height="28" rx="2"/>
      <rect x="484" y="102" width="22" height="28" rx="2"/>
      <rect x="526" y="102" width="22" height="28" rx="2"/>
    </g>
    <g stroke="#18181b" stroke-width="3">
      <circle cx="210" cy="186" r="20" fill="#fed7aa"/>
      <path d="M188 210 L232 210 L240 284 L180 284 Z" fill="#2563eb"/>
      <circle cx="298" cy="180" r="21" fill="#fde68a"/>
      <path d="M276 205 L320 205 L328 284 L268 284 Z" fill="#0d9488"/>
      <circle cx="388" cy="186" r="20" fill="#fed7aa"/>
      <path d="M366 210 L410 210 L418 284 L358 284 Z" fill="#d97706"/>
    </g>
    <g>
      <rect x="242" y="218" width="8" height="26" rx="2" fill="#ffffff" stroke="#18181b" stroke-width="2"/>
      <ellipse cx="246" cy="209" rx="7" ry="10" fill="#facc15" stroke="#ea580c" stroke-width="2"/>
      <rect x="334" y="214" width="8" height="28" rx="2" fill="#ffffff" stroke="#18181b" stroke-width="2"/>
      <ellipse cx="338" cy="205" rx="7" ry="10" fill="#facc15" stroke="#ea580c" stroke-width="2"/>
      <rect x="424" y="220" width="8" height="24" rx="2" fill="#ffffff" stroke="#18181b" stroke-width="2"/>
      <ellipse cx="428" cy="211" rx="7" ry="10" fill="#facc15" stroke="#ea580c" stroke-width="2"/>
    </g>
    `,
  ),
  // Panel 2: Raised hands jingling keys over Wenceslas Square crowd
  svgDataUri(
    "0 0 600 320",
    `
    <rect width="600" height="320" fill="#dbeafe"/>
    <rect y="220" width="600" height="100" fill="#94a3b8"/>
    <g fill="#475569" stroke="#18181b" stroke-width="2.5">
      <circle cx="80" cy="238" r="22"/>
      <circle cx="145" cy="244" r="22"/>
      <circle cx="220" cy="236" r="24"/>
      <circle cx="305" cy="242" r="24"/>
      <circle cx="390" cy="236" r="24"/>
      <circle cx="470" cy="244" r="22"/>
      <circle cx="535" cy="238" r="22"/>
    </g>
    <g stroke="#18181b" stroke-width="3" fill="#fed7aa" stroke-linejoin="round">
      <rect x="172" y="156" width="28" height="90" rx="12"/>
      <rect x="288" y="138" width="32" height="108" rx="13"/>
      <rect x="406" y="158" width="28" height="88" rx="12"/>
    </g>
    <g fill="#facc15" stroke="#18181b" stroke-width="2.5">
      <circle cx="186" cy="140" r="14" fill="none" stroke-width="4"/>
      <rect x="182" y="114" width="8" height="26" rx="2"/>
      <circle cx="304" cy="118" r="16" fill="none" stroke-width="4"/>
      <rect x="299" y="88" width="10" height="30" rx="2"/>
      <rect x="309" y="96" width="8" height="5"/>
      <circle cx="420" cy="142" r="14" fill="none" stroke-width="4"/>
      <rect x="416" y="116" width="8" height="26" rx="2"/>
    </g>
    <g stroke="#f59e0b" stroke-width="3" stroke-linecap="round">
      <path d="M268 106 Q258 96 268 86" fill="none"/>
      <path d="M340 106 Q350 96 340 86" fill="none"/>
      <path d="M156 126 Q148 118 156 110" fill="none"/>
      <path d="M448 128 Q456 120 448 112" fill="none"/>
    </g>
    `,
  ),
  // Panel 3: Balcony speech with microphones and tricolor ribbon
  svgDataUri(
    "0 0 600 320",
    `
    <rect width="600" height="320" fill="#fef3c7"/>
    <rect x="70" y="34" width="460" height="286" fill="#f5e6cc" stroke="#18181b" stroke-width="3"/>
    <rect x="112" y="180" width="376" height="114" fill="#d6d3d1" stroke="#18181b" stroke-width="3.5"/>
    <line x1="112" y1="204" x2="488" y2="204" stroke="#18181b" stroke-width="3"/>
    <g stroke="#18181b" stroke-width="3">
      <circle cx="300" cy="116" r="28" fill="#fed7aa"/>
      <path d="M272 108 C276 80, 324 80, 328 108" fill="#92400e"/>
      <path d="M254 148 L346 148 L354 204 L246 204 Z" fill="#334155"/>
    </g>
    <rect x="266" y="158" width="12" height="26" rx="2" fill="#ffffff" stroke="#18181b" stroke-width="2"/>
    <rect x="278" y="158" width="12" height="26" rx="2" fill="#dc2626" stroke="#18181b" stroke-width="2"/>
    <rect x="290" y="158" width="12" height="26" rx="2" fill="#2563eb" stroke="#18181b" stroke-width="2"/>
    <line x1="342" y1="204" x2="328" y2="144" stroke="#18181b" stroke-width="4" stroke-linecap="round"/>
    <circle cx="326" cy="140" r="8" fill="#18181b"/>
    `,
  ),
  // Panel 4: Bright morning over Prague skyline with peaceful tricolor flags
  svgDataUri(
    "0 0 600 320",
    `
    <rect width="600" height="235" fill="#bae6fd"/>
    <circle cx="495" cy="78" r="38" fill="#facc15" stroke="#18181b" stroke-width="3"/>
    <rect y="235" width="600" height="85" fill="#e2e8f0"/>
    <line x1="0" y1="235" x2="600" y2="235" stroke="#18181b" stroke-width="3"/>
    <path d="M60 235 L60 155 L110 120 L160 155 L160 235 Z" fill="#fef3c7" stroke="#18181b" stroke-width="3"/>
    <path d="M200 235 L200 135 L235 90 L270 135 L270 235 Z" fill="#fde68a" stroke="#18181b" stroke-width="3"/>
    <path d="M310 235 L310 165 L395 165 L395 235 Z" fill="#fed7aa" stroke="#18181b" stroke-width="3"/>
    <g stroke="#18181b" stroke-width="3">
      <line x1="235" y1="90" x2="235" y2="48"/>
      <polygon points="235,48 292,62 235,76" fill="#2563eb"/>
      <rect x="235" y="48" width="57" height="14" fill="#ffffff"/>
      <rect x="235" y="62" width="57" height="14" fill="#dc2626"/>
      <polygon points="235,48 263,62 235,76" fill="#2563eb"/>
    </g>
    <g stroke="#18181b" stroke-width="3">
      <circle cx="185" cy="240" r="18" fill="#fed7aa"/>
      <path d="M164 260 L206 260 L212 315 L158 315 Z" fill="#2563eb"/>
      <circle cx="315" cy="240" r="18" fill="#fde68a"/>
      <path d="M294 260 L336 260 L342 315 L288 315 Z" fill="#0d9488"/>
      <circle cx="435" cy="240" r="18" fill="#fed7aa"/>
      <path d="M414 260 L456 260 L462 315 L408 315 Z" fill="#ea580c"/>
    </g>
    `,
  ),
];

interface VelvetCopy {
  title: string;
  description: string;
  subject: string;
  pageTitle: string;
  studentName: string;
  speakerName: string;
  studentDesc: string;
  speakerDesc: string;
  captions: readonly [string, string, string, string];
  bubbles: readonly [string, string, string, string];
}

const VELVET_COPY: Readonly<Record<BublaLocale, VelvetCopy>> = {
  en: {
    title: "Velvet Revolution 1989: Peaceful Change",
    description:
      "Four-panel 16:9 classroom projection comic introducing the peaceful November 1989 transition in Czechoslovakia.",
    subject: "History & Civics",
    pageTitle: "November 1989 in Four Key Moments",
    studentName: "Klára",
    speakerName: "Civic Forum Speaker",
    studentDesc: "University student wearing a blue winter coat and holding a candle.",
    speakerDesc: "Calm speaker on the Prague balcony wearing a tricolor ribbon.",
    captions: [
      "17 Nov 1989 — Peaceful student march",
      "Wenceslas Square — Jingling keys",
      "Civic Forum — Dialogue without violence",
      "December 1989 — Return of free elections",
    ],
    bubbles: [
      "We march peacefully with candles because we want free speech and open schools.",
      "Listen to thousands of keys ringing together—time for change has arrived!",
      "Our strength is truth, civic courage, and peaceful conversation.",
      "Without a single shot fired, citizens opened the door to democracy!",
    ],
  },
  cs: {
    title: "Sametová revoluce 1989: Pokojná změna",
    description:
      "Čtyřpanelový 16:9 projekční komiks pro výuku dějepisu o pokojném listopadu 1989 v Československu.",
    subject: "Dějepis a občanská výchova",
    pageTitle: "Listopad 1989 ve čtyřech klíčových okamžicích",
    studentName: "Klára",
    speakerName: "Řečník Občanského fóra",
    studentDesc: "Studentka v modrém zimním kabátu se svíčkou v ruce.",
    speakerDesc: "Klidný řečník na pražském balkoně s trikolórou na klopě.",
    captions: [
      "17. listopadu 1989 — Pokojný studentský průvod",
      "Václavské náměstí — Cinkání klíčů",
      "Občanské fórum — Dialog bez násilí",
      "Prosinec 1989 — Návrat svobodných voleb",
    ],
    bubbles: [
      "Jdeme pokojně se svíčkami, protože chceme svobodu slova a otevřené školy.",
      "Slyšíš tisíce cinkajících klíčů? Starému režimu právě odzvonilo!",
      "Naší silou je pravda, občanská odvaha a klidný rozhovor.",
      "Bez jediného výstřelu otevřeli občané dveře ke svobodné demokracii!",
    ],
  },
  sk: {
    title: "Nežná revolúcia 1989: Pokojná zmena",
    description:
      "Štvorpanelový 16:9 projekčný komiks na hodinu dejepisu o pokojnom novembri 1989 v Československu.",
    subject: "Dejepis a občianska náuka",
    pageTitle: "November 1989 v štyroch kľúčových okamihoch",
    studentName: "Klára",
    speakerName: "Rečník občianskeho hnutia",
    studentDesc: "Študentka v modrom zimnom kabáte so sviečkou v ruke.",
    speakerDesc: "Pokojný rečník na balkóne s trikolórou na klope.",
    captions: [
      "17. novembra 1989 — Pokojný študentský pochod",
      "Námestia plné ľudí — Štrnganie kľúčmi",
      "Verejnosť proti násiliu — Dialóg bez násilia",
      "December 1989 — Návrat slobodných volieb",
    ],
    bubbles: [
      "Kráčame pokojne so sviečkami, pretože chceme slobodu slova a otvorené školy.",
      "Počuješ tisíce štrngajúcich kľúčov? Prišiel čas na slobodnú zmenu!",
      "Našou silou je pravda, občianska odvaha a pokojný dialóg.",
      "Bez jediného výstrelu otvorili občania dvere k demokracii!",
    ],
  },
  pl: {
    title: "Aksamitna rewolucja 1989: Pokojowa zmiana",
    description:
      "Czterokadrowy komiks projekcyjny 16:9 na lekcję historii o pokojowym listopadzie 1989 roku w Czechosłowacji.",
    subject: "Historia i WOS",
    pageTitle: "Listopad 1989 w czterech kluczowych scenach",
    studentName: "Klara",
    speakerName: "Mówca Forum Obywatelskiego",
    studentDesc: "Studentka w niebieskim płaszczu trzymająca zapaloną świecę.",
    speakerDesc: "Spokojny mówca na balkonie z trójkolorową wstążką.",
    captions: [
      "17 listopada 1989 — Pokojowy marsz studentów",
      "Plac Wacława — Brzęk kluczy",
      "Forum Obywatelskie — Rozmowa bez przemocy",
      "Grudzień 1989 — Powrót wolnych wyborów",
    ],
    bubbles: [
      "Idziemy pokojowo ze świecami, bo chcemy wolności słowa i otwartych szkół.",
      "Słyszysz tysiące dzwoniących kluczy? Nadszedł czas na zmianę!",
      "Naszą siłą jest prawda, odwaga obywatelska i spokojny dialog.",
      "Bez jednego wystrzału obywatele otworzyli drzwi do demokracji!",
    ],
  },
};

function buildVelvetRevolution(locale: BublaLocale): BublaDocument {
  const copy = VELVET_COPY[locale];
  const theme = getComicTheme("franco-belgian");
  const { frameTree, panels: builtPanels } = buildLayoutFrameTree(
    "four-grid",
    (index) => `velvet_p${index + 1}`,
  );
  const panelIds = Object.keys(builtPanels);

  const characters: CharacterSheet[] = [
    {
      id: "char_klara",
      name: copy.studentName,
      description: copy.studentDesc,
      palette: ["#2563eb", "#facc15", "#1e293b"],
    },
    {
      id: "char_speaker",
      name: copy.speakerName,
      description: copy.speakerDesc,
      palette: ["#334155", "#dc2626", "#2563eb"],
    },
  ];

  // Classroom 16:9 (1280 x 720), margin 24, gutter 16 -> each panel ~608 x 328
  const colX = [24, 648];
  const rowY = [24, 368];

  const panels: Record<string, ComicPanel> = {};
  panelIds.forEach((panelId, i) => {
    panels[panelId] = {
      id: panelId,
      imageUrl: VELVET_REVOLUTION_ART[i],
      imageTransform: { ...DEFAULT_IMAGE_TRANSFORM },
      backgroundColor: theme.panelBackground,
      caption: copy.captions[i],
      captionPosition: "top",
      characterIds: i === 2 ? ["char_speaker"] : ["char_klara"],
      filter: "none",
      altText: copy.captions[i],
    };
  });

  const bubbles: ComicBubble[] = panelIds.map((panelId, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const px = colX[col];
    const py = rowY[row];
    return {
      id: `velvet_b${i + 1}`,
      panelId,
      variant: i === 1 ? "shout" : "speech",
      x: px + (col === 0 ? 18 : 260),
      y: py + 42,
      width: 316,
      height: 82,
      text: copy.bubbles[i],
      speaker: i === 2 ? copy.speakerName : copy.studentName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 15,
      textAlign: "center",
      fill: theme.bubbleFill,
      stroke: theme.bubbleStroke,
      strokeWidth: theme.bubbleStrokeWidth,
      textColor: theme.bubbleTextColor,
      tail: {
        enabled: true,
        tipX: px + (col === 0 ? 225 : 335),
        tipY: py + 170,
        bend: col === 0 ? 16 : -16,
        baseWidth: 18,
        style: "curved",
      },
      zIndex: i + 1,
    };
  });

  return {
    version: 1,
    id: `starter_velvet_${nanoid(6)}`,
    title: copy.title,
    description: copy.description,
    subject: copy.subject,
    gradeLevel: "6–9",
    locale,
    format: "classroom-16x9",
    themeId: "franco-belgian",
    readingDirection: "ltr",
    styleOptions: createDefaultStyleOptions("franco-belgian"),
    characters,
    pages: [
      {
        id: "page_velvet_1",
        title: copy.pageTitle,
        backgroundColor: theme.pageBackground,
        margin: 24,
        gutter: 16,
        layoutId: "four-grid",
        frameTree,
        panels,
        bubbles,
        stickers: [],
        inkStrokes: [],
      },
    ],
    meta: {
      starterId: "velvet-revolution",
      demoStarterId: "velvet-revolution",
      workflow: "illustrated",
    },
  };
}

export function createDemoStarterDocument(
  id: DemoStarterId,
  locale: BublaLocale = "en",
): BublaDocument {
  let doc: BublaDocument;
  switch (id) {
    case "photosynthesis":
      doc = createStarterDocument("illustrated-science", locale);
      break;
    case "velvet-revolution":
      doc = buildVelvetRevolution(locale);
      break;
    case "first-aid":
      doc = createStarterDocument("wordless-first-aid", locale);
      break;
    case "bees-worksheet":
      doc = createStarterDocument("worksheet-dialogue", locale);
      break;
    case "coloring-fable":
      doc = createStarterDocument("coloring-fable", locale);
      break;
    case "blank":
      doc = createBlankDocument({ locale });
      break;
  }

  return {
    ...doc,
    meta: {
      ...(doc.meta ?? {}),
      demoStarterId: id,
    },
  };
}

// ---------------------------------------------------------------------------
// Localized Demo Copy (EN / CS / SK / PL)
// ---------------------------------------------------------------------------

export interface DemoGalleryCopy {
  modalTitle: string;
  modalSubtitle: string;
  coloringFableAction: string;
  blankPageAction: string;
  gradesPrefix: string;
  workflows: {
    illustrated: string;
    projection: string;
    wordless: string;
    worksheet: string;
    coloring: string;
    blank: string;
  };
  starters: Record<
    DemoStarterId,
    {
      shortLabel: string;
      title: string;
      description: string;
      formatLabel: string;
    }
  >;
}

export const DEMO_GALLERY_COPY: Readonly<Record<BublaLocale, DemoGalleryCopy>> = {
  en: {
    modalTitle: "Educational Starter Comics",
    modalSubtitle:
      "Switch instantly between four classroom workflows — Western LTR layouts, crisp diacritics, 1-click coloring mode, and live drawing playback.",
    coloringFableAction: "The Fox & the Crow (Coloring Fable)",
    blankPageAction: "Blank Comic Page",
    gradesPrefix: "Grades",
    workflows: {
      illustrated: "Illustrated",
      projection: "16:9 Board",
      wordless: "Wordless",
      worksheet: "Worksheet",
      coloring: "Coloring",
      blank: "Blank",
    },
    starters: {
      photosynthesis: {
        shortLabel: "Photosynthesis",
        title: "Photosynthesis: The Leaf's Solar Kitchen",
        description:
          "6-panel A4 biology strip showing sunlight, water, CO₂, chloroplasts, glucose, and oxygen.",
        formatLabel: "A4 Portrait",
      },
      "velvet-revolution": {
        shortLabel: "Velvet Revolution",
        title: "Velvet Revolution 1989 (16:9 Classroom)",
        description:
          "4-panel widescreen history projection comic designed for classroom boards and live playback.",
        formatLabel: "16:9 Projection",
      },
      "first-aid": {
        shortLabel: "First Aid",
        title: "First Aid: Helping a Friend Safely",
        description:
          "Wordless 4-panel speaking & storytelling strip — toggle bubbles off/on for classroom discussion.",
        formatLabel: "16:9 Projection",
      },
      "bees-worksheet": {
        shortLabel: "Bees Worksheet",
        title: "How Bees Help Flowers (Fill-in Worksheet)",
        description:
          "6-panel printable student worksheet with blank ruled speech bubbles for writing pollination steps.",
        formatLabel: "A4 Portrait",
      },
      "coloring-fable": {
        shortLabel: "Coloring Fable",
        title: "The Fox and the Crow (Coloring Page)",
        description:
          "Black-and-white printable coloring comic adapting Aesop's classic fable for early readers.",
        formatLabel: "A4 Portrait",
      },
      blank: {
        shortLabel: "Blank Page",
        title: "Blank Comic Page",
        description: "Start from a clean A4 page and split panels with the knife tool.",
        formatLabel: "A4 Portrait",
      },
    },
  },
  cs: {
    modalTitle: "Výukové startovací komiksy",
    modalSubtitle:
      "Přepínejte okamžitě mezi čtyřmi školními scénáři — západní rozvržení zleva doprava, ostrá česká diakritika, omalovánkový režim i živé dokreslování.",
    coloringFableAction: "Liška a vrána (Omalovánková bajka)",
    blankPageAction: "Prázdná stránka",
    gradesPrefix: "Ročník",
    workflows: {
      illustrated: "Ilustrovaný",
      projection: "Tabule 16:9",
      wordless: "Němý komiks",
      worksheet: "Pracovní list",
      coloring: "K vybarvení",
      blank: "Prázdný",
    },
    starters: {
      photosynthesis: {
        shortLabel: "Fotosyntéza",
        title: "Fotosyntéza: Sluneční kuchyně listu",
        description:
          "Šestipanelový přírodopisný komiks A4 o světle, vodě, CO₂, chloroplastech, glukóze a kyslíku.",
        formatLabel: "A4 na výšku",
      },
      "velvet-revolution": {
        shortLabel: "Sametová revoluce",
        title: "Sametová revoluce 1989 (Tabule 16:9)",
        description:
          "Čtyřpanelový dějepisný komiks 16:9 připravený pro projekci na tabuli i diskusi ve třídě.",
        formatLabel: "Projekce 16:9",
      },
      "first-aid": {
        shortLabel: "První pomoc",
        title: "První pomoc: Jak bezpečně pomoci kamarádovi",
        description:
          "Čtyřpanelový němý komiks pro společné vyprávění a nácvik kroků první pomoci.",
        formatLabel: "Projekce 16:9",
      },
      "bees-worksheet": {
        shortLabel: "Včely (pracovní list)",
        title: "Jak včely pomáhají květům (Doplňovačka)",
        description:
          "Šestipanelový pracovní list s prázdnými bublinami pro vlastní dialogy žáků o opylování.",
        formatLabel: "A4 na výšku",
      },
      "coloring-fable": {
        shortLabel: "Bajka k vybarvení",
        title: "Liška a vrána (Komiks k vybarvení)",
        description:
          "Černobílý komiks k tisku a vybarvení na motivy Ezopovy bajky pro 1. stupeň.",
        formatLabel: "A4 na výšku",
      },
      blank: {
        shortLabel: "Prázdná stránka",
        title: "Prázdná komiksová stránka",
        description: "Začněte čistou stránkou A4 a rozdělte panely nástrojem nože.",
        formatLabel: "A4 na výšku",
      },
    },
  },
  sk: {
    modalTitle: "Vzdelávacie štartovacie komiksy",
    modalSubtitle:
      "Prepínajte okamžite medzi štyrmi školskými scenármi — západné rozloženie zľava doprava, ostrá slovenská diakritika, vyfarbovací režim a živé kreslenie.",
    coloringFableAction: "Líška a vrana (Vyfarbovacia bájka)",
    blankPageAction: "Prázdna strana",
    gradesPrefix: "Ročník",
    workflows: {
      illustrated: "Ilustrovaný",
      projection: "Tabuľa 16:9",
      wordless: "Nemý komiks",
      worksheet: "Pracovný list",
      coloring: "Na vyfarbenie",
      blank: "Prázdny",
    },
    starters: {
      photosynthesis: {
        shortLabel: "Fotosyntéza",
        title: "Fotosyntéza: Slnečná kuchyňa listu",
        description:
          "Šesťpanelový prírodovedný komiks A4 o svetle, vode, CO₂, chloroplastoch, glukóze a kyslíku.",
        formatLabel: "A4 na výšku",
      },
      "velvet-revolution": {
        shortLabel: "Nežná revolúcia",
        title: "Nežná revolúcia 1989 (Tabuľa 16:9)",
        description:
          "Štvorpanelový dejepisný komiks 16:9 navrhnutý pre projekciu na tabuľu a triednu diskusiu.",
        formatLabel: "Projekcia 16:9",
      },
      "first-aid": {
        shortLabel: "Prvá pomoc",
        title: "Prvá pomoc: Ako bezpečne pomôcť kamarátovi",
        description:
          "Štvorpanelový nemý komiks na spoločné rozprávanie a nácvik krokov prvej pomoci.",
        formatLabel: "Projekcia 16:9",
      },
      "bees-worksheet": {
        shortLabel: "Včely (pracovný list)",
        title: "Ako včely pomáhajú kvetom (Doplňovačka)",
        description:
          "Šesťpanelový pracovný list s prázdnymi bublinami na vlastné dialógy žiakov o opeľovaní.",
        formatLabel: "A4 na výšku",
      },
      "coloring-fable": {
        shortLabel: "Bájka na vyfarbenie",
        title: "Líška a vrana (Komiks na vyfarbenie)",
        description:
          "Čiernobiely komiks na tlač a vyfarbenie podľa Ezopovej bájky pre mladších žiakov.",
        formatLabel: "A4 na výšku",
      },
      blank: {
        shortLabel: "Prázdna strana",
        title: "Prázdna komiksová strana",
        description: "Začnite čistou stranou A4 a rozdeľte panely nástrojom noža.",
        formatLabel: "A4 na výšku",
      },
    },
  },
  pl: {
    modalTitle: "Edukacyjne komiksy startowe",
    modalSubtitle:
      "Przełączaj się błyskawicznie między czterema scenariuszami lekcji — układ od lewej do prawej, polska diakrytyka, tryb kolorowanki i rysowanie na żywo.",
    coloringFableAction: "Lis i kruk (Bajka do kolorowania)",
    blankPageAction: "Pusta strona",
    gradesPrefix: "Klasy",
    workflows: {
      illustrated: "Ilustrowany",
      projection: "Tablica 16:9",
      wordless: "Komiks bez słów",
      worksheet: "Karta pracy",
      coloring: "Kolorowanka",
      blank: "Pusty",
    },
    starters: {
      photosynthesis: {
        shortLabel: "Fotosynteza",
        title: "Fotosynteza: Słoneczna kuchnia liścia",
        description:
          "Sześciokadrowy komiks biologiczny A4 o świetle, wodzie, CO₂, chloroplastach, glukozie i tlenie.",
        formatLabel: "A4 pionowo",
      },
      "velvet-revolution": {
        shortLabel: "Aksamitna rewolucja",
        title: "Aksamitna rewolucja 1989 (Tablica 16:9)",
        description:
          "Czterokadrowy komiks historyczny 16:9 zaprojektowany do projekcji na tablicy i dyskusji.",
        formatLabel: "Projekcja 16:9",
      },
      "first-aid": {
        shortLabel: "Pierwsza pomoc",
        title: "Pierwsza pomoc: Jak bezpiecznie pomóc koledze",
        description:
          "Czterokadrowy komiks bez słów do opowiadania historii i utrwalania zasad pierwszej pomocy.",
        formatLabel: "Projekcja 16:9",
      },
      "bees-worksheet": {
        shortLabel: "Pszczoły (karta pracy)",
        title: "Jak pszczoły pomagają kwiatom (Karta pracy)",
        description:
          "Sześciokadrowa karta pracy z pustymi dymkami do wpisywania dialogów przez uczniów.",
        formatLabel: "A4 pionowo",
      },
      "coloring-fable": {
        shortLabel: "Bajka do kolorowania",
        title: "Lis i kruk (Komiks do kolorowania)",
        description:
          "Czarno-biały komiks do druku i kolorowania na podstawie bajki Ezopa dla młodszych klas.",
        formatLabel: "A4 pionowo",
      },
      blank: {
        shortLabel: "Pusta strona",
        title: "Pusta strona komiksu",
        description: "Zacznij od czystej strony A4 i podziel kadry narzędziem noża.",
        formatLabel: "A4 pionowo",
      },
    },
  },
};

function getStarterPreviewUrl(id: DemoStarterId): string {
  switch (id) {
    case "photosynthesis": {
      const sample = createStarterDocument("illustrated-science", "en");
      const firstPanel = Object.values(sample.pages[0]?.panels ?? {})[0];
      return firstPanel?.imageUrl ?? "";
    }
    case "velvet-revolution":
      return VELVET_REVOLUTION_ART[1];
    case "first-aid": {
      const sample = createStarterDocument("wordless-first-aid", "en");
      const firstPanel = Object.values(sample.pages[0]?.panels ?? {})[0];
      return firstPanel?.imageUrl ?? "";
    }
    case "bees-worksheet": {
      const sample = createStarterDocument("worksheet-dialogue", "en");
      const firstPanel = Object.values(sample.pages[0]?.panels ?? {})[0];
      return firstPanel?.imageUrl ?? "";
    }
    case "coloring-fable": {
      const sample = createStarterDocument("coloring-fable", "en");
      const firstPanel = Object.values(sample.pages[0]?.panels ?? {})[0];
      return firstPanel?.imageUrl ?? "";
    }
    case "blank":
      return "";
  }
}

const PREVIEW_CACHE: Partial<Record<DemoStarterId, string>> = {};

function getCachedPreview(id: DemoStarterId): string {
  if (PREVIEW_CACHE[id] === undefined) {
    PREVIEW_CACHE[id] = getStarterPreviewUrl(id);
  }
  return PREVIEW_CACHE[id] ?? "";
}

export function getDemoStarterMeta(
  id: DemoStarterId,
  locale: BublaLocale,
): DemoStarterOption {
  const copy = DEMO_GALLERY_COPY[locale] ?? DEMO_GALLERY_COPY.en;
  const entry = copy.starters[id];

  const metaById: Record<
    DemoStarterId,
    { workflow: keyof DemoGalleryCopy["workflows"]; panelCount: number; grades: string }
  > = {
    photosynthesis: { workflow: "illustrated", panelCount: 6, grades: "4–7" },
    "velvet-revolution": { workflow: "projection", panelCount: 4, grades: "6–9" },
    "first-aid": { workflow: "wordless", panelCount: 4, grades: "3–8" },
    "bees-worksheet": { workflow: "worksheet", panelCount: 6, grades: "3–6" },
    "coloring-fable": { workflow: "coloring", panelCount: 4, grades: "1–4" },
    blank: { workflow: "blank", panelCount: 4, grades: "1–9" },
  };

  const spec = metaById[id];
  return {
    id,
    shortLabel: entry.shortLabel,
    title: entry.title,
    description: entry.description,
    workflowLabel: copy.workflows[spec.workflow],
    formatLabel: entry.formatLabel,
    panelCount: spec.panelCount,
    grades: spec.grades,
    previewImageUrl: getCachedPreview(id),
  };
}
