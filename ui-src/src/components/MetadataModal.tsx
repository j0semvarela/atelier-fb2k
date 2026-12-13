import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, FolderOpen, RefreshCw, RotateCcw, Save, Tag } from 'lucide-react';
import type { Track } from '@/types/models';
import {
  formatBitrate,
  formatChannels,
  formatDuration,
  formatSampleRate,
  trackKey,
} from '@/utils/format';
import {
  isHostAvailable,
  readTrackMetadata,
  showFileInExplorer,
  writeTrackMetadata,
} from '@/services/fbActions';
import { CoverArt } from '@/components/CoverArt';
import { ModalShell } from '@/components/ModalShell';

interface MetadataModalProps {
  isOpen: boolean;
  track: Track | null;
  coverUrl?: string | null;
  cacheVersion?: number;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

const EDITABLE_FIELDS: Array<{ key: string; label: string; placeholder?: string }> = [
  { key: 'TITLE', label: 'Title' },
  { key: 'ARTIST', label: 'Artist' },
  { key: 'ALBUM', label: 'Album' },
  { key: 'ALBUM ARTIST', label: 'Album Artist' },
  { key: 'DATE', label: 'Date / Year', placeholder: 'e.g. 2024 or 2024-05-10' },
  { key: 'GENRE', label: 'Genre' },
  { key: 'TRACKNUMBER', label: 'Track #' },
  { key: 'DISCNUMBER', label: 'Disc #' },
  { key: 'COMPOSER', label: 'Composer' },
  { key: 'COMMENT', label: 'Comment' },
];

function extractTagString(tags: Record<string, unknown>, targetKey: string): string {
  const lower = targetKey.toLowerCase();
  for (const [k, v] of Object.entries(tags)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v.map(String).join('; ');
      return v == null ? '' : String(v);
    }
  }
  return '';
}

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`;
}

export const MetadataModal: React.FC<MetadataModalProps> = React.memo(
  ({ isOpen, track, coverUrl, cacheVersion = 0, onClose, onToast }) => {
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [copiedPath, setCopiedPath] = useState(false);
    const [initialValues, setInitialValues] = useState<Record<string, string>>({});
    const [values, setValues] = useState<Record<string, string>>({});
    const [techLine, setTechLine] = useState<string>('');
    const trackRef = useRef(track);
    trackRef.current = track;
    const mountedRef = useRef(true);
    const copyTimerRef = useRef<number | null>(null);

    const currentTrackKey = track?.path ? trackKey(track) : '';
    const activeKeyRef = useRef<string>(isOpen ? currentTrackKey : '');
    activeKeyRef.current = isOpen ? currentTrackKey : '';

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
          copyTimerRef.current = null;
        }
      };
    }, []);

    useEffect(() => {
      const tr = trackRef.current;
      setInitialValues({});
      setValues({});
      setTechLine('');
      setSaving(false);
      setCopiedPath(false);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }

      if (!isOpen || !tr?.path) {
        setLoading(false);
        return;
      }
      let active = true;
      setLoading(true);

      const fallback: Record<string, string> = {
        TITLE: tr.title || '',
        ARTIST: tr.artist || '',
        ALBUM: tr.album || '',
        'ALBUM ARTIST': tr.albumArtist || '',
        DATE: tr.date || '',
        GENRE: tr.genre || '',
        TRACKNUMBER: tr.trackNumber ? String(tr.trackNumber) : '',
        DISCNUMBER: tr.discNumber ? String(tr.discNumber) : '',
        COMPOSER: '',
        COMMENT: '',
      };

      const fallbackTech = [
        (tr.codec || '').toUpperCase(),
        formatSampleRate(tr.sampleRate),
        formatBitrate(tr.bitrate),
        formatChannels(tr.channels),
        formatDuration(tr.duration),
        formatBytes(tr.fileSize),
      ]
        .filter(Boolean)
        .join(' · ');

      if (!isHostAvailable()) {
        setInitialValues(fallback);
        setValues(fallback);
        setTechLine(fallbackTech);
        setLoading(false);
        return;
      }

      void readTrackMetadata(currentTrackKey)
        .then((res) => {
          if (!active) return;
          if (res.success && res.tags) {
            const next: Record<string, string> = {};
            for (const f of EDITABLE_FIELDS) {
              next[f.key] = extractTagString(res.tags, f.key) || fallback[f.key] || '';
            }
            setInitialValues(next);
            setValues(next);
            const info = res.info;
            const parts = [
              (info?.codec || tr.codec || '').toUpperCase(),
              info?.sampleRate
                ? formatSampleRate(info.sampleRate)
                : formatSampleRate(tr.sampleRate),
              info?.bitrate ? formatBitrate(info.bitrate) : formatBitrate(tr.bitrate),
              info?.channels ? formatChannels(info.channels) : formatChannels(tr.channels),
              formatDuration(info?.duration || tr.duration),
              formatBytes(tr.fileSize),
            ].filter(Boolean);
            setTechLine(parts.join(' · '));
          } else {
            setInitialValues(fallback);
            setValues(fallback);
            setTechLine(fallbackTech);
          }
        })
        .catch(() => {
          if (active) {
            setInitialValues(fallback);
            setValues(fallback);
            setTechLine(fallbackTech);
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });

      return () => {
        active = false;
        setLoading(false);
      };
    }, [isOpen, currentTrackKey]);

    if (!isOpen || !track) return null;

    const dirtyEntries: Record<string, string> = {};
    if (!loading) {
      for (const f of EDITABLE_FIELDS) {
        if ((values[f.key] ?? '') !== (initialValues[f.key] ?? '')) {
          dirtyEntries[f.key] = values[f.key] ?? '';
        }
      }
    }
    const dirtyCount = Object.keys(dirtyEntries).length;
    const filePath = track.absolutePath || track.path;

    const handleCopyPath = () => {
      if (!filePath || !navigator.clipboard?.writeText) return;
      void navigator.clipboard
        .writeText(filePath)
        .then(() => {
          if (!mountedRef.current) return;
          setCopiedPath(true);
          onToast?.('File path copied to clipboard');
          if (copyTimerRef.current !== null) {
            window.clearTimeout(copyTimerRef.current);
          }
          copyTimerRef.current = window.setTimeout(() => {
            copyTimerRef.current = null;
            if (mountedRef.current) setCopiedPath(false);
          }, 1800);
        })
        .catch(() => {
          // Ignore clipboard denial
        });
    };

    const handleRevert = () => {
      if (loading || saving) return;
      setValues({ ...initialValues });
    };

    const handleSave = async (e: React.FormEvent) => {
      e.preventDefault();
      if (loading || dirtyCount === 0 || saving || !isHostAvailable()) return;
      const saveKey = currentTrackKey;
      const saveValues = { ...values };
      const saveDirtyCount = dirtyCount;
      const savePath = track.path;
      const saveSubsong = track.subsong;
      setSaving(true);
      try {
        const res = await writeTrackMetadata(savePath, dirtyEntries, saveSubsong);
        if (!mountedRef.current || activeKeyRef.current !== saveKey) return;
        if (res.success) {
          setInitialValues(saveValues);
          onToast?.(`Updated ${saveDirtyCount} metadata tag${saveDirtyCount > 1 ? 's' : ''}`);
          onClose();
        } else {
          onToast?.(`Tag write failed: ${res.error || 'Unknown error'}`);
        }
      } catch {
        if (mountedRef.current && activeKeyRef.current === saveKey) {
          onToast?.('Tag write failed');
        }
      } finally {
        if (mountedRef.current && activeKeyRef.current === saveKey) {
          setSaving(false);
        }
      }
    };

    return (
      <ModalShell
        isOpen={isOpen}
        onClose={onClose}
        ariaLabel="Track Metadata Inspector"
        cardClassName="metadata-modal-card"
        kickerIcon={<Tag size={12} />}
        kickerText="Track Tag Editor"
        title={track.title || track.path}
        subtitle={techLine || undefined}
        closeAriaLabel="Close Metadata Inspector"
        headerLeading={
          <CoverArt
            src={coverUrl}
            path={track.path}
            cacheVersion={cacheVersion}
            alt={track.album || track.title}
            className="metadata-cover"
            iconSize={18}
          />
        }
        headerRight={
          <button
            type="button"
            className="engine-mini-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void showFileInExplorer(filePath)}
            title="Show file in Windows Explorer"
          >
            <FolderOpen size={12} />
            <span>Explorer</span>
          </button>
        }
      >
        <form className="metadata-form" onSubmit={(e) => void handleSave(e)}>
          {loading ? (
            <div className="output-empty">
              <RefreshCw size={15} className="spin-icon" /> Reading file tags…
            </div>
          ) : (
            <div className="metadata-grid">
              {EDITABLE_FIELDS.map((f) => {
                const isDirty = (values[f.key] ?? '') !== (initialValues[f.key] ?? '');
                return (
                  <label
                    key={f.key}
                    className={`metadata-field ${f.key === 'COMMENT' ? 'is-full' : ''}`}
                  >
                    <span className={`metadata-label ${isDirty ? 'is-dirty' : ''}`}>{f.label}</span>
                    <input
                      type="text"
                      className={`metadata-input ${isDirty ? 'is-dirty' : ''}`}
                      value={values[f.key] ?? ''}
                      placeholder={f.placeholder}
                      onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    />
                  </label>
                );
              })}
            </div>
          )}

          <div className="metadata-path-wrap">
            <span className="metadata-path-bar" title={filePath}>
              {filePath}
            </span>
            <button
              type="button"
              className="metadata-copy-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleCopyPath}
              title="Copy file path"
              aria-label="Copy file path"
            >
              {copiedPath ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </div>

          <footer className="metadata-footer">
            <span className={`metadata-dirty-note ${dirtyCount > 0 ? 'is-dirty' : ''}`}>
              {dirtyCount > 0
                ? `${dirtyCount} unsaved change${dirtyCount > 1 ? 's' : ''}`
                : 'No unsaved changes'}
            </span>
            <div className="metadata-footer-btns">
              {dirtyCount > 0 && (
                <button
                  type="button"
                  className="btn-ghost-sm"
                  disabled={loading || saving}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleRevert}
                  title="Discard unsaved edits"
                >
                  <RotateCcw size={12} />
                  <span>Revert</span>
                </button>
              )}
              <button
                type="button"
                className="btn-secondary-sm"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary-sm"
                disabled={loading || dirtyCount === 0 || saving}
              >
                <Save size={12} />
                <span>{saving ? 'Writing…' : 'Write Tags'}</span>
              </button>
            </div>
          </footer>
        </form>
      </ModalShell>
    );
  },
);

MetadataModal.displayName = 'MetadataModal';
