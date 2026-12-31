import {
  mockBrandingSettings,
  mockEmptyBrandingSettings,
} from '@odh-dashboard/internal/__mocks__/mockBrandingSettings';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { appChrome } from '../../../pages/appChrome';
import { brandingSettings, resetBrandingModal } from '../../../pages/brandingSettings';
import { toastNotifications } from '../../../pages/components/ToastNotifications';
import { pageNotfound } from '../../../pages/pageNotFound';
import { asProductAdminUser, asProjectAdminUser } from '../../../utils/mockUsers';
import { SelfSubjectAccessReviewModel } from '../../../utils/models';

const BRANDING_PATH = '/core-bff/api/v1/branding/settings';
const TEXT_FIELDS = ['productName', 'portalName', 'aboutText'];

/** Intercepts the branding page access review only; the user mock still handles every other review. */
const interceptBrandingAccess = (allowed: boolean) => {
  cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
    const { resourceAttributes } = req.body.spec;
    if (
      resourceAttributes.resource === 'auths' &&
      resourceAttributes.name === 'auth' &&
      resourceAttributes.verb === 'patch'
    ) {
      req.reply(mockSelfSubjectAccessReview({ ...resourceAttributes, allowed }));
    }
  });
};

const SVG_LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 30"><rect id="r" width="120" height="30" fill="#06c"/></svg>';
const PNG = Cypress.Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const interceptGet = (answer: object = mockBrandingSettings()) => {
  cy.intercept(
    { method: 'GET', pathname: `${BRANDING_PATH}/files/*` },
    { headers: { 'content-type': 'image/svg+xml; charset=utf-8' }, body: SVG_LOGO },
  ).as('getStoredFile');
  return cy.intercept({ method: 'GET', pathname: BRANDING_PATH }, answer);
};

const refusal = (statusCode: number, message: string) => ({
  statusCode,
  body: { error: { code: String(statusCode), message } },
});

/** The parts of a multipart body, by name; a file part would show its file name in the key. */
const multipartParts = (body: unknown): Record<string, string> => {
  const text = body instanceof ArrayBuffer ? new TextDecoder().decode(body) : String(body);
  return Object.fromEntries(
    Array.from(
      text.matchAll(
        /Content-Disposition: form-data; name=([^\r]+)\r\n(?:[^\r]+\r\n)*\r\n([\s\S]*?)\r\n--/g,
      ),
    ).map(([, name, value]) => [name.replaceAll('"', ''), value]),
  );
};

const chooseFile = (slot: string, fileName: string, contents: string | typeof PNG) =>
  brandingSettings.findFileInput(slot).selectFile(
    {
      fileName,
      contents: typeof contents === 'string' ? Cypress.Buffer.from(contents) : contents,
    },
    { force: true },
  );

const interceptPut = (answer: object) =>
  cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, answer).as('saveBranding');

/** The file parts of a save, each with its file name, and the slots it clears. */
const expectSavedFiles = (files: string[], removes: string[] = []) =>
  cy.wait('@saveBranding').then(({ request: { body } }) => {
    const text = body instanceof ArrayBuffer ? new TextDecoder().decode(body) : String(body);
    const sent = Array.from(text.matchAll(/name="(\w+)"; filename="([^"]+)"/g));
    expect(sent.map(([, slot, name]) => `${slot}: ${name}`)).to.deep.equal(files);
    const removed = Array.from(text.matchAll(/name="remove"\r\n(?:[^\r]+\r\n)*\r\n(\w+)/g));
    expect(removed.map(([, slot]) => slot)).to.deep.equal(removes);
  });

const assertDrawn = ($image: JQuery<HTMLElement>) => {
  const [image] = $image;
  expect(image.tagName).to.equal('IMG');
  expect(image).to.have.property('naturalWidth').greaterThan(0);
};

/** The texts of an upload end before the next one starts, also where they take several lines. */
const assertNoOverlap = (slot: string, nextSlot: string) =>
  brandingSettings.findFieldHelper(slot).then(($helper) => {
    const { bottom } = $helper[0].getBoundingClientRect();
    brandingSettings.findFileField(nextSlot).should(($next) => {
      expect($next[0].getBoundingClientRect().top, nextSlot).to.be.at.least(bottom);
    });
  });

const leave = () => appChrome.findNavItem({ name: 'Projects' }).click();

