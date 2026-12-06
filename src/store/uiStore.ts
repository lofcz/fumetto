import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { BubbleVariant, FumettoLocale, EditorTool } from "../types/comic";

export type SelectionKind = "none" | "panel" | "bubble" | "sticker" | "gutter";

export interface EditorSelection {
  kind: SelectionKind;
  ids: string[];
}

export type InspectorTab = "layout" | "panel" | "bubble" | "style" | "characters";

export interface ViewportState {
  zoom: number;
  panX: number;
  panY: number;
}

export interface UiPreferences {
  locale: FumettoLocale;
  showGrid: boolean;
  showReadingOrderBadges: boolean;
  snapToGuides: boolean;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
}

export interface UiStoreState extends UiPreferences {
  activePageId: string | null;
  activePageIndex: number;
  activeTool: EditorTool;
  pendingBubbleVariant: BubbleVariant;
  selection: EditorSelection;
  selectedPanelId: string | null;
  selectedBubbleIds: string[];
  selectedStickerId: string | null;
  editingBubbleId: string | null;
  hoveredPanelId: string | null;
  viewport: ViewportState;
  zoom: number;
  panX: number;
  panY: number;
  readOnly: boolean;
  inspectorTab: InspectorTab;
  playbackOpen: boolean;
  exportModalOpen: boolean;
  characterBibleOpen: boolean;
}

