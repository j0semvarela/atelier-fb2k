import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderPlus, Plus, RotateCcw, X } from 'lucide-react';
import type { LibraryRootInfo } from 'foo-webview-sdk';
import { SegmentedControl } from '@/components/FloatingControls';
import {
  DEFAULT_CLASSICAL_GENRES,
  getLibraryRoots,
  normalizeWindowsPath,
  pickClassicalFolder,
  updatePartitionConfig,
  useClassicalPrefs,
  type PartitionPriority,
} from '@/classical';
import { isHostAvailable } from '@/services/fbActions';

export interface ClassicalSummary {
  classicalCount: number;
  standardCount: number;
}

interface ClassicalSettingsSectionProps {
  summary?: ClassicalSummary;
  onToast?: (msg: string) => void;
}

const PRIORITY_OPTIONS: ReadonlyArray<{ value: PartitionPriority; label: string }> = [
  { value: 'folder-first', label: 'Carpetas primero' },
  { value: 'metadata-first', label: 'Metadatos primero' },
];

export const ClassicalSettingsSection: React.FC<ClassicalSettingsSectionProps> = React.memo(
  ({ summary, onToast }) => {
    const { partition } = useClassicalPrefs();
    const [libraryRoots, setLibraryRoots] = useState<LibraryRootInfo[]>([]);
    const [genreInput, setGenreInput] = useState('');
    const [excludedGenreInput, setExcludedGenreInput] = useState('');
    const [pickingFolder, setPickingFolder] = useState<'root' | 'excluded' | null>(null);
    const mountedRef = useRef(true);
    const hostConnected = isHostAvailable();

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);

    useEffect(() => {
      if (!hostConnected) return;
      let cancelled = false;
      void getLibraryRoots().then((roots) => {
        if (!cancelled && mountedRef.current) {
          setLibraryRoots(roots);
        }
      });
      return () => {
        cancelled = true;
      };
    }, [hostConnected]);

    const configuredRootKeys = useMemo(
      () => new Set(partition.folderRoots.map((p) => normalizeWindowsPath(p))),
      [partition.folderRoots],
    );

    const suggestedRoots = useMemo(
      () =>
        libraryRoots.filter((root) => {
          const candidate = root.absolutePath || root.rawPath;
          const norm = normalizeWindowsPath(candidate);
          return Boolean(norm) && !configuredRootKeys.has(norm);
        }),
      [libraryRoots, configuredRootKeys],
    );

    const handlePriorityChange = (next: PartitionPriority) => {
      updatePartitionConfig({ priority: next });
    };

    const handleAddRootFolder = async () => {
      if (!hostConnected || pickingFolder !== null) return;
      setPickingFolder('root');
      try {
        const chosen = await pickClassicalFolder({
          title: 'Seleccionar carpeta raíz de Opus',
        });
        if (!mountedRef.current || !chosen) return;
        const norm = normalizeWindowsPath(chosen);
        if (partition.folderRoots.some((p) => normalizeWindowsPath(p) === norm)) {
          onToast?.('Esa carpeta ya forma parte de Opus');
          return;
        }
        updatePartitionConfig({ folderRoots: [...partition.folderRoots, chosen] });
      } finally {
        if (mountedRef.current) setPickingFolder(null);
      }
    };

    const handleAddSuggestedRoot = (root: LibraryRootInfo) => {
      const target = root.absolutePath || root.rawPath;
      if (!target) return;
      updatePartitionConfig({ folderRoots: [...partition.folderRoots, target] });
    };

    const handleRemoveRootFolder = (folder: string) => {
      const target = normalizeWindowsPath(folder);
      updatePartitionConfig({
        folderRoots: partition.folderRoots.filter((p) => normalizeWindowsPath(p) !== target),
      });
    };

    const handleAddExcludedFolder = async () => {
      if (!hostConnected || pickingFolder !== null) return;
      setPickingFolder('excluded');
      try {
        const chosen = await pickClassicalFolder({
          title: 'Excluir carpeta de Opus',
        });
        if (!mountedRef.current || !chosen) return;
        const norm = normalizeWindowsPath(chosen);
        if (partition.excludedFolders.some((p) => normalizeWindowsPath(p) === norm)) {
          onToast?.('Esa carpeta ya está excluida');
          return;
        }
        updatePartitionConfig({ excludedFolders: [...partition.excludedFolders, chosen] });
      } finally {
        if (mountedRef.current) setPickingFolder(null);
      }
    };

    const handleRemoveExcludedFolder = (folder: string) => {
      const target = normalizeWindowsPath(folder);
      updatePartitionConfig({
        excludedFolders: partition.excludedFolders.filter(
          (p) => normalizeWindowsPath(p) !== target,
        ),
      });
    };

    const handleAddClassicalGenre = (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = genreInput.trim();
      if (!trimmed) return;
      updatePartitionConfig({
        classicalGenres: [...partition.classicalGenres, trimmed],
      });
      setGenreInput('');
    };

    const handleRemoveClassicalGenre = (genre: string) => {
      const target = genre.toLowerCase();
      updatePartitionConfig({
        classicalGenres: partition.classicalGenres.filter((g) => g.toLowerCase() !== target),
      });
    };

    const handleRestoreDefaultGenres = () => {
      updatePartitionConfig({
        classicalGenres: [...DEFAULT_CLASSICAL_GENRES],
      });
    };

    const handleAddExcludedGenre = (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = excludedGenreInput.trim();
      if (!trimmed) return;
      updatePartitionConfig({
        excludedGenres: [...partition.excludedGenres, trimmed],
      });
      setExcludedGenreInput('');
    };

    const handleRemoveExcludedGenre = (genre: string) => {
      const target = genre.toLowerCase();
      updatePartitionConfig({
        excludedGenres: partition.excludedGenres.filter((g) => g.toLowerCase() !== target),
      });
    };

    const isDefaultGenres =
      partition.classicalGenres.length === DEFAULT_CLASSICAL_GENRES.length &&
      partition.classicalGenres.every(
        (g, idx) => g.toLowerCase() === DEFAULT_CLASSICAL_GENRES[idx].toLowerCase(),
      );

    return (
      <div className="opus-settings-section">
        {summary && (
          <div className="opus-settings-summary" aria-live="polite">
            <span>
              {summary.classicalCount} {summary.classicalCount === 1 ? 'pista' : 'pistas'} en Opus
            </span>
            <span className="opus-meta-dot" aria-hidden="true">
              ·
            </span>
            <span>
              {summary.standardCount} {summary.standardCount === 1 ? 'pista' : 'pistas'} en Atelier
            </span>
          </div>
        )}

        <section className="settings-group">
          <div className="settings-rows">
            <div className="settings-row">
              <div>
                <div className="settings-row-title">Prioridad de partición</div>
                <div className="settings-row-sub">
                  Regla predominante al separar Opus de Atelier en memoria
                </div>
              </div>
              <SegmentedControl
                options={PRIORITY_OPTIONS}
                value={partition.priority}
                onChange={handlePriorityChange}
                ariaLabel="Prioridad de partición"
              />
            </div>

            <div className="settings-row opus-settings-block">
              <div className="opus-settings-block-head">
                <div>
                  <div className="settings-row-title">Carpetas raíz de Opus</div>
                  <div className="settings-row-sub">
                    Las pistas dentro de estas rutas se asignan al catálogo clásico
                  </div>
                </div>
                <button
                  type="button"
                  className="opus-inline-action"
                  disabled={!hostConnected || pickingFolder !== null}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleAddRootFolder()}
                >
                  <FolderPlus size={13} strokeWidth={1.8} aria-hidden="true" />
                  <span>Añadir carpeta</span>
                </button>
              </div>

              {partition.folderRoots.length > 0 ? (
                <ul className="opus-path-list" aria-label="Carpetas raíz configuradas">
                  {partition.folderRoots.map((folder) => (
                    <li key={folder} className="opus-path-row">
                      <span className="opus-path-text" title={folder}>
                        {folder}
                      </span>
                      <button
                        type="button"
                        className="opus-path-remove"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleRemoveRootFolder(folder)}
                        aria-label={`Eliminar carpeta ${folder}`}
                        title="Eliminar carpeta"
                      >
                        <X size={12} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="opus-settings-hint">
                  Sin carpetas raíz configuradas. Se usarán los géneros clásicos y{' '}
                  <code>%ATELIER_MODE%</code>.
                </div>
              )}

              {suggestedRoots.length > 0 && (
                <div className="opus-suggestions-row">
                  <span className="opus-suggestions-label">Sugerencias de la biblioteca:</span>
                  <div className="opus-chip-list">
                    {suggestedRoots.map((root) => {
                      const pathLabel = root.absolutePath || root.rawPath;
                      return (
                        <button
                          key={root.id || pathLabel}
                          type="button"
                          className="opus-chip opus-chip--action"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleAddSuggestedRoot(root)}
                          title={pathLabel}
                        >
                          <Plus size={11} strokeWidth={1.8} aria-hidden="true" />
                          <span>{root.displayName || pathLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="settings-row opus-settings-block">
              <div className="opus-settings-block-head">
                <div>
                  <div className="settings-row-title">Géneros clásicos</div>
                  <div className="settings-row-sub">
                    Respaldo por etiqueta %genre% cuando la pista no está en una carpeta raíz
                  </div>
                </div>
                <button
                  type="button"
                  className="opus-inline-action"
                  disabled={isDefaultGenres}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleRestoreDefaultGenres}
                >
                  <RotateCcw size={12} strokeWidth={1.8} aria-hidden="true" />
                  <span>Restaurar predeterminados</span>
                </button>
              </div>

              <div className="opus-chip-list" role="list" aria-label="Géneros clásicos activos">
                {partition.classicalGenres.map((genre) => (
                  <span key={genre} role="listitem" className="opus-chip">
                    <span>{genre}</span>
                    <button
                      type="button"
                      className="opus-chip-remove"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleRemoveClassicalGenre(genre)}
                      aria-label={`Eliminar género ${genre}`}
                    >
                      <X size={11} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>

              <form className="opus-inline-form" onSubmit={handleAddClassicalGenre}>
                <input
                  type="text"
                  className="opus-inline-input"
                  value={genreInput}
                  onChange={(e) => setGenreInput(e.target.value)}
                  placeholder="Añadir género clásico…"
                  aria-label="Añadir género clásico"
                  spellCheck={false}
                />
                <button type="submit" className="opus-inline-action" disabled={!genreInput.trim()}>
                  <Plus size={12} strokeWidth={1.8} aria-hidden="true" />
                  <span>Añadir</span>
                </button>
              </form>
            </div>

            <div className="settings-row opus-settings-block">
              <div className="opus-settings-block-head">
                <div>
                  <div className="settings-row-title">Exclusiones manuales (OST / crossover)</div>
                  <div className="settings-row-sub">
                    Carpetas y géneros que permanecerán en Atelier aunque coincidan con Opus
                  </div>
                </div>
                <button
                  type="button"
                  className="opus-inline-action"
                  disabled={!hostConnected || pickingFolder !== null}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleAddExcludedFolder()}
                  aria-label="Añadir carpeta excluida"
                >
                  <FolderPlus size={13} strokeWidth={1.8} aria-hidden="true" />
                  <span>Excluir carpeta</span>
                </button>
              </div>

              {partition.excludedFolders.length > 0 && (
                <ul className="opus-path-list" aria-label="Carpetas excluidas">
                  {partition.excludedFolders.map((folder) => (
                    <li key={folder} className="opus-path-row">
                      <span className="opus-path-text" title={folder}>
                        {folder}
                      </span>
                      <button
                        type="button"
                        className="opus-path-remove"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleRemoveExcludedFolder(folder)}
                        aria-label={`Quitar exclusión de carpeta ${folder}`}
                        title="Quitar exclusión"
                      >
                        <X size={12} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {partition.excludedGenres.length > 0 && (
                <div className="opus-chip-list" role="list" aria-label="Géneros excluidos">
                  {partition.excludedGenres.map((genre) => (
                    <span key={genre} role="listitem" className="opus-chip">
                      <span>{genre}</span>
                      <button
                        type="button"
                        className="opus-chip-remove"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleRemoveExcludedGenre(genre)}
                        aria-label={`Eliminar género excluido ${genre}`}
                      >
                        <X size={11} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <form className="opus-inline-form" onSubmit={handleAddExcludedGenre}>
                <input
                  type="text"
                  className="opus-inline-input"
                  value={excludedGenreInput}
                  onChange={(e) => setExcludedGenreInput(e.target.value)}
                  placeholder="Excluir género (ej. Soundtrack, OST)…"
                  aria-label="Añadir género excluido"
                  spellCheck={false}
                />
                <button
                  type="submit"
                  className="opus-inline-action"
                  disabled={!excludedGenreInput.trim()}
                >
                  <Plus size={12} strokeWidth={1.8} aria-hidden="true" />
                  <span>Añadir</span>
                </button>
              </form>
            </div>
          </div>
        </section>
      </div>
    );
  },
);

ClassicalSettingsSection.displayName = 'ClassicalSettingsSection';