/** The element is inside the window and nothing covers its middle. */
const assertSeen = ($element: JQuery<HTMLElement>) => {
  const [element] = $element;
  const { ownerDocument: doc } = element;
  const { top, bottom, left, right } = element.getBoundingClientRect();
  expect(top, 'top').to.be.at.least(0);
  expect(left, 'left').to.be.at.least(0);
  expect(bottom, 'bottom').to.be.at.most(doc.documentElement.clientHeight);
  expect(right, 'right').to.be.at.most(doc.documentElement.clientWidth);
  const onTop = doc.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  // The label of a card's radio button lies over it, so that a click anywhere on the card selects it.
  const isRadio = element.matches('[type="radio"]');
  const target = isRadio ? element.parentElement : element;
  expect(target?.contains(onTop), 'is not covered').to.equal(true);
};

describe('Branding settings', () => {
  beforeEach(() => {
    asProductAdminUser();
    interceptBrandingAccess(true);
  });

  it('should show the stored text in two sections with help', () => {
    interceptGet();
    brandingSettings.visit();

    brandingSettings.findSection('dashboard').within(() => {
      brandingSettings.findInput('productName').should('have.value', 'Example AI Cloud');
      brandingSettings
        .findInput('aboutText')
        .should('have.value', 'Contact the platform team for access.');
    });
    brandingSettings
      .findSection('portal')
      .should('contain.text', 'The portal inherits any values defined for the dashboard')
      .within(() => {
        brandingSettings.findInput('portalName').should('have.value', 'Example Model Portal');
      });

    brandingSettings.findSectionHelp('dashboard').focus();
    brandingSettings.findSectionHelp('dashboard').type('{enter}');
    brandingSettings
      .findSectionHelpContent('dashboard')
      .should('contain.text', 'These settings change how this dashboard');
    brandingSettings.findSectionHelpCloseButton('dashboard').should('be.focused');

    brandingSettings.findSectionHelp('portal').click();
    brandingSettings.findSectionHelpContent('dashboard').should('not.exist');
    brandingSettings
      .findSectionHelpContent('portal')
      .should('contain.text', 'The portal does not show the About text.');
    brandingSettings.findSectionHelpCloseButton('portal').should('be.focused').type('{esc}');
    brandingSettings.findSectionHelpContent('portal').should('not.exist');
    brandingSettings.findSectionHelp('portal').should('be.focused');
  });

  it('should reach every control by keyboard and keep it visible in small windows', () => {
    cy.viewport(1440, 900);
    interceptGet();
    brandingSettings.visit();
    cy.window().then((win) => {
      win.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), { capture: true });
    });
    // With an edit all three buttons are on.
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSectionHelp('dashboard').focus();
    [
      () => brandingSettings.findInput('productName'),
      () => brandingSettings.findInput('aboutText'),
      () => brandingSettings.findLogoRadio('dashboard', 'single'),
      () => brandingSettings.findFileName('logoLight'),
      () => brandingSettings.findUploadButton('logoLight'),
      () => brandingSettings.findRemoveButton('logoLight'),
      () => brandingSettings.findFileName('favicon'),
      () => brandingSettings.findUploadButton('favicon'),
      () => brandingSettings.findSectionHelp('portal'),
      () => brandingSettings.findInput('portalName'),
      () => brandingSettings.findLogoRadio('portal', 'single'),
      () => brandingSettings.findFileName('portalLogoLight'),
      () => brandingSettings.findUploadButton('portalLogoLight'),
      () => brandingSettings.findFileName('portalFavicon'),
      () => brandingSettings.findUploadButton('portalFavicon'),
      () => brandingSettings.findSaveButton(),
      () => brandingSettings.findDiscardButton(),
      () => brandingSettings.findResetButton(),
    ].forEach((findNext) => {
      cy.press(Cypress.Keyboard.Keys.TAB);
      findNext().should('be.focused').and(assertSeen);
    });

    const assertActionsSeen = () => {
      brandingSettings.findSaveButton().should(assertSeen);
      brandingSettings.findDiscardButton().should(assertSeen);
      brandingSettings.findResetButton().should(assertSeen);
    };
    cy.viewport(1280, 600);
    brandingSettings.findSectionHelp('dashboard').scrollIntoView();
    brandingSettings.findInput('portalName').should(($input) => {
      const { bottom } = $input[0].getBoundingClientRect();
      expect(bottom, 'the form is longer than the window').to.be.greaterThan(600);
    });
    assertActionsSeen();
    brandingSettings.findFieldHelper('portalFavicon').scrollIntoView();
    brandingSettings.findFieldHelper('portalFavicon').should(assertSeen);
    assertActionsSeen();
    cy.viewport(375, 700);
    assertActionsSeen();

    cy.viewport(320, 700);
    appChrome.findMainContent().should(($main) => {
      const tooWide = Array.from($main[0].querySelectorAll('*')).filter(
        (element) => element.getBoundingClientRect().right > 320,
      );
      expect(tooWide).to.deep.equal([]);
    });
    // A window of 1440 x 900 at 400% zoom.
    cy.viewport(360, 225);
    brandingSettings.findInput('productName').scrollIntoView();
    brandingSettings.findInput('productName').should(assertSeen);
    brandingSettings.findResetButton().scrollIntoView();
    brandingSettings.findResetButton().should(assertSeen);
  });

  it('should not save a value over its limit and put the stored values back on discard', () => {
    interceptGet();
    brandingSettings.visit();
    brandingSettings.findSaveButton().should('be.disabled');
    brandingSettings.findDiscardButton().should('be.disabled');

    brandingSettings.findInput('productName').clear().type('a'.repeat(65), { delay: 0 });
    brandingSettings
      .findFieldError('productName')
      .should('contain.text', 'Product name must be at most 64 characters.');
    brandingSettings.findSaveButton().should('be.disabled');
    cy.testA11y();
    brandingSettings.findInput('productName').type('{backspace}');
    brandingSettings.findFieldError('productName').should('not.exist');
    brandingSettings.findSaveButton().should('be.enabled');

    brandingSettings.findDiscardButton().click();
    brandingSettings.findInput('productName').should('have.value', 'Example AI Cloud');
    brandingSettings.findDiscardButton().should('be.disabled');
    brandingSettings.findTitle().should('be.focused');
  });

  it('should save changed and cleared text once, keep the files and confirm it without a reload', () => {
    interceptGet();
    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      {
        // The delay leaves time to see the form while the save runs.
        delay: 500,
        body: mockBrandingSettings({
          productName: 'Other name',
          portalName: '',
          resourceVersion: '2',
        }),
      },
    ).as('saveBranding');
    brandingSettings.visit();
    cy.window().then((win) => {
      Object.assign(win, { brandingPageMark: true });
    });

    brandingSettings.findInput('portalName').clear();
    // Enter must neither save nor submit the form.
    brandingSettings.findInput('productName').clear().type('Other name{enter}');
    brandingSettings.findInput('portalName').should('have.attr', 'placeholder', 'Other name');
    cy.get('@saveBranding.all').should('have.length', 0);

    brandingSettings.findSaveButton().dblclick();
    // Focus stays on the button until the title gets it.
    brandingSettings
      .findSaveButton()
      .should('have.attr', 'aria-disabled', 'true')
      .and('be.focused');
    brandingSettings.findInput('productName').should('be.disabled');
    cy.wait('@saveBranding').then(({ request }) => {
      expect(request.headers['if-match']).to.equal('123456');
      expect(request.headers['content-type']).to.contain('multipart/form-data');
      expect(multipartParts(request.body)).to.deep.equal({
        productName: 'Other name',
        portalName: '',
        aboutText: 'Contact the platform team for access.',
      });
    });

    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    brandingSettings.findTitle().should('be.focused');
    brandingSettings.findSaveButton().should('be.disabled');
    cy.get('@saveBranding.all').should('have.length', 1);
    cy.window().should('have.property', 'brandingPageMark', true);
  });

  it('should keep the edits when a save is refused, and save again after a conflict', () => {
    interceptGet();
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('My name');

    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      refusal(400, 'portalName: must not contain <, > or control characters'),
    );
    brandingSettings.findSaveButton().click();
    brandingSettings
      .findFieldError('portalName')
      .should('contain.text', 'Portal name must not contain <, > or control characters.');
    brandingSettings.findInput('portalName').should('be.focused');
    brandingSettings.findInput('productName').should('have.value', 'My name');

    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      refusal(500, 'the server encountered a problem'),
    );
    brandingSettings.findSaveButton().click();
    brandingSettings
      .findSaveError()
      .should('contain.text', 'The branding settings were not saved')
      .and('contain.text', 'The server encountered a problem.')
      .and('be.focused');
    brandingSettings.findFieldError('portalName').should('not.exist');
    brandingSettings.findInput('productName').should('have.value', 'My name');
    cy.testA11y();

    // Another session saves first.
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, (req) =>
      req.reply(
        req.headers['if-match'] === '2'
          ? mockBrandingSettings({ productName: 'My name', resourceVersion: '3' })
          : refusal(
              409,
              'the branding settings were changed since they were loaded; reload them and try again',
            ),
      ),
    );
    interceptGet(mockBrandingSettings({ productName: 'Their name', resourceVersion: '2' }));
    brandingSettings.findSaveButton().click();
    brandingSettings
      .findSaveError()
      .should('contain.text', 'The branding settings were changed since they were loaded');
    brandingSettings.findInput('productName').should('have.value', 'My name');
    brandingSettings.findLoadStoredButton().click();
    brandingSettings.findInput('productName').should('have.value', 'Their name');
    brandingSettings.findSaveError().should('not.exist');

    brandingSettings.findInput('productName').clear().type('My name');
    brandingSettings.findSaveButton().click();
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
  });

  it('should ask before leaving with unsaved edits, also while a save runs', () => {
    interceptGet();
    brandingSettings.visit();
    leave();
    cy.location('pathname').should('not.equal', '/settings/branding');

    cy.go('back');
    brandingSettings.findInput('productName').clear().type('Other name');
    appChrome.findDarkThemeToggle().click();
    cy.get('html').should('have.class', 'pf-v6-theme-dark');
    cy.go('forward');
    brandingSettings.findStayOnPageButton().click();
    cy.location('pathname').should('equal', '/settings/branding');
    brandingSettings.findInput('productName').should('have.value', 'Other name');
    leave();
    brandingSettings.findLeavePageButton().click();
    cy.location('pathname').should('not.equal', '/settings/branding');

    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      { delay: 2000, body: mockBrandingSettings({ productName: 'Other name' }) },
    );
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().click();
    leave();
    brandingSettings.findNavigationBlockerModal().should('exist');
    cy.location('pathname').should('equal', '/settings/branding');
    // Once the save is done, nothing is lost and the page is left.
    cy.location('pathname').should('not.equal', '/settings/branding');
    brandingSettings.findNavigationBlockerModal().should('not.exist');
  });

  it('should reset after a confirmation, also when the first try is refused', () => {
    interceptGet();
    cy.intercept(
      { method: 'DELETE', pathname: BRANDING_PATH },
      refusal(403, 'insufficient permissions for this operation'),
    );
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');

    brandingSettings.findResetButton().click();
    resetBrandingModal
      .find()
      .should('contain.text', 'all logos and browser icons will be removed')
      .and('contain.text', 'Your unsaved changes on this page will be lost.')
      .testA11y();
    resetBrandingModal.findCancelButton().type('{esc}');
    resetBrandingModal.find().should('not.exist');
    brandingSettings.findResetButton().should('be.focused');
    brandingSettings.findInput('productName').should('have.value', 'Other name');

    brandingSettings.findResetButton().click();
    resetBrandingModal.findConfirmButton().click();
    resetBrandingModal
      .findError()
      .should('contain.text', 'The branding was not reset')
      .and('contain.text', 'Insufficient permissions for this operation.');
    resetBrandingModal.findErrorMessage().should('be.focused');
    resetBrandingModal.find().testA11y();

    cy.intercept({ method: 'DELETE', pathname: BRANDING_PATH }, { statusCode: 204, delay: 500 }).as(
      'resetBranding',
    );
    interceptGet(mockEmptyBrandingSettings('2'));
    resetBrandingModal.findConfirmButton().dblclick();
    cy.wait('@resetBranding').then(({ request }) => {
      expect(request.headers['if-match']).to.equal('123456');
    });
    resetBrandingModal.find().should('not.exist');
    toastNotifications.findToastNotification(0).should('contain.text', 'Default branding restored');
    TEXT_FIELDS.forEach((name) => brandingSettings.findInput(name).should('have.value', ''));
    brandingSettings.findResetButton().should('be.disabled');
    brandingSettings.findTitle().should('be.focused');
    cy.get('@resetBranding.all').should('have.length', 1);

    leave();
    brandingSettings.findNavigationBlockerModal().should('not.exist');
    cy.location('pathname').should('not.equal', '/settings/branding');
  });

  it('should show no form without access, without the settings API and after a load error', () => {
    interceptGet(refusal(404, 'not found'));
    brandingSettings.visit();
    brandingSettings.findNotAvailable().should('contain.text', 'Branding cannot be changed here');
    brandingSettings.findSaveButton().should('not.exist');

    interceptGet(refusal(500, 'the server encountered a problem'));
    brandingSettings.visit();
    brandingSettings
      .findLoadError()
      .should('contain.text', 'Unable to load the branding settings')
      .and('contain.text', 'The server encountered a problem.');
    brandingSettings.findSaveButton().should('not.exist');

    asProjectAdminUser();
    interceptBrandingAccess(false);
    interceptGet().as('getBranding');
    brandingSettings.visit(false);
    pageNotfound.findPage().should('exist');
    cy.get('@getBranding.all').should('have.length', 0);
  });
});

