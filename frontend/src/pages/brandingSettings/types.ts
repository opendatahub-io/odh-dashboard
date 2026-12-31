/** The text settings, by the name the settings API gives them. */
export type BrandingTextField = 'productName' | 'portalName' | 'aboutText';

export type BrandingSlot =
  | 'logoLight'
  | 'logoDark'
  | 'favicon'
  | 'portalLogoLight'
  | 'portalLogoDark'
  | 'portalFavicon';

export type BrandingSectionId = 'dashboard' | 'portal';

/** A file picked on the page and not saved yet. */
export type BrandingChosenFile = {
  file: File;
  /** The check runs; until it is done, the page must not draw the file. */
  isChecking: boolean;
  /** Why the file cannot be used. */
  problem?: string;
  /** The stored file was removed before this one was picked. */
  isStoredRemoved: boolean;
};

/** What a save does to a slot; a slot without an edit keeps its stored file. */
export type BrandingFileEdit = 'remove' | BrandingChosenFile;

/** The file fields as they are on the page. */
export type BrandingFilesState = {
  edits: Partial<Record<BrandingSlot, BrandingFileEdit>>;
  /** Whether a section shows "Dual"; no setting stores this choice. */
  isDual: Record<BrandingSectionId, boolean>;
};

/** The file parts of a save. */
export type BrandingFileChanges = {
  uploads: { slot: BrandingSlot; file: File }[];
  removes: BrandingSlot[];
};

export type BrandingFile = {
  key: string;
  /** Can end in a parameter, such as `image/svg+xml; charset=utf-8`. */
  contentType: string;
  size: number;
  sha256: string;
};

/** What the core-bff that answered does with the stored brand; see "Status" in docs/branding.md. */
export type BrandingStatus = {
  state: 'None' | 'Live' | 'Loading' | 'Invalid';
  message: string;
};

/** The body of GET and PUT /api/v1/branding/settings: the values as stored, valid or not. */
export type BrandingSettings = {
  productName: string;
  portalName: string;
  aboutText: string;
  files: Partial<Record<BrandingSlot, BrandingFile>>;
  /** Empty when no brand ConfigMap exists. */
  resourceVersion: string;
  changedAt: string;
  status: BrandingStatus;
};

export type BrandingFormValues = Record<BrandingTextField, string>;

export type BrandingFormErrors = Partial<Record<BrandingTextField, string>>;

/** A refused request, in words for the page. */
export type BrandingRefusal = {
  /** The field the refusal is about; unset when it names none. */
  field?: BrandingTextField | BrandingSlot;
  message: string;
  /** The stored values changed since they were loaded. */
  isConflict: boolean;
};
