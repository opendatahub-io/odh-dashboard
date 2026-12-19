import React from 'react';
import { act, render } from '@testing-library/react';
import type { Deployment } from '../../../../extension-points';
import type { InitialWizardFormData } from '../../../shared/types/form-data';
import { useDeploymentWizardTracking } from '../DeploymentWizardTrackingContext';
import ModelDeploymentWizard from '../ModelDeploymentWizard';

type MockDeploymentWizardFormProps = {
  initialData?: InitialWizardFormData;
  latestResourcesFromYamlOrEdit?: unknown;
  yamlSession: {
    viewMode: 'form' | 'yaml-preview' | 'yaml-edit';
    isYAMLViewerEnabled: boolean;
    isAutoFallback?: boolean;
    switchToForm: jest.Mock;
    switchToYaml: jest.Mock;
    lastUpdatedSource: 'form' | 'yaml-preview' | 'yaml-edit';
    setLastUpdatedSource: jest.Mock;
  };
  onReinitFromYaml: (
    initialDataFromYaml: InitialWizardFormData,
    model: Deployment['model'],
  ) => void;
  onRefresh?: () => void;
  lastStepIndex?: number;
  onStepIndexChange: (index: number) => void;
  existingDeployment?: Deployment;
};

const mockUseRefreshWizardPage = jest.fn();
const mockUseYamlViewSession = jest.fn();

let latestFormProps: MockDeploymentWizardFormProps | undefined;
let latestTracking: ReturnType<typeof useDeploymentWizardTracking> | undefined;
let formMountCount = 0;

/** Sees the tracking the real form would. Named `Mock...` so the mock factory may render it. */
const MockTrackingProbe: React.FC = () => {
  latestTracking = useDeploymentWizardTracking();
  React.useEffect(() => {
    formMountCount += 1;
  }, []);
  return null;
};

jest.mock('../DeploymentWizardForm', () => ({
  __esModule: true,
  default: (props: MockDeploymentWizardFormProps) => {
    latestFormProps = props;
    return (
      <div data-testid="mock-deployment-wizard-form">
        <MockTrackingProbe />
      </div>
    );
  },
}));

jest.mock('../useRefreshWizardPage', () => ({
  useRefreshWizardPage: (...args: unknown[]) => mockUseRefreshWizardPage(...args),
}));

jest.mock('../yaml/useYamlViewSession', () => ({
  useYamlViewSession: (...args: unknown[]) => mockUseYamlViewSession(...args),
}));

const existingModel: Deployment['model'] = {
  apiVersion: 'serving.kserve.io/v1alpha2',
  kind: 'LLMInferenceService',
  metadata: { name: 'test-model', namespace: 'test-ns' },
  spec: { replicas: 1 },
};

const yamlModel: Deployment['model'] = {
  ...existingModel,
  spec: { replicas: 2 },
};

const existingDeployment: Deployment = {
  modelServingPlatformId: 'llmd-serving',
  model: existingModel,
  server: {
    apiVersion: 'serving.kserve.io/v1alpha2',
    kind: 'LLMInferenceServiceConfig',
    metadata: { name: 'existing-server', namespace: 'test-ns' },
  },
};

const navData: InitialWizardFormData = {
  numReplicas: 1,
  navSourceMetadata: { labels: { 'example.com/source': 'catalog' } },
};

const yamlDerivedFormData: InitialWizardFormData = {
  numReplicas: 2,
};

describe('ModelDeploymentWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    latestFormProps = undefined;
    latestTracking = undefined;
    formMountCount = 0;
    mockUseRefreshWizardPage.mockReturnValue(jest.fn());
    mockUseYamlViewSession.mockReturnValue({
      viewMode: 'yaml-edit',
      isYAMLViewerEnabled: true,
      isAutoFallback: false,
      switchToForm: jest.fn(),
      switchToYaml: jest.fn(),
      lastUpdatedSource: 'yaml-edit',
      setLastUpdatedSource: jest.fn(),
    });
  });

  it('should pass existing deployment to refresh hook', () => {
    render(
      <ModelDeploymentWizard
        title="Edit"
        primaryButtonText="Update deployment"
        existingDeployment={existingDeployment}
      />,
    );

    expect(mockUseRefreshWizardPage).toHaveBeenCalledWith(existingDeployment);
  });

  it('should seed DeploymentWizardForm with navigation data and existing deployment merge base', () => {
    render(
      <ModelDeploymentWizard
        title="Edit"
        primaryButtonText="Update deployment"
        initialFormDataFromNav={navData}
        existingDeployment={existingDeployment}
      />,
    );

    expect(latestFormProps?.initialData).toEqual(navData);
    expect(latestFormProps?.latestResourcesFromYamlOrEdit).toEqual(existingDeployment);
    expect(latestFormProps?.existingDeployment).toEqual(existingDeployment);
  });

  it('should update form data and merge base after YAML reinit', () => {
    const { rerender } = render(
      <ModelDeploymentWizard
        title="Edit"
        primaryButtonText="Update deployment"
        initialFormDataFromNav={navData}
        existingDeployment={existingDeployment}
      />,
    );

    act(() => {
      latestFormProps?.onReinitFromYaml(yamlDerivedFormData, yamlModel);
    });

    rerender(
      <ModelDeploymentWizard
        title="Edit"
        primaryButtonText="Update deployment"
        initialFormDataFromNav={navData}
        existingDeployment={existingDeployment}
      />,
    );

    expect(latestFormProps?.initialData).toEqual({ ...navData, ...yamlDerivedFormData });
    expect(latestFormProps?.latestResourcesFromYamlOrEdit).toEqual({
      ...existingDeployment,
      model: yamlModel,
    });
  });

  it('should keep what the session tracked when the form remounts after a YAML reinit', () => {
    render(
      <ModelDeploymentWizard
        title="Edit"
        primaryButtonText="Update deployment"
        initialFormDataFromNav={navData}
        existingDeployment={existingDeployment}
      />,
    );
    latestTracking?.yamlUsage.mark('yamlEdited');

    act(() => {
      latestFormProps?.onReinitFromYaml(yamlDerivedFormData, yamlModel);
    });

    expect(formMountCount).toBe(2);
    // The view mode comes from the YAML session, which is in `yaml-edit` here
    expect(latestTracking?.yamlUsage.getProperties()).toEqual({
      yamlOpened: false,
      yamlEdited: true,
      yamlReverted: false,
      finalViewMode: 'yaml',
    });
  });
});
