const isForbiddenError = (error: Error): boolean =>
  (error as Error & { status?: unknown }).status === 403;

export const getConnectedAssetsErrorMessage = (error: Error): string =>
  isForbiddenError(error)
    ? 'You do not have permission to view linked Data Registry assets. Contact your administrator.'
    : 'This connection may still have linked data assets.';
