/** The text settings, by the name the settings API gives them. */
export type BrandingTextField = 'productName' | 'portalName' | 'aboutText';

export type BrandingSlot =
  | 'logoLight'
  | 'logoDark'
  | 'favicon'
  | 'portalLogoLight'
  | 'portalLogoDark'
  | 'portalFavicon';

export type BrandingFile = {
  key: string;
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
  /** The field the refusal is about; unset when it names none, or one the page does not show. */
  field?: BrandingTextField;
  message: string;
  /** The stored values changed since they were loaded. */
  isConflict: boolean;
};
