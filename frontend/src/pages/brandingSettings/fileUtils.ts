import {
  BRANDING_FIELD_LABELS,
  BRANDING_FILE_MAX_KIB,
  BRANDING_SECTION_SLOTS,
  BRANDING_SINGLE_LOGO_LABELS,
} from './const';
import { findSvgProblem } from './svgCheck';
import type {
  BrandingChosenFile,
  BrandingFile,
  BrandingFileChanges,
  BrandingFileEdit,
  BrandingFilesState,
  BrandingSectionId,
  BrandingSettings,
  BrandingSlot,
} from './types';

type StoredFiles = BrandingSettings['files'];

const SECTIONS: BrandingSectionId[] = ['dashboard', 'portal'];

const SVG_TYPE = 'image/svg+xml';
const LOGO_TYPES: Record<string, string> = { '.svg': SVG_TYPE, '.png': 'image/png' };
const ICON_TYPES: Record<string, string> = { ...LOGO_TYPES, '.ico': 'image/x-icon' };

export const isIconSlot = (slot: BrandingSlot): boolean =>
  slot === 'favicon' || slot === 'portalFavicon';

/** The image types a slot takes, by file extension. */
export const getSlotTypes = (slot: BrandingSlot): Record<string, string> =>
  isIconSlot(slot) ? ICON_TYPES : LOGO_TYPES;

/** By the extension, as core-bff does, and not by the type the browser reports. */
const getFileType = (slot: BrandingSlot, { name }: File): string | undefined => {
  const extension = /\.[^.]*$/.exec(name)?.[0].toLowerCase() ?? '';
  const types = getSlotTypes(slot);
  return Object.hasOwn(types, extension) ? types[extension] : undefined;
};

/** Why a chosen file cannot be used; undefined when the page may draw it. */
export const findFileProblem = async (
  slot: BrandingSlot,
  file: File,
): Promise<string | undefined> => {
  const type = getFileType(slot, file);
  if (!type) {
    return `the file type is not allowed; use ${Object.keys(getSlotTypes(slot)).join(', ')}`;
  }
  let problem: string | undefined;
  if (file.size === 0) {
    problem = 'the file is empty';
  } else if (file.size > BRANDING_FILE_MAX_KIB * 1024) {
    problem = `the file is larger than ${BRANDING_FILE_MAX_KIB} KiB`;
  } else if (type === SVG_TYPE) {
    try {
      problem = findSvgProblem(await file.arrayBuffer());
    } catch {
      problem = 'the file could not be read';
    }
  }
  return problem && `${problem}; upload another file or remove it`;
};

/** The file with the type of its extension, so that the browser draws it as what was checked. */
export const toPreviewBlob = (slot: BrandingSlot, file: File): Blob =>
  file.slice(0, file.size, getFileType(slot, file));

/** An SVG file stored with `oc` had no check until core-bff serves the brand. */
export const canPreviewStoredFile = (
  { contentType }: BrandingFile,
  { state }: BrandingSettings['status'],
): boolean => state === 'Live' || contentType.split(';')[0].trim() !== SVG_TYPE;

/** The card is not stored. Only "Dual" shows a dark logo, so a stored one opens it, also when it is alone. */
export const getStoredCards = (stored: StoredFiles): BrandingFilesState['isDual'] => ({
  dashboard: !!stored.logoDark,
  portal: !!stored.portalLogoDark,
});

/** Whether the page removed the stored file, also when another file was chosen after that. */
export const isStoredFileRemoved = (edit?: BrandingFileEdit): boolean =>
  typeof edit === 'object' ? edit.isStoredRemoved : edit === 'remove';

/** Whether the slot has a file, chosen or stored, that is not removed. */
export const hasFile = (
  slot: BrandingSlot,
  { edits }: BrandingFilesState,
  stored: StoredFiles,
): boolean => (edits[slot] ? edits[slot] !== 'remove' : !!stored[slot]);

/** The name of an upload, with its section. "Single" shows the light slot as the one logo. */
export const getFileLabel = (
  slot: BrandingSlot,
  { isDual }: Pick<BrandingFilesState, 'isDual'>,
): string => {
  const section = SECTIONS.find((id) => BRANDING_SECTION_SLOTS[id].light === slot);
  return section && !isDual[section]
    ? BRANDING_SINGLE_LOGO_LABELS[section]
    : BRANDING_FIELD_LABELS[slot];
};

const getShownSlots = ({ isDual }: BrandingFilesState): BrandingSlot[] =>
  SECTIONS.flatMap((section) => {
    const { light, dark, icon } = BRANDING_SECTION_SLOTS[section];
    return isDual[section] ? [light, dark, icon] : [light, icon];
  });

/** The chosen files on the page; a dark one that "Single" hides neither counts nor stops a save. */
export const getShownChoices = (
  files: BrandingFilesState,
): (BrandingChosenFile & { slot: BrandingSlot })[] =>
  getShownSlots(files).flatMap((slot) => {
    const edit = files.edits[slot];
    return typeof edit === 'object' ? [{ slot, ...edit }] : [];
  });

/** What a save sends about files: what the page shows is what it stores, so "Single" clears the dark logo. */
export const getFileChanges = (
  files: BrandingFilesState,
  stored: StoredFiles,
): BrandingFileChanges => {
  const shown = getShownSlots(files);
  return {
    uploads: getShownChoices(files),
    removes: SECTIONS.flatMap((section) => Object.values(BRANDING_SECTION_SLOTS[section])).filter(
      (slot) => stored[slot] && (!shown.includes(slot) || files.edits[slot] === 'remove'),
    ),
  };
};
