import {
  ChevronDown,
  Link2,
  Plus,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from "lucide-react";
import type React from "react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
import {
  InkInput,
  InkModal,
  InkScrollArea,
  InkTextarea,
} from "@/components/ui";
import { InkColorPicker } from "@/components/ui/InkColorPicker";
import { useEmbedPortalContainer } from "@/embed/EmbedRoot";
import { getLL } from "@/i18n/getLL";
import { useI18nContext } from "@/i18n/useI18n";
import { useComicStore, type ComicStore } from "@/store/comicStore";
import type {
  ComicCommandEnvelope,
  ComicCommandResult,
  ComicCommandType,
} from "@/store/commands";
import { useUiStore, type UiStore } from "@/store/uiStore";
import type { CharacterSheet } from "@/types/comic";
import styles from "./CharacterBibleModal.module.scss";

export interface CharacterBibleModalProps {
  open: boolean;
  onClose: () => void;
  comicStore?: UseBoundStore<StoreApi<ComicStore>>;
  uiStore?: UseBoundStore<StoreApi<UiStore>>;
  onExecuteCommand?: <T extends ComicCommandType>(
    command: ComicCommandEnvelope<T>,
  ) => ComicCommandResult | unknown;
  onUploadCharacterImage?: (file: File) => Promise<string>;
}

const DEFAULT_PALETTE_SWATCHES = [
  "#18181b",
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#f59e0b",
  "#7c3aed",
  "#0d9488",
  "#ea580c",
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read image file"));
      }
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function resolvePopoverPortalTarget(
  embedPortal: HTMLElement | null,
  anchorEl: HTMLElement | null,
): HTMLElement | null {
  if (embedPortal?.isConnected) return embedPortal;
  if (typeof document === "undefined") return null;

  const embedRoot = anchorEl?.closest(".fumetto-embed-root");
  if (embedRoot instanceof HTMLElement) {
    const scoped = embedRoot.querySelector<HTMLElement>(
      ":scope > .fumetto-embed-portal",
    );
    if (scoped?.isConnected) return scoped;
    return embedRoot;
  }

  const shell = document.getElementById("fumetto-shell");
  if (shell instanceof HTMLElement) return shell;
  return document.body;
}

interface PaletteColorTriggerProps {
  value: string;
  onChange: (hex: string) => void;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
}

const PaletteColorTrigger: React.FC<PaletteColorTriggerProps> = ({
  value,
  onChange,
  open,
  onOpenChange,
  disabled = false,
  ariaLabel,
}) => {
  const embedPortal = useEmbedPortalContainer();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  const updatePosition = useCallback(() => {
    const anchor = triggerRef.current;
    if (!anchor || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    const popW = 248;
    const popH = 296;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(12, Math.min(rect.left, vw - popW - 12));
    const spaceBelow = vh - rect.bottom - 12;
    const top =
      spaceBelow >= popH || rect.top < popH + 12
        ? Math.min(vh - popH - 12, Math.max(12, rect.bottom + 6))
        : Math.max(12, rect.top - popH - 6);
    setPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    setPortalTarget(resolvePopoverPortalTarget(embedPortal, triggerRef.current));
    updatePosition();
  }, [open, embedPortal, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        popoverRef.current?.contains(target) ||
        triggerRef.current?.contains(target)
      ) {
        return;
      }
      onOpenChange(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        const swallowEscapeKeyUp = (upEvent: KeyboardEvent) => {
          if (upEvent.key === "Escape") {
            upEvent.stopPropagation();
          }
        };
        window.addEventListener("keyup", swallowEscapeKeyUp, {
          capture: true,
          once: true,
        });
        onOpenChange(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, onOpenChange, updatePosition]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className={styles.colorTriggerBtn}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-tooltip={ariaLabel}
        data-tooltip-placement="top"
        onClick={() => onOpenChange(!open)}
      >
        <span
          className={styles.colorTriggerSwatch}
          style={{ backgroundColor: value }}
          aria-hidden="true"
        />
        <span>{value.toUpperCase()}</span>
        <ChevronDown
          size={12}
          className={styles.colorTriggerChevron}
          aria-hidden="true"
        />
      </button>

      {open && portalTarget
        ? createPortal(
            <div
              ref={popoverRef}
              className={styles.colorPopover}
              role="dialog"
              aria-label={ariaLabel}
              style={{ top: pos.top, left: pos.left }}
              onClick={(event) => event.stopPropagation()}
            >
              <InkColorPicker value={value} onChange={onChange} />
            </div>,
            portalTarget,
          )
        : null}
    </>
  );
};

export const CharacterBibleModal: React.FC<CharacterBibleModalProps> = ({
  open,
  onClose,
  comicStore = useComicStore,
  uiStore = useUiStore,
  onExecuteCommand,
  onUploadCharacterImage,
}) => {
  const doc = useStore(comicStore, (s) => s.document);
  const locale = useStore(uiStore, (s) => s.locale);
  const readOnly = useStore(uiStore, (s) => s.readOnly);

  const i18nCtx = useI18nContext();
  const LL = i18nCtx?.LL?.characters ? i18nCtx.LL : getLL(locale ?? doc.locale);
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(
    doc.characters[0]?.id ?? null,
  );
  const [aliasesEdit, setAliasesEdit] = useState<{
    charId: string;
    value: string;
  } | null>(null);
  const [refUrlEdit, setRefUrlEdit] = useState<{
    charId: string;
    value: string;
  } | null>(null);
  const [newColor, setNewColor] = useState("#2563eb");
  const [colorPopoverOpen, setColorPopoverOpen] = useState(false);

  const handleClose = useCallback(() => {
    setAliasesEdit(null);
    setRefUrlEdit(null);
    setColorPopoverOpen(false);
    onClose();
  }, [onClose]);

  const effectiveColorPopoverOpen = open && colorPopoverOpen;

  // Keep selectedId pointing at an existing character
  const activeCharacter: CharacterSheet | null = useMemo(() => {
    if (selectedId) {
      const found = doc.characters.find((c) => c.id === selectedId);
      if (found) return found;
    }
    return doc.characters[0] ?? null;
  }, [doc.characters, selectedId]);

  const aliasesDraft =
    activeCharacter && aliasesEdit?.charId === activeCharacter.id
      ? aliasesEdit.value
      : (activeCharacter?.aliases?.join(", ") ?? "");

  const refUrlDraft =
    activeCharacter && refUrlEdit?.charId === activeCharacter.id
      ? refUrlEdit.value
      : (activeCharacter?.referenceImageUrl ?? "");

  // Count how many panels across all pages reference each character
  const panelCountByCharId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of doc.pages) {
      for (const panel of Object.values(page.panels)) {
        if (!panel.characterIds) continue;
        for (const charId of panel.characterIds) {
          counts.set(charId, (counts.get(charId) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [doc.pages]);

  const dispatchCommand = useCallback(
    <T extends ComicCommandType>(command: ComicCommandEnvelope<T>) => {
      if (onExecuteCommand) return onExecuteCommand(command);
      return comicStore.getState().execute(command);
    },
    [onExecuteCommand, comicStore],
  );

  const handleAddCharacter = useCallback(() => {
    if (readOnly) return;
    const nextNumber = doc.characters.length + 1;
    const defaultName = `${LL.topBar.characters()} ${nextNumber}`;
    const result = dispatchCommand({
      type: "characters.add",
      payload: {
        name: defaultName,
        description: "",
        palette: [
          DEFAULT_PALETTE_SWATCHES[
            doc.characters.length % DEFAULT_PALETTE_SWATCHES.length
          ],
        ],
      },
      meta: { source: "ui", label: "Add character", commit: true },
    }) as ComicCommandResult<{ characterId: string }> | undefined;

    if (result?.ok && result.data?.characterId) {
      setSelectedId(result.data.characterId);
    } else {
      const chars = comicStore.getState().document.characters;
      const last = chars[chars.length - 1];
      if (last) setSelectedId(last.id);
    }
  }, [readOnly, doc.characters.length, LL, dispatchCommand, comicStore]);

  const handleUpdateCharacter = useCallback(
    (
      characterId: string,
      patch: Partial<Omit<CharacterSheet, "id">>,
      coalesceKey?: string,
    ) => {
      if (readOnly) return;
      dispatchCommand({
        type: "characters.update",
        payload: { characterId, patch },
        meta: {
          source: "ui",
          label: "Update character",
          commit: true,
          ...(coalesceKey ? { coalesceKey } : {}),
        },
      });
    },
    [readOnly, dispatchCommand],
  );

  const handleDeleteCharacter = useCallback(
    (characterId: string) => {
      if (readOnly) return;
      dispatchCommand({
        type: "characters.delete",
        payload: { characterId },
        meta: { source: "ui", label: "Delete character", commit: true },
      });
      const remaining = comicStore.getState().document.characters;
      setSelectedId(remaining[0]?.id ?? null);
    },
    [readOnly, dispatchCommand, comicStore],
  );

  const handleReferenceFileChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || !activeCharacter || readOnly) return;
      try {
        const url = onUploadCharacterImage
          ? await onUploadCharacterImage(file)
          : await readFileAsDataUrl(file);
        handleUpdateCharacter(activeCharacter.id, { referenceImageUrl: url });
      } catch {
        // Ignore unreadable image upload
      }
    },
    [activeCharacter, readOnly, onUploadCharacterImage, handleUpdateCharacter],
  );

  const handleCommitAliases = useCallback(() => {
    if (!activeCharacter || readOnly) return;
    const parsed = aliasesDraft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    setAliasesEdit(null);
    handleUpdateCharacter(activeCharacter.id, {
      aliases: parsed.length > 0 ? parsed : undefined,
    });
  }, [activeCharacter, readOnly, aliasesDraft, handleUpdateCharacter]);

  const handleCommitRefUrl = useCallback(() => {
    if (!activeCharacter || readOnly) return;
    const trimmed = refUrlDraft.trim();
    setRefUrlEdit(null);
    if (trimmed !== (activeCharacter.referenceImageUrl ?? "")) {
      handleUpdateCharacter(activeCharacter.id, {
        referenceImageUrl: trimmed || undefined,
      });
    }
  }, [activeCharacter, readOnly, refUrlDraft, handleUpdateCharacter]);

  const handleAddPaletteColor = useCallback(
    (colorHex: string) => {
      if (!activeCharacter || readOnly) return;
      const existing = activeCharacter.palette ?? [];
      if (existing.some((c) => c.toLowerCase() === colorHex.toLowerCase())) {
        return;
      }
      handleUpdateCharacter(activeCharacter.id, {
        palette: [...existing, colorHex],
      });
    },
    [activeCharacter, readOnly, handleUpdateCharacter],
  );

  const handleRemovePaletteColor = useCallback(
    (colorHex: string) => {
      if (!activeCharacter || readOnly) return;
      const next = (activeCharacter.palette ?? []).filter(
        (c) => c !== colorHex,
      );
      handleUpdateCharacter(activeCharacter.id, {
        palette: next.length > 0 ? next : undefined,
      });
    },
    [activeCharacter, readOnly, handleUpdateCharacter],
  );

  return (
    <InkModal
      visible={open}
      width={780}
      closeButton={false}
      closeOnClickMask={!effectiveColorPopoverOpen}
      closeOnEsc={!effectiveColorPopoverOpen}
      ariaLabelledBy={titleId}
      className={styles.modalWrap}
      contentStyle={{ padding: 0 }}
      onClose={handleClose}
    >
      <div className={styles.dialogShell}>
        <div className={styles.header}>
          <div className={styles.titleWrap}>
            <span className={styles.titleIcon} aria-hidden="true">
              <Users size={15} strokeWidth={2} />
            </span>
            <h2 id={titleId} className={styles.title}>
              {LL.characters.title()}
            </h2>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={handleClose}
            data-tooltip={LL.common.close()}
            data-tooltip-placement="bottom"
            aria-label={LL.common.close()}
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        <div className={styles.bodySplit}>
          {/* Left column: character roster */}
          <div className={styles.listCol}>
            <InkScrollArea
              className={styles.listScroll}
              viewportClassName={styles.listInner}
            >
              <div
                className={styles.list}
                role="listbox"
                aria-label={LL.characters.title()}
              >
                {doc.characters.map((char) => {
                  const isActive = activeCharacter?.id === char.id;
                  const assignedCount = panelCountByCharId.get(char.id) ?? 0;
                  return (
                    <button
                      key={char.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      className={`${styles.listItem} ${
                        isActive ? styles.listItemActive : ""
                      }`}
                      onClick={() => setSelectedId(char.id)}
                    >
                      <span
                        className={styles.avatar}
                        style={{
                          backgroundColor: char.palette?.[0] ?? "#18181b",
                        }}
                      >
                        {char.referenceImageUrl ? (
                          <img src={char.referenceImageUrl} alt="" />
                        ) : (
                          getInitials(char.name)
                        )}
                      </span>
                      <span className={styles.listMeta}>
                        <span className={styles.listName}>{char.name}</span>
                        <span className={styles.listSub}>
                          {LL.characters.assignedPanels({
                            count: assignedCount,
                          })}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </InkScrollArea>

            {!readOnly && (
              <div className={styles.listFooter}>
                <button
                  type="button"
                  className={styles.addCharBtn}
                  onClick={handleAddCharacter}
                >
                  <Plus size={14} strokeWidth={2.2} />
                  <span>{LL.characters.addCharacter()}</span>
                </button>
              </div>
            )}
          </div>

          {/* Right column: character detail editor */}
          <div className={styles.formCol}>
            <InkScrollArea
              className={styles.formScroll}
              viewportClassName={styles.formInner}
            >
              {!activeCharacter ? (
                <div className={styles.emptyState}>
                  <Users size={30} strokeWidth={1.6} />
                  <p>{LL.characters.emptyState()}</p>
                  {!readOnly && (
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      onClick={handleAddCharacter}
                    >
                      <Plus size={14} strokeWidth={2.2} />
                      <span>{LL.characters.addCharacter()}</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className={styles.fieldRow}>
                    <div className={styles.field}>
                      <label
                        className={styles.fieldLabel}
                        htmlFor="fumetto-char-name"
                      >
                        {LL.characters.name()}
                      </label>
                      <InkInput
                        id="fumetto-char-name"
                        type="text"
                        disabled={readOnly}
                        value={activeCharacter.name}
                        onChange={(e) =>
                          handleUpdateCharacter(
                            activeCharacter.id,
                            { name: e.target.value },
                            `char-name:${activeCharacter.id}`,
                          )
                        }
                      />
                    </div>

                    <div className={styles.field}>
                      <label
                        className={styles.fieldLabel}
                        htmlFor="fumetto-char-aliases"
                      >
                        {LL.characters.aliases()}
                      </label>
                      <InkInput
                        id="fumetto-char-aliases"
                        type="text"
                        disabled={readOnly}
                        placeholder={LL.characters.aliasesPlaceholder()}
                        value={aliasesDraft}
                        onChange={(e) =>
                          setAliasesEdit({
                            charId: activeCharacter.id,
                            value: e.target.value,
                          })
                        }
                        onBlur={handleCommitAliases}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleCommitAliases();
                          }
                        }}
                      />
                    </div>
                  </div>

                  <div className={styles.field}>
                    <label
                      className={styles.fieldLabel}
                      htmlFor="fumetto-char-desc"
                    >
                      {LL.characters.description()}
                    </label>
                    <InkTextarea
                      id="fumetto-char-desc"
                      disabled={readOnly}
                      minRows={3}
                      maxRows={7}
                      value={activeCharacter.description}
                      onChange={(e) =>
                        handleUpdateCharacter(
                          activeCharacter.id,
                          { description: e.target.value },
                          `char-desc:${activeCharacter.id}`,
                        )
                      }
                    />
                  </div>

                  {/* Reference Image */}
                  <div className={styles.field}>
                    <span className={styles.fieldLabel}>
                      {LL.characters.referenceImage()}
                    </span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className={styles.hiddenFileInput}
                      onChange={handleReferenceFileChange}
                    />
                    <div className={styles.refImageRow}>
                      <div
                        className={`${styles.refImageBox} ${
                          activeCharacter.referenceImageUrl
                            ? styles.refImageBoxFilled
                            : ""
                        }`}
                      >
                        {activeCharacter.referenceImageUrl ? (
                          <img
                            src={activeCharacter.referenceImageUrl}
                            alt={activeCharacter.name}
                          />
                        ) : (
                          <User size={26} strokeWidth={1.6} />
                        )}
                      </div>
                      <div className={styles.refImageControls}>
                        <InkInput
                          type="url"
                          disabled={readOnly}
                          leadingIcon={<Link2 size={13} />}
                          placeholder="https://…"
                          aria-label={LL.characters.referenceImage()}
                          value={refUrlDraft}
                          onChange={(e) =>
                            setRefUrlEdit({
                              charId: activeCharacter.id,
                              value: e.target.value,
                            })
                          }
                          onBlur={handleCommitRefUrl}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCommitRefUrl();
                            }
                          }}
                        />
                        <div className={styles.buttonRow}>
                          <button
                            type="button"
                            disabled={readOnly}
                            className={styles.btnSecondary}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Upload size={13} />
                            <span>{LL.characters.uploadReference()}</span>
                          </button>
                          {activeCharacter.referenceImageUrl && !readOnly && (
                            <button
                              type="button"
                              className={styles.btnDanger}
                              onClick={() =>
                                handleUpdateCharacter(activeCharacter.id, {
                                  referenceImageUrl: undefined,
                                })
                              }
                            >
                              <Trash2 size={13} />
                              <span>{LL.common.remove()}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Color Palette Swatches */}
                  <div className={styles.field}>
                    <span className={styles.fieldLabel}>
                      {LL.characters.palette()}
                    </span>
                    <div className={styles.paletteList}>
                      {(activeCharacter.palette ?? []).map((hex) => (
                        <span key={hex} className={styles.paletteChip}>
                          <span
                            className={styles.paletteSwatch}
                            style={{ backgroundColor: hex }}
                          />
                          <span>{hex.toUpperCase()}</span>
                          {!readOnly && (
                            <button
                              type="button"
                              className={styles.paletteRemoveBtn}
                              data-tooltip={`${LL.common.remove()} ${hex}`}
                              data-tooltip-placement="top"
                              aria-label={`${LL.common.remove()} ${hex}`}
                              onClick={() => handleRemovePaletteColor(hex)}
                            >
                              <X size={11} />
                            </button>
                          )}
                        </span>
                      ))}

                      {!readOnly && (
                        <span className={styles.colorAddGroup}>
                          <PaletteColorTrigger
                            value={newColor}
                            onChange={setNewColor}
                            open={effectiveColorPopoverOpen}
                            onOpenChange={setColorPopoverOpen}
                            disabled={readOnly}
                            ariaLabel={LL.characters.palette()}
                          />
                          <button
                            type="button"
                            className={styles.addColorBtn}
                            onClick={() => handleAddPaletteColor(newColor)}
                          >
                            <Plus size={12} />
                            <span>{LL.common.add()}</span>
                          </button>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Teaching Notes */}
                  <div className={styles.field}>
                    <label
                      className={styles.fieldLabel}
                      htmlFor="fumetto-char-notes"
                    >
                      {LL.characters.notes()}
                    </label>
                    <InkTextarea
                      id="fumetto-char-notes"
                      disabled={readOnly}
                      minRows={2}
                      maxRows={6}
                      value={activeCharacter.notes ?? ""}
                      onChange={(e) =>
                        handleUpdateCharacter(
                          activeCharacter.id,
                          { notes: e.target.value || undefined },
                          `char-notes:${activeCharacter.id}`,
                        )
                      }
                    />
                  </div>
                </>
              )}
            </InkScrollArea>
          </div>
        </div>

        <div className={styles.footer}>
          <div>
            {activeCharacter && !readOnly && (
              <button
                type="button"
                className={styles.btnDanger}
                onClick={() => handleDeleteCharacter(activeCharacter.id)}
              >
                <Trash2 size={13} />
                <span>{LL.characters.deleteCharacter()}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            className={styles.primaryBtn}
            onClick={handleClose}
          >
            {LL.common.done()}
          </button>
        </div>
      </div>
    </InkModal>
  );
};
