import { nanoid } from "nanoid";
import type {
  FumettoDocument,
  FumettoLocale,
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
  | "worksheet-dialogue"
  | "pythagoras-math";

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
  Object.freeze({
    id: "pythagoras-math",
    workflow: "worksheet",
    panelCount: 4,
    recommendedGrades: "6–9",
  }),
]);

export function exampleArt(file: string): string {
  const g = globalThis as {
    document?: { baseURI?: string };
    URL?: new (input: string, base?: string) => { href: string };
  };
  if (g.document?.baseURI && typeof g.URL === "function") {
    return new g.URL(`examples/${file}`, g.document.baseURI).href;
  }
  return `./examples/${file}`;
}

function svgDataUri(viewBox: string, body: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="100%" height="100%">${body}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ---------------------------------------------------------------------------
// Franco-Belgian ligne-claire WebP example art (public/examples/*.webp)
// ---------------------------------------------------------------------------

const PHOTOSYNTHESIS_ART_FILES = [
  "photo-1.webp",
  "photo-2.webp",
  "photo-3.webp",
  "photo-4.webp",
  "photo-5.webp",
  "photo-6.webp",
] as const;

const FIRST_AID_ART_FILES = [
  "firstaid-1.webp",
  "firstaid-2.webp",
  "firstaid-3.webp",
  "firstaid-4.webp",
] as const;

const BEES_WORKSHEET_ART_FILES = [
  "bees-1.webp",
  "bees-2.webp",
  "bees-3.webp",
  "bees-4.webp",
  "bees-5.webp",
  "bees-6.webp",
] as const;

const PYTHAGORAS_MATH_ART_FILES = [
  "pythagoras-1.webp",
  "pythagoras-2.webp",
  "pythagoras-3.webp",
  "pythagoras-4.webp",
] as const;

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

const SCIENCE_COPY: Readonly<Record<FumettoLocale, ScienceCopy>> = {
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

const FIRST_AID_COPY: Readonly<Record<FumettoLocale, FirstAidCopy>> = {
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

const FABLE_COPY: Readonly<Record<FumettoLocale, FableCopy>> = {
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

const WORKSHEET_COPY: Readonly<Record<FumettoLocale, WorksheetCopy>> = {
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

interface PythagorasCopy {
  title: string;
  description: string;
  subject: string;
  pageTitle: string;
  teacherName: string;
  studentName: string;
  teacherDesc: string;
  studentDesc: string;
  captions: readonly [string, string, string, string];
  bubbles: readonly [string, string, string, string];
}

const PYTHAGORAS_COPY: Readonly<Record<FumettoLocale, PythagorasCopy>> = {
  en: {
    title: "Pythagorean Theorem: The Ladder Puzzle",
    description:
      "Four-panel 16:9 math comic combining typeset LaTeX equations with partial fill-in-the-middle (FIM) blanks.",
    subject: "Mathematics",
    pageTitle: "Solving Right Triangles with Pythagoras",
    teacherName: "Prof. Ada",
    studentName: "Matěj",
    teacherDesc: "Geometry teacher holding a wooden set square and chalk.",
    studentDesc: "Eighth-grade student measuring a garden ladder with a tape measure.",
    captions: [
      "1. Right triangle against the wall",
      "2. Squares on the triangle sides",
      "3. Calculate the hypotenuse",
      "4. Your turn to solve!",
    ],
    bubbles: [
      "Look at the ladder against the wall — it forms a [[right triangle]] with legs $a = 3\\text{ m}$ and $b = 4\\text{ m}$!",
      "Pythagoras showed that on any right triangle, the squares on the legs match the square on the [[hypotenuse]]: $a^2 + \\blank{b^2} = c^2$.",
      "Let's plug in our numbers: $3^2 + 4^2 = 9 + 16 = \\blank{25}$, so $c = \\sqrt{25} = \\box\\text{ m}$!",
      "Your turn! If a taller ladder has legs $6\\text{ m}$ and $8\\text{ m}$, how long is it? $c = \\sqrt{6^2 + 8^2} = \\box\\text{ m}$",
    ],
  },
  cs: {
    title: "Pythagorova věta: Hádanka se žebříkem",
    description:
      "Čtyřpanelový matematický komiks 16:9 se vzorci LaTeX a částečnými doplňovacími poli (FIM).",
    subject: "Matematika",
    pageTitle: "Pythagorova věta v praxi",
    teacherName: "Prof. Ada",
    studentName: "Matěj",
    teacherDesc: "Učitelka matematiky s dřevěným trojúhelníkem a křídou.",
    studentDesc: "Žák osmé třídy měřící zahradní žebřík svinovacím metrem.",
    captions: [
      "1. Pravoúhlý trojúhelník u zdi",
      "2. Čtverce nad stranami",
      "3. Výpočet délky přepony",
      "4. Teď jsi na řadě!",
    ],
    bubbles: [
      "Podívej se na žebřík opřený o zeď — tvoří [[pravoúhlý trojúhelník]] s odvěsnami $a = 3\\text{ m}$ a $b = 4\\text{ m}$!",
      "Pythagoras ukázal, že součet obsahů čtverců nad odvěsnami se rovná obsahu čtverce nad [[přeponou]]: $a^2 + \\blank{b^2} = c^2$.",
      "Dosaďme naše čísla: $3^2 + 4^2 = 9 + 16 = \\blank{25}$, takže $c = \\sqrt{25} = \\box\\text{ m}$!",
      "Tvůj úkol! Když má vyšší žebřík odvěsny $6\\text{ m}$ a $8\\text{ m}$, jak je dlouhý? $c = \\sqrt{6^2 + 8^2} = \\box\\text{ m}$",
    ],
  },
  sk: {
    title: "Pytagorova veta: Hádanka s rebríkom",
    description:
      "Štvorpanelový matematický komiks 16:9 so vzorcami LaTeX a čiastočnými dopĺňacími poľami (FIM).",
    subject: "Matematika",
    pageTitle: "Pytagorova veta v praxi",
    teacherName: "Prof. Ada",
    studentName: "Matej",
    teacherDesc: "Učiteľka matematiky s dreveným pravítkom a kriedou.",
    studentDesc: "Žiak ôsmeho ročníka merajúci záhradný rebrík metrom.",
    captions: [
      "1. Pravouhlý trojuholník pri stene",
      "2. Štvorce nad stranami",
      "3. Výpočet dĺžky prepony",
      "4. Teraz si na rade!",
    ],
    bubbles: [
      "Pozri sa na rebrík opretý o stenu — tvorí [[pravouhlý trojuholník]] s odvesnami $a = 3\\text{ m}$ a $b = 4\\text{ m}$!",
      "Pytagoras ukázal, že súčet obsahov štvorcov nad odvesnami sa rovná obsahu štvorca nad [[preponou]]: $a^2 + \\blank{b^2} = c^2$.",
      "Dosaďme naše čísla: $3^2 + 4^2 = 9 + 16 = \\blank{25}$, takže $c = \\sqrt{25} = \\box\\text{ m}$!",
      "Tvoja úloha! Ak má vyšší rebrík odvesny $6\\text{ m}$ a $8\\text{ m}$, aký je dlhý? $c = \\sqrt{6^2 + 8^2} = \\box\\text{ m}$",
    ],
  },
  pl: {
    title: "Twierdzenie Pitagorasa: Zagadka z drabiną",
    description:
      "Czterokadrowy komiks matematyczny 16:9 ze wzorami LaTeX i częściowymi lukami do uzupełnienia (FIM).",
    subject: "Matematyka",
    pageTitle: "Twierdzenie Pitagorasa w praktyce",
    teacherName: "Prof. Ada",
    studentName: "Maciek",
    teacherDesc: "Nauczycielka matematyki z drewnianą ekierką i kredą.",
    studentDesc: "Uczeń ósmej klasy mierzący ogrodową drabinę miarką.",
    captions: [
      "1. Trójkąt prostokątny przy ścianie",
      "2. Kwadraty na bokach",
      "3. Obliczamy przeciwprostokątną",
      "4. Teraz Twoja kolej!",
    ],
    bubbles: [
      "Spójrz na drabinę opartą o ścianę — tworzy [[trójkąt prostokątny]] o przyprostokątnych $a = 3\\text{ m}$ i $b = 4\\text{ m}$!",
      "Pitagoras pokazał, że suma pól kwadratów na przyprostokątnych równa się polu kwadratu na [[przeciwprostokątnej]]: $a^2 + \\blank{b^2} = c^2$.",
      "Podstawmy nasze liczby: $3^2 + 4^2 = 9 + 16 = \\blank{25}$, więc $c = \\sqrt{25} = \\box\\text{ m}$!",
      "Twoje zadanie! Jeśli wyższa drabina ma przyprostokątne $6\\text{ m}$ i $8\\text{ m}$, jaka jest jej długość? $c = \\sqrt{6^2 + 8^2} = \\box\\text{ m}$",
    ],
  },
};

// ---------------------------------------------------------------------------
// Document builders
// ---------------------------------------------------------------------------

function buildIllustratedScience(locale: FumettoLocale): FumettoDocument {
  const copy = SCIENCE_COPY[locale];
  const theme = getComicTheme("dyslexia-contrast");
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
      imageUrl: exampleArt(PHOTOSYNTHESIS_ART_FILES[i]!),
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
    themeId: "dyslexia-contrast",
    readingDirection: "ltr",
    styleOptions: createDefaultStyleOptions("dyslexia-contrast"),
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

function buildWordlessFirstAid(locale: FumettoLocale): FumettoDocument {
  const copy = FIRST_AID_COPY[locale];
  const theme = getComicTheme("dyslexia-contrast");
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
      imageUrl: exampleArt(FIRST_AID_ART_FILES[i]!),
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
    ...createDefaultStyleOptions("dyslexia-contrast"),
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
    themeId: "dyslexia-contrast",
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

function buildColoringFable(locale: FumettoLocale): FumettoDocument {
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

function buildWorksheetDialogue(locale: FumettoLocale): FumettoDocument {
  const copy = WORKSHEET_COPY[locale];
  const theme = getComicTheme("dyslexia-contrast");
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
      imageUrl: exampleArt(BEES_WORKSHEET_ART_FILES[i]!),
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
      fill: theme.bubbleFill,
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
    ...createDefaultStyleOptions("dyslexia-contrast"),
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
    themeId: "dyslexia-contrast",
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

export function createPythagorasMathStarter(
  locale: FumettoLocale = "en",
): FumettoDocument {
  const copy = PYTHAGORAS_COPY[locale] ?? PYTHAGORAS_COPY.en;
  const theme = getComicTheme("dyslexia-contrast");
  const panelIds = ["pyth_p1", "pyth_p2", "pyth_p3", "pyth_p4"] as const;

  const { frameTree } = buildLayoutFrameTree(
    "four-grid",
    (i) => panelIds[i] ?? `pyth_p${i + 1}`,
  );

  const characters: CharacterSheet[] = [
    {
      id: "char_ada",
      name: copy.teacherName,
      description: copy.teacherDesc,
      palette: ["#1d4ed8", "#f59e0b", "#18181b"],
    },
    {
      id: "char_matej",
      name: copy.studentName,
      description: copy.studentDesc,
      palette: ["#0f766e", "#f97316", "#fed7aa"],
    },
  ];

  const panels: Record<string, ComicPanel> = {};
  panelIds.forEach((panelId, i) => {
    panels[panelId] = {
      id: panelId,
      imageUrl: exampleArt(PYTHAGORAS_MATH_ART_FILES[i]!),
      imageTransform: { ...DEFAULT_IMAGE_TRANSFORM },
      backgroundColor: theme.panelBackground,
      caption: copy.captions[i],
      captionPosition: "top",
      characterIds: i === 3 ? ["char_matej"] : ["char_ada", "char_matej"],
      altText: copy.captions[i],
    };
  });

  // Classroom 16:9 (1280 x 720), margin 24, gutter 16 -> each panel ~608 x 328
  const colX = [24, 648] as const;
  const rowY = [24, 368] as const;

  const bubbles: ComicBubble[] = panelIds.map((panelId, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const px = colX[col]!;
    const py = rowY[row]!;
    return {
      id: `pyth_b${i + 1}`,
      panelId,
      variant: "speech",
      x: px + (col === 0 ? 18 : 236),
      y: py + 44,
      width: 352,
      height: 112,
      text: copy.bubbles[i]!,
      speaker: i === 3 ? copy.studentName : copy.teacherName,
      fontFamily: theme.defaultFontFamily,
      fontSize: 15,
      textAlign: "center",
      fill: theme.bubbleFill,
      stroke: theme.bubbleStroke,
      strokeWidth: theme.bubbleStrokeWidth,
      textColor: theme.bubbleTextColor,
      tail: {
        enabled: true,
        tipX: px + (col === 0 ? 235 : 350),
        tipY: py + 196,
        bend: col === 0 ? 16 : -16,
        baseWidth: 18,
        style: "curved",
      },
      zIndex: i + 1,
    };
  });

  return {
    version: 1,
    id: `starter_pythagoras_${nanoid(6)}`,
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
        id: "page_pythagoras_1",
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
      starterId: "pythagoras-math",
      demoStarterId: "pythagoras-math",
      workflow: "worksheet",
    },
  };
}

const STARTER_ALIASES: Readonly<Record<string, StarterComicId>> = {
  photosynthesis: "illustrated-science",
  "velvet-revolution": "illustrated-science",
  "first-aid": "wordless-first-aid",
  "bees-worksheet": "worksheet-dialogue",
  pythagoras: "pythagoras-math",
};

function resolveStarterId(id: string): StarterComicId {
  if (
    id === "illustrated-science" ||
    id === "wordless-first-aid" ||
    id === "coloring-fable" ||
    id === "worksheet-dialogue" ||
    id === "pythagoras-math"
  ) {
    return id;
  }
  return STARTER_ALIASES[id] ?? "illustrated-science";
}

export function createStarterDocument(
  id: StarterComicId,
  locale: FumettoLocale = "en",
): FumettoDocument {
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
    case "pythagoras-math":
      return createPythagorasMathStarter(locale);
  }
}
