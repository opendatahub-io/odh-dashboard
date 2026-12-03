import React, { type FC, type PropsWithChildren } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { EmptyState, EmptyStateBody, EmptyStateFooter } from '@patternfly/react-core';
import type { Extension } from '@openshift/dynamic-plugin-sdk';
import { isRouteExtension } from '@odh-dashboard/plugin-core/extension-points';
import { ServingDiscoveryUpdateContext } from '../context/RhaiiAreaProvider';
import { DEPLOYMENT_WIZARD_ROUTE_PATTERN, DEPLOYMENTS_PATH } from '../routes';
import { isRecord } from '../utils/typeGuards';

// RHAII disables saved connection lookup because the wizard can carry a selected Secret name
// across projects. Hide the save option until the wizard clears that selection on project
// changes and RHAII enables saved connection lookup.
const DeploymentWizardDefaults: FC<PropsWithChildren> = ({ children }) => {
  const { pathname, search, hash, state } = useLocation();
  const { wizardAvailability } = React.useContext(ServingDiscoveryUpdateContext);
  if (wizardAvailability === 'waiting') {
    return null;
  }
  if (wizardAvailability === 'unavailable') {
    return (
      <EmptyState headingLevel="h2" titleText="Model serving is unavailable">
        <EmptyStateBody>
          This cluster does not serve the APIs required for this deployment.
        </EmptyStateBody>
        <EmptyStateFooter>
          <Link to={DEPLOYMENTS_PATH}>Return to deployments</Link>
        </EmptyStateFooter>
      </EmptyState>
    );
  }
  const navigationState = isRecord(state) ? state : {};
  const initialData = isRecord(navigationState.initialData) ? navigationState.initialData : {};
  const createConnectionData = isRecord(initialData.createConnectionData)
    ? initialData.createConnectionData
    : {};

  if (createConnectionData.hideFields === true && createConnectionData.saveConnection === false) {
    return <>{children}</>;
  }

  // The wizard reads these defaults when it mounts, including after an edit refresh.
  return (
    <Navigate
      to={{ pathname, search, hash }}
      replace
      state={{
        ...navigationState,
        initialData: {
          ...initialData,
          createConnectionData: {
            ...createConnectionData,
            hideFields: true,
            saveConnection: false,
          },
        },
      }}
    />
  );
};

export const withRhaiiDeploymentWizardDefaults = (extension: Extension): Extension => {
  // The shared selector offers Predictive when only LLM-d is enabled, including when KServe
  // activation is deferred until the user leaves this wizard. PR #10867 filters Predictive
  // by the available deploy methods: https://github.com/opendatahub-io/odh-dashboard/pull/10867.
  if (
    !isRouteExtension(extension) ||
    extension.properties.path !== DEPLOYMENT_WIZARD_ROUTE_PATTERN
  ) {
    return extension;
  }

  const loadWizard = extension.properties.component;
  return {
    ...extension,
    properties: {
      ...extension.properties,
      component: async () => {
        const { default: Wizard } = await loadWizard();
        const RhaiiDeploymentWizardRoute: FC = () => (
          <DeploymentWizardDefaults>
            <Wizard />
          </DeploymentWizardDefaults>
        );
        return { default: RhaiiDeploymentWizardRoute };
      },
    },
  };
};
