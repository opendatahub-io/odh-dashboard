import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';
import McpDeployPrerequisites from '~/odh/components/mcpDeployPrerequisites/McpDeployPrerequisites';
import {
  McpAccessState,
  McpPrerequisiteState,
  type McpDeployPrerequisitesStatus,
} from '~/odh/types/mcpDeploymentTypes';
import type { McpYamlEnvVars } from '~/odh/utils/mcpServerYaml';
import {
  mockMariadbMcpPrerequisites,
  mockMcpPrerequisiteConfigMap,
  mockMcpPrerequisiteSecret,
} from '~/__mocks__/mockMcpDeployment';

const { FOUND, MISSING, UNKNOWN } = McpPrerequisiteState;
const { ALLOWED, DENIED } = McpAccessState;

const variables = (prefix: string, count: number, required: boolean) =>
  Array.from({ length: count }, (_, i) => ({
    name: `${prefix}_${i + 1}`,
    description: `About ${prefix}_${i + 1}`,
    required,
  }));

const createdConfigMap = mockMcpPrerequisiteConfigMap;
const secret = mockMcpPrerequisiteSecret;
const serviceAccount = { required: true, suggestedName: 'mcp-viewer', hint: 'Needs view' };
const projectPrerequisites: McpPrerequisites = {
  serviceAccount,
  secrets: [secret],
  configMaps: [createdConfigMap],
};
const projectStatus = (
  serviceAccountState: McpPrerequisiteState,
  secretState: McpPrerequisiteState,
  configMapState: McpPrerequisiteState,
  configMapCreateAccess: McpAccessState = ALLOWED,
): McpDeployPrerequisitesStatus => ({
  serviceAccounts: [{ name: 'mcp-viewer', state: serviceAccountState }],
  secrets: [{ name: 'db-credentials', state: secretState }],
  configMaps: [{ name: 'server-config', state: configMapState }],
  configMapCreateAccess,
});

const environmentRows = () =>
  within(screen.getByTestId('mcp-deploy-prerequisites-environment'))
    .getAllByTestId(/^mcp-deploy-prerequisite-env-[A-Z_0-9]+$/)
    .map((row) => row.getAttribute('data-testid')?.replace('mcp-deploy-prerequisite-env-', ''));

