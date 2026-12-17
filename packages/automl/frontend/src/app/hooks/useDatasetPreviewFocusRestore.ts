import { useEffect, useRef } from 'react';

type PreviewFocusTarget = {
  trigger: HTMLElement;
  scope?: string;
};

/** Restore focus after the covered parent dialog has reactivated its focus trap. */
export default function useDatasetPreviewFocusRestore(
  preview: PreviewFocusTarget | undefined,
  scope?: string,
): void {
  const previousPreviewRef = useRef<PreviewFocusTarget>();
  useEffect(() => {
    const previous = previousPreviewRef.current;
    previousPreviewRef.current = preview;
    if (!preview && previous && previous.scope === scope && previous.trigger.isConnected) {
      previous.trigger.focus();
    }
  }, [preview, scope]);
}
