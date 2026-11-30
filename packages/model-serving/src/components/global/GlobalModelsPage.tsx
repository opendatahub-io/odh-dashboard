import React from 'react';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import InvalidProject from '@odh-dashboard/ui-core/components/InvalidProject';
import { byName } from '@odh-dashboard/k8s-core';
import { LazyCodeRefComponent, useExtensions } from '@odh-dashboard/plugin-core';
import { isDetailTabExtension } from '@odh-dashboard/plugin-core/extension-points';
import { ExtensibleDetailTabs } from '@odh-dashboard/plugin-core/helpers/ui';
import { Bullseye, Spinner, PageSection, Content } from '@patternfly/react-core';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import GlobalDeploymentsView from './GlobalDeploymentsView';
import {
  DEPLOYMENTS_LEGACY_EXTERNAL_TAB_SEGMENT,
  deploymentsExternalPath,
  deploymentsInternalPath,
  deploymentsLegacyPath,
  getLegacyNamespaceFromPath,
  isExternalDeploymentsPath,
  DEPLOYMENTS_BASE_PATH,
  DEPLOYMENTS_EXTERNAL_SEGMENT,
  DEPLOYMENTS_INTERNAL_SEGMENT,
} from './deploymentsPaths';
import { ModelDeploymentsProvider } from '../../concepts/ModelDeploymentsContext';
import { resolveMultiProjectPlatformOverride } from '../../concepts/resolvePlatformOverride';
import {
  isModelServingPlatformExtension,
  isModelServingPlatformGlobalModelsPage,
} from '../../../extension-points';

/** Keep in sync with MaaS odhExtensions GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP. */
export const GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP = 'model-serving.global-deployments';
const INTERNAL_MODELS_TAB_ID = 'internal-models';
const EXTERNAL_MODELS_TAB_ID = 'external-models';
const DEPLOYMENTS_PAGE_DESCRIPTION =
  'View and manage the health and performance of deployed models. ';

type GlobalModelsPageContentProps = {
  hidePageDescription?: boolean;
  hasDeploymentSubTabs?: boolean;
};

const GlobalModelsPageContent: React.FC<GlobalModelsPageContentProps> = ({
  hidePageDescription = false,
  hasDeploymentSubTabs = false,
}) => {
  const availablePlatforms = useExtensions(isModelServingPlatformExtension);
  const globalPageExtensions = useExtensions(isModelServingPlatformGlobalModelsPage);
  const {
    projects,
    loaded: projectsLoaded,
    preferredProject,
    updatePreferredProject,
    loadError,
    listingUnavailable,
  } = React.useContext(ProjectsContext);
  const { namespace } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  // The route's namespace is the source of truth for this page: sync the persisted project
  // selection (and therefore the watches and the selector) to it so that URL navigations
  // (reload, bookmark, shared link) do not keep targeting the previously selected namespace.
  React.useEffect(() => {
    if (!namespace) {
      return;
    }
    const routeProject = projects.find(byName(namespace));
    if (routeProject && preferredProject?.metadata.name !== namespace) {
      updatePreferredProject(routeProject);
    }
  }, [namespace, projects, preferredProject, updatePreferredProject]);

  const projectsToShow = React.useMemo(() => {
    if (namespace) {
      if (projectsLoaded) {
        return projects.filter((project) => project.metadata.name === namespace);
      }
      // DELIBERATE TRADEOFF: while projects load under a URL namespace, we
      // serve the stale preferred project to avoid flashing an empty page.
      // This means ModelDeploymentsProvider briefly starts watchers for the
      // previous project's deployments under a URL naming another project.
      // Transient, self-correcting (the route-sync effect fires once projects
      // load), and accepted: the alternative (an empty flash) is worse UX.
      return preferredProject ? [preferredProject] : projects;
    }
    if (preferredProject) {
      return [preferredProject];
    }
    return projects;
  }, [preferredProject, projects, namespace, projectsLoaded]);

  React.useEffect(() => {
    if (hasDeploymentSubTabs && isExternalDeploymentsPath(location.pathname)) {
      return;
    }
    if (!namespace && preferredProject) {
      navigate(
        hasDeploymentSubTabs
          ? deploymentsInternalPath(preferredProject.metadata.name)
          : deploymentsLegacyPath(preferredProject.metadata.name),
        { replace: true },
      );
    }
  }, [hasDeploymentSubTabs, location.pathname, namespace, preferredProject, navigate]);

  const globalPageOverride = React.useMemo(
    () =>
      resolveMultiProjectPlatformOverride(projectsToShow, availablePlatforms, globalPageExtensions),
    [projectsToShow, availablePlatforms, globalPageExtensions],
  );

  if (globalPageOverride) {
    return (
      <LazyCodeRefComponent
        component={globalPageOverride.properties.component}
        fallback={
          <Bullseye>
            <Spinner />
          </Bullseye>
        }
      />
    );
  }

  // A route namespace that matches no discoverable project is invalid (stale bookmark,
  // deleted project) — not an empty project list. Distinguish it from a denied or failed
  // listing, which GlobalDeploymentsView reports through ProjectsUnavailablePage.
  const invalidNamespace =
    !!namespace &&
    projectsLoaded &&
    !loadError &&
    !listingUnavailable &&
    !projects.some(byName(namespace));
  if (invalidNamespace) {
    return (
      <InvalidProject
        namespace={namespace}
        getRedirectPath={(ns) =>
          hasDeploymentSubTabs ? deploymentsInternalPath(ns) : deploymentsLegacyPath(ns)
        }
      />
    );
  }

  return (
    <ModelDeploymentsProvider projects={projectsToShow}>
      <GlobalDeploymentsView
        projects={projectsToShow}
        projectsLoaded={projectsLoaded}
        hidePageDescription={hidePageDescription}
        useSubTabPaths={hasDeploymentSubTabs}
      />
    </ModelDeploymentsProvider>
  );
};

const GlobalModelsPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { namespace } = useParams();
  const tabExtensions = useExtensions(isDetailTabExtension);

  const deploymentTabExtensions = React.useMemo(
    () =>
      tabExtensions.filter((ext) => ext.properties.group === GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP),
    [tabExtensions],
  );

  const hasDeploymentSubTabs = deploymentTabExtensions.length > 0;

  React.useEffect(() => {
    if (hasDeploymentSubTabs) {
      const legacyNamespace = getLegacyNamespaceFromPath(location.pathname);
      if (legacyNamespace) {
        navigate(deploymentsInternalPath(legacyNamespace), { replace: true });
        return;
      }

      if (location.pathname.includes(`/${DEPLOYMENTS_LEGACY_EXTERNAL_TAB_SEGMENT}`)) {
        navigate(deploymentsExternalPath(namespace), { replace: true });
      }
      return;
    }

    const subTabInternalMatch = location.pathname.match(
      new RegExp(`^${DEPLOYMENTS_BASE_PATH}/${DEPLOYMENTS_INTERNAL_SEGMENT}(?:/([^/]+))?$`),
    );
    if (subTabInternalMatch) {
      navigate(deploymentsLegacyPath(subTabInternalMatch[1]), { replace: true });
      return;
    }

    const subTabExternalMatch = location.pathname.match(
      new RegExp(`^${DEPLOYMENTS_BASE_PATH}/${DEPLOYMENTS_EXTERNAL_SEGMENT}(?:/([^/]+))?$`),
    );
    if (subTabExternalMatch) {
      navigate(deploymentsLegacyPath(subTabExternalMatch[1]), { replace: true });
    }
  }, [hasDeploymentSubTabs, location.pathname, namespace, navigate]);

  const onSelect = React.useCallback(
    (tabKey: string, options?: { replace?: boolean }) => {
      if (tabKey === EXTERNAL_MODELS_TAB_ID) {
        navigate(deploymentsExternalPath(namespace), { replace: options?.replace });
        return;
      }
      navigate(deploymentsInternalPath(namespace), { replace: options?.replace });
    },
    [namespace, navigate],
  );

  if (!hasDeploymentSubTabs) {
    return <GlobalModelsPageContent />;
  }

  const activeKey = isExternalDeploymentsPath(location.pathname)
    ? EXTERNAL_MODELS_TAB_ID
    : INTERNAL_MODELS_TAB_ID;

  return (
    <>
      <PageSection hasBodyWrapper={false}>
        <Content component="p" data-testid="app-page-description">
          {DEPLOYMENTS_PAGE_DESCRIPTION}
        </Content>
      </PageSection>
      <ExtensibleDetailTabs
        activeKey={activeKey}
        onSelect={onSelect}
        isSubtab
        mountOnEnter
        unmountOnExit
        tabContentIsFilled={false}
        staticTabs={[
          {
            id: INTERNAL_MODELS_TAB_ID,
            title: 'Internal models',
            content: <GlobalModelsPageContent hidePageDescription hasDeploymentSubTabs />,
          },
        ]}
        extensionTabs={deploymentTabExtensions}
        group={GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP}
        ariaLabel="Deployments sub-tabs"
        testId="global-deployments-sub-tabs"
      />
    </>
  );
};

export default GlobalModelsPage;
