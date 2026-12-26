import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, FolderOpen, RefreshCw, RotateCcw, Tag } from 'lucide-react';
import type { Track } from '@/types/models';
import {
  formatBitrate,
  formatChannels,
  formatDuration,
  formatSampleRate,
  trackKey,
} from '@/utils/format';
import { logDiag } from '@/services/diagLog';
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

const REMOTE_STREAM_RE = /^https?:\/\//i;
const TRACK_OR_DISC_RE = /^\d+(?:\/\d+)?$/;
const DATE_RE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;

function extractTagEntry(
  tags: Record<string, unknown>,
  targetKey: string,
): { value: string; isArray: boolean } {
  const lower = targetKey.toLowerCase();
  for (const [k, v] of Object.entries(tags)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) {
        return { value: v.map(String).join('; '), isArray: true };
      }
      return { value: v == null ? '' : String(v), isArray: false };
    }
  }
  return { value: '', isArray: false };
}

const FULL_WIDTH_FIELDS = new Set(['COMPOSER', 'COMMENT']);

function fieldInputId(key: string): string {
  return `metadata-field-${key.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function getInvalidFieldKeys(values: Record<string, string>): Set<string> {
  const invalid = new Set<string>();
  const trackNum = (values.TRACKNUMBER ?? '').trim();
  if (trackNum && !TRACK_OR_DISC_RE.test(trackNum)) invalid.add('TRACKNUMBER');
  const discNum = (values.DISCNUMBER ?? '').trim();
  if (discNum && !TRACK_OR_DISC_RE.test(discNum)) invalid.add('DISCNUMBER');
  const dateVal = (values.DATE ?? '').trim();
  if (dateVal && !DATE_RE.test(dateVal)) invalid.add('DATE');
  return invalid;
}

function validateMetadataFields(values: Record<string, string>): string | null {
  const errors: string[] = [];
  const trackNum = (values.TRACKNUMBER ?? '').trim();
  if (trackNum && !TRACK_OR_DISC_RE.test(trackNum)) {
    errors.push('Track # must be a number (e.g. 1 or 1/12).');
  }
  const discNum = (values.DISCNUMBER ?? '').trim();
  if (discNum && !TRACK_OR_DISC_RE.test(discNum)) {
    errors.push('Disc # must be a number (e.g. 1 or 1/2).');
  }
  const dateVal = (values.DATE ?? '').trim();
  if (dateVal && !DATE_RE.test(dateVal)) {
    errors.push('Date / Year must match YYYY, YYYY-MM, or YYYY-MM-DD.');
  }
  return errors.length > 0 ? errors.join(' ') : null;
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
    const [initialIsArray, setInitialIsArray] = useState<Record<string, boolean>>({});
    const [values, setValues] = useState<Record<string, string>>({});
    const [readError, setReadError] = useState<string | null>(null);
    const [validationError, setValidationError] = useState<string | null>(null);
    const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
    const [techLine, setTechLine] = useState<string>('');
    const trackRef = useRef(track);
    trackRef.current = track;
    const mountedRef = useRef(true);
    const savingRef = useRef(false);
    const saveIdRef = useRef(0);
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
      setInitialIsArray({});
      setValues({});
      setReadError(null);
      setValidationError(null);
      setConfirmDiscardOpen(false);
      setTechLine('');
      setSaving(false);
      savingRef.current = false;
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

      if (!isHostAvailable() || REMOTE_STREAM_RE.test(tr.path.trim())) {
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
            const nextIsArray: Record<string, boolean> = {};
            for (const f of EDITABLE_FIELDS) {
              const entry = extractTagEntry(res.tags, f.key);
              next[f.key] = entry.value;
              nextIsArray[f.key] = entry.isArray;
            }
            setInitialValues(next);
            setInitialIsArray(nextIsArray);
            setValues(next);
            setReadError(null);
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
            const errMsg = res.error || 'Failed to read file metadata';
            logDiag('playback', 'MetadataModal readTrackMetadata failed', errMsg);
            setReadError(errMsg);
            setInitialValues(fallback);
            setValues(fallback);
            setTechLine(fallbackTech);
          }
        })
        .catch((err) => {
          if (active) {
            logDiag('playback', 'MetadataModal readTrackMetadata failed', err);
            setReadError(err instanceof Error ? err.message : 'Failed to read file metadata');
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

    const hostAvailable = isHostAvailable();
    const isRemoteStream = REMOTE_STREAM_RE.test(track.path.trim());
    const isReadOnly = !hostAvailable || isRemoteStream || Boolean(readError);

    const dirtyEntries: Record<string, string | string[]> = {};
    if (!loading && !isReadOnly) {
      for (const f of EDITABLE_FIELDS) {
        const nextVal = values[f.key] ?? '';
        const prevVal = initialValues[f.key] ?? '';
        if (nextVal !== prevVal) {
          if (initialIsArray[f.key]) {
            dirtyEntries[f.key] = nextVal
              .split(';')
              .map((part) => part.trim())
              .filter(Boolean);
          } else {
            dirtyEntries[f.key] = nextVal;
          }
        }
      }
    }
    const dirtyCount = Object.keys(dirtyEntries).length;
    const invalidFields = validationError ? getInvalidFieldKeys(values) : new Set<string>();
    const filePath = track.absolutePath || track.path;

    const handleCopyPath = () => {
      if (!filePath) return;
      if (!navigator.clipboard?.writeText) {
        logDiag('playback', 'MetadataModal clipboard API unavailable');
        onToast?.('Failed to copy file path: clipboard unavailable');
        return;
      }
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
        .catch((err) => {
          logDiag('playback', 'MetadataModal copy path failed', err);
          onToast?.('Failed to copy file path to clipboard');
        });
    };

    const handleOpenExplorer = async () => {
      if (!hostAvailable || isRemoteStream || !filePath) return;
      const ok = await showFileInExplorer(filePath);
      if (!ok) {
        onToast?.('Failed to reveal file in Explorer');
      }
    };

    const handleRevert = () => {
      if (loading || saving || isReadOnly) return;
      setValues({ ...initialValues });
      setValidationError(null);
      setConfirmDiscardOpen(false);
    };

    const handleRequestClose = () => {
      if (savingRef.current || saving) return;
      if (dirtyCount > 0) {
        setConfirmDiscardOpen(true);
        return;
      }
      onClose();
    };

    const handleSave = async (e: React.FormEvent) => {
      e.preventDefault();
      if (loading || dirtyCount === 0 || savingRef.current || saving || isReadOnly) return;
      const errMsg = validateMetadataFields(values);
      if (errMsg) {
        setValidationError(errMsg);
        return;
      }
      setValidationError(null);
      setConfirmDiscardOpen(false);

      const saveId = ++saveIdRef.current;
      const saveKey = currentTrackKey;
      const saveValues = { ...values };
      const saveDirtyCount = dirtyCount;
      const savePath = track.path;
      const saveSubsong = track.subsong;
      const payload = { ...dirtyEntries };

      savingRef.current = true;
      setSaving(true);
      try {
        const res = await writeTrackMetadata(savePath, payload, saveSubsong);
        const stillSameActive = mountedRef.current && activeKeyRef.current === saveKey;
        if (res.success) {
          onToast?.(`Updated ${saveDirtyCount} metadata tag${saveDirtyCount > 1 ? 's' : ''}`);
          if (stillSameActive) {
            setInitialValues(saveValues);
            onClose();
          }
        } else {
          logDiag(
            'playback',
            'MetadataModal writeTrackMetadata failed',
            res.error || 'Unknown error',
          );
          onToast?.(`Tag write failed: ${res.error || 'Unknown error'}`);
        }
      } catch (err) {
        logDiag('playback', 'MetadataModal writeTrackMetadata failed', err);
        onToast?.('Tag write failed');
      } finally {
        if (saveIdRef.current === saveId) {
          savingRef.current = false;
        }
        if (
          mountedRef.current &&
          activeKeyRef.current === saveKey &&
          saveIdRef.current === saveId
        ) {
          setSaving(false);
        }
      }
    };

    return (
      <ModalShell
        isOpen={isOpen}
        onClose={handleRequestClose}
        ariaLabel="Track Metadata Inspector"
        cardClassName="metadata-modal-card"
        glassSurface
        kickerIcon={<Tag size={12} strokeWidth={1.8} aria-hidden="true" />}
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
            className="metadata-explorer-btn"
            disabled={!hostAvailable || isRemoteStream}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleOpenExplorer()}
            title={
              isRemoteStream
                ? 'Unavailable for remote streams'
                : !hostAvailable
                  ? 'Host unavailable'
                  : 'Show file in Windows Explorer'
            }
          >
            <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>Explorer</span>
          </button>
        }
      >
        <form className="metadata-form" onSubmit={(e) => void handleSave(e)}>
          {readError && (
            <div className="library-error-banner" role="alert">
              <AlertTriangle size={14} className="library-error-banner-icon" aria-hidden="true" />
              <span className="library-error-banner-text">
                Unable to read file tags (read-only) — {readError}
              </span>
            </div>
          )}

          {!readError && isRemoteStream && (
            <div className="library-error-banner" role="status">
              <AlertTriangle size={14} className="library-error-banner-icon" aria-hidden="true" />
              <span className="library-error-banner-text">
                Remote stream metadata is read-only.
              </span>
            </div>
          )}

          {!readError && !isRemoteStream && !hostAvailable && (
            <div className="library-error-banner" role="status">
              <AlertTriangle size={14} className="library-error-banner-icon" aria-hidden="true" />
              <span className="library-error-banner-text">
                Host unavailable — tag editing and Explorer are disabled.
              </span>
            </div>
          )}

          {validationError && (
            <div className="library-error-banner" role="alert">
              <AlertTriangle size={14} className="library-error-banner-icon" aria-hidden="true" />
              <span className="library-error-banner-text">{validationError}</span>
            </div>
          )}

          {loading ? (
            <div className="output-empty">
              <RefreshCw size={14} strokeWidth={1.8} className="spin-icon" aria-hidden="true" />{' '}
              Reading file tags…
            </div>
          ) : (
            <div className="metadata-grid">
              {EDITABLE_FIELDS.map((f) => {
                const inputId = fieldInputId(f.key);
                const isDirty = (values[f.key] ?? '') !== (initialValues[f.key] ?? '');
                const isInvalid = invalidFields.has(f.key);
                return (
                  <label
                    key={f.key}
                    htmlFor={inputId}
                    className={`metadata-field ${FULL_WIDTH_FIELDS.has(f.key) ? 'is-full' : ''}`}
                  >
                    <span
                      className={`metadata-label ${isDirty ? 'is-dirty' : ''} ${isInvalid ? 'is-invalid' : ''}`}
                    >
                      {f.label}
                    </span>
                    <input
                      id={inputId}
                      type="text"
                      className={`metadata-input ${isDirty ? 'is-dirty' : ''} ${isInvalid ? 'is-invalid' : ''}`}
                      value={values[f.key] ?? ''}
                      disabled={saving || isReadOnly}
                      placeholder={f.placeholder}
                      aria-invalid={isInvalid || undefined}
                      onChange={(e) => {
                        setValues((prev) => ({ ...prev, [f.key]: e.target.value }));
                        if (validationError) setValidationError(null);
                      }}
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
              className={`metadata-copy-btn ${copiedPath ? 'is-copied' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleCopyPath}
              title="Copy file path"
              aria-label="Copy file path"
            >
              {copiedPath ? (
                <Check size={13} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
              )}
            </button>
          </div>

          <footer className="metadata-footer">
            {confirmDiscardOpen && !saving ? (
              <div
                className="metadata-confirm-inline"
                role="alertdialog"
                aria-label="Discard unsaved changes"
              >
                <span className="metadata-confirm-text">
                  Discard {dirtyCount} unsaved change{dirtyCount > 1 ? 's' : ''}?
                </span>
                <div className="metadata-footer-btns">
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setConfirmDiscardOpen(false)}
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    className="metadata-btn-danger"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setConfirmDiscardOpen(false);
                      onClose();
                    }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            ) : (
              <>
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
                      disabled={loading || saving || isReadOnly}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleRevert}
                      title="Discard unsaved edits"
                    >
                      <RotateCcw size={12} strokeWidth={1.8} aria-hidden="true" />
                      <span>Revert</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-secondary-sm"
                    disabled={saving}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleRequestClose}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-primary-sm"
                    disabled={loading || dirtyCount === 0 || saving || isReadOnly}
                  >
                    <Check size={13} strokeWidth={1.8} aria-hidden="true" />
                    <span>{saving ? 'Writing…' : 'Write Tags'}</span>
                  </button>
                </div>
              </>
            )}
          </footer>
        </form>
      </ModalShell>
    );
  },
);

MetadataModal.displayName = 'MetadataModal';
