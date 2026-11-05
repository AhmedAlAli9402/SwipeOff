import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

// On web, the up and down arrow keys mirror the vertical swipe: up throws the
// top card away, down the bottom one. Ignored while typing or with modifiers.
export function useArrowKeyPick(enabled: boolean, onUp: () => void, onDown: () => void) {
  const handlers = useRef({ onUp, onDown });
  useEffect(() => {
    handlers.current = { onUp, onDown };
  });

  useEffect(() => {
    if (Platform.OS !== 'web' || !enabled) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        handlers.current.onUp();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        handlers.current.onDown();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
