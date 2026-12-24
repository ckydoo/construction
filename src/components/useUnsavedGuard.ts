'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

/** True while the extra history entry is being removed, so that step is not taken for the person's own. */
let letting = false;

/**
 * Stops typed work being lost. While `dirty`, closing asks first, the browser's
 * Back button asks instead of leaving, and closing the tab shows the browser's
 * own warning. Render a ConfirmDialog with the returned `dialog` props.
 */
export function useUnsavedGuard(dirty: boolean, close: () => void) {
  const [asking, setAsking] = useState(false);
  const askingRef = useRef(false); askingRef.current = asking;
  const requestClose = useCallback(() => {
    // Escape or a click outside while the question is showing means "keep editing".
    if (askingRef.current) setAsking(false);
    else if (dirty) setAsking(true);
    else close();
  }, [dirty, close]);

  useEffect(() => {
    if (!dirty) { setAsking(false); return; }
    // One extra history entry for the same page gives Back something to undo.
    const hold = () => window.history.pushState({ ...window.history.state, mylaUnsaved: true }, '', window.location.href);
    hold();
    const onBack = () => { hold(); if (!letting) setAsking(true); };
    const onLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('popstate', onBack);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('beforeunload', onLeave);
      if (window.history.state?.mylaUnsaved) { letting = true; window.addEventListener('popstate', () => setTimeout(() => { letting = false; }), { once: true }); window.history.back(); }
    };
  }, [dirty]);

  return {
    requestClose,
    dialog: {
      open: asking, onClose: () => setAsking(false), onConfirm: () => { setAsking(false); close(); },
      title: 'Discard what you typed?', description: 'You have changes that are not saved yet. If you close this now, they will be lost.',
      confirmLabel: 'Discard changes', cancelLabel: 'Keep editing',
    },
  };
}
