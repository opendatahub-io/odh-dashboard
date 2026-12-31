import type { BrandingSettings } from '#~/pages/brandingSettings/types';

/** A stored brand with text values and one logo, served by the core-bff that answered. */
export const mockBrandingSettings = ({
  productName = 'Example AI Cloud',
  portalName = 'Example Model Portal',
  aboutText = 'Contact the platform team for access.',
  files = {
    logoLight: {
      key: 'logo-light.svg',
      contentType: 'image/svg+xml; charset=utf-8',
      size: 2048,
      sha256: '3a6eb0790f39ac87c94f3856b2dd2c5d110e6811602261a9a923d3bb23adc8b7',
    },
  },
  resourceVersion = '123456',
  changedAt = '2026-12-04T10:15:00Z',
  status = { state: 'Live', message: '' },
}: Partial<BrandingSettings> = {}): BrandingSettings => ({
  productName,
  portalName,
  aboutText,
  files,
  resourceVersion,
  changedAt,
  status,
});

/** The answer when nothing is stored; `resourceVersion` is empty while no ConfigMap exists. */
export const mockEmptyBrandingSettings = (resourceVersion = ''): BrandingSettings =>
  mockBrandingSettings({
    productName: '',
    portalName: '',
    aboutText: '',
    files: {},
    resourceVersion,
    changedAt: '',
    status: { state: 'None', message: '' },
  });
