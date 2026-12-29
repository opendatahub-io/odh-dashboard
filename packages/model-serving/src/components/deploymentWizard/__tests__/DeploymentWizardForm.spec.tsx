import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DeploymentWizardForm from '../DeploymentWizardForm';

jest.mock('@openshift/dynamic-plugin-sdk', () => ({
  useFeatureFlag: jest.fn(() => [true]),
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: ({
    headerAction,
    children,
  }: React.PropsWithChildren<{ headerAction?: React.ReactNode }>) => (
    <div>
      <div data-testid="header-action">{headerAction}</div>
      <div data-testid="applications-page-content">{children}</div>
    </div>
  ),
}));

jest.mock('../ExternalDataLoader', () => ({
  ExternalDataLoader: () => null,
  isExternalDataReady: jest.fn(() => true),
}));

jest.mock('../ProjectChangeConfirmation', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('../useDeploymentWizard', () => ({
  useModelDeploymentWizard: jest.fn(() => ({
    state: {
      project: { projectName: 'test-project' },
      k8sNameDesc: { data: { name: 'test-model' } },
      modelServer: { data: { selection: { template: { kind: 'Other' } } } },
      modelFormatState: {},
      canCreateRoleBindings: false,
      tokenAuthentication: {},
    },
    fields: {},
    dispatch: jest.fn(),
    initialData: {},
    loaded: {
      modelSourceLoaded: true,
      modelDeploymentLoaded: true,
    },
    deployMethodActivationInput: { modelLocationData: { data: undefined } },
  })),
}));

jest.mock('../useDeploymentWizardValidation', () => ({
  useModelDeploymentWizardValidation: jest.fn(() => ({
    isAllValid: true,
    isPreconfigureStepValid: true,
    isModelSourceStepValid: true,
    isModelDeploymentStepValid: true,
    isAdvancedSettingsStepValid: true,
    modelSource: {},
  })),
}));

jest.mock('../exitModal/useExitDeploymentWizard', () => ({
  useExitDeploymentWizard: jest.fn(() => ({
    isExitModalOpen: false,
    openExitModal: jest.fn(),
    closeExitModal: jest.fn(),
    handleExitConfirm: jest.fn(),
    exitWizardOnSubmit: jest.fn(),
  })),
}));

jest.mock('../steps/PreconfigureDeploymentStep', () => ({
  PreconfigureDeploymentStepContent: () => null,
}));

jest.mock('../steps/ModelSourceStep', () => ({
  ModelSourceStepContent: () => null,
}));

jest.mock('../steps/AdvancedOptionsStep', () => ({
  AdvancedSettingsStepContent: () => null,
}));

jest.mock('../steps/ModelDeploymentStep', () => ({
  ModelDeploymentStepContent: () => null,
}));

jest.mock('../steps/ReviewStep', () => ({
  ReviewStepContent: () => null,
}));

jest.mock('../exitModal/ExitDeploymentModal', () => ({
  ExitDeploymentModal: () => null,
}));

jest.mock('../yaml/DeploymentWizardViewModeToggle', () => ({
  DeploymentWizardViewModeToggle: ({
    switchToForm,
  }: {
    switchToForm: (updateFormWithYaml: boolean) => void;
  }) => (
    <div>
      <button data-testid="use-saved-form-inputs" onClick={() => switchToForm(false)} type="button">
        Use saved form inputs
      </button>
      <button data-testid="force-continue-to-form" onClick={() => switchToForm(true)} type="button">
        Force continue
      </button>
    </div>
  ),
}));

jest.mock('../yaml/lazyDeploymentWizardYAMLView', () => ({
  DeploymentWizardYAMLView: () => <div data-testid="deployment-wizard-yaml-view" />,
}));

const mockUseFormYamlResources = jest.fn();

jest.mock('../yaml/useYamlResourcesResult', () => ({
  useFormYamlResources: (...args: unknown[]) => mockUseFormYamlResources(...args),
}));

jest.mock('../yaml/useFormToResourcesTransformer', () => ({
  useFormToResourcesTransformer: jest.fn(() => ({
    resources: {
      model: {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        metadata: { name: 'test-model', namespace: 'test-project' },
      },
    },
    loaded: true,
  })),
}));

const mockUseModelDeploymentSubmit = jest.fn();

jest.mock('../deploying/useModelDeploymentSubmit', () => ({
  useModelDeploymentSubmit: (...args: unknown[]) => mockUseModelDeploymentSubmit(...args),
}));

jest.mock('../utils', () => ({
  shouldShowPreconfigureStep: jest.fn(() => false),
}));

jest.mock('../../generic/WizardFooterWithDisablingNext', () => ({
  ModelDeploymentFooter: () => null,
  ModelDeploymentWizardFooter: () => null,
}));

const mockClearSubmitError = jest.fn();
const mockSwitchToForm = jest.fn();
const mockSetLastUpdatedSource = jest.fn();
const mockOnReinitFromYaml = jest.fn();

const yamlModel = {
  apiVersion: 'serving.kserve.io/v1alpha2',
  kind: 'LLMInferenceService',
  metadata: { name: 'yaml-model', namespace: 'test-project' },
};

const renderForm = () =>
  render(
    <DeploymentWizardForm
      title="Edit"
      primaryButtonText="Update deployment"
      yamlSession={{
        viewMode: 'yaml-edit',
        isYAMLViewerEnabled: true,
        isAutoFallback: false,
        switchToForm: mockSwitchToForm,
        switchToYaml: jest.fn(),
        lastUpdatedSource: 'yaml-edit',
        setLastUpdatedSource: mockSetLastUpdatedSource,
      }}
      onReinitFromYaml={mockOnReinitFromYaml}
      onStepIndexChange={jest.fn()}
    />,
  );

describe('DeploymentWizardForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseFormYamlResources.mockReturnValue({
      yaml: { yaml: 'kind: LLMInferenceService\nmetadata:\n  name: yaml-model' },
      yamlAtEntry: 'kind: LLMInferenceService\nmetadata:\n  name: entry-model',
      setYaml: jest.fn(),
      reinitYamlFromResources: jest.fn(),
      resources: { model: yamlModel },
      initialData: { formData: { numReplicas: 2 }, loaded: true, errors: [] },
      yamlSubmitErrors: [],
      yamlToFormErrors: [new Error('Invalid YAML')],
      hasImmutableIdentityError: false,
    });
    mockUseModelDeploymentSubmit.mockReturnValue({
      onSave: jest.fn(),
      onOverwrite: undefined,
      isLoading: false,
      isReady: true,
      isReadinessLoading: false,
      submitError: new Error('Invalid YAML'),
      clearSubmitError: mockClearSubmitError,
    });
  });

  it('should clear submit errors when switching back to the form with saved inputs', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByTestId('use-saved-form-inputs'));

    expect(mockClearSubmitError).toHaveBeenCalledTimes(1);
    expect(mockOnReinitFromYaml).not.toHaveBeenCalled();
    expect(mockSetLastUpdatedSource).toHaveBeenCalledWith('form');
    expect(mockSwitchToForm).toHaveBeenCalledTimes(1);
  });

  it('should clear submit errors and apply yaml inputs when force continuing to the form', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByTestId('force-continue-to-form'));

    expect(mockClearSubmitError).toHaveBeenCalledTimes(1);
    expect(mockOnReinitFromYaml).toHaveBeenCalledWith({ numReplicas: 2 }, yamlModel);
    expect(mockSetLastUpdatedSource).toHaveBeenCalledWith('form');
    expect(mockSwitchToForm).toHaveBeenCalledTimes(1);
  });
});
