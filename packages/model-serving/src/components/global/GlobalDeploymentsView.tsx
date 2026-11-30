import React from 'react';
import { ApplicationsPage, ProjectObjectType, ProjectsContext } from '@odh-dashboard/ui-core';
import TitleWithIcon from '@odh-dashboard/ui-core/design/TitleWithIcon';
import { byName, K8sStatusError, type ProjectKind } from '@odh-dashboard/k8s-core';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, ExpandableSection, List, ListItem } from '@patternfly/react-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { GlobalNoModelsView } from './GlobalNoModelsView';
import GlobalDeploymentsTable from './GlobalDeploymentsTable';
import ModelServingProjectSelection from './ModelServingProjectSelection';
import NoProjectsPage from './NoProjectsPage';
import ProjectsUnavailablePage from './ProjectsUnavailablePage';
import GlobalModelsLoading from './GlobalModelsLoading';
import { deploymentsInternalPath, deploymentsLegacyPath } from './deploymentsPaths';
import { ModelDeploymentsContext } from '../../concepts/ModelDeploymentsContext';
import { useModelServingDeployMethods } from '../../concepts/useModelServingDeployMethods';
import EmptyModelServingPlatform from '../projectDetails/EmptyModelServingPlatform';
import DeploymentsBannerSlot from '../deployments/DeploymentsBannerSlot';

// Display names for the platform ids surfaced in the degradation alerts — the ids are
// ModelDeploymentsContext watch keys (extension SupportedArea values), not a registry.
const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  [SupportedArea.K_SERVE]: 'KServe',
  [SupportedArea.LLMD_SERVING]: 'LLM-d',
};
export const getPlatformDisplayName = (platform: string): string =>
  PLATFORM_DISPLAY_NAMES[platform] ?? platform;

/** Underlying error messages for the forbidden-platforms notice, prefixed with the
 * platform display name — the notice itself only names the platforms. */
export const getForbiddenPlatformErrors = (
  errorsByPlatform: Record<string, Error[]> | undefined,
  forbiddenPlatforms: string[],
): string[] =>
  forbiddenPlatforms.flatMap((platform) =>
    (errorsByPlatform?.[platform] ?? []).map(
      (error) => `${getPlatformDisplayName(platform)}: ${error.message}`,
    ),
  );

// Permission denials are identified by the K8s status code, with a word-boundary
// message fallback for errors that lost their status object (e.g. wrapped by a watch
// bridge) or that carry it on the SDK's own K8sStatusError class, which fails the
// k8s-core instanceof check — the regex is the primary classifier in practice, not
// a redundant fallback. The word boundary avoids downgrading a genuine
// non-permission error whose text merely contains the substring.
const FORBIDDEN_MESSAGE_PATTERN = /\bforbidden\b/i;
const isForbiddenError = (error: Error): boolean =>
  (error instanceof K8sStatusError && error.statusObject.code === 403) ||
  FORBIDDEN_MESSAGE_PATTERN.test(error.message);

/**
 * Classify per-platform watch errors for the degradation alerts: a platform whose
 * errors are all permission denials is "forbidden" (unavailable to this caller),
 * not a page error — its errors degrade to a scoped notice instead of the page-level
 * danger banner so the remaining platforms' deployments stay usable (e.g. LLMd-only
 * users without KServe read rights).
 *
 * While deployments are still loading, "no deployments rendered" is unknown, not
 * false — classifying now would flash the stronger "platforms are unavailable"
 * warning for a partial-403 platform before flipping to the info notice once its
 * deployments arrive. The classification is deferred until the watches settle (a
 * fully-403 platform still settles loaded: true with its errors).
 */
export const classifyDeploymentErrors = (
  errorsByPlatform: Record<string, Error[]> | undefined,
  deployments: { modelServingPlatformId: string }[] | undefined,
  deploymentsLoaded: boolean,
): { pageErrors: Error[]; forbiddenPlatforms: string[]; partialForbiddenPlatforms: string[] } => {
  const errors: Error[] = [];
  const forbidden: string[] = [];
  for (const [platform, platformErrors] of Object.entries(errorsByPlatform ?? {})) {
    if (platformErrors.length > 0 && platformErrors.every(isForbiddenError)) {
      forbidden.push(platform);
    } else {
      errors.push(...platformErrors);
    }
  }
  if (!deploymentsLoaded) {
    return { pageErrors: errors, forbiddenPlatforms: [], partialForbiddenPlatforms: [] };
  }
  // A platform whose deployments are rendered is not "unavailable", even when some of
  // its auxiliary watches were denied (e.g. a caller without config-resource read
  // rights still sees that platform's deployments). Only claim unavailability for
  // platforms that contributed nothing to the table.
  const platformHasDeployments = (platform: string) =>
    (deployments ?? []).some((d) => d.modelServingPlatformId === platform);
  return {
    pageErrors: errors.toSorted((a, b) => a.message.localeCompare(b.message)),
    forbiddenPlatforms: forbidden.filter((platform) => !platformHasDeployments(platform)),
    // Forbidden platforms that still rendered deployments — surfaced as a scoped
    // notice rather than dropped, so real per-project access gaps stay visible.
    partialForbiddenPlatforms: forbidden.filter((platform) => platformHasDeployments(platform)),
  };
};

type GlobalDeploymentsViewProps = {
  projects: ProjectKind[];
  projectsLoaded: boolean;
  hidePageDescription?: boolean;
  useSubTabPaths?: boolean;
};

