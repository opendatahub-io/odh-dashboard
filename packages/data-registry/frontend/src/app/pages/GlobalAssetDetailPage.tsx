import * as React from 'react';
import { Alert, Button, Content, PageSection, Spinner } from '@patternfly/react-core';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useGenericTable } from '~/app/hooks/useGenericTable';
import { useVolume } from '~/app/hooks/useVolume';
import { useGlobalProjectDiscovery } from '~/app/hooks/useGlobalProjectDiscovery';
import { useGlobalProjectNavigationFilter } from '~/app/hooks/useGlobalProjectNavigationFilter';
import useIsDataRegistryAdmin from '~/app/hooks/useIsDataRegistryAdmin';
import TableDetailView from '~/app/pages/TableDetailView';
import { browseUrl, GLOBAL_DATA_ASSETS_PATH } from '~/app/utilities/routes';
import { is403Error } from '~/app/api/dataRegistry';

const GlobalAssetDetailPage: React.FC = () => {
  const { assetType, collection, name } = useParams<{
    assetType: string;
    collection: string;
    name: string;
  }>();
  const [searchParams] = useSearchParams();
  const localProject = searchParams.get('project');
  const { activeProject } = useWorkingProject();
  const isAdmin = useIsDataRegistryAdmin();
  const [discovery, discoveryLoaded, discoveryError, refresh] = useGlobalProjectDiscovery();
  const sourceProject =
    discoveryLoaded && discovery?.state === 'selected'
      ? discovery.projects[0]?.namespace
      : undefined;
  useGlobalProjectNavigationFilter(sourceProject, !isAdmin);
  const isVolume = assetType === 'volume';
  const [table, tableLoaded, tableError] = useGenericTable(
    !isVolume ? sourceProject : undefined,
    !isVolume ? collection : undefined,
    !isVolume ? name : undefined,
  );
  const [volume, volumeLoaded, volumeError] = useVolume(
    isVolume ? sourceProject : undefined,
    isVolume ? collection : undefined,
    isVolume ? name : undefined,
  );

  const listUrl = localProject
    ? `${GLOBAL_DATA_ASSETS_PATH}?project=${encodeURIComponent(localProject)}`
    : GLOBAL_DATA_ASSETS_PATH;
  const asset = isVolume ? volume : table;
  const loadError = isVolume ? volumeError : tableError;
  const assetLoaded = isVolume ? volumeLoaded : tableLoaded;

  if (!discoveryLoaded) {
    return (
      <PageSection>
        <Spinner aria-label="Checking global data source" />
      </PageSection>
    );
  }
  if (isAdmin && sourceProject && activeProject?.name === sourceProject) {
    return <Navigate to={browseUrl(activeProject.name)} replace />;
  }
  if (discoveryError || discovery?.state !== 'selected' || !sourceProject) {
    let message = 'No global source is currently selected.';
    if (discoveryError) {
      message = discoveryError.message;
    } else if (discovery?.state === 'unavailable') {
      message = 'Unable to verify the configured global source. Retry to check it again.';
    }
    return (
      <PageSection>
        <Alert variant="warning" isInline title="Global asset details are unavailable">
          {message}
        </Alert>
        <Button variant="secondary" onClick={() => void refresh()}>
          Retry
        </Button>
        <Button component={(props) => <Link {...props} to={listUrl} />} variant="link">
          Back to global data assets
        </Button>
      </PageSection>
    );
  }
  if (!assetLoaded && !loadError) {
    return (
      <PageSection>
        <Spinner aria-label="Loading global asset details" />
      </PageSection>
    );
  }
  if (loadError || !asset) {
    const forbidden = is403Error(loadError);
    return (
      <PageSection>
        <Alert
          variant="danger"
          isInline
          title={
            forbidden
              ? 'Access to global source assets is forbidden'
              : 'Unable to load global asset details'
          }
        >
          {forbidden
            ? 'You do not have permission to read assets in the selected source project.'
            : loadError?.message || 'This asset is not available in the current global source.'}
        </Alert>
        <Button component={(props) => <Link {...props} to={listUrl} />} variant="link">
          Back to global data assets
        </Button>
      </PageSection>
    );
  }

  return (
    <>
      <PageSection>
        <Button component={(props) => <Link {...props} to={listUrl} />} variant="link">
          Back to global data assets
        </Button>
        <Content component="h1">{asset.display_name || asset.name}</Content>
        <Content component="p">Read-only details from the global source project.</Content>
      </PageSection>
      <PageSection>
        <TableDetailView asset={asset} connectionsLoaded />
      </PageSection>
    </>
  );
};

export default GlobalAssetDetailPage;
