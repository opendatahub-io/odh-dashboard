import type { RecursivePartial } from '@odh-dashboard/foundation';
import { type ProjectKind, NamespaceApplicationCase } from '@odh-dashboard/k8s-core';
import { ProjectObjectType } from '@odh-dashboard/ui-core';
import {
  useResolvedExtensions,
  useExtensions,
  type UseResolvedExtensionsResult,
} from '@odh-dashboard/plugin-core';
import * as _ from 'lodash-es';
import type { Extension, LoadedExtension } from '@openshift/dynamic-plugin-sdk';
import { mockK8sNameDescriptionFieldData } from '@odh-dashboard/k8s-core/__mocks__/mockK8sNameDescriptionFieldData';
import type { SimpleSelectOption } from '@odh-dashboard/ui-core/components/SimpleSelect';
import { ServingRuntimeModelType } from '@odh-dashboard/model-serving/shared';
import { ModelServingPlatform } from '../concepts/useProjectServingPlatform';
import type { UseModelDeploymentWizardState } from '../components/deploymentWizard/useDeploymentWizard';
import type { WizardField } from '../shared/types/form-data';
import { deploymentStrategyRolling } from '../components/deploymentWizard/fields/DeploymentStrategyField';

export const mockModelServingPlatform = ({
  id = 'kserve',
  namespaceApplicationCase = NamespaceApplicationCase.KSERVE_PROMOTION,
  enabledProjectMetadata = {
    labels: {
      'modelmesh-enabled': 'false',
    },
  },
  title = 'KServe',
  description = 'KServe',
  selectText = 'Select',
  enabledText = 'Enabled',
  startHintTitle = 'KServe',
  startHintDescription = 'KServe',
  deployButtonText = 'Deploy',
}: {
  id?: string;
  namespaceApplicationCase?: NamespaceApplicationCase;
  enabledProjectMetadata?: {
    labels?: {
      [key: string]: string;
    };
    annotations?: {
      [key: string]: string;
    };
  };
  title?: string;
  description?: string;
  selectText?: string;
  enabledText?: string;
  startHintTitle?: string;
  startHintDescription?: string;
  deployButtonText?: string;
}): ModelServingPlatform => ({
  type: 'model-serving.platform',
  properties: {
    id,
    manage: {
      namespaceApplicationCase,
      priority: 0,
      projectRequirements: enabledProjectMetadata,
    },
    enableCardText: {
      title,
      description,
      selectText,
      enabledText,
      objectType: ProjectObjectType.singleModel,
    },
    deployedModelsView: {
      startHintTitle,
      startHintDescription,
      deployButtonText,
    },
  },
});

export const mockProjectWithPlatform = (
  project: ProjectKind,
  platform: ModelServingPlatform,
): ProjectKind => {
  const projectWithPlatform = {
    ...project,
    metadata: {
      ...project.metadata,
      labels: {
        ...project.metadata.labels,
        ...platform.properties.manage.projectRequirements.labels,
      },
      annotations: {
        ...project.metadata.annotations,
        ...platform.properties.manage.projectRequirements.annotations,
      },
    },
  };
  return projectWithPlatform;
};
/**
 * @example
 * ```ts
 * jest.mock('@odh-dashboard/plugin-core');
 *
 * describe('My test', () => {
 *   beforeEach(() => {
 *     const { mockUseExtensions, mockUseResolvedExtensions } = mockExtensions([mocks]);
 *   });
 * ...
 * ```
 */
export const mockExtensions = (
  extensions: LoadedExtension<Extension>[] = [],
): {
  mockUseExtensions: jest.Mock;
  mockUseResolvedExtensions: jest.Mock;
} => {
  const mockUseResolvedExtensions = jest.mocked(useResolvedExtensions);
  const mockUseExtensions = jest.mocked(useExtensions);

  mockUseExtensions.mockReturnValue(extensions);
  mockUseResolvedExtensions.mockReturnValue([
    extensions as UseResolvedExtensionsResult<Extension>['0'],
    true,
    [],
  ]);

  return { mockUseResolvedExtensions, mockUseExtensions };
};

