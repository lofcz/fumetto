const LEFT_STORAGE_KEY = "fumetto-left-pane-width";
const RIGHT_STORAGE_KEY = "fumetto-right-pane-width";

export const LEFT_PANE_MIN = 140;
export const LEFT_PANE_DEFAULT = 176;
export const LEFT_PANE_MAX = 320;
const LEFT_PANE_SCALE_FLOOR = 120;
const LEFT_CENTER_RESERVE = 460;

export const RIGHT_PANE_MIN = 220;
export const RIGHT_PANE_DEFAULT = 272;
export const RIGHT_PANE_MAX = 420;
const RIGHT_PANE_SCALE_FLOOR = 160;
const RIGHT_CENTER_RESERVE = 520;

export type PaneSizePreference = {
  width: number;
  hostWidth: number;
};

export const scalePreferredPx = (
  preferredPx: number,
  preferredHost: number,
  currentHost: number,
): number => {
  if (!(preferredPx > 0)) return 0;
  if (!(preferredHost > 0) || !(currentHost > 0)) return Math.round(preferredPx);
  return (preferredPx * currentHost) / preferredHost;
};

const parsePreference = (
  raw: string,
  fallbackHost: number,
): PaneSizePreference | null => {
  try {
    const parsed = JSON.parse(raw) as Partial<PaneSizePreference>;
    if (
      parsed &&
      typeof parsed === "object" &&
      Number.isFinite(parsed.width) &&
      Number.isFinite(parsed.hostWidth) &&
      (parsed.hostWidth ?? 0) > 0
    ) {
      return {
        width: parsed.width as number,
        hostWidth: parsed.hostWidth as number,
      };
    }
  } catch {
    // Fall through to legacy integer parsing
  }
  const legacy = Number.parseInt(raw, 10);
  if (Number.isFinite(legacy)) {
    return {
      width: legacy,
      hostWidth: fallbackHost > 0 ? fallbackHost : legacy,
    };
  }
  return null;
};

// ============================================================================
// Left Pages Pane (140..320px, default 176px)
// ============================================================================

const leftHostCap = (hostWidth: number, floor: number): number =>
  hostWidth > 0 ? Math.max(floor, hostWidth - LEFT_CENTER_RESERVE) : LEFT_PANE_MAX;

const clampLeftTo = (
  width: number,
  hostWidth: number | undefined,
  floor: number,
): number => {
  const cap =
    hostWidth && hostWidth > 0 ? leftHostCap(hostWidth, floor) : LEFT_PANE_MAX;
  return Math.round(Math.min(LEFT_PANE_MAX, cap, Math.max(floor, width)));
};

export const clampLeftPaneWidth = (width: number, hostWidth?: number): number =>
  clampLeftTo(width, hostWidth, LEFT_PANE_MIN);

export const readLeftPanePreference = (hostWidth?: number): PaneSizePreference => {
  const host = hostWidth && hostWidth > 0 ? hostWidth : 0;
  try {
    const raw = localStorage.getItem(LEFT_STORAGE_KEY);
    if (raw) {
      const parsed = parsePreference(raw, host);
      if (parsed) return parsed;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return {
    width: LEFT_PANE_DEFAULT,
    hostWidth: host > 0 ? host : LEFT_PANE_DEFAULT,
  };
};

export const scaleLeftPaneWidth = (
  preference: PaneSizePreference,
  hostWidth?: number,
): number => {
  const host = hostWidth && hostWidth > 0 ? hostWidth : preference.hostWidth;
  const scaled = scalePreferredPx(preference.width, preference.hostWidth, host);
  return clampLeftTo(scaled, host, LEFT_PANE_SCALE_FLOOR);
};

export const readLeftPaneWidth = (hostWidth?: number): number =>
  scaleLeftPaneWidth(readLeftPanePreference(hostWidth), hostWidth);

export const writeLeftPaneWidth = (
  width: number,
  hostWidth?: number,
): PaneSizePreference => {
  const host = hostWidth && hostWidth > 0 ? hostWidth : 0;
  const next = clampLeftPaneWidth(width, host || undefined);
  const preference: PaneSizePreference = {
    width: next,
    hostWidth: host > 0 ? host : next,
  };
  try {
    localStorage.setItem(LEFT_STORAGE_KEY, JSON.stringify(preference));
  } catch {
    // Ignore storage write errors
  }
  return preference;
};

// ============================================================================
// Right Inspector Pane (220..420px, default 272px)
// ============================================================================

const rightHostCap = (hostWidth: number, floor: number): number =>
  hostWidth > 0 ? Math.max(floor, hostWidth - RIGHT_CENTER_RESERVE) : RIGHT_PANE_MAX;

const clampRightTo = (
  width: number,
  hostWidth: number | undefined,
  floor: number,
): number => {
  const cap =
    hostWidth && hostWidth > 0 ? rightHostCap(hostWidth, floor) : RIGHT_PANE_MAX;
  return Math.round(Math.min(RIGHT_PANE_MAX, cap, Math.max(floor, width)));
};

export const clampRightPaneWidth = (width: number, hostWidth?: number): number =>
  clampRightTo(width, hostWidth, RIGHT_PANE_MIN);

export const readRightPanePreference = (hostWidth?: number): PaneSizePreference => {
  const host = hostWidth && hostWidth > 0 ? hostWidth : 0;
  try {
    const raw = localStorage.getItem(RIGHT_STORAGE_KEY);
    if (raw) {
      const parsed = parsePreference(raw, host);
      if (parsed) return parsed;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return {
    width: RIGHT_PANE_DEFAULT,
    hostWidth: host > 0 ? host : RIGHT_PANE_DEFAULT,
  };
};

export const scaleRightPaneWidth = (
  preference: PaneSizePreference,
  hostWidth?: number,
): number => {
  const host = hostWidth && hostWidth > 0 ? hostWidth : preference.hostWidth;
  const scaled = scalePreferredPx(preference.width, preference.hostWidth, host);
  return clampRightTo(scaled, host, RIGHT_PANE_SCALE_FLOOR);
};

export const readRightPaneWidth = (hostWidth?: number): number =>
  scaleRightPaneWidth(readRightPanePreference(hostWidth), hostWidth);

export const writeRightPaneWidth = (
  width: number,
  hostWidth?: number,
): PaneSizePreference => {
  const host = hostWidth && hostWidth > 0 ? hostWidth : 0;
  const next = clampRightPaneWidth(width, host || undefined);
  const preference: PaneSizePreference = {
    width: next,
    hostWidth: host > 0 ? host : next,
  };
  try {
    localStorage.setItem(RIGHT_STORAGE_KEY, JSON.stringify(preference));
  } catch {
    // Ignore storage write errors
  }
  return preference;
};
