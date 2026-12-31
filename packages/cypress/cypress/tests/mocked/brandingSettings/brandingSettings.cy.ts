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

const interceptGet = (answer: object = mockBrandingSettings()) =>
  cy.intercept({ method: 'GET', pathname: BRANDING_PATH }, answer);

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
  expect(element.contains(onTop), 'is not covered').to.equal(true);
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
      () => brandingSettings.findSectionHelp('portal'),
      () => brandingSettings.findInput('portalName'),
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
    brandingSettings.findTitle().scrollIntoView();
    brandingSettings.findInput('portalName').should(($input) => {
      const { bottom } = $input[0].getBoundingClientRect();
      expect(bottom, 'the form is longer than the window').to.be.greaterThan(600);
    });
    assertActionsSeen();
    brandingSettings.findFieldHelper('portalName').scrollIntoView();
    brandingSettings.findFieldHelper('portalName').should(assertSeen);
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
