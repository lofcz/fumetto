import { nanoid } from "nanoid";
import {
  buildLayoutFrameTree,
  createBlankDocument,
  createDefaultStyleOptions,
  DEFAULT_IMAGE_TRANSFORM,
  getComicTheme,
} from "@/model/presets";
import {
  createPythagorasMathStarter,
  createStarterDocument,
  exampleArt,
} from "@/model/starterComics";
import type {
  FumettoDocument,
  FumettoLocale,
  CharacterSheet,
  ComicBubble,
  ComicPanel,
} from "@/types/comic";

export type DemoStarterId =
  | "photosynthesis"
  | "pythagoras-math"
  | "velvet-revolution"
  | "first-aid"
  | "bees-worksheet"
  | "coloring-fable"
  | "blank";

export const DEMO_STARTER_IDS: readonly DemoStarterId[] = [
  "photosynthesis",
  "pythagoras-math",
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

// ---------------------------------------------------------------------------
// Velvet Revolution (November 1989) — 16:9 Classroom Projection 4-Panel Comic
// Real Franco-Belgian ligne-claire WebP artwork (public/examples/velvet-*.webp)
// ---------------------------------------------------------------------------

const VELVET_REVOLUTION_ART_FILES = [
  "velvet-1.webp",
  "velvet-2.webp",
  "velvet-3.webp",
  "velvet-4.webp",
] as const;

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

const VELVET_COPY: Readonly<Record<FumettoLocale, VelvetCopy>> = {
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

function buildVelvetRevolution(locale: FumettoLocale): FumettoDocument {
  const copy = VELVET_COPY[locale];
  const theme = getComicTheme("dyslexia-contrast");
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
      imageUrl: exampleArt(VELVET_REVOLUTION_ART_FILES[i]!),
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
    themeId: "dyslexia-contrast",
    readingDirection: "ltr",
    styleOptions: createDefaultStyleOptions("dyslexia-contrast"),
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
  locale: FumettoLocale = "en",
): FumettoDocument {
  let doc: FumettoDocument;
  switch (id) {
    case "photosynthesis":
      doc = createStarterDocument("illustrated-science", locale);
      break;
    case "pythagoras-math":
      doc = createPythagorasMathStarter(locale);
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

export const DEMO_GALLERY_COPY: Readonly<Record<FumettoLocale, DemoGalleryCopy>> = {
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
      "pythagoras-math": {
        shortLabel: "Pythagoras (Math & FIM)",
        title: "Pythagorean Theorem: The Ladder Puzzle",
        description:
          "4-panel 16:9 math comic with MathLive LaTeX equations and partial fill-in-the-middle blanks.",
        formatLabel: "16:9 Projection",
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
      "pythagoras-math": {
        shortLabel: "Pythagorova věta (matematika)",
        title: "Pythagorova věta: Hádanka se žebříkem",
        description:
          "Čtyřpanelový matematický komiks 16:9 se vzorci LaTeX a částečným zakrýváním pro doplňovačku.",
        formatLabel: "Projekce 16:9",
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
      "pythagoras-math": {
        shortLabel: "Pytagorova veta (matematika)",
        title: "Pytagorova veta: Hádanka s rebríkom",
        description:
          "Štvorpanelový matematický komiks 16:9 so vzorcami LaTeX a čiastočným zakrývaním na doplňovačku.",
        formatLabel: "Projekcia 16:9",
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
      "pythagoras-math": {
        shortLabel: "Twierdzenie Pitagorasa (matematyka)",
        title: "Twierdzenie Pitagorasa: Zagadka z drabiną",
        description:
          "Czterokadrowy komiks matematyczny 16:9 ze wzorami LaTeX i częściowymi lukami do uzupełnienia.",
        formatLabel: "Projekcja 16:9",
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
    case "photosynthesis":
      return exampleArt("photo-1.webp");
    case "pythagoras-math":
      return exampleArt("pythagoras-1.webp");
    case "velvet-revolution":
      return exampleArt("velvet-2.webp");
    case "first-aid":
      return exampleArt("firstaid-1.webp");
    case "bees-worksheet":
      return exampleArt("bees-1.webp");
    case "coloring-fable": {
      const sample = createStarterDocument("coloring-fable", "en");
      const firstPanel = Object.values(sample.pages[0]?.panels ?? {})[0];
      return firstPanel?.imageUrl ?? "";
    }
    case "blank":
      return "";
  }
}

export function getDemoStarterMeta(
  id: DemoStarterId,
  locale: FumettoLocale,
): DemoStarterOption {
  const copy = DEMO_GALLERY_COPY[locale] ?? DEMO_GALLERY_COPY.en;
  const entry = copy.starters[id];

  const metaById: Record<
    DemoStarterId,
    { workflow: keyof DemoGalleryCopy["workflows"]; panelCount: number; grades: string }
  > = {
    photosynthesis: { workflow: "illustrated", panelCount: 6, grades: "4–7" },
    "pythagoras-math": { workflow: "worksheet", panelCount: 4, grades: "6–9" },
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
    previewImageUrl: getStarterPreviewUrl(id),
  };
}
