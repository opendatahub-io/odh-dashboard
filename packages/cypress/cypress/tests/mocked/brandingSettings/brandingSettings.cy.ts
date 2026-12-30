import { mockPageBranding } from '@odh-dashboard/ui-core/__mocks__/mockPageBranding';
import {
  mockBrandingSettings,
  mockEmptyBrandingSettings,
} from '@odh-dashboard/internal/__mocks__/mockBrandingSettings';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { appChrome } from '../../../pages/appChrome';
import { brandingSettings, resetBrandingModal } from '../../../pages/brandingSettings';
import { toastNotifications } from '../../../pages/components/ToastNotifications';
import { pageNotfound } from '../../../pages/pageNotFound';
import { interceptBrandLogos, interceptPageBranding } from '../../../utils/brandingUtils';
import { asProductAdminUser, asProjectAdminUser } from '../../../utils/mockUsers';
import { SelfSubjectAccessReviewModel } from '../../../utils/models';

const BRANDING_PATH = '/core-bff/api/v1/branding/settings';
const TEXT_FIELDS = ['productName', 'portalName', 'aboutText'];
const CONFLICT = {
  statusCode: 409,
  body: {
    error: {
      code: 'CONFLICT',
      message:
        'the branding settings were changed since they were loaded; reload them and try again',
    },
  },
};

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

const interceptGet = (settings = mockBrandingSettings()) =>
  cy.intercept({ method: 'GET', pathname: BRANDING_PATH }, settings);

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

/** Marks the open page, so that a reload can be noticed. */
const markPage = () =>
  cy.window().then((win) => {
    Object.assign(win, { brandingPageMark: true });
  });

