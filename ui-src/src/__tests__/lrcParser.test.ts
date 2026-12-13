import { describe, expect, it } from 'vitest';
import { findActiveLyricIndex, findActiveWordIndex, parseLyricsText } from '@/utils/lrcParser';

describe('parseLyricsText', () => {
  it('parses standard synced LRC with offset and multi-timestamp chorus lines', () => {
    const raw = [
      '[ar:Test Artist]',
      '[offset:+500]',
      '[00:10.00][00:30.00]Chorus line',
      '[00:20.00]Second verse',
    ].join('\n');

    const parsed = parseLyricsText(raw);
    expect(parsed.synced).toBe(true);
    expect(parsed.enhanced).toBe(false);
    expect(parsed.lines).toHaveLength(3);
    expect(parsed.lines[0]).toMatchObject({ time: 10.5, text: 'Chorus line' });
    expect(parsed.lines[1]).toMatchObject({ time: 20.5, text: 'Second verse' });
    expect(parsed.lines[2]).toMatchObject({ time: 30.5, text: 'Chorus line' });
    expect(findActiveLyricIndex(parsed.lines, 21.0)).toBe(1);
  });

  it('preserves Enhanced LRC word-by-word timestamps', () => {
    const raw = [
      '[00:05.00]<00:05.00>Hello <00:05.40>audiophile <00:06.10>world',
      '[00:08.00]<00:08.00>Second <00:08.50>line',
    ].join('\n');

    const parsed = parseLyricsText(raw);
    expect(parsed.synced).toBe(true);
    expect(parsed.enhanced).toBe(true);
    expect(parsed.lines[0].text).toBe('Hello audiophile world');
    expect(parsed.lines[0].words).toHaveLength(3);
    expect(parsed.lines[0].words?.[1]).toMatchObject({ time: 5.4, text: 'audiophile ' });
    expect(findActiveWordIndex(parsed.lines[0].words!, 5.5)).toBe(1);
    expect(findActiveWordIndex(parsed.lines[0].words!, 6.2)).toBe(2);
  });

  it('treats single-timestamped LRC lines as synced instead of dumping raw tags', () => {
    const parsed = parseLyricsText('[ar:Artist]\n[00:12.00]Single timed line');
    expect(parsed.synced).toBe(true);
    expect(parsed.lines).toEqual([{ time: 12, text: 'Single timed line', words: undefined }]);
  });

  it('falls back cleanly to plain paragraphs for unsynced lyrics', () => {
    const parsed = parseLyricsText('Line one\n\nLine two');
    expect(parsed.synced).toBe(false);
    expect(parsed.plainParagraphs).toEqual(['Line one', '', 'Line two']);
  });

  it('handles empty inputs, 3-digit ms timestamps, negative offset clamping, and boundary lookups', () => {
    expect(parseLyricsText('   ')).toEqual({
      synced: false,
      enhanced: false,
      lines: [],
      plainParagraphs: [],
    });
    expect(findActiveLyricIndex([], 10)).toBe(-1);
    expect(findActiveWordIndex([], 10)).toBe(-1);

    const parsed = parseLyricsText(
      ['[offset:-5000]', '[00:02.125]<00:02.125>First <00:02.500>word', '[00:10.50]Later'].join(
        '\n',
      ),
    );
    expect(parsed.synced).toBe(true);
    expect(parsed.enhanced).toBe(true);
    expect(parsed.lines[0]?.time).toBe(0);
    expect(findActiveLyricIndex(parsed.lines, -1)).toBe(-1);
    expect(findActiveLyricIndex(parsed.lines, 0)).toBe(0);
    expect(findActiveLyricIndex(parsed.lines, 100)).toBe(1);
    expect(findActiveWordIndex(parsed.lines[0]!.words!, -1)).toBe(-1);
  });
});
