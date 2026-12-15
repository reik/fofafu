import { useEffect } from 'react';

/** Sets the browser tab and screen-reader page title while the calling page is mounted. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
