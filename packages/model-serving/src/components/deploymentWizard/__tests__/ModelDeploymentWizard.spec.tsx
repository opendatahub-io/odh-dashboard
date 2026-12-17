import React from 'react';
import { act, render } from '@testing-library/react';
import type { Deployment } from '../../../../extension-points';
import type { InitialWizardFormData } from '../../../shared/types/form-data';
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

jest.mock('../DeploymentWizardForm', () => ({
  __esModule: true,
  default: (props: MockDeploymentWizardFormProps) => {
    latestFormProps = props;
    return <div data-testid="mock-deployment-wizard-form" />;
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

  it('should pass through the yaml session used for switching back to saved form inputs', () => {
    const switchToForm = jest.fn();
    mockUseYamlViewSession.mockReturnValue({
      viewMode: 'yaml-edit',
      isYAMLViewerEnabled: true,
      isAutoFallback: false,
      switchToForm,
      switchToYaml: jest.fn(),
      lastUpdatedSource: 'yaml-edit',
      setLastUpdatedSource: jest.fn(),
    });

    render(
      <ModelDeploymentWizard
        title="Edit"
        primaryButtonText="Update deployment"
        existingDeployment={existingDeployment}
      />,
    );

    expect(latestFormProps?.yamlSession.switchToForm).toBe(switchToForm);
    expect(latestFormProps?.yamlSession.viewMode).toBe('yaml-edit');
  });
});
