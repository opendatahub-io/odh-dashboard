/**
 * Covers the Data Connect Hub page-object helpers in JSDOM: wizard card selection, navigation
 * arguments (URL, feature flag, optional credentials), and the create-button lookup used by
 * multi-case suites. The fake Cypress chain implements only the methods under test, so no browser
 * or cluster is required.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { dataConnectHubConnectionsPage } from '../connectionsPage';

type FakeChain = {
  findAllByTestId: (pattern: RegExp | string) => FakeChain;
  filter: (callback: (index: number, element: HTMLElement) => boolean) => FakeChain;
  find: (selector: string) => FakeChain;
  click: () => FakeChain;
  should: (assertion: string) => FakeChain;
};

const createChain = (subject: Element | Element[], clicked: HTMLElement[]): FakeChain => {
  const elements = Array.isArray(subject) ? subject : [subject];
  const chain: FakeChain = {
    findAllByTestId(pattern) {
      const matches = elements.flatMap((element) =>
        Array.from(element.querySelectorAll<HTMLElement>('[data-testid]')).filter((candidate) => {
          const testId = candidate.dataset.testid ?? '';
          return typeof pattern === 'string' ? testId === pattern : pattern.test(testId);
        }),
      );
      return createChain(matches, clicked);
    },
    filter(callback) {
      return createChain(
        elements.filter((element, index) => callback(index, element as HTMLElement)),
        clicked,
      );
    },
    find(selector) {
      return createChain(
        elements.flatMap((element) => Array.from(element.querySelectorAll(selector))),
        clicked,
      );
    },
    click() {
      // Real Cypress fails the click when the selector matched nothing; mirror that so a missing
      // element cannot be asserted as a successful no-op.
      if (elements.length === 0) {
        throw new Error('cy.click() failed because no element matched the selector');
      }
      elements.forEach((element) => {
        if (element instanceof HTMLInputElement) {
          const radio = element;
          radio.checked = true;
        }
        clicked.push(element as HTMLElement);
      });
      return chain;
    },
    should(assertion) {
      if (elements.length === 0) {
        throw new Error(`No element found to satisfy "${assertion}"`);
      }
      const [target] = elements;
      if (assertion === 'be.checked') {
        expect((target as HTMLInputElement).checked).toBe(true);
      } else if (assertion === 'be.enabled') {
        expect((target as HTMLButtonElement).disabled).toBe(false);
      }
      return chain;
    },
  };
  return chain;
};

const installFakeCypress = (clicked: HTMLElement[]): void => {
  Object.assign(globalThis, {
    cy: {
      findByTestId: (testId: string) => {
        const element = document.querySelector(`[data-testid="${testId}"]`);
        if (!element) {
          throw new Error(`No element with data-testid "${testId}"`);
        }
        return createChain(element, clicked);
      },
    },
  });
};

const createConnectionTypeCard = (typeId: string, title: string) => {
  const card = document.createElement('div');
  card.dataset.testid = `${typeId}--ConnectionTypeCard`;
  const cardTitle = document.createElement('div');
  cardTitle.id = `${typeId}--ConnectionTypeCard-card-title`;
  cardTitle.textContent = title;
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.dataset.testid = `${typeId}--ConnectionTypeCard-select`;
  card.append(cardTitle, radio);
  return { card, radio };
};

let postgresRadio: HTMLInputElement;
let uriRadio: HTMLInputElement;

beforeEach(() => {
  document.body.innerHTML = '';
  const tearsheet = document.createElement('div');
  tearsheet.dataset.testid = 'create-connection-tearsheet';
  const postgres = createConnectionTypeCard('postgres-id', 'PostgreSQL');
  const uri = createConnectionTypeCard('uri-id', 'URI');
  postgresRadio = postgres.radio;
  uriRadio = uri.radio;
  const nextButton = document.createElement('button');
  nextButton.dataset.testid = 'connection-wizard-next';
  tearsheet.append(postgres.card, uri.card);
  document.body.append(tearsheet, nextButton);
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'cy');
});

describe('dataConnectHubConnectionsPage.selectConnectionType', () => {
  it('selects the radio for the requested card and verifies the wizard can advance', () => {
    const clicked: HTMLElement[] = [];
    installFakeCypress(clicked);

    dataConnectHubConnectionsPage.selectConnectionType('PostgreSQL');

    expect(clicked).toEqual([postgresRadio]);
    expect(postgresRadio.checked).toBe(true);
    expect(uriRadio.checked).toBe(false);
  });

  it('does not select a card whose title only contains the requested name', () => {
    installFakeCypress([]);

    expect(() => dataConnectHubConnectionsPage.selectConnectionType('Postgres')).toThrow(
      /cy\.click\(\) failed because no element matched the selector/,
    );
    expect(postgresRadio.checked).toBe(false);
    expect(uriRadio.checked).toBe(false);
  });
});

const renderPageTitle = (): void => {
  const title = document.createElement('h1');
  title.dataset.testid = 'app-page-title';
  document.body.append(title);
};

describe('dataConnectHubConnectionsPage navigation', () => {
  const captureVisits = (): Array<[string, unknown]> => {
    const visits: Array<[string, unknown]> = [];
    Object.assign(globalThis, {
      cy: {
        visitWithLogin: (url: string, credentials?: unknown) => {
          visits.push([url, credentials]);
        },
        findByTestId: (testId: string) =>
          createChain(document.querySelector(`[data-testid="${testId}"]`) ?? document.body, []),
      },
    });
    return visits;
  };

  beforeEach(() => {
    document.body.innerHTML = '';
    renderPageTitle();
  });

  it('opens the connections page with the project, dev flag, and credentials', () => {
    const visits = captureVisits();
    const credentials = { AUTH_TYPE: 'LDAP', USERNAME: 'tenant-user', PASSWORD: 'secret' };

    dataConnectHubConnectionsPage.visitConnections('reg-dch', credentials);

    expect(visits).toEqual([
      [
        '/ai-hub/connections/connections?project=reg-dch&devFeatureFlags=dataConnectHub=true',
        credentials,
      ],
    ]);
  });

  it('opens the connection types page and omits credentials when not supplied', () => {
    const visits = captureVisits();

    dataConnectHubConnectionsPage.visitConnectionTypes('reg-dch');

    expect(visits).toEqual([
      [
        '/ai-hub/connections/connection-types?project=reg-dch&devFeatureFlags=dataConnectHub=true',
        undefined,
      ],
    ]);
  });
});

describe('dataConnectHubConnectionsPage.findCreateConnectionButton', () => {
  const installGet = (clicked: HTMLElement[]): void => {
    Object.assign(globalThis, {
      cy: {
        get: (selector: string) =>
          createChain(Array.from(document.body.querySelectorAll(selector)), clicked),
      },
    });
  };

  const renderButton = (testId: string): HTMLElement => {
    const button = document.createElement('button');
    button.dataset.testid = testId;
    document.body.append(button);
    return button;
  };

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('resolves the empty-state button when the project has no connections', () => {
    const button = renderButton('connections-empty-state-create-button');
    const clicked: HTMLElement[] = [];
    installGet(clicked);

    dataConnectHubConnectionsPage.findCreateConnectionButton().click();

    expect(clicked).toEqual([button]);
  });

  it('resolves the toolbar button once the project has connections', () => {
    const button = renderButton('connections-toolbar-create-button');
    const clicked: HTMLElement[] = [];
    installGet(clicked);

    dataConnectHubConnectionsPage.findCreateConnectionButton().click();

    expect(clicked).toEqual([button]);
  });

  it('fails like Cypress when neither create button is rendered', () => {
    const clicked: HTMLElement[] = [];
    installGet(clicked);

    expect(() => dataConnectHubConnectionsPage.findCreateConnectionButton().click()).toThrow(
      /no element matched/,
    );
    expect(clicked).toEqual([]);
  });
});
