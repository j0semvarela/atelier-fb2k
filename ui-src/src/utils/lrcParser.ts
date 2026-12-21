export interface LrcWord {
  time: number; // seconds
  text: string;
}

export interface LrcLine {
  time: number; // seconds
  text: string;
  /** Present when Enhanced LRC (`<mm:ss.xx>`) word/syllable timing tags exist */
  words?: LrcWord[];
}

export interface ParsedLyrics {
  synced: boolean;
  enhanced: boolean;
  lines: LrcLine[];
  plainParagraphs: string[];
}

const TIME_TAG_RE = /\[(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:[.:](\d+))?\]/g;
const WORD_TAG_RE = /<(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:[.:](\d+))?>/g;
const OFFSET_TAG_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const META_TAG_RE = /^\[(ar|ti|al|au|by|length|re|ve|tool|id|#):.*\]$/i;

function parseTimestampParts(
  hoursStr: string | undefined,
  minStr: string,
  secStr: string,
  fracStr: string | undefined,
): number | null {
  const hours = hoursStr ? parseInt(hoursStr, 10) : 0;
  const min = parseInt(minStr, 10);
  const sec = parseInt(secStr, 10);
  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(min) ||
    !Number.isFinite(sec) ||
    sec < 0 ||
    sec >= 60 ||
    (hoursStr !== undefined && min >= 60)
  ) {
    return null;
  }
  const f = fracStr || '';
  const frac = f ? parseInt(f.padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
  return hours * 3600 + min * 60 + sec + frac;
}

interface RawLrcWord {
  rawTime: number;
  text: string;
}

function parseRawEnhancedWords(body: string, baseRawTime: number): RawLrcWord[] | undefined {
  WORD_TAG_RE.lastIndex = 0;
  const matches: Array<{ index: number; endIndex: number; rawTime: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = WORD_TAG_RE.exec(body)) !== null) {
    const rawTime = parseTimestampParts(m[1], m[2], m[3], m[4]);
    if (rawTime === null) continue;
    matches.push({
      index: m.index,
      endIndex: m.index + m[0].length,
      rawTime,
    });
  }
  if (matches.length === 0) return undefined;

  const words: RawLrcWord[] = [];
  const leading = body.slice(0, matches[0].index);
  if (leading.trim()) {
    words.push({ rawTime: baseRawTime, text: leading });
  }
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].endIndex;
    const end = i + 1 < matches.length ? matches[i + 1].index : body.length;
    const chunk = body.slice(start, end);
    if (chunk.length > 0) {
      words.push({ rawTime: matches[i].rawTime, text: chunk });
    }
  }
  return words.length > 0 ? words : undefined;
}

export function parseLyricsText(raw: string): ParsedLyrics {
  if (!raw || !raw.trim()) {
    return { synced: false, enhanced: false, lines: [], plainParagraphs: [] };
  }

  const rawLines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let offsetSec = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const offsetMatch = line.match(OFFSET_TAG_RE);
    if (offsetMatch) {
      const ms = parseInt(offsetMatch[1], 10);
      if (Number.isFinite(ms)) offsetSec = ms / 1000;
    }
  }

  const timed: LrcLine[] = [];
  let hasEnhanced = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    if (OFFSET_TAG_RE.test(line)) continue;
    if (META_TAG_RE.test(line)) continue;

    TIME_TAG_RE.lastIndex = 0;
    const timestamps: Array<{ rawTime: number; time: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG_RE.exec(line)) !== null) {
      const rawTime = parseTimestampParts(match[1], match[2], match[3], match[4]);
      if (rawTime === null) continue;
      // Per LRC spec, positive [offset:+ms] shifts lyrics earlier (subtract offsetSec)
      timestamps.push({ rawTime, time: Math.max(0, rawTime - offsetSec) });
    }

    if (timestamps.length > 0) {
      const bodyRaw = line.replace(TIME_TAG_RE, '').trim();
      const cleanText = bodyRaw.replace(WORD_TAG_RE, '').replace(/\s+/g, ' ').trim();
      const baseRawTime = timestamps[0].rawTime;
      const baseWords = parseRawEnhancedWords(bodyRaw, baseRawTime);
      if (baseWords) hasEnhanced = true;

      for (let t = 0; t < timestamps.length; t++) {
        const shift = timestamps[t].rawTime - baseRawTime;
        const words = baseWords
          ? baseWords.map((w) => ({
              time: Math.max(0, w.rawTime + shift - offsetSec),
              text: w.text,
            }))
          : undefined;
        timed.push({ time: timestamps[t].time, text: cleanText, words });
      }
    }
  }

  if (timed.length >= 1) {
    timed.sort((a, b) => a.time - b.time);
    // Collapse consecutive empty lines cleanly while preserving meaningful instrumental breaks
    const deduped: LrcLine[] = [];
    for (let i = 0; i < timed.length; i++) {
      const item = timed[i];
      if (!item.text) {
        if (deduped.length > 0 && deduped[deduped.length - 1].text !== '') {
          deduped.push({ time: item.time, text: '' });
        }
      } else {
        deduped.push(item);
      }
    }
    return { synced: true, enhanced: hasEnhanced, lines: deduped, plainParagraphs: [] };
  }

  // Plain unsynced lyrics
  const plainParagraphs = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd());

  return { synced: false, enhanced: false, lines: [], plainParagraphs };
}

export function findActiveLyricIndex(lines: LrcLine[], positionSec: number): number {
  if (lines.length === 0) return -1;
  // Slight 0.12s look-ahead so lyric highlight feels locked to vocal attack
  const target = positionSec + 0.12;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function findActiveWordIndex(words: LrcWord[], positionSec: number): number {
  if (words.length === 0) return -1;
  const target = positionSec + 0.08;
  let lo = 0;
  let hi = words.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].time <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
