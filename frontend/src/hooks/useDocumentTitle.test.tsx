import { describe, it, expect, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { useDocumentTitle } from './useDocumentTitle';

function Page({ title }: { title: string }) {
  useDocumentTitle(title);
  return null;
}

describe('useDocumentTitle', () => {
  afterEach(() => {
    document.title = 'fofafu';
  });

  it('should_set_the_document_title_on_mount', () => {
    render(<Page title="Sign in – fofafu" />);

    expect(document.title).toBe('Sign in – fofafu');
  });

  it('should_update_the_title_when_it_changes', () => {
    const { rerender } = render(<Page title="First" />);

    rerender(<Page title="Second" />);

    expect(document.title).toBe('Second');
  });

  it('should_restore_the_previous_title_on_unmount', () => {
    document.title = 'fofafu';
    const { unmount } = render(<Page title="Sign in – fofafu" />);

    unmount();

    expect(document.title).toBe('fofafu');
  });
});