export interface UiStoreActions {
  setActivePageId: (pageId: string | null) => void;
  setActivePageIndex: (index: number) => void;
  setActiveTool: (tool: EditorTool) => void;
  setPendingBubbleVariant: (variant: BubbleVariant) => void;
  setSelection: (selection: EditorSelection) => void;
  selectPanel: (panelId: string | null) => void;
  selectBubble: (bubbleId: string | null, additive?: boolean) => void;
  selectSticker: (stickerId: string | null) => void;
  selectGutter: (splitId: string | null) => void;
  clearSelection: () => void;
  setEditingBubbleId: (bubbleId: string | null) => void;
  setHoveredPanelId: (panelId: string | null) => void;
  setViewport: (patch: Partial<ViewportState>) => void;
  setZoom: (zoom: number) => void;
  setPan: (panX: number, panY: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetViewport: () => void;
  setReadOnly: (readOnly: boolean) => void;
  setShowGrid: (showGrid: boolean) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setLocale: (locale: FumettoLocale) => void;
  setPreference: <K extends keyof UiPreferences>(
    key: K,
    value: UiPreferences[K],
  ) => void;
  setPlaybackOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setCharacterBibleOpen: (open: boolean) => void;
  resetUi: () => void;
}

export type UiStore = UiStoreState & UiStoreActions;

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 3;
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const;

const EMPTY_IDS: string[] = Object.freeze([]) as unknown as string[];
const EMPTY_SELECTION: EditorSelection = Object.freeze({
  kind: "none",
  ids: EMPTY_IDS,
}) as EditorSelection;

export const DEFAULT_UI_PREFERENCES: Readonly<UiPreferences> = {
  locale: "en",
  showGrid: false,
  showReadingOrderBadges: false,
  snapToGuides: true,
  leftSidebarOpen: true,
  rightSidebarOpen: true,
};

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normalizeSelection(selection: EditorSelection): EditorSelection {
  if (selection.kind === "none" || selection.ids.length === 0) {
    return EMPTY_SELECTION;
  }
  const uniqueIds = Array.from(new Set(selection.ids.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return EMPTY_SELECTION;
  }
  return { kind: selection.kind, ids: uniqueIds };
}

type SelectionMirrors = Pick<
  UiStoreState,
  "selection" | "selectedPanelId" | "selectedBubbleIds" | "selectedStickerId"
>;

function deriveSelectionMirrors(
  selection: EditorSelection,
  prev?: UiStoreState,
): SelectionMirrors {
  const normalized = normalizeSelection(selection);
  if (
    prev &&
    prev.selection.kind === normalized.kind &&
    stringArraysEqual(prev.selection.ids, normalized.ids)
  ) {
    return {
      selection: prev.selection,
      selectedPanelId: prev.selectedPanelId,
      selectedBubbleIds: prev.selectedBubbleIds,
      selectedStickerId: prev.selectedStickerId,
    };
  }

  let selectedBubbleIds: string[];
  if (normalized.kind === "bubble") {
    selectedBubbleIds =
      prev && stringArraysEqual(prev.selectedBubbleIds, normalized.ids)
        ? prev.selectedBubbleIds
        : normalized.ids;
  } else {
    selectedBubbleIds = EMPTY_IDS;
  }

  return {
    selection: normalized,
    selectedPanelId:
      normalized.kind === "panel" ? (normalized.ids[0] ?? null) : null,
    selectedBubbleIds,
    selectedStickerId:
      normalized.kind === "sticker" ? (normalized.ids[0] ?? null) : null,
  };
}

function selectionMirrorsEqual(
  prev: UiStoreState,
  next: SelectionMirrors,
): boolean {
  return (
    prev.selection === next.selection &&
    prev.selectedPanelId === next.selectedPanelId &&
    prev.selectedBubbleIds === next.selectedBubbleIds &&
    prev.selectedStickerId === next.selectedStickerId
  );
}

type ViewportMirrors = Pick<UiStoreState, "viewport" | "zoom" | "panX" | "panY">;

function deriveViewportMirrors(
  viewport: ViewportState,
  prev?: UiStoreState,
): ViewportMirrors {
  const zoom = clampZoom(viewport.zoom);
  const panX = Number.isFinite(viewport.panX) ? viewport.panX : 0;
  const panY = Number.isFinite(viewport.panY) ? viewport.panY : 0;
  if (
    prev &&
    prev.viewport.zoom === zoom &&
    prev.viewport.panX === panX &&
    prev.viewport.panY === panY
  ) {
    return {
      viewport: prev.viewport,
      zoom: prev.zoom,
      panX: prev.panX,
      panY: prev.panY,
    };
  }
  return {
    viewport: { zoom, panX, panY },
    zoom,
    panX,
    panY,
  };
}

function buildInitialUiState(initial?: Partial<UiStoreState>): UiStoreState {
  const baseViewport: ViewportState = {
    zoom: initial?.viewport?.zoom ?? initial?.zoom ?? 1,
    panX: initial?.viewport?.panX ?? initial?.panX ?? 0,
    panY: initial?.viewport?.panY ?? initial?.panY ?? 0,
  };

  let baseSelection: EditorSelection = EMPTY_SELECTION;
  if (initial?.selection) {
    baseSelection = initial.selection;
  } else if (initial?.selectedBubbleIds && initial.selectedBubbleIds.length > 0) {
    baseSelection = { kind: "bubble", ids: initial.selectedBubbleIds };
  } else if (initial?.selectedPanelId) {
    baseSelection = { kind: "panel", ids: [initial.selectedPanelId] };
  } else if (initial?.selectedStickerId) {
    baseSelection = { kind: "sticker", ids: [initial.selectedStickerId] };
  }

  const pageIndex =
    typeof initial?.activePageIndex === "number" &&
    Number.isFinite(initial.activePageIndex)
      ? Math.max(0, Math.floor(initial.activePageIndex))
      : 0;

  return {
    ...DEFAULT_UI_PREFERENCES,
    ...(initial?.locale !== undefined ? { locale: initial.locale } : {}),
    ...(initial?.showGrid !== undefined ? { showGrid: initial.showGrid } : {}),
    ...(initial?.showReadingOrderBadges !== undefined
      ? { showReadingOrderBadges: initial.showReadingOrderBadges }
      : {}),
    ...(initial?.snapToGuides !== undefined
      ? { snapToGuides: initial.snapToGuides }
      : {}),
    ...(initial?.leftSidebarOpen !== undefined
      ? { leftSidebarOpen: initial.leftSidebarOpen }
      : {}),
    ...(initial?.rightSidebarOpen !== undefined
      ? { rightSidebarOpen: initial.rightSidebarOpen }
      : {}),
    activePageId: initial?.activePageId ?? null,
    activePageIndex: pageIndex,
    activeTool: initial?.activeTool ?? "select",
    pendingBubbleVariant: initial?.pendingBubbleVariant ?? "speech",
    ...deriveSelectionMirrors(baseSelection),
    editingBubbleId: initial?.editingBubbleId ?? null,
    hoveredPanelId: initial?.hoveredPanelId ?? null,
    ...deriveViewportMirrors(baseViewport),
    readOnly: initial?.readOnly ?? false,
    inspectorTab: initial?.inspectorTab ?? "layout",
    playbackOpen: initial?.playbackOpen ?? false,
    exportModalOpen: initial?.exportModalOpen ?? false,
    characterBibleOpen: initial?.characterBibleOpen ?? false,
  };
}

export function createUiStore(
  initial?: Partial<UiStoreState>,
): UseBoundStore<StoreApi<UiStore>> {
  const initialState = buildInitialUiState(initial);

  return create<UiStore>((set) => ({
    ...initialState,

    setActivePageId: (pageId) =>
      set((state) => {
        const mirrors = deriveSelectionMirrors(EMPTY_SELECTION, state);
        if (
          state.activePageId === pageId &&
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === null &&
          state.hoveredPanelId === null
        ) {
          return state;
        }
        return {
          activePageId: pageId,
          ...mirrors,
          editingBubbleId: null,
          hoveredPanelId: null,
        };
      }),

    setActivePageIndex: (index) =>
      set((state) => {
        const nextIndex = Number.isFinite(index)
          ? Math.max(0, Math.floor(index))
          : 0;
        const mirrors = deriveSelectionMirrors(EMPTY_SELECTION, state);
        if (
          state.activePageIndex === nextIndex &&
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === null &&
          state.hoveredPanelId === null
        ) {
          return state;
        }
        return {
          activePageIndex: nextIndex,
          ...mirrors,
          editingBubbleId: null,
          hoveredPanelId: null,
        };
      }),

    setActiveTool: (tool) =>
      set((state) => {
        const nextEditing = tool === "select" ? state.editingBubbleId : null;
        if (state.activeTool === tool && state.editingBubbleId === nextEditing) {
          return state;
        }
        return {
          activeTool: tool,
          editingBubbleId: nextEditing,
        };
      }),

    setPendingBubbleVariant: (pendingBubbleVariant) =>
      set((state) =>
        state.pendingBubbleVariant === pendingBubbleVariant
          ? state
          : { pendingBubbleVariant },
      ),

    setSelection: (selection) =>
      set((state) => {
        const mirrors = deriveSelectionMirrors(selection, state);
        const keepEditing =
          state.editingBubbleId !== null &&
          mirrors.selection.kind === "bubble" &&
          mirrors.selection.ids.includes(state.editingBubbleId);
        const nextEditing = keepEditing ? state.editingBubbleId : null;
        if (
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === nextEditing
        ) {
          return state;
        }
        return {
          ...mirrors,
          editingBubbleId: nextEditing,
        };
      }),

    selectPanel: (panelId) =>
      set((state) => {
        const mirrors = deriveSelectionMirrors(
          panelId ? { kind: "panel", ids: [panelId] } : EMPTY_SELECTION,
          state,
        );
        if (
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === null
        ) {
          return state;
        }
        return {
          ...mirrors,
          editingBubbleId: null,
        };
      }),

    selectBubble: (bubbleId, additive = false) =>
      set((state) => {
        if (!bubbleId) {
          const mirrors = deriveSelectionMirrors(EMPTY_SELECTION, state);
          if (
            selectionMirrorsEqual(state, mirrors) &&
            state.editingBubbleId === null
          ) {
            return state;
          }
          return {
            ...mirrors,
            editingBubbleId: null,
          };
        }

        let nextIds: string[];
        if (additive && state.selection.kind === "bubble") {
          nextIds = state.selection.ids.includes(bubbleId)
            ? state.selection.ids.filter((id) => id !== bubbleId)
            : [...state.selection.ids, bubbleId];
        } else {
          nextIds = [bubbleId];
        }

        const mirrors = deriveSelectionMirrors(
          nextIds.length > 0
            ? { kind: "bubble", ids: nextIds }
            : EMPTY_SELECTION,
          state,
        );
        const keepEditing =
          state.editingBubbleId !== null &&
          mirrors.selection.kind === "bubble" &&
          mirrors.selection.ids.includes(state.editingBubbleId);
        const nextEditing = keepEditing ? state.editingBubbleId : null;

        if (
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === nextEditing
        ) {
          return state;
        }

        return {
          ...mirrors,
          editingBubbleId: nextEditing,
        };
      }),

    selectSticker: (stickerId) =>
      set((state) => {
        const mirrors = deriveSelectionMirrors(
          stickerId ? { kind: "sticker", ids: [stickerId] } : EMPTY_SELECTION,
          state,
        );
        if (
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === null
        ) {
          return state;
        }
        return {
          ...mirrors,
          editingBubbleId: null,
        };
      }),

    selectGutter: (splitId) =>
      set((state) => {
        const mirrors = deriveSelectionMirrors(
          splitId ? { kind: "gutter", ids: [splitId] } : EMPTY_SELECTION,
          state,
        );
        if (
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === null
        ) {
          return state;
        }
        return {
          ...mirrors,
          editingBubbleId: null,
        };
      }),

    clearSelection: () =>
      set((state) => {
        const mirrors = deriveSelectionMirrors(EMPTY_SELECTION, state);
        if (
          selectionMirrorsEqual(state, mirrors) &&
          state.editingBubbleId === null
        ) {
          return state;
        }
        return {
          ...mirrors,
          editingBubbleId: null,
        };
      }),

    setEditingBubbleId: (bubbleId) =>
      set((state) => {
        if (!bubbleId) {
          if (state.editingBubbleId === null) return state;
          return { editingBubbleId: null };
        }
        const mirrors = deriveSelectionMirrors(
          { kind: "bubble", ids: [bubbleId] },
          state,
        );
        const nextTool =
          state.activeTool === "pan" ? "select" : state.activeTool;
        if (
          state.editingBubbleId === bubbleId &&
          selectionMirrorsEqual(state, mirrors) &&
          state.activeTool === nextTool
        ) {
          return state;
        }
        return {
          editingBubbleId: bubbleId,
          ...mirrors,
          activeTool: nextTool,
        };
      }),

    setHoveredPanelId: (panelId) =>
      set((state) => {
        if (state.hoveredPanelId === panelId) return state;
        return { hoveredPanelId: panelId };
      }),

    setViewport: (patch) =>
      set((state) => {
        const mirrors = deriveViewportMirrors(
          {
            zoom: patch.zoom ?? state.viewport.zoom,
            panX: patch.panX ?? state.viewport.panX,
            panY: patch.panY ?? state.viewport.panY,
          },
          state,
        );
        return mirrors.viewport === state.viewport ? state : mirrors;
      }),

    setZoom: (zoom) =>
      set((state) => {
        const mirrors = deriveViewportMirrors(
          {
            ...state.viewport,
            zoom,
          },
          state,
        );
        return mirrors.viewport === state.viewport ? state : mirrors;
      }),

    setPan: (panX, panY) =>
      set((state) => {
        const mirrors = deriveViewportMirrors(
          {
            ...state.viewport,
            panX,
            panY,
          },
          state,
        );
        return mirrors.viewport === state.viewport ? state : mirrors;
      }),

    zoomIn: () =>
      set((state) => {
        const nextZoom =
          ZOOM_STEPS.find((step) => step > state.viewport.zoom + 1e-6) ??
          MAX_ZOOM;
        const mirrors = deriveViewportMirrors(
          {
            ...state.viewport,
            zoom: nextZoom,
          },
          state,
        );
        return mirrors.viewport === state.viewport ? state : mirrors;
      }),

    zoomOut: () =>
      set((state) => {
        let nextZoom = MIN_ZOOM;
        for (const step of ZOOM_STEPS) {
          if (step < state.viewport.zoom - 1e-6) {
            nextZoom = step;
          }
        }
        const mirrors = deriveViewportMirrors(
          {
            ...state.viewport,
            zoom: nextZoom,
          },
          state,
        );
        return mirrors.viewport === state.viewport ? state : mirrors;
      }),

    resetViewport: () =>
      set((state) => {
        const mirrors = deriveViewportMirrors(
          {
            zoom: 1,
            panX: 0,
            panY: 0,
          },
          state,
        );
        return mirrors.viewport === state.viewport ? state : mirrors;
      }),

    setReadOnly: (readOnly) =>
      set((state) => {
        const nextEditing = readOnly ? null : state.editingBubbleId;
        const nextTool = readOnly ? "select" : state.activeTool;
        if (
          state.readOnly === readOnly &&
          state.editingBubbleId === nextEditing &&
          state.activeTool === nextTool
        ) {
          return state;
        }
        return {
          readOnly,
          editingBubbleId: nextEditing,
          activeTool: nextTool,
        };
      }),

    setShowGrid: (showGrid) =>
      set((state) => (state.showGrid === showGrid ? state : { showGrid })),

    setInspectorTab: (inspectorTab) =>
      set((state) =>
        state.inspectorTab === inspectorTab ? state : { inspectorTab },
      ),

    setLocale: (locale) =>
      set((state) => (state.locale === locale ? state : { locale })),

    setPreference: (key, value) =>
      set((state) => (state[key] === value ? state : { [key]: value })),

    setPlaybackOpen: (playbackOpen) =>
      set((state) =>
        state.playbackOpen === playbackOpen ? state : { playbackOpen },
      ),

    setExportModalOpen: (exportModalOpen) =>
      set((state) =>
        state.exportModalOpen === exportModalOpen ? state : { exportModalOpen },
      ),

    setCharacterBibleOpen: (characterBibleOpen) =>
      set((state) =>
        state.characterBibleOpen === characterBibleOpen
          ? state
          : { characterBibleOpen },
      ),

    resetUi: () =>
      set(() => ({
        ...buildInitialUiState(initial),
      })),
  }));
}

export const useUiStore: UseBoundStore<StoreApi<UiStore>> = createUiStore();
