import React from 'react';
import { Route, Routes, useParams } from 'react-router-dom';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import AllExternalProvidersPage from '~/app/pages/external-providers/AllExternalProvidersPage';
import { ExternalModelsProvider } from '~/app/context/ExternalModelsContext';
import { externalProvidersManagementPath } from '~/app/pages/external-providers/const';
import MaaSFederatedProviders from './MaaSFederatedProviders';

const MaaSExternalProvidersCoreLoader: React.FC = () => {
  const { namespace } = useParams<{ namespace?: string }>();
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
    status,
  } = useWorkingProject();
  const isStandaloneMode = status === WorkingProjectStatusValue.ProviderAbsent;

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects: workingProjects,
    selectProject,
    enabled: !isStandaloneMode,
    getProjectPath: externalProvidersManagementPath,
    registerProjectRouteSync,
  });

  // Do not render provider data for a stale stored project while the route sync selects the
  // project named by the URL. The host can initially resolve its persisted project before this
  // route's layout effect runs, which otherwise causes a visible project flicker.
  if (
    namespace &&
    workingProjects.some(({ name }) => name === namespace) &&
    activeProject?.name !== namespace
  ) {
    return null;
  }

  return (
    <>
      <ExternalModelsProvider key={namespace}>
        <AllExternalProvidersPage />
      </ExternalModelsProvider>
    </>
  );
};

const ExternalProvidersWrapper: React.FC = () => (
  <MaaSFederatedProviders>
    <Routes>
      <Route path=":namespace" element={<MaaSExternalProvidersCoreLoader />} />
      <Route path="" element={<MaaSExternalProvidersCoreLoader />} />
    </Routes>
  </MaaSFederatedProviders>
);

export default ExternalProvidersWrapper;
