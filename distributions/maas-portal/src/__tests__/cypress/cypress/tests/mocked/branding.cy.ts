import {
  interceptBrandLogos,
  interceptPageBranding,
} from '@odh-dashboard/cypress/cypress/utils/brandingUtils';
import { portal } from '../../pages/portal';
import { portalPath, setupPortalMocks } from '../../support/portal';

const logoLight = '/maas-portal/branding/logo-light.svg?v=0123456789abcdef';
const logoDark = '/maas-portal/branding/logo-dark.svg?v=fedcba9876543210';
const shellAlt = 'Red Hat AI (placeholder)';

const switchTheme = (name: 'Light' | 'Dark') => {
  portal.findAppearanceSettings().click();
  portal.findColorScheme(name).click();
  portal.findAppearanceSettings().click();
};

const shouldBeLoaded = ($logo: JQuery<HTMLElement>) => {
  expect($logo).to.have.prop('tagName', 'IMG');
  expect($logo.prop('naturalWidth')).to.be.greaterThan(0);
};

describe('MaaS portal masthead brand', () => {
  beforeEach(() => {
    setupPortalMocks();
    interceptBrandLogos({ width: 120, height: 36 }, portalPath());
  });

  it('shows the brand logo of the current theme and links to the portal home', () => {
    interceptPageBranding({ appName: 'Acme Models', logoLight, logoDark }, portalPath());
    portal.visit();

    switchTheme('Light');
    portal
      .findMastheadImage('Acme Models')
      .should('have.attr', 'src', logoLight)
      .and(shouldBeLoaded);
    switchTheme('Dark');
    portal
      .findMastheadImage('Acme Models')
      .should('have.attr', 'src', logoDark)
      .and(shouldBeLoaded);
    portal.findMastheadLink().should('have.attr', 'href', '/maas-portal');

    cy.injectAxe();
    cy.checkA11y('header', { includedImpacts: ['critical', 'serious'] });
  });

  it('uses the logo alt text of the brand, and one logo alone in both themes', () => {
    interceptPageBranding(
      { appName: 'Acme Models', logoDark, logoAltText: 'Acme home' },
      portalPath(),
    );
    portal.visit();

    switchTheme('Light');
    portal.findMastheadImage('Acme home').should('have.attr', 'src', logoDark);
    switchTheme('Dark');
    portal.findMastheadImage('Acme home').should('have.attr', 'src', logoDark);
  });

  it('never shows the default logo first on a page with a brand logo', () => {
    // By address, because the default logo can carry the brand's name as its alt text.
    const shownLogos = new Set<string | null>();
    cy.on('window:before:load', (win) => {
      new win.MutationObserver(() =>
        win.document
          .querySelectorAll('[data-testid="masthead-logo"] img')
          .forEach((logo) => shownLogos.add(logo.getAttribute('src'))),
      ).observe(win.document, {
        childList: true,
        subtree: true,
        attributeFilter: ['src'],
      });
    });
    interceptPageBranding({ appName: 'Acme Models', logoLight }, portalPath());
    portal.visit();

    portal
      .findMastheadImage('Acme Models')
      .should(shouldBeLoaded)
      .then(() => expect([...shownLogos]).to.deep.equal([logoLight]));
  });

  [
    { shape: 'wide', width: 1200, height: 100 },
    { shape: 'tall', width: 200, height: 800 },
  ].forEach(({ shape, width, height }) => {
    it(`keeps a ${shape} logo inside the masthead and in its shape`, () => {
      interceptBrandLogos({ width, height }, portalPath());
      interceptPageBranding({ logoLight }, portalPath());
      portal.visit();

      portal
        .findMastheadImage('MaaS Portal')
        .should(shouldBeLoaded)
        // The box has a fixed height, so object-fit keeps the shape of a logo that the masthead makes narrower.
        .and('have.css', 'object-fit', 'contain')
        .and(($logo) => {
          const box = $logo[0].getBoundingClientRect();
          const link = $logo.closest('a')[0].getBoundingClientRect();
          expect(box.height).to.equal(36);
          expect(box.width).to.be.at.most(link.width);
        });
    });
  });

  it("shows the default logo in place of a brand logo that cannot be loaded, not the other theme's", () => {
    cy.intercept(
      { method: 'GET', pathname: portalPath('/branding/logo-light.svg') },
      { statusCode: 404, body: 'Not found' },
    ).as('removedLogo');
    interceptPageBranding({ logoLight, logoDark }, portalPath());
    portal.visit();

    switchTheme('Light');
    cy.wait('@removedLogo');
    portal.findMastheadImage(shellAlt).should(shouldBeLoaded);
    switchTheme('Dark');
    portal
      .findMastheadImage('MaaS Portal')
      .should('have.attr', 'src', logoDark)
      .and(shouldBeLoaded);
    switchTheme('Light');
    portal.findMastheadImage(shellAlt).should(shouldBeLoaded);
    cy.get('@removedLogo.all').should('have.length', 1);
  });

  it('shows the default logo without a brand logo', () => {
    portal.visit();
    let defaultLight: string;
    switchTheme('Light');
    portal
      .findMastheadImage(shellAlt)
      .should(shouldBeLoaded)
      .then(($logo) => {
        defaultLight = $logo.prop('src');
      });
    switchTheme('Dark');
    portal
      .findMastheadImage(shellAlt)
      .should(shouldBeLoaded)
      .and(($logo) => expect($logo.prop('src')).not.to.equal(defaultLight));

    interceptPageBranding({ appName: 'Acme Models' }, portalPath());
    portal.visit();
    switchTheme('Light');
    portal
      .findMastheadImage('Acme Models')
      .should(($logo) => expect($logo.prop('src')).to.equal(defaultLight));
  });
});
