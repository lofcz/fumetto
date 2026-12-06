import { LayoutGrid, X } from "lucide-react";
import { nanoid } from "nanoid";
import type React from "react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  InkCheckbox,
  InkScrollArea,
  InkTabs,
  type InkTabItem,
} from "@/components/ui";
import { resolveFumettoPortalTarget } from "@/utils/portal";
import { resolveFrameTree } from "@/geometry/frameTree";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { getPageFormat } from "@/model/pageFormats";
import {
  buildLayoutFrameTree,
  type LayoutPresetId,
} from "@/model/presets";
import type {
  ComicBatchOptions,
  ComicCommandEnvelope,
  ComicCommandType,
} from "@/store/commands";
import type {
  FumettoLocale,
  ComicPage,
  ComicPanel,
  FrameNode,
  PageFormatId,
  Point2D,
} from "@/types/comic";
import styles from "./LayoutPickerPopover.module.scss";

export type LayoutCategory = "all" | "strip" | "grid" | "feature" | "worksheet";

export interface EducationalLayoutItem {
  id: string;
  category: Exclude<LayoutCategory, "all">;
  panelCount: number;
  canonicalPresetId?: LayoutPresetId;
  margin?: number;
  gutter?: number;
  labels: Record<FumettoLocale, string>;
  buildPreviewTree: () => FrameNode;
  /** Optional custom builder for extended layouts not in canonical LAYOUT_PRESETS. */
  buildExtendedCommands?: (
    pageId: string,
    existingPanels: readonly ComicPanel[],
    preservePanels: boolean,
  ) => ComicCommandEnvelope[];
}

function makePreviewLeaf(id: string): FrameNode {
  return { kind: "leaf", id: `prev-leaf-${id}`, panelId: id };
}

function makePreviewSplit(
  id: string,
  direction: "horizontal" | "vertical",
  ratio: number,
  first: FrameNode,
  second: FrameNode,
  slant?: number,
): FrameNode {
  return {
    kind: "split",
    id: `prev-split-${id}`,
    direction,
    ratio,
    ...(slant !== undefined ? { slant } : {}),
    first,
    second,
  };
}

function buildPreserveUpdates(
  pageId: string,
  panelIds: readonly string[],
  existingPanels: readonly ComicPanel[],
): ComicCommandEnvelope[] {
  const cmds: ComicCommandEnvelope[] = [];
  const count = Math.min(panelIds.length, existingPanels.length);
  for (let i = 0; i < count; i++) {
    const src = existingPanels[i];
    const targetId = panelIds[i];
    if (!src || !targetId) continue;
    cmds.push({
      type: "panels.update",
      payload: {
        pageId,
        panelId: targetId,
        patch: {
          imageUrl: src.imageUrl,
          imagePrompt: src.imagePrompt,
          imageTransform: { ...src.imageTransform },
          backgroundColor: src.backgroundColor,
          caption: src.caption,
          captionPosition: src.captionPosition,
          placeholderPrompt: src.placeholderPrompt,
          characterIds: src.characterIds ? [...src.characterIds] : undefined,
          filter: src.filter,
          altText: src.altText,
        },
      },
    });
  }
  return cmds;
}

/**
 * 16 Western/European LTR educational comic layout presets spanning strips,
 * grids, feature layouts, and printable classroom worksheets.
 */