describe('Branding settings files', () => {
  const { logoLight } = mockBrandingSettings().files;
  const DARK = logoLight && { ...logoLight, key: 'logo-dark.svg' };

  beforeEach(() => {
    asProductAdminUser();
    interceptBrandingAccess(true);
  });

  it('should show one logo for "Single" and two for "Dual", and lose none before a save', () => {
    interceptGet(mockBrandingSettings({ files: { logoLight, logoDark: DARK } }));
    brandingSettings.visit();
    cy.wait('@getStoredFile').its('request.url').should('contain', '/files/logoLight?v=');
    cy.wait('@getStoredFile').its('request.url').should('contain', '/files/logoDark?v=');
    brandingSettings.findPreview('logoLight').should(assertDrawn);
    brandingSettings.findPreview('logoDark').should(assertDrawn);
    brandingSettings
      .findPreviewBar('logoLight')
      .should('have.css', 'background-color', 'rgb(242, 242, 242)');
    brandingSettings
      .findPreviewBar('logoDark')
      .should('have.css', 'background-color', 'rgb(31, 31, 31)');

    cy.viewport(375, 700);
    assertNoOverlap('logoLight', 'logoDark');
    assertNoOverlap('logoDark', 'favicon');
    cy.viewport(1440, 900);

    // The arrow keys move between the two cards.
    brandingSettings.findLogoRadio('dashboard', 'dual').focus();
    cy.press(Cypress.Keyboard.Keys.LEFT);
    brandingSettings.findLogoRadio('dashboard', 'single').should('be.checked').and('be.focused');
    brandingSettings.findFileField('logoDark').should('not.exist');
    brandingSettings.findPreview('logoLight').should(assertDrawn);
    brandingSettings.findDarkLogoNote('dashboard').should('contain.text', 'removes the dark logo');
    brandingSettings.findSaveButton().should('be.enabled');
    cy.testA11y();

    brandingSettings.findLogoCard('dashboard', 'dual').click();
    brandingSettings.findFileName('logoDark').should('have.value', 'logo-dark.svg');
    brandingSettings.findDarkLogoNote('dashboard').should('not.exist');
    brandingSettings.findSaveButton().should('be.disabled');

    brandingSettings.findLogoCard('dashboard', 'single').click();
    interceptPut(mockBrandingSettings({ resourceVersion: '2' }));
    interceptGet(mockBrandingSettings({ resourceVersion: '2' }));
    brandingSettings.findSaveButton().click();
    expectSavedFiles([], ['logoDark']);
    brandingSettings.findDarkLogoNote('dashboard').should('not.exist');
    brandingSettings.visit();
    brandingSettings.findLogoRadio('dashboard', 'single').should('be.checked');
  });

  it('should save new files of every kind, and a dark logo alone', () => {
    interceptGet(mockEmptyBrandingSettings());
    interceptPut(mockBrandingSettings({ files: { logoDark: DARK } }));
    brandingSettings.visit();
    brandingSettings.findLogoCard('dashboard', 'dual').click();
    chooseFile('logoDark', 'dark.svg', SVG_LOGO);
    brandingSettings.findPreview('logoDark').should(assertDrawn).and('have.attr', 'src');
    brandingSettings.findPreviewBar('logoDark').should('have.class', 'm-dark');
    chooseFile('favicon', 'icon.PNG', PNG);
    brandingSettings.findPreview('favicon').should(assertDrawn);
    brandingSettings
      .findFileUpload('portalLogoLight')
      .selectFile({ fileName: 'portal.png', contents: PNG }, { action: 'drag-drop', force: true });
    brandingSettings.findPreview('portalLogoLight').should(assertDrawn);
    cy.testA11y();

    brandingSettings.findSaveButton().click();
    expectSavedFiles(['logoDark: dark.svg', 'favicon: icon.PNG', 'portalLogoLight: portal.png']);
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    brandingSettings.findFileName('logoDark').should('have.value', 'logo-dark.svg');
  });

  it('should save a product name without a logo, without a warning', () => {
    interceptGet(mockEmptyBrandingSettings());
    interceptPut(mockBrandingSettings({ productName: 'Example', files: {} }));
    brandingSettings.visit();
    brandingSettings.findInput('productName').type('Example');
    brandingSettings.findDarkLogoNote('dashboard').should('not.exist');
    brandingSettings.findFieldError('logoLight').should('not.exist');
    brandingSettings.findSaveButton().click();
    expectSavedFiles([]);
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    brandingSettings.findSaveError().should('not.exist');
  });

  it('should refuse a hostile or wrong file without a preview, a request or a frozen page', () => {
    interceptGet();
    interceptPut(mockBrandingSettings());
    brandingSettings.visit();
    // Every level draws the one before it ten times: a browser would draw 10^30 shapes.
    const levels = Array.from(
      { length: 30 },
      (_, i) => `<g id="l${i + 1}">${`<use href="#l${i}"/>`.repeat(10)}</g>`,
    );
    const nested = Array.from(
      { length: 15 },
      (_, i) => `<g id="n${i + 1}"><use href="#n${i}"/><use href="#n${i}"/></g>`,
    );
    const svgWith = (content: string) =>
      SVG_LOGO.replace('</svg>', () => `<g id="l0"/><g id="n0"/>${content}</svg>`);

    // The browser draws this second file too, without a url( in the first one.
    const innerSvg = SVG_LOGO.replace(
      '<svg ',
      () =>
        `<svg style="background-image:image-set('data:image/svg+xml,${encodeURIComponent(
          svgWith(nested.join('')),
        )}' 1x)" `,
    );

    (
      [
        ['many.svg', svgWith(levels.join('')), 'more than 32 <use> elements'],
        ['chain.svg', svgWith(nested.join('')), 'points to content holding another <use>'],
        ['inner.svg', innerSvg, 'may not contain scripts, event handlers, external references'],
        ['text.svg', 'Only text', 'the file is not a readable SVG image'],
        ['empty.png', '', 'the file is empty'],
        ['large.png', 'x'.repeat(131073), 'the file is larger than 128 KiB'],
        ['photo.jpg', PNG, 'the file type is not allowed; use .svg, .png'],
      ] as const
    ).forEach(([name, contents, message]) => {
      chooseFile('logoLight', name, contents);
      brandingSettings
        .findFieldError('logoLight')
        .should('contain.text', 'Dashboard logo image: ')
        .and('contain.text', message);
      brandingSettings.findPreview('logoLight').should('not.exist');
      brandingSettings.findSaveButton().should('be.disabled');
    });
    cy.testA11y();
    cy.get('@saveBranding.all').should('have.length', 0);

    brandingSettings.findRemoveButton('logoLight').click();
    brandingSettings.findFieldError('logoLight').should('not.exist');
    brandingSettings.findFileName('logoLight').should('have.value', 'logo-light.svg');
    brandingSettings.findPreview('logoLight').should(assertDrawn);
  });

  it('should remove a stored file with a save, and bring it back on discard', () => {
    interceptGet();
    interceptPut(mockBrandingSettings({ files: {} }));
    brandingSettings.visit();
    brandingSettings.findRemoveButton('logoLight').click();
    brandingSettings.findFileName('logoLight').should('have.value', '').and('be.focused');
    brandingSettings.findPreview('logoLight').should('not.exist');
    brandingSettings.findDiscardButton().click();
    brandingSettings.findFileName('logoLight').should('have.value', 'logo-light.svg');

    brandingSettings.findRemoveButton('logoLight').click();
    brandingSettings.findSaveButton().click();
    expectSavedFiles([], ['logoLight']);
    brandingSettings.findFileName('logoLight').should('have.value', '');
    brandingSettings.findRemoveButton('logoLight').should('be.disabled');
  });

  it('should show a refusal of the server on the file it names', () => {
    interceptGet(mockEmptyBrandingSettings());
    interceptPut(
      refusal(400, 'favicon: the file is not a PNG image; upload another file or remove it'),
    );
    brandingSettings.visit();
    chooseFile('favicon', 'icon.png', 'not a picture');
    brandingSettings.findSaveButton().click();
    brandingSettings
      .findFieldError('favicon')
      .should(
        'contain.text',
        'Dashboard tab icon: the file is not a PNG image; upload another file or remove it.',
      );
    brandingSettings.findFileName('favicon').should('be.focused').and('have.value', 'icon.png');
    brandingSettings.findSaveError().should('not.exist');
    cy.testA11y();
    brandingSettings.findDiscardButton().click();
    brandingSettings.findFieldError('favicon').should('not.exist');
    brandingSettings.findFileName('favicon').should('have.value', '');
  });
});