describe('McpDeployPrerequisites', () => {
  it('should not show the prerequisites panel when the server has none', () => {
    render(<McpDeployPrerequisites prerequisites={{}} />);
    expect(screen.queryByTestId('mcp-deploy-prerequisites')).not.toBeInTheDocument();
  });

  it('should show a row the catalog gives no name as its label over its description', () => {
    render(
      <McpDeployPrerequisites prerequisites={{ customResources: ['A running Kafka cluster'] }} />,
    );

    expect(screen.getByTestId('mcp-deploy-prerequisite-resource-0')).toHaveTextContent(
      /^RequiredA running Kafka cluster$/,
    );
    expect(screen.getByTestId('mcp-deploy-prerequisite-resource-0-description')).toHaveTextContent(
      /^A running Kafka cluster$/,
    );
  });

  describe('environment variables shown at first', () => {
    it('should show every required variable when there are more than four', async () => {
      render(
        <McpDeployPrerequisites
          prerequisites={{
            environmentVariables: [...variables('OPT', 3, false), ...variables('REQ', 8, true)],
          }}
        />,
      );

      expect(environmentRows()).toEqual([
        'REQ_1',
        'REQ_2',
        'REQ_3',
        'REQ_4',
        'REQ_5',
        'REQ_6',
        'REQ_7',
        'REQ_8',
      ]);
      const toggle = screen.getByTestId('mcp-deploy-prerequisites-environment-toggle');
      expect(toggle).toHaveTextContent('Show 3 more');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      await userEvent.click(toggle);
      expect(environmentRows()).toHaveLength(11);
      expect(toggle).toHaveTextContent('Show less');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');

      await userEvent.click(toggle);
      expect(environmentRows()).toHaveLength(8);
    });

    it('should offer nothing more when every variable is required', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={{ environmentVariables: variables('REQ', 8, true) }}
        />,
      );

      expect(environmentRows()).toHaveLength(8);
      expect(
        screen.queryByTestId('mcp-deploy-prerequisites-environment-toggle'),
      ).not.toBeInTheDocument();
    });
  });

  describe('intro', () => {
    const intro = () => screen.getByTestId('mcp-deploy-prerequisites-intro');

    it('should not ask the user to set up a ConfigMap that deploying creates', () => {
      render(<McpDeployPrerequisites prerequisites={{ configMaps: [createdConfigMap] }} />);
      expect(intro()).toHaveTextContent(
        /^Deploying creates what this MCP server needs if the project does not have it yet\. Nothing has to be set up before deploying\.$/,
      );
    });
  });

  describe('variables the YAML may take from envFrom', () => {
    const prerequisites = {
      environmentVariables: [...variables('REQ', 3, true), ...variables('OPT', 1, false)],
    };
    const yamlEnvVars: McpYamlEnvVars = {
      set: ['REQ_1'],
      placeholders: ['REQ_2'],
      empty: [],
      hasEnvFrom: true,
    };
    const state = (name: string) =>
      screen.queryByTestId(`mcp-deploy-prerequisite-env-${name}-state`);

    it('should show no state for a variable that config.env does not list', () => {
      render(<McpDeployPrerequisites prerequisites={prerequisites} yamlEnvVars={yamlEnvVars} />);

      expect(state('REQ_1')).toHaveTextContent('Set');
      expect(state('REQ_2')).toHaveTextContent('Missing');
      expect(state('REQ_3')).not.toBeInTheDocument();
      expect(state('OPT_1')).not.toBeInTheDocument();
      expect(screen.getByTestId('mcp-deploy-prerequisite-env-REQ_3')).toHaveTextContent(
        /^REQ_3RequiredAbout REQ_3$/,
      );
    });
  });

  describe('popovers', () => {
    it('should name each link after its object', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={{
            secrets: [secret, { ...secret, name: 'other-credentials' }],
            configMaps: [createdConfigMap],
          }}
        />,
      );

      expect(
        screen.getByRole('button', { name: 'View create command for db-credentials' }),
      ).toHaveTextContent(/^View create command$/);
      expect(
        screen.getByRole('button', { name: 'View create command for other-credentials' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'View content of server-config' }),
      ).toHaveTextContent(/^View content$/);
    });

    it.each([
      [
        'View create command for db-credentials',
        'mcp-deploy-prerequisite-secret-db-credentials',
        'Create the Secret',
        'Run this in the selected project, with your own values in place of the examples.',
        'kubectl create secret generic db-credentials --from-literal=user=<USER>',
      ],
      [
        'View content of server-config',
        'mcp-deploy-prerequisite-configmap-server-config-content',
        'ConfigMap content',
        'Deploying creates the ConfigMap with this content.',
        'config.toml: |',
      ],
    ])(
      'should show the code behind "%s" in a popover, in a scroll region, ready to copy',
      async (name, testId, header, help, code) => {
        render(<McpDeployPrerequisites prerequisites={projectPrerequisites} />);
        expect(screen.queryByTestId(`${testId}-popover`)).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name }));
        const popover = await screen.findByTestId(`${testId}-popover`);
        expect(popover).toHaveTextContent(header);
        expect(popover).toHaveTextContent(help);
        // The code block only has this region when it is given a height limit.
        const scrollRegion = within(popover).getByTestId(`${testId}-scroll`);
        expect(scrollRegion).toHaveTextContent(code);
        expect(
          within(scrollRegion).queryByRole('button', { name: 'Copy to clipboard' }),
        ).not.toBeInTheDocument();
        expect(within(popover).getByTestId(`${testId}-copy`)).toBeInTheDocument();
      },
    );

    it('should keep the spaces and line breaks of a command as the catalog gives them', async () => {
      const command =
        'kubectl create secret generic db-credentials \\\n    --from-literal=user=<USER>';
      render(
        <McpDeployPrerequisites
          prerequisites={{ secrets: [{ ...secret, description: command }] }}
        />,
      );

      await userEvent.click(
        screen.getByRole('button', { name: 'View create command for db-credentials' }),
      );
      expect(
        await screen.findByTestId('mcp-deploy-prerequisite-secret-db-credentials-scroll'),
      ).toHaveTextContent(command, { normalizeWhitespace: false });
    });

    describe('a catalog description cut off after two lines', () => {
      const DESCRIPTION = 'mcp-deploy-prerequisite-service-account-description';
      // jsdom lays nothing out, so the heights say which text needs more than its two lines.
      const cutOff = (needsMoreLines: (text: string | null) => boolean) => {
        jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(36);
        jest
          .spyOn(Element.prototype, 'scrollHeight', 'get')
          .mockImplementation(function scrollHeight(this: Element) {
            return needsMoreLines(this.textContent) ? 54 : 36;
          });
      };
      // Longer than the tooltip's delay.
      const expectNoTooltip = () =>
        expect(screen.findByRole('tooltip', undefined, { timeout: 600 })).rejects.toThrow();

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('should show all of a description that is cut off in a tooltip, on hover and on focus', async () => {
        cutOff((text) => text === 'Needs view');
        render(<McpDeployPrerequisites prerequisites={{ serviceAccount }} />);
        const description = screen.getByTestId(DESCRIPTION);

        await userEvent.hover(description);
        expect(await screen.findByRole('tooltip')).toHaveTextContent(/^Needs view$/);
        await userEvent.unhover(description);
        await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());

        await userEvent.tab();
        expect(description).toHaveFocus();
        expect(await screen.findByRole('tooltip')).toHaveTextContent(/^Needs view$/);
      });

      it('should leave a description that fits as plain text, out of the tab order', async () => {
        cutOff(() => false);
        render(<McpDeployPrerequisites prerequisites={{ serviceAccount }} />);
        const description = screen.getByTestId(DESCRIPTION);

        expect(description).toHaveTextContent(/^Needs view$/);
        await userEvent.tab();
        expect(description).not.toHaveFocus();
        await userEvent.hover(description);
        await expectNoTooltip();
      });

      it("should never give the panel's own sentence a tooltip", async () => {
        cutOff(() => true);
        render(<McpDeployPrerequisites prerequisites={{ serviceAccount }} />);
        const note = screen.getByTestId('mcp-deploy-prerequisite-service-account-note');

        await userEvent.tab();
        expect(screen.getByTestId(DESCRIPTION)).toHaveFocus();
        await userEvent.tab();
        expect(note).not.toHaveFocus();
        await userEvent.hover(note);
        await expectNoTooltip();
      });
    });
  });

  describe('an object the catalog lists twice', () => {
    it('should give each of its rows the label from the one answer, under its own React key', () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      render(
        <McpDeployPrerequisites
          prerequisites={{
            secrets: [secret, secret],
            environmentVariables: [...variables('REQ', 1, true), ...variables('REQ', 1, true)],
          }}
          status={{
            serviceAccounts: [],
            configMaps: [],
            secrets: [{ name: 'db-credentials', state: FOUND }],
            configMapCreateAccess: McpAccessState.UNKNOWN,
          }}
        />,
      );

      const states = screen.getAllByTestId('mcp-deploy-prerequisite-secret-db-credentials-state');
      expect(states.map((state) => state.textContent)).toEqual(['Found', 'Found']);
      expect(screen.getAllByTestId('mcp-deploy-prerequisite-env-REQ_1')).toHaveLength(2);
      expect(consoleError.mock.calls.map((call) => String(call[0]))).toEqual([]);
      consoleError.mockRestore();
    });
  });

  describe('result for screen readers', () => {
    const summary = () => screen.getByTestId('mcp-deploy-prerequisites-status-summary');
    const panel = (status?: McpDeployPrerequisitesStatus, isCheckingStatus = false) => (
      <McpDeployPrerequisites
        prerequisites={projectPrerequisites}
        status={status}
        isCheckingStatus={isCheckingStatus}
      />
    );

    it('should say nothing while checking, then the result, and the new result when it changes', () => {
      const { rerender } = render(panel(undefined, true));
      expect(summary()).toHaveAttribute('aria-live', 'polite');
      expect(summary()).toHaveAttribute('aria-atomic', 'true');
      expect(summary()).toHaveClass('pf-v6-u-screen-reader');
      expect(summary()).toBeEmptyDOMElement();

      rerender(panel(projectStatus(FOUND, MISSING, FOUND)));
      expect(summary()).toHaveTextContent(
        /^Prerequisites in the selected project: 2 of 3 found, 1 missing\.$/,
      );

      rerender(panel(projectStatus(FOUND, FOUND, FOUND)));
      expect(summary()).toHaveTextContent(
        /^Prerequisites in the selected project: 3 of 3 found, 0 missing\.$/,
      );
    });

    it('should say nothing while the project is being checked, whatever answer is at hand', () => {
      render(panel(projectStatus(FOUND, MISSING, FOUND), true));
      expect(summary()).toBeEmptyDOMElement();
    });

    it('should leave the text alone when the same result comes in again', () => {
      const { rerender } = render(panel(projectStatus(FOUND, MISSING, UNKNOWN)));
      const text = summary().firstChild;
      expect(text).toHaveTextContent(
        'Prerequisites in the selected project: 1 of 3 found, 1 missing, 1 unknown.',
      );
      const changes: MutationRecord[] = [];
      const observer = new MutationObserver((records) => changes.push(...records));
      observer.observe(summary(), { childList: true, characterData: true, subtree: true });

      rerender(panel(projectStatus(FOUND, MISSING, UNKNOWN)));
      changes.push(...observer.takeRecords());
      observer.disconnect();

      expect(changes).toHaveLength(0);
      expect(summary().firstChild).toBe(text);
    });
  });

  it('should show the catalog hint as it is, with its own sentence apart', () => {
    render(<McpDeployPrerequisites prerequisites={{ serviceAccount }} />);

    expect(
      screen.getByTestId('mcp-deploy-prerequisite-service-account-description'),
    ).toHaveTextContent(/^Needs view$/);
    const note = screen.getByTestId('mcp-deploy-prerequisite-service-account-note');
    expect(note).toHaveTextContent(/^The MCP server runs as this service account\.$/);
    expect(
      screen.getByTestId('mcp-deploy-prerequisite-service-account-description'),
    ).not.toContainElement(note);
  });

  describe('objects in the selected project', () => {
    const SERVICE_ACCOUNT = 'mcp-deploy-prerequisite-service-account';
    const CONFIG_MAP = 'mcp-deploy-prerequisite-configmap-server-config';

    it('should show a missing service account and a ConfigMap the project already has', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={projectPrerequisites}
          status={projectStatus(MISSING, FOUND, FOUND)}
        />,
      );

      expect(screen.getByTestId(`${SERVICE_ACCOUNT}-state`)).toHaveTextContent('Missing');
      expect(screen.getByTestId(`${CONFIG_MAP}-state`)).toHaveTextContent('Found');
      expect(screen.getByTestId(`${CONFIG_MAP}-note`)).toHaveTextContent(
        /^The project already has it, so deploying uses it as is\.$/,
      );
    });

    it('should show a found service account', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={projectPrerequisites}
          status={projectStatus(FOUND, FOUND, MISSING)}
        />,
      );

      expect(screen.getByTestId(SERVICE_ACCOUNT)).toHaveTextContent(/^mcp-viewerRequiredFound/);
    });

    it.each([
      [
        'missing and the user may create ConfigMaps',
        projectStatus(FOUND, FOUND, MISSING),
        'Will be created',
        "Created with the catalog's default content when you deploy.",
        '2 of 2 found, 0 missing. 1 will be created when you deploy.',
      ],
      [
        'missing and the user may not create ConfigMaps',
        projectStatus(FOUND, FOUND, MISSING, DENIED),
        'Cannot be created',
        "You don't have permission to create ConfigMaps in this project.",
        '2 of 2 found, 0 missing. 1 cannot be created.',
      ],
      [
        'missing and the permission could not be checked',
        projectStatus(FOUND, FOUND, MISSING, McpAccessState.UNKNOWN),
        null,
        "Created with the catalog's default content if the project does not have it yet.",
        '2 of 3 found, 0 missing, 1 unknown.',
      ],
      [
        'not known to exist and the user may not create ConfigMaps',
        projectStatus(FOUND, FOUND, UNKNOWN, DENIED),
        null,
        "You don't have permission to create ConfigMaps in this project.",
        '2 of 3 found, 0 missing, 1 unknown.',
      ],
      [
        'not known to exist and the user may create ConfigMaps',
        projectStatus(FOUND, FOUND, UNKNOWN, ALLOWED),
        'Created if missing',
        "Created with the catalog's default content if the project does not have it yet.",
        '2 of 3 found, 0 missing, 1 unknown.',
      ],
    ])(
      'should give a ConfigMap that is %s a label, a note and a screen reader count that agree',
      (_name, status, label, note, summary) => {
        render(<McpDeployPrerequisites prerequisites={projectPrerequisites} status={status} />);

        expect(screen.getByTestId(CONFIG_MAP)).toHaveTextContent(
          new RegExp(`^server-config${label ?? ''}View content`),
        );
        expect(screen.queryByTestId(`${CONFIG_MAP}-state`)?.textContent ?? null).toBe(label);
        expect(screen.getByTestId(`${CONFIG_MAP}-note`).textContent).toBe(note);
        expect(screen.getByTestId('mcp-deploy-prerequisites-status-summary').textContent).toBe(
          `Prerequisites in the selected project: ${summary}`,
        );
      },
    );

    it("should show the catalog's description of a ConfigMap that deploying creates, with its own sentence under it", () => {
      render(
        <McpDeployPrerequisites
          prerequisites={projectPrerequisites}
          status={projectStatus(FOUND, FOUND, MISSING)}
        />,
      );

      const description = screen.getByTestId(`${CONFIG_MAP}-description`);
      const note = screen.getByTestId(`${CONFIG_MAP}-note`);
      expect(description).toHaveTextContent(/^Settings$/);
      expect(description.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('should show only its own sentence when the catalog does not describe the ConfigMap', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={{ configMaps: [{ ...createdConfigMap, description: '' }] }}
          status={projectStatus(FOUND, FOUND, MISSING)}
        />,
      );

      expect(screen.queryByTestId(`${CONFIG_MAP}-description`)).not.toBeInTheDocument();
      expect(screen.getByTestId(`${CONFIG_MAP}-note`)).toBeInTheDocument();
    });

    it('should warn that a missing ConfigMap cannot be created by a user who may not create ConfigMaps', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={projectPrerequisites}
          status={projectStatus(FOUND, FOUND, MISSING, DENIED)}
        />,
      );

      expect(screen.getByTestId(`${CONFIG_MAP}-state`)).toHaveClass('pf-m-warning');
      expect(screen.getByTestId(`${CONFIG_MAP}-view-content`)).toBeInTheDocument();
    });

    it('should say "Created if missing" while no project is selected, and nothing of a project that gave no answer', () => {
      const { rerender } = render(<McpDeployPrerequisites prerequisites={projectPrerequisites} />);
      expect(screen.getByTestId(`${CONFIG_MAP}-state`)).toHaveTextContent(/^Created if missing$/);
      expect(screen.getByTestId(`${CONFIG_MAP}-note`)).toHaveTextContent(
        /^Created with the catalog's default content if the project does not have it yet\.$/,
      );

      rerender(<McpDeployPrerequisites prerequisites={projectPrerequisites} isProjectSelected />);
      expect(screen.queryByTestId(`${CONFIG_MAP}-state`)).not.toBeInTheDocument();
      expect(screen.getByTestId(`${CONFIG_MAP}-note`)).toHaveTextContent(
        /^Created with the catalog's default content if the project does not have it yet\.$/,
      );
    });

    it('should say it is checking a ConfigMap that deploying creates, whatever the user may create', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={projectPrerequisites}
          isCheckingStatus
          isProjectSelected
        />,
      );

      expect(screen.getByTestId(`${CONFIG_MAP}-checking`)).toHaveTextContent(/^Checking$/);
      expect(screen.queryByTestId(`${CONFIG_MAP}-state`)).not.toBeInTheDocument();
    });

    it('should not offer the default content of a ConfigMap the project already has', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={projectPrerequisites}
          status={projectStatus(FOUND, FOUND, FOUND)}
        />,
      );

      expect(screen.queryByTestId(`${CONFIG_MAP}-view-content`)).not.toBeInTheDocument();
    });

    it('should show only the requirements when the status is unknown', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={projectPrerequisites}
          status={{
            serviceAccounts: [{ name: 'mcp-viewer', state: UNKNOWN }],
            configMaps: [],
            secrets: [],
            configMapCreateAccess: ALLOWED,
          }}
        />,
      );

      expect(screen.queryByTestId(`${SERVICE_ACCOUNT}-state`)).not.toBeInTheDocument();
      expect(screen.getByTestId(`${CONFIG_MAP}-state`)).toHaveTextContent('Created if missing');
    });
  });

  describe('grouped prerequisites', () => {
    const mariadb: McpPrerequisites = mockMariadbMcpPrerequisites;
    const secretStatus = (
      ...secrets: McpDeployPrerequisitesStatus['secrets']
    ): McpDeployPrerequisitesStatus => ({
      serviceAccounts: [],
      configMaps: [],
      secrets,
      configMapCreateAccess: McpAccessState.UNKNOWN,
    });

    it('should list project objects first and environment variables under their own heading', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={mariadb}
          yamlEnvVars={{ set: [], placeholders: [], empty: [], hasEnvFrom: false }}
        />,
      );

      const panel = screen.getByTestId('mcp-deploy-prerequisites');
      expect(panel).toHaveTextContent('Prerequisites');
      const project = screen.getByTestId('mcp-deploy-prerequisites-project');
      expect(project).toHaveTextContent('Secretmariadb-credentialsRequired');
      expect(
        within(project).getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials'),
      ).toHaveTextContent(/^mariadb-credentialsRequired/);
      const environment = screen.getByTestId('mcp-deploy-prerequisites-environment');
      expect(environment).toHaveTextContent('Set the following in the YAML configuration below.');
      expect(within(environment).getAllByText('Environment variable')).toHaveLength(1);
      expect(
        within(environment).getByTestId('mcp-deploy-prerequisite-env-DB_HOST'),
      ).toHaveTextContent(/^DB_HOSTRequiredMissingAbout DB_HOST$/);
    });

    it('should only offer the variables when none of them is required', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={{ secrets: [secret], environmentVariables: variables('EXTRA', 2, false) }}
        />,
      );

      expect(screen.getByTestId('mcp-deploy-prerequisites-environment')).toHaveTextContent(
        /^You can set the following in the YAML configuration below\./,
      );
    });

    it('should say it is checking the project until the answer arrives', () => {
      render(<McpDeployPrerequisites prerequisites={mariadb} isCheckingStatus />);

      const secretRow = screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials');
      expect(secretRow).toHaveTextContent('mariadb-credentialsRequiredChecking');
      expect(within(secretRow).queryByRole('progressbar')).not.toBeInTheDocument();
      expect(within(secretRow).getByRole('progressbar', { hidden: true })).toHaveAttribute(
        'aria-hidden',
        'true',
      );
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-checking'),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-state'),
      ).not.toBeInTheDocument();
      // A variable is set in the YAML, so the project is never asked about it.
      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-env-DB_HOST-checking'),
      ).not.toBeInTheDocument();
    });

    it('should show the answer in place of the checking label once it is in', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={mariadb}
          status={secretStatus({ name: 'mariadb-credentials', state: FOUND })}
          isCheckingStatus
        />,
      );

      expect(
        screen.queryByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-checking'),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials-state'),
      ).toHaveTextContent('Found');
    });

    it('should warn about a missing required prerequisite and only note a missing optional one', () => {
      render(
        <McpDeployPrerequisites
          prerequisites={{
            secrets: [
              ...(mariadb.secrets ?? []),
              {
                name: 'mariadb-extras',
                description: 'kubectl create secret generic mariadb-extras --from-literal=tls=x',
                keys: [{ key: 'tls', description: 'TLS', required: false }],
              },
            ],
          }}
          status={secretStatus(
            { name: 'mariadb-credentials', state: MISSING },
            { name: 'mariadb-extras', state: MISSING },
          )}
        />,
      );

      expect(
        within(screen.getByTestId('mcp-deploy-prerequisites-project')).getAllByText('Secret'),
      ).toHaveLength(1);
      const required = screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-credentials');
      const optional = screen.getByTestId('mcp-deploy-prerequisite-secret-mariadb-extras');
      expect(required).toHaveTextContent('Required');
      expect(optional).toHaveTextContent('Optional');
      const requiredState = screen.getByTestId(
        'mcp-deploy-prerequisite-secret-mariadb-credentials-state',
      );
      const optionalState = screen.getByTestId(
        'mcp-deploy-prerequisite-secret-mariadb-extras-state',
      );
      expect(requiredState).toHaveTextContent('Missing');
      expect(optionalState).toHaveTextContent('Missing');
      expect(requiredState).toHaveClass('pf-m-warning');
      expect(optionalState).not.toHaveClass('pf-m-warning');
    });

    it.each([
      [
        'environment',
        { secrets: mariadb.secrets },
        'mcp-deploy-prerequisites-project',
        'mcp-deploy-prerequisites-environment',
      ],
      [
        'project',
        { environmentVariables: mariadb.environmentVariables },
        'mcp-deploy-prerequisites-environment',
        'mcp-deploy-prerequisites-project',
      ],
    ])(
      'should leave out a heading that has nothing under it (%s)',
      (_name, prerequisites, shown, leftOut) => {
        render(<McpDeployPrerequisites prerequisites={prerequisites} />);
        expect(screen.getByTestId(shown)).toBeInTheDocument();
        expect(screen.queryByTestId(leftOut)).not.toBeInTheDocument();
      },
    );
  });
});
