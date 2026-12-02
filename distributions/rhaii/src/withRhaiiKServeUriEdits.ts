import type { Extension } from '@openshift/dynamic-plugin-sdk';
import type { deployKServeDeployment } from '@odh-dashboard/kserve/deploy';
import type { KServeDeployment } from '@odh-dashboard/kserve/types';
import {
  isModelServingDeploy,
  type DeploymentAssemblyFn,
} from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import { ModelLocationType } from '@odh-dashboard/model-serving/shared/types/form-data';
import { URI_CONNECTION_TYPE_NAME } from './context/uriConnectionType';

// Remove this adapter once KServe assembly applies direct URI edits to storageUri.
export const withRhaiiKServeUriEdits = (extension: Extension): Extension => {
  if (!isModelServingDeploy<KServeDeployment>(extension)) {
    return extension;
  }

  return {
    ...extension,
    properties: {
      ...extension.properties,
      deploy: async () => {
        const deploy: typeof deployKServeDeployment = await extension.properties.deploy();
        const deployWithUri: typeof deploy = (...args) => {
          const [
            wizardState,
            externalData,
            projectName,
            existingDeployment,
            model,
            server,
            templateName,
            dryRun,
            secretName,
            overwrite,
            initialData,
            applyFieldData,
            updateExistingServingRuntime,
          ] = args;
          const location = wizardState.modelLocationData.data;
          const uri = location?.fieldValues.URI;
          if (
            !existingDeployment ||
            location?.type !== ModelLocationType.NEW ||
            location.connectionTypeObject?.metadata.name !== URI_CONNECTION_TYPE_NAME ||
            typeof uri !== 'string' ||
            !uri.trim()
          ) {
            return deploy(...args);
          }

          const applyUri: DeploymentAssemblyFn<KServeDeployment> = (deployment) => {
            const { predictor } = deployment.model.spec;
            const predictorModel = { ...predictor.model, storageUri: uri.trim() };
            // KServe rejects a direct storageUri alongside a structured storage path.
            delete predictorModel.storage;
            const updatedDeployment = {
              ...deployment,
              model: {
                ...deployment.model,
                spec: {
                  ...deployment.model.spec,
                  predictor: { ...predictor, model: predictorModel },
                },
              },
            };
            return applyFieldData?.(updatedDeployment) ?? updatedDeployment;
          };
          return deploy(
            wizardState,
            externalData,
            projectName,
            existingDeployment,
            model,
            server,
            templateName,
            dryRun,
            secretName,
            overwrite,
            initialData,
            applyUri,
            updateExistingServingRuntime,
          );
        };
        return deployWithUri;
      },
    },
  } satisfies typeof extension;
};
