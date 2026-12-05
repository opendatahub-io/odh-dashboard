import React, { useContext, type FC } from 'react';
import type { Extension } from '@openshift/dynamic-plugin-sdk';
import { isTabRouteTabExtension } from '@odh-dashboard/plugin-core/extension-points';
import { ServingDiscoveryUpdateContext } from '../context/RhaiiAreaProvider';

const MODELS_TAB_PAGE_ID = 'models-tab-page';
const DEPLOYMENTS_TAB_ID = 'deployments';

// Enabling another serving platform reloads the shared Deployments watchers and can unmount
// the table, clearing filters and closing dialogs. Let users start with the first verified
// platform and defer further activation once they interact with the view. The fix belongs in
// shared Model Serving: ModelDeploymentsProvider should track readiness per platform so
// GlobalDeploymentsView can keep the table mounted while new watchers load.
export const withRhaiiDeploymentsDiscovery = (extension: Extension): Extension => {
  const isTabRoute = isTabRouteTabExtension(extension);
  if (!isTabRoute) {
    return extension;
  }

  const isModelsPage = extension.properties.pageId === MODELS_TAB_PAGE_ID;
  const isDeploymentsTab = extension.properties.id === DEPLOYMENTS_TAB_ID;
  if (!isModelsPage || !isDeploymentsTab) {
    return extension;
  }

  const loadDeployments = extension.properties.component;
  return {
    ...extension,
    properties: {
      ...extension.properties,
      component: async () => {
        const { default: Deployments } = await loadDeployments();
        const RhaiiDeployments: FC = () => {
          const { initialDiscoveryPending, wizardAvailability, protectDeploymentsView } =
            useContext(ServingDiscoveryUpdateContext);
          if (initialDiscoveryPending && wizardAvailability !== 'available') {
            return null;
          }
          return (
            <div
              style={{ display: 'contents' }}
              onChangeCapture={protectDeploymentsView}
              onClickCapture={protectDeploymentsView}
            >
              <Deployments />
            </div>
          );
        };
        return { default: RhaiiDeployments };
      },
    },
  };
};
