import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import fb from 'foo-webview-sdk';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { getModalPortalTarget, useDragSafeBackdrop } from '@/components/ModalShell';

interface ArtworkLightboxProps {
  isOpen: boolean;
  trackPath?: string;
  absolutePath?: string;
  initialCoverUrl?: string | null;
  albumTitle: string;
  artistName?: string;
  onClose: () => void;
}

interface GalleryItem {
  id: string;
  label: string;
  url: string | null;
  folderFilePath?: string;
  mimeType?: string;
}

const TYPE_LABELS: Record<string, string> = {
  front: 'Front Cover',
  cover_front: 'Front Cover',
  back: 'Back Cover',
  cover_back: 'Back Cover',
  disc: 'Disc Art',
  artist: 'Artist',
  icon: 'Icon',
};

function guessMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

function getParentDir(path: string | undefined): string {
  if (!path) return '';
  const cleaned = path.replace(/^file:\/\/+/i, '');
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  return idx > 0 ? cleaned.slice(0, idx) : '';
}

function cleanFileLabel(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

const MAX_FOLDER_IMAGE_CACHE = 12;
const folderObjectUrlCache = new Map<string, string>();

function base64ToBlobUrl(b64: string, mime: string): string {
  const bin = window.atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

function storeFolderObjectUrl(path: string, url: string): void {
  if (folderObjectUrlCache.has(path)) {
    const old = folderObjectUrlCache.get(path);
    if (old && old !== url) URL.revokeObjectURL(old);
    folderObjectUrlCache.delete(path);
  } else if (folderObjectUrlCache.size >= MAX_FOLDER_IMAGE_CACHE) {
    const oldestKey = folderObjectUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldestUrl = folderObjectUrlCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      folderObjectUrlCache.delete(oldestKey);
    }
  }
  folderObjectUrlCache.set(path, url);
}

export const ArtworkLightbox: React.FC<ArtworkLightboxProps> = React.memo(
  ({ isOpen, trackPath, absolutePath, initialCoverUrl, albumTitle, artistName, onClose }) => {
    const [items, setItems] = useState<GalleryItem[]>([]);
    const [activeIdx, setActiveIdx] = useState(0);
    const [loadingActive, setLoadingActive] = useState(false);

    // Discover embedded artwork types + folder/booklet images ONLY when opened
    useEffect(() => {
      if (!isOpen || !trackPath) {
        setItems([]);
        setActiveIdx(0);
        return;
      }

      let active = true;
      const baseList: GalleryItem[] = initialCoverUrl
        ? [{ id: 'embedded-front', label: 'Front Cover', url: initialCoverUrl }]
        : [];
      setItems(baseList);
      setActiveIdx(0);

      if (!fb.isAvailable()) return;

      void (async () => {
        const collected: GalleryItem[] = [];
        const seenIds = new Set<string>();

        // 1) High-res front cover (up to 1600px)
        try {
          const frontRes = await fb.artwork.getFb2kUrlByPath(trackPath, 'front', { maxSize: 1600 });
          if (frontRes.success && frontRes.available && frontRes.dataUrl) {
            collected.push({ id: 'embedded-front', label: 'Front Cover', url: frontRes.dataUrl });
            seenIds.add('front');
          } else if (initialCoverUrl) {
            collected.push({ id: 'embedded-front', label: 'Front Cover', url: initialCoverUrl });
            seenIds.add('front');
          }
        } catch {
          if (initialCoverUrl) {
            collected.push({ id: 'embedded-front', label: 'Front Cover', url: initialCoverUrl });
            seenIds.add('front');
          }
        }

        // 2) Probe other embedded types (back, disc, artist, etc.)
        try {
          const avail = await fb.artwork.getAvailableArtwork(trackPath);
          if (active && avail.success && Array.isArray(avail.artworks)) {
            for (const entry of avail.artworks) {
              const t = entry.type.toLowerCase();
              if (t === 'front' || t === 'cover_front' || seenIds.has(t)) continue;
              const urlRes = await fb.artwork.getFb2kUrlByPath(
                trackPath,
                entry.type as 'back' | 'disc' | 'artist' | 'icon',
                { maxSize: 1600 },
              );
              if (!active) return;
              if (urlRes.success && urlRes.available && urlRes.dataUrl) {
                seenIds.add(t);
                collected.push({
                  id: `embedded-${t}`,
                  label: TYPE_LABELS[t] || entry.type,
                  url: urlRes.dataUrl,
                });
              }
            }
          }
        } catch {
          // Non-fatal
        }

        // 3) Discover folder scans / booklet / back / disc images next to the album files
        const dir = getParentDir(absolutePath || trackPath);
        if (dir) {
          try {
            const folderRes = await fb.artwork.getFolderImages(dir);
            if (active && folderRes.success && Array.isArray(folderRes.images)) {
              for (const img of folderRes.images) {
                // Skip huge >12MB raw BMPs and skip duplicating the primary cover.jpg if it's the only image
                if (img.size > 12_000_000) continue;
                const lowerName = img.name.toLowerCase();
                const isDefaultCoverName = /^(?:cover|folder|front)\.(?:jpe?g|png|webp)$/i.test(lowerName);
                if (isDefaultCoverName && collected.length > 0) continue;

                collected.push({
                  id: `folder-${img.path.toLowerCase()}`,
                  label: cleanFileLabel(img.name) || img.name,
                  url: folderObjectUrlCache.get(img.path) ?? null,
                  folderFilePath: img.path,
                  mimeType: guessMime(img.name),
                });
              }
            }
          } catch {
            // Non-fatal
          }
        }

        if (active && collected.length > 0) {
          setItems(collected);
        }
      })();

      return () => {
        active = false;
      };
    }, [isOpen, trackPath, absolutePath, initialCoverUrl]);

    // Lazy-load folder image binary data ONLY when selected
    const currentItem = items[activeIdx];
    useEffect(() => {
      if (!isOpen || !currentItem || currentItem.url || !currentItem.folderFilePath || !fb.isAvailable()) {
        setLoadingActive(false);
        return;
      }

      let active = true;
      const targetPath = currentItem.folderFilePath;
      const mime = currentItem.mimeType || 'image/jpeg';
      setLoadingActive(true);

      void fb.file
        .read(targetPath, { encoding: 'binary' })
        .then((res) => {
          if (!active) return;
          if (res.success && res.content) {
            const blobUrl = base64ToBlobUrl(res.content, mime);
            storeFolderObjectUrl(targetPath, blobUrl);
            setItems((prev) =>
              prev.map((it) => (it.id === currentItem.id ? { ...it, url: blobUrl } : it)),
            );
          }
        })
        .finally(() => {
          if (active) setLoadingActive(false);
        });

      return () => {
        active = false;
      };
    }, [isOpen, currentItem]);

    const goPrev = useCallback(() => {
      setActiveIdx((i) => (items.length > 1 ? (i - 1 + items.length) % items.length : 0));
    }, [items.length]);

    const goNext = useCallback(() => {
      setActiveIdx((i) => (items.length > 1 ? (i + 1) % items.length : 0));
    }, [items.length]);

    // Capture Escape & Arrow keys BEFORE App's global Escape listener closes the Album Page
    useEffect(() => {
      if (!isOpen) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          onClose();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goPrev();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          goNext();
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [isOpen, onClose, goPrev, goNext]);

    const backdropHandlers = useDragSafeBackdrop(onClose);
    if (!isOpen) return null;

    const portalTarget = getModalPortalTarget();
    if (!portalTarget) return null;

    return createPortal(
      <div
        className="lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={`Artwork viewer: ${albumTitle}`}
        {...backdropHandlers}
      >
        <div className="lightbox-stage" onClick={(e) => e.stopPropagation()}>
          <div className="lightbox-topbar">
            <div className="lightbox-titles">
              <span className="lightbox-album">{albumTitle}</span>
              <span className="lightbox-meta">
                {artistName ? `${artistName} · ` : ''}
                {currentItem?.label || 'Cover'}
                {items.length > 1 ? ` (${activeIdx + 1} / ${items.length})` : ''}
              </span>
            </div>
            <button
              type="button"
              className="liquid-circle-btn sm"
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close artwork viewer"
            >
              <X size={16} />
            </button>
          </div>

          <div className="lightbox-canvas">
            {items.length > 1 && (
              <button
                type="button"
                className="lightbox-nav prev"
                onClick={goPrev}
                title="Previous image (←)"
                aria-label="Previous image"
              >
                <ChevronLeft size={22} />
              </button>
            )}

            <div className="lightbox-img-frame">
              {currentItem?.url ? (
                <img
                  src={currentItem.url}
                  alt={`${albumTitle} — ${currentItem.label}`}
                  className="lightbox-img"
                  crossOrigin="anonymous"
                  draggable={false}
                />
              ) : (
                <div className="lightbox-loading">
                  {loadingActive ? 'Loading artwork…' : 'No artwork available'}
                </div>
              )}
            </div>

            {items.length > 1 && (
              <button
                type="button"
                className="lightbox-nav next"
                onClick={goNext}
                title="Next image (→)"
                aria-label="Next image"
              >
                <ChevronRight size={22} />
              </button>
            )}
          </div>

          {items.length > 1 && (
            <div className="lightbox-pills" role="tablist" aria-label="Album artwork pages">
              {items.map((it, idx) => (
                <button
                  key={it.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === activeIdx}
                  className={`lightbox-pill ${idx === activeIdx ? 'is-active' : ''}`}
                  onClick={() => setActiveIdx(idx)}
                >
                  {it.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>,
      portalTarget,
    );
  },
);

ArtworkLightbox.displayName = 'ArtworkLightbox';
