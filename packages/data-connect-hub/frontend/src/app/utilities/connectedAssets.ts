const isForbiddenError = (error: Error): boolean =>
  (error as Error & { status?: unknown }).status === 403;

export const getConnectedAssetsErrorMessage = (error: Error): string =>
  isForbiddenError(error)
    ? 'This requires the get permission on data registry assets. To request permission, contact your administrator.'
    : 'This connection may still have linked data assets.';