const GlobalDeploymentsView: React.FC<GlobalDeploymentsViewProps> = ({
  projects,
  projectsLoaded,
  hidePageDescription = false,
  useSubTabPaths = false,
}) => {
  const { preferredProject, loadError, listingUnavailable } = React.useContext(ProjectsContext);
  const navigate = useNavigate();

  const { hasDeployMethods } = useModelServingDeployMethods();
  const {
    deployments,
    loaded: deploymentsLoaded,
    errorsByPlatform,
  } = React.useContext(ModelDeploymentsContext);
  const hasDeployments = deployments && deployments.length > 0;
  const isLoading = !deploymentsLoaded || !projectsLoaded;
  const isEmpty = projects.length === 0 || (!isLoading && !hasDeployments) || !hasDeployMethods;

  const { projects: modelProjects } = React.useContext(ModelDeploymentsContext);
  const { namespace: modelNamespace } = useParams<{ namespace: string }>();
  const currentProject = modelProjects?.find(byName(modelNamespace));

  const { pageErrors, forbiddenPlatforms, partialForbiddenPlatforms } = React.useMemo(
    () => classifyDeploymentErrors(errorsByPlatform, deployments, deploymentsLoaded),
    [errorsByPlatform, deployments, deploymentsLoaded],
  );
  const forbiddenPlatformErrors = React.useMemo(
    () => getForbiddenPlatformErrors(errorsByPlatform, forbiddenPlatforms),
    [errorsByPlatform, forbiddenPlatforms],
  );
  const partialForbiddenPlatformErrors = React.useMemo(
    () => getForbiddenPlatformErrors(errorsByPlatform, partialForbiddenPlatforms),
    [errorsByPlatform, partialForbiddenPlatforms],
  );
  const hasDeploymentErrors = pageErrors.length > 0;
  const hasForbiddenPlatforms = forbiddenPlatforms.length > 0;
  const hasPartialForbiddenPlatforms = partialForbiddenPlatforms.length > 0;
  const pageDescription = hidePageDescription
    ? undefined
    : 'View and manage the health and performance of deployed models. ';

  const deploymentErrorsAlert = hasDeploymentErrors ? (
    <Alert
      variant="danger"
      isInline
      title="Error encountered while loading deployments"
      isExpandable
      data-testid="error-loading-deployments"
    >
      <List>
        {pageErrors.map((error, index) => (
          <ListItem key={`${index}-${error.message}`}>{error.message}</ListItem>
        ))}
      </List>
    </Alert>
  ) : null;

  const forbiddenPlatformsAlert = hasForbiddenPlatforms ? (
    <Alert
      variant="warning"
      isInline
      title="Some model serving platforms are unavailable"
      data-testid="forbidden-platforms-notice"
    >
      Deployments from the following platforms could not be loaded because you do not have access to
      them: {forbiddenPlatforms.map(getPlatformDisplayName).join(', ')}. Deployments from other
      platforms are shown below.
      {forbiddenPlatformErrors.length > 0 && (
        <ExpandableSection toggleText="View error details">
          <List>
            {forbiddenPlatformErrors.map((message, index) => (
              <ListItem key={`${index}-${message}`}>{message}</ListItem>
            ))}
          </List>
        </ExpandableSection>
      )}
    </Alert>
  ) : null;

  const partialForbiddenAlert = hasPartialForbiddenPlatforms ? (
    <Alert
      variant="info"
      isInline
      title="Some deployments may be missing"
      data-testid="partial-forbidden-platforms-notice"
    >
      Deployments from {partialForbiddenPlatforms.map(getPlatformDisplayName).join(', ')} are shown,
      but some could not be loaded because you do not have access to them in every project.
      {partialForbiddenPlatformErrors.length > 0 && (
        <ExpandableSection toggleText="View error details">
          <List>
            {partialForbiddenPlatformErrors.map((message, index) => (
              <ListItem key={`${index}-${message}`}>{message}</ListItem>
            ))}
          </List>
        </ExpandableSection>
      )}
    </Alert>
  ) : null;

  const getDeploymentsPath = React.useCallback(
    (ns: string) => (useSubTabPaths ? deploymentsInternalPath(ns) : deploymentsLegacyPath(ns)),
    [useSubTabPaths],
  );

  return (
    <>
      {useSubTabPaths && <ModelServingProjectSelection getRedirectPath={getDeploymentsPath} />}
      {deploymentErrorsAlert}
      {forbiddenPlatformsAlert}
      {partialForbiddenAlert}
      <ApplicationsPage
        loaded={!isLoading}
        loadingContent={
          <GlobalModelsLoading
            title="Loading"
            description="Retrieving model data from all projects in the cluster. This can take a few minutes."
            onCancel={() => {
              const redirectProject =
                preferredProject ?? (projects.length > 0 ? projects[0] : undefined);
              if (redirectProject) {
                navigate(getDeploymentsPath(redirectProject.metadata.name));
              }
            }}
          />
        }
        empty={isEmpty}
        emptyStatePage={
          projects.length === 0 && (loadError || listingUnavailable) ? (
            <ProjectsUnavailablePage message={loadError?.message} />
          ) : projects.length === 0 ? (
            <NoProjectsPage />
          ) : !hasDeployMethods ? (
            <EmptyModelServingPlatform />
          ) : (
            <GlobalNoModelsView project={currentProject ?? undefined} />
          )
        }
        description={pageDescription}
        noTitle // rendered inside a TabRoutePage which provides the title
        noHeader={useSubTabPaths}
        title={<TitleWithIcon title="Deployments" objectType={ProjectObjectType.deployedModels} />}
        headerContent={
          useSubTabPaths ? undefined : (
            <ModelServingProjectSelection getRedirectPath={getDeploymentsPath} />
          )
        }
        removeChildrenTopPadding={useSubTabPaths}
        provideChildrenPadding
      >
        <DeploymentsBannerSlot />
        <GlobalDeploymentsTable deployments={deployments ?? []} loaded />
      </ApplicationsPage>
    </>
  );
};

export default GlobalDeploymentsView;
