export type SelectionIntent<T> = { mode: 'automatic' } | { mode: 'manual'; selection?: T };

/** A temporary Manual fallback must not overwrite the user's Automatic intent. */
export const resolveAutomaticSelection = <T>(
  intent: SelectionIntent<T> | undefined,
  suggestion: T | undefined,
  manualFallback?: T,
): { autoSelect: boolean; selection?: T; suggestion?: T } => {
  if (intent?.mode === 'manual') {
    return { autoSelect: false, selection: intent.selection ?? manualFallback, suggestion };
  }
  return suggestion === undefined
    ? { autoSelect: false, selection: manualFallback }
    : { autoSelect: true, selection: suggestion, suggestion };
};
