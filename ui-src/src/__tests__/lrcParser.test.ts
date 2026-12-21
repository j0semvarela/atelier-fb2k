import { describe, expect, it } from 'vitest';
import { findActiveLyricIndex, findActiveWordIndex, parseLyricsText } from '@/utils/lrcParser';

describe('parseLyricsText', () => {
  it('[EM-035/TM-025] parses standard synced LRC with LRC-standard negative-subtract offset and multi-timestamp chorus lines', () => {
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
    expect(parsed.lines[0]).toMatchObject({ time: 9.5, text: 'Chorus line' });
    expect(parsed.lines[1]).toMatchObject({ time: 19.5, text: 'Second verse' });
    expect(parsed.lines[2]).toMatchObject({ time: 29.5, text: 'Chorus line' });
    expect(findActiveLyricIndex(parsed.lines, 20.0)).toBe(1);
  });

  it('[EM-035/TM-025] applies [offset] globally even when declared after timed lines', () => {
    const raw = ['[00:10.00]First line', '[00:20.00]Second line', '[offset:+500]'].join('\n');

    const parsed = parseLyricsText(raw);
    expect(parsed.synced).toBe(true);
    expect(parsed.lines[0]).toMatchObject({ time: 9.5, text: 'First line' });
    expect(parsed.lines[1]).toMatchObject({ time: 19.5, text: 'Second line' });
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

  it('[EM-036] parses [hh:mm:ss.xx] and <hh:mm:ss.xx> timestamps for mixes/concerts over 1 hour', () => {
    const raw = [
      '[01:02:03.45]Hour mark',
      '[01:05:10.50]<01:05:10.50>Long <01:05:11.00>jam',
    ].join('\n');

    const parsed = parseLyricsText(raw);
    expect(parsed.synced).toBe(true);
    expect(parsed.enhanced).toBe(true);
    expect(parsed.lines[0]).toMatchObject({ time: 3723.45, text: 'Hour mark' });
    expect(parsed.lines[1]?.time).toBe(3910.5);
    expect(parsed.lines[1]?.words?.[0]).toMatchObject({ time: 3910.5, text: 'Long ' });
    expect(parsed.lines[1]?.words?.[1]).toMatchObject({ time: 3911, text: 'jam' });
  });

  it('[EM-089] normalizes variable fractional digits, preserves multi-timestamp enhanced words, and rejects seconds >= 60', () => {
    const fracParsed = parseLyricsText(
      [
        '[00:10.5]Half second',
        '[00:10.05]Fifty ms',
        '[00:10.1234]Four digits',
      ].join('\n'),
    );
    expect(fracParsed.synced).toBe(true);
    expect(fracParsed.lines).toEqual([
      { time: 10.05, text: 'Fifty ms', words: undefined },
      { time: 10.123, text: 'Four digits', words: undefined },
      { time: 10.5, text: 'Half second', words: undefined },
    ]);

    const multiEnh = parseLyricsText('[00:10.00][01:20.00]<00:10.00>Hello <00:10.50>world');
    expect(multiEnh.synced).toBe(true);
    expect(multiEnh.enhanced).toBe(true);
    expect(multiEnh.lines).toHaveLength(2);
    expect(multiEnh.lines[0].words).toEqual([
      { time: 10, text: 'Hello ' },
      { time: 10.5, text: 'world' },
    ]);
    expect(multiEnh.lines[1].words).toEqual([
      { time: 80, text: 'Hello ' },
      { time: 80.5, text: 'world' },
    ]);

    const invalidSec = parseLyricsText('[00:65.00]Invalid seconds');
    expect(invalidSec.synced).toBe(false);
    expect(invalidSec.lines).toEqual([]);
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

  it('[EM-035/TM-025] handles empty inputs, 3-digit ms timestamps, negative offset subtraction, and boundary lookups', () => {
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
    expect(parsed.lines[0]?.time).toBeCloseTo(7.125, 3);
    expect(parsed.lines[0]?.words?.[0]?.time).toBeCloseTo(7.125, 3);
    expect(parsed.lines[0]?.words?.[1]?.time).toBeCloseTo(7.5, 3);
    expect(parsed.lines[1]?.time).toBeCloseTo(15.5, 3);
    expect(findActiveLyricIndex(parsed.lines, -1)).toBe(-1);
    expect(findActiveLyricIndex(parsed.lines, 7.125)).toBe(0);
    expect(findActiveLyricIndex(parsed.lines, 100)).toBe(1);
    expect(findActiveWordIndex(parsed.lines[0]!.words!, 0)).toBe(-1);

    const clamped = parseLyricsText('[offset:+5000]\n[00:02.00]<00:02.00>Clamped');
    expect(clamped.lines[0]?.time).toBe(0);
    expect(clamped.lines[0]?.words?.[0]?.time).toBe(0);
  });
});