export const mockDeploymentWizardState = (
  overrides: RecursivePartial<UseModelDeploymentWizardState> = {},
): UseModelDeploymentWizardState =>
  _.merge(
    {
      initialData: undefined,
      state: {
        project: {
          initialProjectName: 'test-project',
          projectName: 'test-project',
          setProjectName: jest.fn(),
        },
        modelType: {
          data: { type: ServingRuntimeModelType.GENERATIVE },
          setData: jest.fn(),
          externalData: { data: { extraOptions: [] as SimpleSelectOption[], forced: false } },
        },
        modelLocationData: {
          data: undefined,
          setData: jest.fn(),
          connections: [],
          setSelectedConnection: jest.fn(),
          selectedConnection: undefined,
          isLoadingSecretData: true,
          project: null,
          connectionsLoaded: true,
          connectionTypes: [],
          connectionTypesLoaded: true,
          disableInputFields: false,
          pvcs: [],
        },
        createConnectionData: {
          data: {
            saveConnection: true,
            nameDesc: mockK8sNameDescriptionFieldData(),
          },
          setData: jest.fn(),
          project: null,
        },
        k8sNameDesc: {
          data: mockK8sNameDescriptionFieldData(),
          onDataChange: jest.fn(),
        },
        hardwareProfileConfig: {
          formData: {
            selectedProfile: undefined,
            useExistingSettings: false,
            resources: undefined,
          },
          initialHardwareProfile: undefined,
          existingBinding: {},
          excludeDRAProfiles: false,
          isFormDataValid: true,
          setFormData: jest.fn(),
          resetFormData: jest.fn(),
          profilesLoaded: true,
          profilesLoadError: undefined,
        },
        modelFormatState: {
          modelFormatOptions: [],
          modelFormat: undefined,
          setModelFormat: jest.fn(),
          isVisible: false,
          error: undefined,
          loaded: true,
          templatesFilteredForModelType: [],
        },
        externalRoute: {
          data: undefined,
          setData: jest.fn(),
          isVisible: true,
        },
        tokenAuthentication: {
          data: undefined,
          setData: jest.fn(),
          shouldAutoCheck: false,
          isDisabled: false,
          disableConfirmed: false,
          setDisableConfirmed: jest.fn(),
        },
        runtimeArgs: {
          data: undefined,
          setData: jest.fn(),
        },
        environmentVariables: {
          data: undefined,
          setData: jest.fn(),
        },
        numReplicas: {
          data: undefined,
          setReplicas: jest.fn(),
        },
        modelAvailability: {
          data: {
            saveAsAiAsset: false,
            useCase: '',
          },
          setData: jest.fn(),
          isGenAiEnabled: true,
          showField: false,
        },
        modelServer: {
          data: undefined,
        },
        deploymentStrategy: {
          data: deploymentStrategyRolling,
          setData: jest.fn(),
          isVisible: true,
        },
        huggingFaceApiKey: {
          data: { token: '' },
          setData: jest.fn(),
        },
        requiresHuggingFaceApiKey: false,
        canCreateRoleBindings: true,
        validatedConfigurationSelection: {
          selectedValidatedConfigurations: {},
          toggleOption: jest.fn(),
          isOptionSelected: jest.fn().mockReturnValue(false),
        },
      },
      loaded: {
        modelSourceLoaded: true,
        modelDeploymentLoaded: true,
        advancedOptionsLoaded: true,
        summaryLoaded: true,
        externalDataLoaded: true,
      },
      advancedOptions: {
        isExternalRouteVisible: true,
        shouldAutoCheckTokens: false,
      },
      computedOverrides: {},
      deployMethodActivationInput: { modelLocationData: { data: undefined } },
      dispatch: jest.fn(),
      fields: [] as WizardField[],
    } as UseModelDeploymentWizardState,
    overrides,
  );
