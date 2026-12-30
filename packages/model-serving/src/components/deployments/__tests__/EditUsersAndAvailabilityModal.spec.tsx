import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import type { WizardField } from '../../../shared/types/form-data';
import EditUsersAndAvailabilityModal from '../EditUsersAndAvailabilityModal';

const mockFetch = jest.fn();

const deployment = {
  model: {
    metadata: { name: 'model', namespace: 'project' },
  },
} as never;

const mockGatewayField: WizardField = {
  id: 'maas/gateways',
  type: 'addition',
  parentId: 'networking',
  isActive: () => true,
  reducerFunctions: {
    setFieldData: (value) => value,
    getInitialFieldData: (existingValue, externalData) => existingValue ?? externalData ?? [],
  },
  externalDataHook: function useMockGatewayDiscovery() {
    const [result, setResult] = React.useState({ loaded: false, data: [] });

    React.useEffect(() => {
      void fetch('/maas/api/v1/gateways?namespace=project').then(async (response) => {
        setResult({ loaded: true, data: (await response.json()).gateways });
      });
    }, []);

    return result;
  },
  component: () => null,
};

jest.mock('@odh-dashboard/plugin-core', () => {
  const mockReact = jest.requireActual<typeof React>('react');

  return {
    HookNotify: ({
      useHook,
      args,
      onNotify,
    }: {
      useHook: (...args: never[]) => unknown;
      args: never[];
      onNotify: (value: unknown) => void;
    }) => {
      const data = useHook(...args);
      mockReact.useEffect(() => onNotify(data), [data, onNotify]);
      return null;
    },
    useAccessReview: () => [true, true],
    useHostApiInfra: () => ({ getSecretsByLabel: jest.fn() }),
    useResolvedExtensions: () => [[], true, []],
  };
});

jest.mock('../../deploymentWizard/useExtractFormDataFromDeployment', () => ({
  useExtractFormDataFromDeployment: () => ({
    formData: {
      project: { projectName: 'project' },
      modelAvailability: { data: {}, isDisabled: false, isMaaSSubscriptionSelected: true },
      tokenAuthentication: { data: [], isDisabled: true },
      canCreateRoleBindings: false,
    },
    loaded: true,
    authTokensAvailable: true,
  }),
}));

jest.mock('../../deploymentWizard/useDeploymentWizard', () => ({
  useModelDeploymentWizard: () => ({
    fields: [mockGatewayField],
    initialData: {},
    state: {
      modelAvailability: { data: {}, isDisabled: false, isMaaSSubscriptionSelected: true },
      tokenAuthentication: { data: [], isDisabled: true },
      canCreateRoleBindings: false,
    },
    loaded: { externalDataLoaded: true },
    dispatch: jest.fn(),
  }),
}));

jest.mock('../../deploymentWizard/useDeploymentWizardValidation', () => ({
  useUsersAndAvailabilityValidation: () => true,
}));

jest.mock('../useTokenAuthenticationEditAccess', () => ({
  useTokenAuthenticationEditAccess: () => ({ allowed: true, checking: false }),
}));

jest.mock('../../deploymentWizard/useWizardFieldApply', () => ({
  useWizardFieldApply: () => ({
    applyAllFieldDataFn: jest.fn(),
    applyExtensionsLoaded: true,
    applyExtensionErrors: [],
  }),
}));

jest.mock('../../deploymentWizard/deploying/useWizardFieldPreDeploy', () => ({
  useWizardFieldPreDeploy: () => ({ runPreDeploy: jest.fn(), preDeployExtensionsLoaded: true }),
}));

jest.mock('../../deploymentWizard/deploying/useWizardFieldPostDeploy', () => ({
  useWizardFieldPostDeploy: () => ({
    runPostDeploy: jest.fn(),
    postDeployExtensionsLoaded: true,
    postDeployExtensionErrors: [],
  }),
}));

jest.mock('../UsersAndAvailabilityForm', () => ({
  __esModule: true,
  default: () => <div data-testid="users-and-availability-form" />,
}));

describe('EditUsersAndAvailabilityModal when maasMultiTenancy is enabled', () => {
  beforeEach(() => {
    mockFetch.mockResolvedValue({
      json: async () => ({ gateways: [{ name: 'gateway', namespace: 'project', maas: true }] }),
    });
    global.fetch = mockFetch;
  });

  afterEach(() => {
    jest.clearAllMocks();
    delete (global as { fetch?: typeof fetch }).fetch;
  });

  it('discovers MaaS gateways when maasMultiTenancy is enabled', async () => {
    render(
      <EditUsersAndAvailabilityModal
        deployment={deployment}
        editor={{} as never}
        onClose={jest.fn()}
      />,
    );

    expect(screen.getByTestId('users-and-availability-form')).toBeInTheDocument();
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith('/maas/api/v1/gateways?namespace=project'),
    );
  });
});
