/** core-bff places brand payload on the page in `branding-json`; see "The Page" in docs/branding.md. */
export type PageBranding = {
  /** Product title shown in the shell. */
  appName?: string;
  /** Raw string content; newlines are valid. Do not pipe through a markup renderer. */
  aboutText?: string;
  /** Image source URLs for logos. Bind these to an image tag, not inline HTML. */
  logoLight?: string;
  logoDark?: string;
  /** `alt` attribute value for the masthead logo. */
  logoAltText?: string;
};

const BRANDING_KEYS = ['appName', 'aboutText', 'logoLight', 'logoDark', 'logoAltText'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const parseBlock = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // Unparseable JSON → treat as absent branding.
    return undefined;
  }
};

const readPageBranding = (): PageBranding | undefined => {
  // SSR and Node consumers run without a DOM.
  if (typeof document === 'undefined') {
    return undefined;
  }
  const block = parseBlock(document.getElementById('branding-json')?.textContent ?? '');
  if (!isRecord(block)) {
    return undefined;
  }
  const brand: PageBranding = {};
  BRANDING_KEYS.forEach((key) => {
    const value = block[key];
    if (typeof value === 'string' && value.trim()) {
      brand[key] = value;
    }
  });
  return Object.keys(brand).length > 0 ? brand : undefined;
};

/** Resolved at module init from the page; missing when no branding block is present. */
export const PAGE_BRANDING = readPageBranding();

/** Theme-matched logo when available, otherwise the companion asset; undefined if both URLs are absent. */
export const getBrandLogo = (brand: PageBranding | undefined, theme: string): string | undefined =>
  theme === 'dark' ? brand?.logoDark ?? brand?.logoLight : brand?.logoLight ?? brand?.logoDark;
