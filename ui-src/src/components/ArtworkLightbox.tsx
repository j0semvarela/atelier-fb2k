import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AlbumArtType } from 'foo-webview-sdk';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  getModalPortalTarget,
  useDragSafeBackdrop,
  useModalFocusTrap,
} from '@/components/ModalShell';
import { logDiag } from '@/services/diagLog';
import {
  getAlbumFolderImages,
  getArtworkUrlByPath,
  getAvailableTrackArtwork,
  isHostAvailable,
  readBinaryFileBase64,
} from '@/services/fbActions';
import { getParentDir } from '@/utils/format';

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

function cleanFileLabel(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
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

function storeFolderObjectUrl(path: string, url: string): string | null {
  let evictedUrl: string | null = null;
  if (folderObjectUrlCache.has(path)) {
    const old = folderObjectUrlCache.get(path);
    if (old && old !== url) {
      evictedUrl = old;
      URL.revokeObjectURL(old);
    }
    folderObjectUrlCache.delete(path);
  } else if (folderObjectUrlCache.size >= MAX_FOLDER_IMAGE_CACHE) {
    const oldestKey = folderObjectUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldestUrl = folderObjectUrlCache.get(oldestKey);
      if (oldestUrl) {
        evictedUrl = oldestUrl;
        URL.revokeObjectURL(oldestUrl);
      }
      folderObjectUrlCache.delete(oldestKey);
    }
  }
  folderObjectUrlCache.set(path, url);
  return evictedUrl;
}

function getCachedFolderObjectUrl(path: string): string | null {
  const existing = folderObjectUrlCache.get(path);
  if (!existing) return null;
  folderObjectUrlCache.delete(path);
  folderObjectUrlCache.set(path, existing);
  return existing;
}

export const ArtworkLightbox: React.FC<ArtworkLightboxProps> = React.memo(
  ({ isOpen, trackPath, absolutePath, initialCoverUrl, albumTitle, artistName, onClose }) => {
    const [items, setItems] = useState<GalleryItem[]>([]);
    const [activeIdx, setActiveIdx] = useState(0);
    const [loadingActive, setLoadingActive] = useState(false);

    const stageRef = useRef<HTMLDivElement>(null);
    const initialCoverUrlRef = useRef(initialCoverUrl);
    initialCoverUrlRef.current = initialCoverUrl;
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useModalFocusTrap(isOpen, stageRef);

    // Discover embedded artwork types + folder/booklet images ONLY when opened
    useEffect(() => {
      if (!isOpen || !trackPath) {
        setItems([]);
        setActiveIdx(0);
        return;
      }

      let active = true;
      const seedCover = initialCoverUrlRef.current;
      const baseList: GalleryItem[] = seedCover
        ? [{ id: 'embedded-front', label: 'Front Cover', url: seedCover }]
        : [];
      setItems(baseList);
      setActiveIdx(0);

      if (!isHostAvailable()) return;

      void (async () => {
        const collected: GalleryItem[] = [];
        const seenIds = new Set<string>();

        // 1) Original uncompressed front cover (maxSize: 0 keeps original resolution)
        const frontUrl = await getArtworkUrlByPath(trackPath, 'front', 0);
        if (!active) return;
        const fallbackSeed = initialCoverUrlRef.current;
        if (frontUrl) {
          collected.push({ id: 'embedded-front', label: 'Front Cover', url: frontUrl });
          seenIds.add('front');
        } else if (fallbackSeed) {
          collected.push({ id: 'embedded-front', label: 'Front Cover', url: fallbackSeed });
          seenIds.add('front');
        }

        // 2) Probe other embedded types (back, disc, artist, etc.)
        const avail = await getAvailableTrackArtwork(trackPath);
        if (!active) return;
        for (const entry of avail) {
          const t = entry.type.toLowerCase();
          if (t === 'front' || t === 'cover_front' || seenIds.has(t)) continue;
          const url = await getArtworkUrlByPath(trackPath, entry.type as AlbumArtType, 0);
          if (!active) return;
          if (url) {
            seenIds.add(t);
            collected.push({
              id: `embedded-${t}`,
              label: TYPE_LABELS[t] || entry.type,
              url,
            });
          }
        }

        // 3) Discover folder scans / booklet / back / disc images next to the album files
        const dir = getParentDir(absolutePath || trackPath);
        if (dir) {
          const folderImgs = await getAlbumFolderImages(dir);
          if (!active) return;
          for (const img of folderImgs) {
            // Skip huge >12MB raw BMPs and skip duplicating the primary cover.jpg if it's the only image
            if (img.size > 12_000_000) continue;
            const lowerName = img.name.toLowerCase();
            const isDefaultCoverName = /^(?:cover|folder|front)\.(?:jpe?g|png|webp)$/i.test(
              lowerName,
            );
            if (isDefaultCoverName && collected.length > 0) continue;

            collected.push({
              id: `folder-${img.path.toLowerCase()}`,
              label: cleanFileLabel(img.name) || img.name,
              url: getCachedFolderObjectUrl(img.path),
              folderFilePath: img.path,
              mimeType: guessMime(img.name),
            });
          }
        }

        if (active && collected.length > 0) {
          setItems(collected);
        }
      })();

      return () => {
        active = false;
      };
    }, [isOpen, trackPath, absolutePath]);

    // Lazy-load folder image binary data ONLY when selected
    const currentItem = items[activeIdx];
    const currentItemId = currentItem?.id;
    const currentItemUrl = currentItem?.url ?? null;
    const currentItemFolderPath = currentItem?.folderFilePath;
    const currentItemMime = currentItem?.mimeType;

    useEffect(() => {
      if (
        !isOpen ||
        !currentItemId ||
        currentItemUrl ||
        !currentItemFolderPath ||
        !isHostAvailable()
      ) {
        setLoadingActive(false);
        return;
      }

      const cached = getCachedFolderObjectUrl(currentItemFolderPath);
      if (cached) {
        setItems((prev) =>
          prev.map((it) => (it.id === currentItemId ? { ...it, url: cached } : it)),
        );
        setLoadingActive(false);
        return;
      }

      let active = true;
      const targetPath = currentItemFolderPath;
      const mime = currentItemMime || 'image/jpeg';
      setLoadingActive(true);

      void (async () => {
        try {
          const res = await readBinaryFileBase64(targetPath);
          if (!active) return;
          if (res.success && res.content) {
            const blobUrl = base64ToBlobUrl(res.content, mime);
            const evictedUrl = storeFolderObjectUrl(targetPath, blobUrl);
            setItems((prev) =>
              prev.map((it) => {
                if (it.id === currentItemId) return { ...it, url: blobUrl };
                if (evictedUrl && it.url === evictedUrl) return { ...it, url: null };
                return it;
              }),
            );
          }
        } catch (err) {
          logDiag('artwork', `Failed to decode lightbox image: ${targetPath}`, err);
        } finally {
          if (active) setLoadingActive(false);
        }
      })();

      return () => {
        active = false;
      };
    }, [isOpen, currentItemId, currentItemUrl, currentItemFolderPath, currentItemMime]);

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
          onCloseRef.current();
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
    }, [isOpen, goPrev, goNext]);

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
        <div
          ref={stageRef}
          tabIndex={-1}
          className="lightbox-stage"
          onClick={(e) => e.stopPropagation()}
        >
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
