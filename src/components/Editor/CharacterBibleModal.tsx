import { Plus, Trash2, Upload, User, Users, X } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useStore, type StoreApi, type UseBoundStore } from "zustand";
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
import styles from "./EditorShell.module.scss";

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
    reader.onerror = () => reject(reader.error ?? new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

export const CharacterBibleModal: React.FC<CharacterBibleModalProps> = (props) => {
  if (!props.open) return null;
  return <CharacterBibleDialog {...props} />;
};

const CharacterBibleDialog: React.FC<CharacterBibleModalProps> = ({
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

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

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
      const next = (activeCharacter.palette ?? []).filter((c) => c !== colorHex);
      handleUpdateCharacter(activeCharacter.id, {
        palette: next.length > 0 ? next : undefined,
      });
    },
    [activeCharacter, readOnly, handleUpdateCharacter],
  );

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={styles.modalDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className={styles.modalHeader}>
          <div className={styles.modalTitleWrap}>
            <Users size={18} strokeWidth={2} />
            <h2 id={titleId} className={styles.modalTitle}>
              {LL.characters.title()}
            </h2>
          </div>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={onClose}
            data-tooltip={LL.common.close()}
            data-tooltip-placement="bottom"
            aria-label={LL.common.close()}
          >
            <X size={17} />
          </button>
        </div>

        <div className={styles.modalBodySplit}>
          {/* Left column: character roster */}
          <div className={styles.charListCol}>
            <div className={styles.charList} role="listbox" aria-label={LL.characters.title()}>
              {doc.characters.map((char) => {
                const isActive = activeCharacter?.id === char.id;
                const assignedCount = panelCountByCharId.get(char.id) ?? 0;
                return (
                  <button
                    key={char.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`${styles.charListItem} ${
                      isActive ? styles.charListItemActive : ""
                    }`}
                    onClick={() => setSelectedId(char.id)}
                  >
                    <span
                      className={styles.charAvatar}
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
                    <span className={styles.charListMeta}>
                      <span className={styles.charListName}>{char.name}</span>
                      <span className={styles.charListSub}>
                        {LL.characters.assignedPanels({ count: assignedCount })}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {!readOnly && (
              <div className={styles.charListFooter}>
                <button
                  type="button"
                  className={styles.addPageBtn}
                  onClick={handleAddCharacter}
                >
                  <Plus size={14} strokeWidth={2.2} />
                  <span>{LL.characters.addCharacter()}</span>
                </button>
              </div>
            )}
          </div>

          {/* Right column: character detail editor */}
          <div className={styles.charFormCol}>
            {!activeCharacter ? (
              <div className={styles.charEmptyState}>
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
                    <label className={styles.fieldLabel} htmlFor="fumetto-char-name">
                      {LL.characters.name()}
                    </label>
                    <input
                      id="fumetto-char-name"
                      type="text"
                      className={styles.textInput}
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
                    <label className={styles.fieldLabel} htmlFor="fumetto-char-aliases">
                      {LL.characters.aliases()}
                    </label>
                    <input
                      id="fumetto-char-aliases"
                      type="text"
                      className={styles.textInput}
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
                  <label className={styles.fieldLabel} htmlFor="fumetto-char-desc">
                    {LL.characters.description()}
                  </label>
                  <textarea
                    id="fumetto-char-desc"
                    className={styles.textArea}
                    disabled={readOnly}
                    rows={3}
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
                    <div className={styles.refImageBox}>
                      {activeCharacter.referenceImageUrl ? (
                        <img
                          src={activeCharacter.referenceImageUrl}
                          alt={activeCharacter.name}
                        />
                      ) : (
                        <User size={28} strokeWidth={1.6} />
                      )}
                    </div>
                    <div className={styles.refImageControls}>
                      <div className={styles.urlApplyRow}>
                        <input
                          type="url"
                          className={styles.textInput}
                          disabled={readOnly}
                          placeholder="https://…"
                          aria-label={LL.characters.referenceImage()}
                          value={refUrlDraft}
                          onChange={(e) =>
                            setRefUrlEdit({
                              charId: activeCharacter.id,
                              value: e.target.value,
                            })
                          }
                          onBlur={() => {
                            const trimmed = refUrlDraft.trim();
                            setRefUrlEdit(null);
                            if (trimmed !== (activeCharacter.referenceImageUrl ?? "")) {
                              handleUpdateCharacter(activeCharacter.id, {
                                referenceImageUrl: trimmed || undefined,
                              });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              const trimmed = refUrlDraft.trim();
                              setRefUrlEdit(null);
                              handleUpdateCharacter(activeCharacter.id, {
                                referenceImageUrl: trimmed || undefined,
                              });
                            }
                          }}
                        />
                      </div>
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
                  <span className={styles.fieldLabel}>{LL.characters.palette()}</span>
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
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="color"
                          className={styles.colorPickerInput}
                          style={{ width: 26, height: 26 }}
                          aria-label={LL.characters.palette()}
                          value={newColor}
                          onChange={(e) => setNewColor(e.target.value)}
                        />
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          style={{ minHeight: 26, height: 26, padding: "0 8px", fontSize: 11 }}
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
                  <label className={styles.fieldLabel} htmlFor="fumetto-char-notes">
                    {LL.characters.notes()}
                  </label>
                  <textarea
                    id="fumetto-char-notes"
                    className={styles.textArea}
                    disabled={readOnly}
                    rows={2}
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
          </div>
        </div>

        <div className={styles.modalFooter}>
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

          <button type="button" className={styles.primaryBtn} onClick={onClose}>
            {LL.common.done()}
          </button>
        </div>
      </div>
    </div>
  );
};
