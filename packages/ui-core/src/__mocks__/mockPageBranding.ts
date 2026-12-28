import type { PageBranding } from '../utilities/branding';

export const mockPageBranding = (brand: PageBranding = {}): PageBranding => ({
  appName: 'Acme AI',
  aboutText: 'Acme AI is our platform.\nAsk your administrator for <b>access</b>.',
  logoLight: '/branding/logo-light.svg?v=0123456789abcdef',
  logoDark: '/branding/logo-dark.svg?v=fedcba9876543210',
  ...brand,
});
