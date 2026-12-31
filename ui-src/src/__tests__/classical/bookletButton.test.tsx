// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDeferred } from '@/__tests__/helpers/asyncTestUtils';
import { mockFbSdk as fbMock, resetMockFbSdk } from '@/__tests__/helpers/mockFbSdk';

vi.mock('foo-webview-sdk', async () => {
  const { mockFbSdk } = await import('@/__tests__/helpers/mockFbSdk');
  return { default: mockFbSdk };
});

import { clearAlbumBookletsCache } from '@/classical';
import { BookletButton } from '@/components/classical/BookletButton';

describe('BookletButton & useAlbumBooklets', () => {
  beforeEach(() => {
    resetMockFbSdk(fbMock);
    fbMock.isAvailable.mockReturnValue(true);
    clearAlbumBookletsCache();
  });

  afterEach(() => {
    clearAlbumBookletsCache();
    vi.restoreAllMocks();
  });

  it('renders nothing when the album directory has 0 PDF files', async () => {
    fbMock.file.list.mockResolvedValueOnce({
      success: true,
      files: [],
      directories: [],
      items: [],
    });

    const { container } = render(<BookletButton albumDir={'D:\\Classical\\NoBooklet'} />);

    await waitFor(() => {
      expect(fbMock.file.list).toHaveBeenCalledWith('D:\\Classical\\NoBooklet', {
        pattern: '*.pdf',
      });
    });
    expect(container.firstChild).toBeNull();
  });

  it('opens the single PDF directly via openBookletPdf and shows a toast if opening fails', async () => {
    const onToast = vi.fn();
    fbMock.file.list.mockResolvedValueOnce({
      success: true,
      files: ['Digital Booklet.pdf', 'malware.exe'],
      directories: [],
      items: ['Digital Booklet.pdf', 'malware.exe'],
    });
    fbMock.shell.openWith.mockResolvedValueOnce({ success: true });

    render(<BookletButton albumDir={'D:\\Classical\\Beethoven9'} onToast={onToast} />);

    const btn = await screen.findByRole('button', { name: 'Booklet / Notas' });
    expect(btn).toHaveAttribute('title', 'Abrir Digital Booklet.pdf');

    fireEvent.click(btn);
    await waitFor(() => {
      expect(fbMock.shell.openWith).toHaveBeenCalledWith(
        'D:\\Classical\\Beethoven9\\Digital Booklet.pdf',
      );
    });
    expect(onToast).not.toHaveBeenCalled();

    // Failure triggers discreet toast
    fbMock.shell.openWith.mockResolvedValueOnce({ success: false, error: 'No PDF viewer' });
    fireEvent.click(btn);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('No se pudo abrir el libreto PDF');
    });
  });

  it('opens a smoked-glass selector popover for 2+ PDFs with clean filenames and dismisses on Esc and outside click', async () => {
    fbMock.file.list.mockResolvedValueOnce({
      success: true,
      files: ['01 Liner Notes.pdf', '02 Libretto.pdf'],
      directories: [],
      items: ['01 Liner Notes.pdf', '02 Libretto.pdf'],
    });
    fbMock.shell.openWith.mockResolvedValue({ success: true });

    render(
      <div>
        <button type="button" data-testid="outside-el">
          Outside
        </button>
        <BookletButton albumDir={'D:\\Classical\\DonGiovanni'} variant="compact" />
      </div>,
    );

    const trigger = await screen.findByRole('button', { name: 'Booklet / Notas' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // Open menu
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: 'Booklet / Notas' });
    expect(menu).toHaveClass('output-popover', 'booklet-popover', 'booklet-popover--compact');

    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('01 Liner Notes.pdf');
    expect(items[0].textContent).not.toContain('D:\\Classical');
    expect(items[1]).toHaveTextContent('02 Libretto.pdf');

    // Dismiss via Escape
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Booklet / Notas' })).not.toBeInTheDocument();

    // Reopen and dismiss via outside mousedown
    fireEvent.click(trigger);
    expect(screen.getByRole('menu', { name: 'Booklet / Notas' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId('outside-el'));
    expect(screen.queryByRole('menu', { name: 'Booklet / Notas' })).not.toBeInTheDocument();

    // Reopen and select second PDF
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: '02 Libretto.pdf' }));
    await waitFor(() => {
      expect(fbMock.shell.openWith).toHaveBeenCalledWith(
        'D:\\Classical\\DonGiovanni\\02 Libretto.pdf',
      );
    });
    expect(screen.queryByRole('menu', { name: 'Booklet / Notas' })).not.toBeInTheDocument();
  });

  it('guards against rapid albumDir switches and invalidates cache when cacheVersion changes', async () => {
    const slowA = createDeferred<{
      success: true;
      files: string[];
      directories: string[];
      items: string[];
    }>();
    const fastB = createDeferred<{
      success: true;
      files: string[];
      directories: string[];
      items: string[];
    }>();

    fbMock.file.list.mockImplementation((dir: string) => {
      if (dir === 'D:\\Classical\\AlbumA') return slowA.promise;
      if (dir === 'D:\\Classical\\AlbumB') return fastB.promise;
      return Promise.resolve({ success: true, files: [], directories: [], items: [] });
    });

    const { rerender } = render(
      <BookletButton albumDir={'D:\\Classical\\AlbumA'} cacheVersion={0} />,
    );
    rerender(<BookletButton albumDir={'D:\\Classical\\AlbumB'} cacheVersion={0} />);

    // Resolve B first, then stale A -> B's booklet must remain active
    fastB.resolve({
      success: true,
      files: ['AlbumB.pdf'],
      directories: [],
      items: ['AlbumB.pdf'],
    });
    expect(await screen.findByTitle('Abrir AlbumB.pdf')).toBeInTheDocument();

    slowA.resolve({
      success: true,
      files: ['AlbumA.pdf'],
      directories: [],
      items: ['AlbumA.pdf'],
    });
    await waitFor(() => {
      expect(screen.getByTitle('Abrir AlbumB.pdf')).toBeInTheDocument();
    });
    expect(screen.queryByTitle('Abrir AlbumA.pdf')).not.toBeInTheDocument();

    // Re-rendering with same cacheVersion hits memory cache (no extra IPC call)
    const callsBefore = fbMock.file.list.mock.calls.length;
    rerender(<BookletButton albumDir={'D:\\Classical\\AlbumB'} cacheVersion={0} />);
    expect(fbMock.file.list.mock.calls.length).toBe(callsBefore);

    // Changing cacheVersion invalidates cache and re-fetches
    fbMock.file.list.mockResolvedValueOnce({
      success: true,
      files: ['UpdatedB.pdf'],
      directories: [],
      items: ['UpdatedB.pdf'],
    });
    rerender(<BookletButton albumDir={'D:\\Classical\\AlbumB'} cacheVersion={1} />);
    expect(await screen.findByTitle('Abrir UpdatedB.pdf')).toBeInTheDocument();
  });
});