describe('Branding settings', () => {
  beforeEach(() => {
    asProductAdminUser();
    interceptBrandingAccess(true);
  });

  it('should show the stored text in two sections with help', () => {
    interceptGet();
    brandingSettings.visit();

    brandingSettings
      .findDescription()
      .should(
        'have.text',
        'Customize the product name, logos, and browser icon. Any fields left blank will use default branding.',
      );
    brandingSettings
      .findSection('dashboard')
      .should('contain.text', 'Text and identity')
      .within(() => {
        brandingSettings.findInput('productName').should('have.value', 'Example AI Cloud');
        brandingSettings
          .findInput('aboutText')
          .should('have.value', 'Contact the platform team for access.');
      });
    brandingSettings
      .findSection('portal')
      .should(
        'contain.text',
        'The portal inherits any values defined for the dashboard unless specified below.',
      )
      .and('contain.text', 'Text and identity')
      .within(() => {
        brandingSettings.findInput('portalName').should('have.value', 'Example Model Portal');
      });
  });

  it('should open one help popover at a time and give focus back', () => {
    interceptGet();
    brandingSettings.visit();

    brandingSettings.findSectionHelp('dashboard').focus();
    brandingSettings.findSectionHelp('dashboard').type('{enter}');
    brandingSettings
      .findSectionHelpContent('dashboard')
      .should('contain.text', 'These settings change how this dashboard')
      .and('contain.text', 'the Models-as-a-Service portal is a separate one');
    brandingSettings.findSectionHelpCloseButton('dashboard').should('be.focused');

    brandingSettings.findSectionHelp('portal').click();
    brandingSettings.findSectionHelpContent('dashboard').should('not.exist');
    brandingSettings
      .findSectionHelpContent('portal')
      .should('contain.text', 'Ask your platform administrator for its address.')
      .and('contain.text', 'The portal does not show the About text.');
    brandingSettings.findSectionHelpCloseButton('portal').should('be.focused').type('{esc}');
    brandingSettings.findSectionHelpContent('portal').should('not.exist');
    brandingSettings.findSectionHelp('portal').should('be.focused');

    brandingSettings.findSectionHelp('dashboard').click();
    brandingSettings.findSectionHelpCloseButton('dashboard').click();
    brandingSettings.findSectionHelpContent('dashboard').should('not.exist');
    brandingSettings.findSectionHelp('dashboard').should('be.focused');
  });

  it('should keep the actions visible without scrolling at any width', () => {
    const assertActionsSeen = () => {
      brandingSettings.findSaveButton().should(assertSeen);
      brandingSettings.findDiscardButton().should(assertSeen);
      brandingSettings.findResetButton().should(assertSeen);
    };

    cy.viewport(1280, 600);
    interceptGet();
    brandingSettings.visit();
    brandingSettings.findInput('portalName').should(($input) => {
      const { bottom } = $input[0].getBoundingClientRect();
      expect(bottom, 'the form is longer than the window').to.be.greaterThan(600);
    });
    // With an edit all three buttons are on.
    brandingSettings.findInput('productName').clear().type('Other name');
    assertActionsSeen();
    brandingSettings.findFieldHelper('portalName').scrollIntoView();
    brandingSettings.findFieldHelper('portalName').should(assertSeen);
    assertActionsSeen();

    cy.viewport(375, 700);
    assertActionsSeen();
  });

  it('should fit a narrow window and one at 400% zoom', () => {
    cy.viewport(320, 700);
    interceptGet();
    brandingSettings.visit();
    appChrome.findMainContent().should(($main) => {
      const tooWide = Array.from($main[0].querySelectorAll('*')).filter(
        (element) => element.getBoundingClientRect().right > 320,
      );
      expect(tooWide).to.deep.equal([]);
    });

    cy.viewport(360, 225);
    brandingSettings.findInput('productName').scrollIntoView();
    brandingSettings.findInput('productName').should(assertSeen);
    brandingSettings.findResetButton().scrollIntoView();
    brandingSettings.findResetButton().should(assertSeen);
  });

  it('should keep the edits when the theme changes', () => {
    interceptGet();
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    appChrome.findDarkThemeToggle().click();
    cy.get('html').should('have.class', 'pf-v6-theme-dark');
    brandingSettings.findInput('productName').should('have.value', 'Other name');
    brandingSettings.findSaveButton().should('be.enabled');
  });

  it('should stay on the page on Enter and keep a pasted name on one line', () => {
    interceptGet();
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, mockBrandingSettings()).as(
      'saveBranding',
    );
    brandingSettings.visit();
    markPage();
    brandingSettings.findInput('productName').clear().type('Other name{enter}');
    brandingSettings.findInput('productName').should('have.value', 'Other name');
    cy.location('pathname').should('equal', '/settings/branding');
    cy.location('search').should('equal', '');

    brandingSettings.findInput('portalName').clear();
    brandingSettings.findInput('portalName').then(($input) => {
      // Goes through the browser's own editing, as a paste does.
      $input[0].ownerDocument.execCommand('insertText', false, 'One\nTwo');
    });
    brandingSettings
      .findInput('portalName')
      .invoke('val')
      .should('match', /^One ?Two$/);
    brandingSettings.findFieldError('portalName').should('not.exist');

    cy.window().should('have.property', 'brandingPageMark', true);
    cy.get('@saveBranding.all').should('have.length', 0);
  });

  it('should load a brand that has only one of the names', () => {
    interceptGet({ ...mockEmptyBrandingSettings('7'), productName: 'Example AI Cloud' });
    brandingSettings.visit();
    brandingSettings.findInput('portalName').should('have.value', '');
    brandingSettings.findResetButton().should('be.enabled');

    interceptGet({ ...mockEmptyBrandingSettings('7'), portalName: 'Example Model Portal' });
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, mockBrandingSettings()).as(
      'saveBranding',
    );
    brandingSettings.visit();
    brandingSettings.findInput('productName').should('have.value', '');
    brandingSettings.findResetButton().should('be.enabled');
    brandingSettings.findInput('portalName').clear().type('Other portal');
    brandingSettings.findSaveButton().click();
    cy.wait('@saveBranding').then(({ request }) => {
      expect(multipartParts(request.body)).to.deep.equal({
        productName: '',
        portalName: 'Other portal',
        aboutText: '',
      });
    });
  });

  it('should say that branding cannot be changed where the settings API is missing', () => {
    cy.intercept({ method: 'GET', pathname: BRANDING_PATH }, refusal(404, 'not found'));
    brandingSettings.visit();
    brandingSettings.findNotAvailable().should('contain.text', 'Branding cannot be changed here');
    brandingSettings.findSaveButton().should('not.exist');
  });

  it('should show the reason of any other load error', () => {
    [
      {
        response: refusal(403, 'insufficient permissions for this operation'),
        reason: 'Insufficient permissions for this operation.',
      },
      {
        response: refusal(500, 'the server encountered a problem'),
        reason: 'The server encountered a problem.',
      },
      { response: { statusCode: 502, body: '' }, reason: 'The server did not answer. Try again.' },
    ].forEach(({ response, reason }) => {
      cy.intercept({ method: 'GET', pathname: BRANDING_PATH }, response);
      brandingSettings.visit();
      brandingSettings
        .findLoadError()
        .should('contain.text', 'Unable to load the branding settings')
        .and('contain.text', reason);
      brandingSettings.findSaveButton().should('not.exist');
    });
  });

  it('should show an error on a field over its limit and put the stored values back', () => {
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

    brandingSettings
      .findInput('aboutText')
      .clear()
      .invoke('val', 'a'.repeat(1000))
      .type('a', { delay: 0 });
    brandingSettings
      .findFieldError('aboutText')
      .should('contain.text', 'About text must be at most 1,000 characters.');
    brandingSettings
      .findFieldHelper('aboutText')
      .should('contain.text', '1,001 / 1,000 characters');
    brandingSettings.findSaveButton().should('be.disabled');

    brandingSettings.findDiscardButton().should('have.text', 'Discard changes').click();
    brandingSettings.findInput('productName').should('have.value', 'Example AI Cloud');
    brandingSettings
      .findInput('aboutText')
      .should('have.value', 'Contact the platform team for access.');
    brandingSettings.findFieldError('aboutText').should('not.exist');
    brandingSettings.findDiscardButton().should('be.disabled');
    brandingSettings.findTitle().should('be.focused');
  });

  it('should save a cleared form and keep the files, then confirm it without a reload', () => {
    interceptGet();
    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      {
        // The delay leaves time to see the form while the save runs.
        delay: 500,
        body: mockBrandingSettings({
          productName: '',
          portalName: '',
          aboutText: '',
          resourceVersion: '2',
        }),
      },
    ).as('saveBranding');
    brandingSettings.visit();
    markPage();

    TEXT_FIELDS.forEach((name) => {
      brandingSettings.findInput(name).clear();
      brandingSettings.findFieldError(name).should('not.exist');
    });
    const defaultName = Cypress.env('ODH_PRODUCT_NAME');
    brandingSettings.findInput('productName').should('have.attr', 'placeholder', defaultName);
    brandingSettings.findInput('portalName').should('have.attr', 'placeholder', defaultName);

    brandingSettings.findSaveButton().should('be.enabled').click();
    // Focus stays on the button until the title gets it.
    brandingSettings
      .findSaveButton()
      .should('have.attr', 'aria-disabled', 'true')
      .and('be.focused');
    brandingSettings.findInput('productName').should('be.disabled');

    cy.wait('@saveBranding').then(({ request }) => {
      expect(request.headers['if-match']).to.equal('123456');
      expect(request.headers).not.to.have.property('if-none-match');
      expect(request.headers['content-type']).to.contain('multipart/form-data');
      expect(multipartParts(request.body)).to.deep.equal({
        productName: '',
        portalName: '',
        aboutText: '',
      });
    });
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    brandingSettings.findSaveButton().should('be.disabled');
    // Only the logo is stored now, so there is still something to reset.
    brandingSettings.findResetButton().should('be.enabled');
    cy.window().should('have.property', 'brandingPageMark', true);
  });

  it('should send every untouched field and no file changes with the first save', () => {
    interceptGet({ ...mockBrandingSettings(), resourceVersion: '' });
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, mockBrandingSettings()).as(
      'saveBranding',
    );
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().click();

    cy.wait('@saveBranding').then(({ request }) => {
      expect(request.headers['if-none-match']).to.equal('*');
      expect(request.headers).not.to.have.property('if-match');
      expect(multipartParts(request.body)).to.deep.equal({
        productName: 'Other name',
        portalName: 'Example Model Portal',
        aboutText: 'Contact the platform team for access.',
      });
    });
  });

  it('should send one request for a double click and move focus to the title', () => {
    interceptGet();
    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      { delay: 500, body: mockBrandingSettings({ productName: 'Other name' }) },
    ).as('saveBranding');
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().dblclick();
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    cy.get('@saveBranding.all').should('have.length', 1);
    brandingSettings.findTitle().should('be.focused');
  });

  it('should keep the edits and allow another save after a failure', () => {
    interceptGet();
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');

    [
      {
        response: refusal(403, 'your account is not allowed to change the brand settings'),
        message: 'Your account is not allowed to change the brand settings.',
      },
      {
        response: refusal(413, 'the request is larger than 1 MiB'),
        message: 'The request is larger than 1 MiB.',
      },
      {
        response: refusal(500, 'the server encountered a problem'),
        message: 'The server encountered a problem.',
      },
      {
        response: { statusCode: 504, body: '' },
        message: 'The server did not answer. Try again.',
      },
      {
        response: { forceNetworkError: true },
        message: 'The server did not answer. Try again.',
      },
    ].forEach(({ response, message }) => {
      cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, response);
      brandingSettings.findSaveButton().click();
      brandingSettings.findSaveError().should('contain.text', message).and('be.focused');
      brandingSettings.findInput('productName').should('have.value', 'Other name');
      brandingSettings.findSaveButton().should('be.enabled');
    });

    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      mockBrandingSettings({ productName: 'Other name' }),
    );
    brandingSettings.findSaveButton().click();
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    brandingSettings.findSaveError().should('not.exist');
  });

  it('should not ask for a light logo next to a stored dark logo', () => {
    const { logoLight } = mockBrandingSettings().files;
    interceptGet(mockBrandingSettings({ files: { logoDark: logoLight } }));
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, mockBrandingSettings()).as(
      'saveBranding',
    );
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().should('be.enabled').click();
    cy.wait('@saveBranding');
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
  });

  it('should show a server refusal on its field and move focus there', () => {
    interceptGet();
    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      refusal(400, 'portalName: must not contain <, > or control characters'),
    ).as('saveBranding');
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().click();
    cy.wait('@saveBranding');

    brandingSettings
      .findFieldError('portalName')
      .should('contain.text', 'Portal name must not contain <, > or control characters.');
    brandingSettings.findInput('portalName').should('be.focused');
    brandingSettings.findSaveError().should('not.exist');
    brandingSettings.findInput('productName').should('have.value', 'Other name');
  });

  it('should show a refusal about a file that is not on the page in a summary', () => {
    interceptGet();
    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      refusal(400, 'logoDark: the file is not an accepted SVG'),
    ).as('saveBranding');
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().click();
    cy.wait('@saveBranding');

    brandingSettings
      .findSaveError()
      .should('contain.text', 'The branding settings were not saved')
      .and('contain.text', 'Dashboard dark logo image: the file is not an accepted SVG.')
      .and('be.focused');
    brandingSettings.findLoadStoredButton().should('not.exist');
    cy.testA11y();
  });

  it('should load the values of another session after a conflict and then save', () => {
    let current = mockBrandingSettings({ resourceVersion: '1' });
    cy.intercept({ method: 'GET', pathname: BRANDING_PATH }, (req) => req.reply(current));
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, (req) => {
      if (req.headers['if-match'] !== current.resourceVersion) {
        req.reply(CONFLICT);
        return;
      }
      const { productName } = multipartParts(req.body);
      current = mockBrandingSettings({ productName, resourceVersion: '3' });
      req.reply(current);
    }).as('saveBranding');

    brandingSettings.visit();
    brandingSettings
      .findInput('productName')
      .clear()
      .type('My name')
      .then(() => {
        // Another session saves first.
        current = mockBrandingSettings({ productName: 'Their name', resourceVersion: '2' });
      });
    brandingSettings.findSaveButton().click();
    cy.wait('@saveBranding');

    brandingSettings
      .findSaveError()
      .should('contain.text', 'The branding settings were changed since they were loaded')
      .and('be.focused');
    brandingSettings.findInput('productName').should('have.value', 'My name');

    brandingSettings.findLoadStoredButton().click();
    brandingSettings.findInput('productName').should('have.value', 'Their name');
    brandingSettings.findSaveError().should('not.exist');

    brandingSettings.findInput('productName').clear().type('My name');
    brandingSettings.findSaveButton().click();
    cy.wait('@saveBranding').then(({ request }) => {
      expect(request.headers['if-match']).to.equal('2');
    });
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    brandingSettings.findInput('productName').should('have.value', 'My name');
  });

  it('should load the stored values once for a double click and keep what is typed after it', () => {
    interceptGet();
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, CONFLICT);
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('My name');
    brandingSettings.findSaveButton().click();
    cy.intercept(
      { method: 'GET', pathname: BRANDING_PATH },
      { delay: 500, body: mockBrandingSettings({ productName: 'Their name' }) },
    ).as('loadStored');
    brandingSettings.findLoadStoredButton().dblclick();
    brandingSettings.findInput('productName').should('have.value', 'Their name').type(' again');
    cy.get('@loadStored.all').should('have.length', 1);
    brandingSettings.findInput('productName').should('have.value', 'Their name again');
  });

  it('should ask before leaving with unsaved edits only', () => {
    interceptGet();
    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      mockBrandingSettings({ productName: 'Other name' }),
    );
    brandingSettings.visit();
    leave();
    brandingSettings.findNavigationBlockerModal().should('not.exist');
    cy.location('pathname').should('not.equal', '/settings/branding');

    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    leave();
    brandingSettings.findStayOnPageButton().click();
    brandingSettings.findNavigationBlockerModal().should('not.exist');
    brandingSettings.findInput('productName').should('have.value', 'Other name');
    leave();
    brandingSettings.findLeavePageButton().click();
    cy.location('pathname').should('not.equal', '/settings/branding');

    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().click();
    toastNotifications.findToastNotification(0).should('contain.text', 'Branding settings saved');
    leave();
    brandingSettings.findNavigationBlockerModal().should('not.exist');
    cy.location('pathname').should('not.equal', '/settings/branding');
  });

  it('should ask before the browser goes forward with unsaved edits', () => {
    interceptGet();
    brandingSettings.visit();
    leave();
    cy.location('pathname').should('not.equal', '/settings/branding');
    cy.go('back');
    brandingSettings.findInput('productName').clear().type('Other name');
    cy.go('forward');
    brandingSettings.findStayOnPageButton().click();
    cy.location('pathname').should('equal', '/settings/branding');
    brandingSettings.findInput('productName').should('have.value', 'Other name');
  });

  it('should ask before leaving during a save and leave once it is done', () => {
    interceptGet();
    cy.intercept(
      { method: 'PUT', pathname: BRANDING_PATH },
      { delay: 2000, body: mockBrandingSettings({ productName: 'Other name' }) },
    ).as('saveBranding');
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findSaveButton().click();
    leave();
    brandingSettings.findNavigationBlockerModal().should('exist');
    cy.location('pathname').should('equal', '/settings/branding');
    cy.wait('@saveBranding');
    brandingSettings.findNavigationBlockerModal().should('not.exist');
    cy.location('pathname').should('not.equal', '/settings/branding');
  });

  it('should reset after a confirmation without a reload', () => {
    let isReset = false;
    cy.intercept({ method: 'GET', pathname: BRANDING_PATH }, (req) =>
      req.reply(isReset ? mockEmptyBrandingSettings('2') : mockBrandingSettings()),
    );
    cy.intercept({ method: 'DELETE', pathname: BRANDING_PATH }, (req) => {
      isReset = true;
      req.reply({ statusCode: 204, delay: 500 });
    }).as('resetBranding');
    brandingSettings.visit();
    markPage();

    brandingSettings.findResetButton().should('have.text', 'Reset to default branding').click();
    resetBrandingModal
      .find()
      .should('contain.text', 'all logos and browser icons will be removed')
      .testA11y();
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
    cy.window().should('have.property', 'brandingPageMark', true);

    // The next save works on the version the page read after the reset.
    cy.intercept({ method: 'PUT', pathname: BRANDING_PATH }, mockBrandingSettings()).as(
      'saveBranding',
    );
    brandingSettings.findInput('productName').type('Other name');
    brandingSettings.findSaveButton().click();
    cy.wait('@saveBranding').then(({ request }) => {
      expect(request.headers['if-match']).to.equal('2');
    });
  });

  it('should show the stock logo when the theme changes after a reset without a reload', () => {
    const logoLight = '/branding/logo-light.svg?v=0123456789abcdef';
    const logoDark = '/branding/logo-dark.svg?v=fedcba9876543210';
    interceptPageBranding(mockPageBranding({ logoLight, logoDark }), '/settings/branding');
    interceptBrandLogos();
    interceptGet();
    cy.intercept({ method: 'DELETE', pathname: BRANDING_PATH }, { statusCode: 204 });
    brandingSettings.visit();
    appChrome.findLightThemeToggle().click();
    appChrome.findMastheadLogo().should('have.attr', 'src', logoLight);

    cy.intercept({ method: 'GET', pathname: '/branding/*' }, { statusCode: 404 });
    brandingSettings.findResetButton().click();
    resetBrandingModal.findConfirmButton().click();
    toastNotifications.findToastNotification(0).should('contain.text', 'Default branding restored');

    // The page still has the removed brand and asks for its dark logo, which was never loaded.
    appChrome.findDarkThemeToggle().click();
    appChrome
      .findMastheadLogo()
      .should('have.attr', 'src')
      .and('contain', '/images/odh-logo-dark-theme.svg');
    appChrome
      .findMastheadLogo()
      .should(($logo) => expect($logo.prop('naturalWidth')).to.be.greaterThan(0));
  });

  it('should keep the edits and give focus back when the reset dialog is closed', () => {
    interceptGet();
    cy.intercept({ method: 'DELETE', pathname: BRANDING_PATH }, { statusCode: 204 }).as(
      'resetBranding',
    );
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');

    [
      () => resetBrandingModal.findCancelButton().click(),
      () => resetBrandingModal.findCloseButton().click(),
      () => resetBrandingModal.findCancelButton().type('{esc}'),
    ].forEach((close) => {
      brandingSettings.findResetButton().click();
      resetBrandingModal.find().should(($modal) => {
        const [modal] = $modal;
        expect(modal.contains(modal.ownerDocument.activeElement)).to.equal(true);
      });
      close();
      resetBrandingModal.find().should('not.exist');
      brandingSettings.findResetButton().should('be.focused');
      brandingSettings.findInput('productName').should('have.value', 'Other name');
    });
    cy.get('@resetBranding.all').should('have.length', 0);
  });

  it('should drop unsaved edits with a reset and then leave without a question', () => {
    interceptGet();
    cy.intercept({ method: 'DELETE', pathname: BRANDING_PATH }, { statusCode: 204 });
    brandingSettings.visit();
    brandingSettings.findInput('productName').clear().type('Other name');
    brandingSettings.findResetButton().click();
    resetBrandingModal
      .find()
      .should('contain.text', 'Your unsaved changes on this page will be lost.');
    interceptGet(mockEmptyBrandingSettings('2'));
    resetBrandingModal.findConfirmButton().click();
    resetBrandingModal.find().should('not.exist');
    brandingSettings.findInput('productName').should('have.value', '');
    leave();
    brandingSettings.findNavigationBlockerModal().should('not.exist');
    cy.location('pathname').should('not.equal', '/settings/branding');
  });

  it('should show the error of a reset in the dialog', () => {
    interceptGet();
    cy.intercept(
      { method: 'DELETE', pathname: BRANDING_PATH },
      refusal(403, 'your account is not allowed to change the brand settings'),
    );
    brandingSettings.visit();
    brandingSettings.findResetButton().click();
    resetBrandingModal.findConfirmButton().click();
    resetBrandingModal
      .findError()
      .should('contain.text', 'The branding was not reset')
      .and('contain.text', 'Your account is not allowed to change the brand settings.');
    resetBrandingModal.findErrorMessage().should('be.focused');
    resetBrandingModal.find().testA11y();
    resetBrandingModal.findCancelButton().click();
    brandingSettings.findInput('productName').should('have.value', 'Example AI Cloud');
  });

  it('should enable a reset only when something is stored or the stored brand is invalid', () => {
    interceptGet(mockEmptyBrandingSettings());
    brandingSettings.visit();
    brandingSettings.findResetButton().should('be.disabled');

    interceptGet({
      ...mockEmptyBrandingSettings('7'),
      status: { state: 'Invalid', message: 'logoLight: the file is not an accepted SVG' },
    });
    brandingSettings.visit();
    brandingSettings.findResetButton().should('be.enabled');
  });
});

describe('Branding settings without access', () => {
  it('should show the not found page to a user who is not an administrator', () => {
    asProjectAdminUser();
    interceptBrandingAccess(false);
    interceptGet().as('getBranding');
    brandingSettings.visit(false);
    pageNotfound.findPage().should('exist');
    cy.get('@getBranding.all').should('have.length', 0);
  });
});

describe('Branding settings by keyboard', () => {
  beforeEach(() => {
    asProductAdminUser();
    interceptBrandingAccess(true);
  });

  it('should move through the page by keyboard in reading order, never behind the actions', () => {
    cy.viewport(1440, 900);
    interceptGet();
    brandingSettings.visit();
    cy.window().then((win) => {
      win.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), { capture: true });
    });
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
  });
});
