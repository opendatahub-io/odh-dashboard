import * as React from 'react';
import { findFileProblem, getStoredCards } from '#~/pages/brandingSettings/fileUtils';
import type {
  BrandingFilesState,
  BrandingSectionId,
  BrandingSettings,
  BrandingSlot,
} from '#~/pages/brandingSettings/types';

type BrandingFiles = {
  files: BrandingFilesState;
  chooseCard: (section: BrandingSectionId, isDual: boolean) => void;
  chooseFile: (slot: BrandingSlot, file: File) => void;
  /** Takes back a chosen file first, and removes the stored one after that. Returns the new state. */
  removeFile: (slot: BrandingSlot) => BrandingFilesState;
  /** Drops the edits. After a save the cards stay as they are, although one stored logo opens "Single". */
  resetFiles: (stored: BrandingSettings['files'], shouldKeepCards?: boolean) => void;
};

/** The unsaved changes of the file fields. Nothing here changes what is stored before a save. */
const useBrandingFiles = (stored: BrandingSettings['files']): BrandingFiles => {
  const [files, setFiles] = React.useState<BrandingFilesState>(() => ({
    edits: {},
    isDual: getStoredCards(stored),
  }));

  const chooseCard: BrandingFiles['chooseCard'] = (section, isDual) =>
    setFiles((prev) => ({ ...prev, isDual: { ...prev.isDual, [section]: isDual } }));

  const chooseFile: BrandingFiles['chooseFile'] = (slot, file) => {
    setFiles((prev) => {
      const edit = prev.edits[slot];
      const isStoredRemoved = typeof edit === 'object' ? edit.isStoredRemoved : edit === 'remove';
      return {
        ...prev,
        edits: { ...prev.edits, [slot]: { file, isChecking: true, isStoredRemoved } },
      };
    });
    findFileProblem(slot, file).then((problem) =>
      setFiles((prev) => {
        const edit = prev.edits[slot];
        // Another file can be there by now.
        return typeof edit === 'object' && edit.file === file
          ? { ...prev, edits: { ...prev.edits, [slot]: { ...edit, isChecking: false, problem } } }
          : prev;
      }),
    );
  };

  const removeFile: BrandingFiles['removeFile'] = (slot) => {
    const edit = files.edits[slot];
    const isTakenBack = typeof edit === 'object' && !edit.isStoredRemoved;
    const newFiles: BrandingFilesState = {
      ...files,
      edits: { ...files.edits, [slot]: isTakenBack ? undefined : 'remove' },
    };
    setFiles(newFiles);
    return newFiles;
  };

  const resetFiles: BrandingFiles['resetFiles'] = (newStored, shouldKeepCards = false) =>
    setFiles((prev) => ({
      edits: {},
      isDual: shouldKeepCards ? prev.isDual : getStoredCards(newStored),
    }));

  return { files, chooseCard, chooseFile, removeFile, resetFiles };
};

export default useBrandingFiles;
