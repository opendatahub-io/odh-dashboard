export const getConnectionNameConflictMessage = (conflicts: string[]): string | undefined => {
  const hasConnectionConflict = conflicts.includes('connection');
  const hasSecretConflict = conflicts.includes('secret');

  if (hasConnectionConflict && hasSecretConflict) {
    return 'A connection and a secret with this name already exist in this project. Choose a different name.';
  }
  if (hasConnectionConflict) {
    return 'A connection with this name already exists in this project. Choose a different name.';
  }
  if (hasSecretConflict) {
    return 'A secret with this name already exists in this project. Choose a different name.';
  }
  return undefined;
};