export const EDUCATIONAL_LAYOUT_ITEMS: readonly EducationalLayoutItem[] = [
  // Strips
  {
    id: "two-side-by-side",
    category: "strip",
    panelCount: 2,
    canonicalPresetId: "two-side-by-side",
    labels: {
      en: "Side by Side (2)",
      cs: "Vedle sebe (2)",
      sk: "Vedľa seba (2)",
      pl: "Obok siebie (2)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("two-side-by-side").frameTree,
  },
  {
    id: "two-stack",
    category: "strip",
    panelCount: 2,
    canonicalPresetId: "two-stack",
    labels: {
      en: "Top & Bottom (2)",
      cs: "Nad sebou (2)",
      sk: "Nad sebou (2)",
      pl: "Góra i dół (2)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("two-stack").frameTree,
  },
  {
    id: "three-strip",
    category: "strip",
    panelCount: 3,
    canonicalPresetId: "three-strip",
    labels: {
      en: "3-Panel Strip",
      cs: "3pan. strip",
      sk: "3-panel. strip",
      pl: "Pasek 3-kadrowy",
    },
    buildPreviewTree: () => buildLayoutFrameTree("three-strip").frameTree,
  },
  {
    id: "three-stack",
    category: "strip",
    panelCount: 3,
    margin: 28,
    gutter: 14,
    labels: {
      en: "3-Row Stack",
      cs: "3 řádky pod sebou",
      sk: "3 riadky pod sebou",
      pl: "3 wiersze",
    },
    buildPreviewTree: () =>
      makePreviewSplit(
        "s1",
        "horizontal",
        0.3333,
        makePreviewLeaf("p1"),
        makePreviewSplit("s2", "horizontal", 0.5, makePreviewLeaf("p2"), makePreviewLeaf("p3")),
      ),
    buildExtendedCommands: (pageId, existingPanels, preserve) => {
      const uid = nanoid(6);
      const p2 = `panel_${uid}_2`;
      const p3 = `panel_${uid}_3`;
      return [
        {
          type: "pages.applyLayout",
          payload: { pageId, layoutId: "single-splash", preservePanels: false },
        },
        {
          type: "panels.split",
          payload: {
            pageId,
            panelId: "__ROOT__",
            direction: "horizontal",
            ratio: 0.3333,
            newPanelId: p2,
          },
        },
        {
          type: "panels.split",
          payload: {
            pageId,
            panelId: p2,
            direction: "horizontal",
            ratio: 0.5,
            newPanelId: p3,
          },
        },
        {
          type: "pages.update",
          payload: { pageId, layoutId: "three-stack", margin: 28, gutter: 14 },
        },
        ...(preserve ? buildPreserveUpdates(pageId, ["__ROOT__", p2, p3], existingPanels) : []),
      ];
    },
  },

  // Grids
  {
    id: "four-grid",
    category: "grid",
    panelCount: 4,
    canonicalPresetId: "four-grid",
    labels: {
      en: "2×2 Grid (4)",
      cs: "Mřížka 2×2 (4)",
      sk: "Mriežka 2×2 (4)",
      pl: "Siatka 2×2 (4)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("four-grid").frameTree,
  },
  {
    id: "six-grid",
    category: "grid",
    panelCount: 6,
    canonicalPresetId: "six-grid",
    labels: {
      en: "2×3 Portrait (6)",
      cs: "Mřížka 2×3 (6)",
      sk: "Mriežka 2×3 (6)",
      pl: "Siatka 2×3 (6)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("six-grid").frameTree,
  },
  {
    id: "six-landscape-3x2",
    category: "grid",
    panelCount: 6,
    margin: 26,
    gutter: 14,
    labels: {
      en: "3×2 Widescreen (6)",
      cs: "Mřížka 3×2 (6)",
      sk: "Mriežka 3×2 (6)",
      pl: "Siatka 3×2 (6)",
    },
    buildPreviewTree: () =>
      makePreviewSplit(
        "r",
        "horizontal",
        0.5,
        makePreviewSplit(
          "t1",
          "vertical",
          0.3333,
          makePreviewLeaf("p1"),
          makePreviewSplit("t2", "vertical", 0.5, makePreviewLeaf("p2"), makePreviewLeaf("p3")),
        ),
        makePreviewSplit(
          "b1",
          "vertical",
          0.3333,
          makePreviewLeaf("p4"),
          makePreviewSplit("b2", "vertical", 0.5, makePreviewLeaf("p5"), makePreviewLeaf("p6")),
        ),
      ),
    buildExtendedCommands: (pageId, existingPanels, preserve) => {
      const uid = nanoid(6);
      const p2 = `panel_${uid}_2`;
      const p3 = `panel_${uid}_3`;
      const p4 = `panel_${uid}_4`;
      const p5 = `panel_${uid}_5`;
      const p6 = `panel_${uid}_6`;
      return [
        {
          type: "pages.applyLayout",
          payload: { pageId, layoutId: "single-splash", preservePanels: false },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: "__ROOT__", direction: "horizontal", ratio: 0.5, newPanelId: p4 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: "__ROOT__", direction: "vertical", ratio: 0.3333, newPanelId: p2 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p2, direction: "vertical", ratio: 0.5, newPanelId: p3 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p4, direction: "vertical", ratio: 0.3333, newPanelId: p5 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p5, direction: "vertical", ratio: 0.5, newPanelId: p6 },
        },
        {
          type: "pages.update",
          payload: { pageId, layoutId: "six-landscape-3x2", margin: 26, gutter: 14 },
        },
        ...(preserve
          ? buildPreserveUpdates(pageId, ["__ROOT__", p2, p3, p4, p5, p6], existingPanels)
          : []),
      ];
    },
  },
  {
    id: "eight-grid",
    category: "grid",
    panelCount: 8,
    canonicalPresetId: "eight-grid",
    labels: {
      en: "2×4 Chronicle (8)",
      cs: "Kronika 2×4 (8)",
      sk: "Kronika 2×4 (8)",
      pl: "Kronika 2×4 (8)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("eight-grid").frameTree,
  },

  // Feature panels
  {
    id: "single-splash",
    category: "feature",
    panelCount: 1,
    canonicalPresetId: "single-splash",
    labels: {
      en: "Full Splash (1)",
      cs: "Celostránkový (1)",
      sk: "Celostránkový (1)",
      pl: "Cała strona (1)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("single-splash").frameTree,
  },
  {
    id: "four-hero-top",
    category: "feature",
    panelCount: 4,
    canonicalPresetId: "four-hero-top",
    labels: {
      en: "Hero Top + 3",
      cs: "Hlavní nahoře + 3",
      sk: "Hlavný hore + 3",
      pl: "Główny u góry + 3",
    },
    buildPreviewTree: () => buildLayoutFrameTree("four-hero-top").frameTree,
  },
  {
    id: "four-feature-left",
    category: "feature",
    panelCount: 4,
    margin: 28,
    gutter: 14,
    labels: {
      en: "Tall Left + 3",
      cs: "Vysoký vlevo + 3",
      sk: "Vysoký vľavo + 3",
      pl: "Wysoki lewy + 3",
    },
    buildPreviewTree: () =>
      makePreviewSplit(
        "root",
        "vertical",
        0.46,
        makePreviewLeaf("p1"),
        makePreviewSplit(
          "r1",
          "horizontal",
          0.3333,
          makePreviewLeaf("p2"),
          makePreviewSplit("r2", "horizontal", 0.5, makePreviewLeaf("p3"), makePreviewLeaf("p4")),
        ),
      ),
    buildExtendedCommands: (pageId, existingPanels, preserve) => {
      const uid = nanoid(6);
      const p2 = `panel_${uid}_2`;
      const p3 = `panel_${uid}_3`;
      const p4 = `panel_${uid}_4`;
      return [
        {
          type: "pages.applyLayout",
          payload: { pageId, layoutId: "single-splash", preservePanels: false },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: "__ROOT__", direction: "vertical", ratio: 0.46, newPanelId: p2 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p2, direction: "horizontal", ratio: 0.3333, newPanelId: p3 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p3, direction: "horizontal", ratio: 0.5, newPanelId: p4 },
        },
        {
          type: "pages.update",
          payload: { pageId, layoutId: "four-feature-left", margin: 28, gutter: 14 },
        },
        ...(preserve
          ? buildPreserveUpdates(pageId, ["__ROOT__", p2, p3, p4], existingPanels)
          : []),
      ];
    },
  },
  {
    id: "four-dynamic-slant",
    category: "feature",
    panelCount: 4,
    canonicalPresetId: "four-dynamic-slant",
    labels: {
      en: "Dynamic Slant (4)",
      cs: "Šikmé panely (4)",
      sk: "Šikmé panely (4)",
      pl: "Dynamiczne skosy (4)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("four-dynamic-slant").frameTree,
  },
  {
    id: "five-wide-intro",
    category: "feature",
    panelCount: 5,
    margin: 26,
    gutter: 14,
    labels: {
      en: "Wide Intro + 4",
      cs: "Úvodní pás + 4",
      sk: "Úvodný pás + 4",
      pl: "Szeroki wstęp + 4",
    },
    buildPreviewTree: () =>
      makePreviewSplit(
        "root",
        "horizontal",
        0.32,
        makePreviewLeaf("p1"),
        makePreviewSplit(
          "lower",
          "horizontal",
          0.5,
          makePreviewSplit("m", "vertical", 0.5, makePreviewLeaf("p2"), makePreviewLeaf("p3")),
          makePreviewSplit("b", "vertical", 0.5, makePreviewLeaf("p4"), makePreviewLeaf("p5")),
        ),
      ),
    buildExtendedCommands: (pageId, existingPanels, preserve) => {
      const uid = nanoid(6);
      const p2 = `panel_${uid}_2`;
      const p3 = `panel_${uid}_3`;
      const p4 = `panel_${uid}_4`;
      const p5 = `panel_${uid}_5`;
      return [
        {
          type: "pages.applyLayout",
          payload: { pageId, layoutId: "single-splash", preservePanels: false },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: "__ROOT__", direction: "horizontal", ratio: 0.32, newPanelId: p2 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p2, direction: "horizontal", ratio: 0.5, newPanelId: p4 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p2, direction: "vertical", ratio: 0.5, newPanelId: p3 },
        },
        {
          type: "panels.split",
          payload: { pageId, panelId: p4, direction: "vertical", ratio: 0.5, newPanelId: p5 },
        },
        {
          type: "pages.update",
          payload: { pageId, layoutId: "five-wide-intro", margin: 26, gutter: 14 },
        },
        ...(preserve
          ? buildPreserveUpdates(pageId, ["__ROOT__", p2, p3, p4, p5], existingPanels)
          : []),
      ];
    },
  },
  {
    id: "six-classroom-story",
    category: "feature",
    panelCount: 6,
    canonicalPresetId: "six-classroom-story",
    labels: {
      en: "Story Beat (6)",
      cs: "Příběhový (6)",
      sk: "Príbehový (6)",
      pl: "Fabularny (6)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("six-classroom-story").frameTree,
  },

  // Worksheets
  {
    id: "worksheet-four-draw",
    category: "worksheet",
    panelCount: 4,
    margin: 38,
    gutter: 22,
    labels: {
      en: "Draw Worksheet (4)",
      cs: "Kreslicí list (4)",
      sk: "Kresliaci list (4)",
      pl: "Karta rysowania (4)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("four-grid").frameTree,
    buildExtendedCommands: (pageId, _existingPanels, preserve) => [
      {
        type: "pages.applyLayout",
        payload: { pageId, layoutId: "four-grid", preservePanels: preserve },
      },
      {
        type: "pages.update",
        payload: { pageId, layoutId: "worksheet-four-draw", margin: 38, gutter: 22 },
      },
    ],
  },
  {
    id: "worksheet-six-fill",
    category: "worksheet",
    panelCount: 6,
    margin: 34,
    gutter: 18,
    labels: {
      en: "Dialogue Sheet (6)",
      cs: "Doplňovačka (6)",
      sk: "Doplňovačka (6)",
      pl: "Karta dialogów (6)",
    },
    buildPreviewTree: () => buildLayoutFrameTree("six-grid").frameTree,
    buildExtendedCommands: (pageId, _existingPanels, preserve) => [
      {
        type: "pages.applyLayout",
        payload: { pageId, layoutId: "six-grid", preservePanels: preserve },
      },
      {
        type: "pages.update",
        payload: { pageId, layoutId: "worksheet-six-fill", margin: 34, gutter: 18 },
      },
    ],
  },
];

function pointsToSvgString(points: readonly Point2D[]): string {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

interface LayoutThumbnailProps {
  item: EducationalLayoutItem;
  format: PageFormatId;
  active: boolean;
}

const LayoutThumbnail: React.FC<LayoutThumbnailProps> = ({ item, format, active }) => {
  const { viewWidth, viewHeight, polygons } = useMemo(() => {
    const spec = getPageFormat(format);
    const scale = 60 / Math.max(spec.width, spec.height);
    const vw = Math.max(36, Math.round(spec.width * scale));
    const vh = Math.max(32, Math.round(spec.height * scale));
    const margin = Math.max(3, Math.round((item.margin ?? 28) * scale));
    const gutter = Math.max(2.5, Math.round((item.gutter ?? 14) * scale));
    const tree = item.buildPreviewTree();
    const resolved = resolveFrameTree(tree, {
      pageRect: { x: 0, y: 0, width: vw, height: vh },
      margin,
      gutter,
      sortReadingOrder: true,
    });
    return {
      viewWidth: vw,
      viewHeight: vh,
      polygons: resolved.map((panel) => ({
        id: panel.panelId,
        points: pointsToSvgString(panel.polygon),
      })),
    };
  }, [item, format]);

  return (
    <svg
      className={styles.layoutThumbSvg}
      viewBox={`0 0 ${viewWidth} ${viewHeight}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <rect
        x={0.5}
        y={0.5}
        width={viewWidth - 1}
        height={viewHeight - 1}
        rx={2}
        fill="#ffffff"
        stroke={active ? "#18181b" : "#d4d4d8"}
        strokeWidth={1}
      />
      {polygons.map((poly) => (
        <polygon
          key={poly.id}
          points={poly.points}
          fill={active ? "#e4e4e7" : "#f4f4f5"}
          stroke={active ? "#18181b" : "#52525b"}
          strokeWidth={1.1}
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
};

export interface LayoutPickerPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorEl: HTMLElement | null;
  page?: ComicPage | undefined;
  format: PageFormatId;
  locale: FumettoLocale;
  readOnly?: boolean;
  /** `"apply"` updates the current page; `"add-page"` creates a new page using the chosen layout. */
  mode?: "apply" | "add-page";
  /** Invoked in `"add-page"` mode when the teacher picks a layout preset. */
  onAddPageWithLayout?: (item: EducationalLayoutItem) => void;
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => { ok?: boolean; data?: unknown } | unknown;
  onExecuteBatch?: (
    commands: readonly ComicCommandEnvelope[],
    options?: ComicBatchOptions,
  ) => unknown;
}

export const LayoutPickerPopover: React.FC<LayoutPickerPopoverProps> = ({
  open,
  onClose,
  anchorEl,
  page,
  format,
  locale,
  readOnly = false,
  mode = "apply",
  onAddPageWithLayout,
  onExecuteCommand,
  onExecuteBatch,
}) => {
  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.layouts ? i18nCtx.LL : getLL(locale);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [category, setCategory] = useState<LayoutCategory>("all");
  const [preserveContent, setPreserveContent] = useState(true);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  }>({
    top: 60,
    left: 12,
    maxHeight: 560,
  });

  useLayoutEffect(() => {
    if (!open || typeof document === "undefined") return;
    setPortalTarget(resolveFumettoPortalTarget(anchorEl));
  }, [open, anchorEl]);

  // Position relative to anchor trigger button
  useEffect(() => {
    if (!open || !anchorEl) return;

    const updatePosition = () => {
      const rect = anchorEl.getBoundingClientRect();
      const popW = 404;
      const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
      const vh = typeof window !== "undefined" ? window.innerHeight : 768;
      const left = Math.max(12, Math.min(rect.left, vw - popW - 12));
      const top = Math.max(12, rect.bottom + 8);
      const maxHeight = Math.max(240, Math.min(560, vh - top - 16));
      setPosition({ top, left, maxHeight });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, anchorEl]);

  // Dismiss on Escape or outside pointerdown
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        popoverRef.current?.contains(target) ||
        anchorEl?.contains(target)
      ) {
        return;
      }
      onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open, onClose, anchorEl]);

  const filteredLayouts = useMemo(() => {
    if (category === "all") return EDUCATIONAL_LAYOUT_ITEMS;
    return EDUCATIONAL_LAYOUT_ITEMS.filter((item) => item.category === category);
  }, [category]);

  const handleSelectLayout = useCallback(
    (item: EducationalLayoutItem) => {
      if (readOnly) return;

      if (mode === "add-page") {
        onAddPageWithLayout?.(item);
        onClose();
        return;
      }

      if (!page || !onExecuteCommand || !onExecuteBatch) return;

      if (item.canonicalPresetId && !item.buildExtendedCommands) {
        onExecuteCommand({
          type: "pages.applyLayout",
          payload: {
            pageId: page.id,
            layoutId: item.canonicalPresetId,
            preservePanels: preserveContent,
            updateSpacing: true,
          },
          meta: {
            source: "ui",
            label: `Apply layout ${item.id}`,
            commit: true,
          },
        });
        onClose();
        return;
      }

      if (item.buildExtendedCommands) {
        // Gather existing panels in LTR reading order so content maps predictably
        const spec = getPageFormat(format);
        const ordered = resolveFrameTree(page.frameTree, {
          pageRect: { x: 0, y: 0, width: spec.width, height: spec.height },
          margin: page.margin,
          gutter: page.gutter,
          sortReadingOrder: true,
        });
        const existingPanels = ordered
          .map((geom) => page.panels[geom.panelId])
          .filter((p): p is ComicPanel => Boolean(p));

        const rawCommands = item.buildExtendedCommands(
          page.id,
          existingPanels,
          preserveContent,
        );

        const usesRootPlaceholder = rawCommands.some(
          (cmd) =>
            (cmd.payload as { panelId?: string } | undefined)?.panelId === "__ROOT__",
        );

        if (!usesRootPlaceholder) {
          onExecuteBatch(rawCommands, {
            atomic: true,
            commit: true,
            source: "ui",
            label: `Apply layout ${item.id}`,
          });
          onClose();
          return;
        }

        // First reset to a single splash to know the root panelId, then run the splits atomically.
        // To keep a single undo entry, we generate deterministic panel IDs by passing pages.applyLayout
        // inside a dryRun first? Even simpler: inspect the first existing panel if single-splash, or
        // execute single-splash without commit, capture rootPanelId, or better: use a deterministic
        // single-step dryRun to inspect? No — pages.applyLayout generates a random nanoid for the leaf!
        // Instead, we can run pages.applyLayout with preservePanels: false? Wait: if we do
        // single-splash -> we need its rootPanelId! Let's check: we can resolve the root panelId by
        // using a two-phase helper OR check existing single-panel leaf!
        // Wait: if we apply single-splash first inside a batch, we don't know its generated panelId
        // unless we keep 1 existing panel (`preservePanels: true`) whose panelId is `ordered[0]?.panelId`!
        const rootPanelId = ordered[0]?.panelId;
        if (rootPanelId) {
          const resolvedCommands = rawCommands.map((cmd) => {
            if (cmd.type === "pages.applyLayout") {
              return {
                ...cmd,
                payload: {
                  ...(cmd.payload as Record<string, unknown>),
                  preservePanels: true,
                },
              } as ComicCommandEnvelope;
            }
            const payload = cmd.payload as Record<string, unknown> | undefined;
            if (payload && payload.panelId === "__ROOT__") {
              return {
                ...cmd,
                payload: {
                  ...payload,
                  panelId: rootPanelId,
                },
              } as ComicCommandEnvelope;
            }
            return cmd;
          });

          // If preserveContent is false, also clear the preserved root panel cleanly inside the same batch
          if (!preserveContent) {
            resolvedCommands.push({
              type: "panels.update",
              payload: {
                pageId: page.id,
                panelId: rootPanelId,
                patch: {
                  imageUrl: undefined,
                  imagePrompt: undefined,
                  caption: undefined,
                  placeholderPrompt: undefined,
                  characterIds: undefined,
                  filter: undefined,
                  altText: undefined,
                  backgroundColor: undefined,
                },
              },
            });
          }

          onExecuteBatch(resolvedCommands, {
            atomic: true,
            commit: true,
            source: "ui",
            label: `Apply layout ${item.id}`,
          });
        }
        onClose();
      }
    },
    [
      mode,
      onAddPageWithLayout,
      page,
      readOnly,
      preserveContent,
      format,
      onExecuteCommand,
      onExecuteBatch,
      onClose,
    ],
  );

  if (!open || !portalTarget) {
    return null;
  }

  const categoryTabs: InkTabItem[] = [
    { key: "all", label: LL.topBar.layouts() },
    { key: "strip", label: LL.layouts.categoryStrip() },
    { key: "grid", label: LL.layouts.categoryGrid() },
    { key: "feature", label: LL.layouts.categoryFeature() },
    { key: "worksheet", label: LL.layouts.categoryWorksheet() },
  ];

  const popoverTitle =
    mode === "add-page" ? LL.pages.addPageWithLayout() : LL.layouts.title();

  return createPortal(
    <div
      ref={popoverRef}
      className={styles.popover}
      role="dialog"
      aria-label={popoverTitle}
      style={{
        top: position.top,
        left: position.left,
        maxHeight: position.maxHeight,
      }}
    >
      <div className={styles.header}>
        <div className={styles.titleWrap}>
          <span className={styles.titleIcon} aria-hidden="true">
            <LayoutGrid size={13} strokeWidth={2} />
          </span>
          <span className={styles.title}>{popoverTitle}</span>
        </div>
        <button
          type="button"
          className={styles.closeBtn}
          onClick={onClose}
          data-tooltip={LL.common.close()}
          data-tooltip-placement="bottom"
          aria-label={LL.common.close()}
        >
          <X size={15} strokeWidth={2} />
        </button>
      </div>

      <div className={styles.tabsWrap}>
        <InkTabs
          tabs={categoryTabs}
          value={category}
          onChange={(nextKey) => setCategory(nextKey as LayoutCategory)}
          tabStyle={{ fontSize: 12, padding: "7px 9px" }}
        />
      </div>

      <InkScrollArea
        className={styles.gridScroll}
        viewportClassName={styles.layoutGrid}
      >
        {filteredLayouts.map((item) => {
          const isCurrent = mode !== "add-page" && page?.layoutId === item.id;
          const label = item.labels[locale] ?? item.labels.en;
          return (
            <button
              key={item.id}
              type="button"
              disabled={readOnly}
              className={`${styles.layoutCard} ${
                isCurrent ? styles.layoutCardActive : ""
              }`}
              onClick={() => handleSelectLayout(item)}
              aria-pressed={isCurrent}
            >
              <span className={styles.thumbWrap}>
                <LayoutThumbnail
                  item={item}
                  format={format}
                  active={isCurrent}
                />
              </span>
              <span className={styles.layoutCardName}>{label}</span>
              <span className={styles.layoutCardMeta}>
                {LL.pages.panelsCount({ count: item.panelCount })}
              </span>
            </button>
          );
        })}
      </InkScrollArea>

      {mode !== "add-page" && (
        <div className={styles.footer}>
          <InkCheckbox
            checked={preserveContent}
            disabled={readOnly}
            onChange={setPreserveContent}
          >
            {LL.layouts.preserveContent()}
          </InkCheckbox>
        </div>
      )}
    </div>,
    portalTarget,
  );
};
