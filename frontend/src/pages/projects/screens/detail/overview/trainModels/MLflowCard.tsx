import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Content,
  Flex,
  FlexItem,
  Title,
} from '@patternfly/react-core';
import { ExternalLinkAltIcon } from '@patternfly/react-icons';
import HeaderIcon from '@odh-dashboard/ui-core/design/HeaderIcon';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ProjectObjectType, SectionType } from '#~/concepts/design/utils.ts';
import { useWatchConsoleLinks } from '#~/utilities/useWatchConsoleLinks.tsx';
import { isMLflowConsoleLink } from '#~/app/AppLauncher.tsx';
import { ProjectDetailsContext } from '#~/pages/projects/ProjectDetailsContext';
import ProjectChangeConfirmation from '#~/components/ProjectChangeConfirmation';
import { fireLinkTrackingEvent } from '#~/concepts/analyticsTracking/segmentIOUtils';
import { mlflowExperimentsPath, WORKSPACE_QUERY_PARAM } from '#~/routes/pipelines/mlflow';
import { MlflowTrackingEvents } from '#~/concepts/mlflow/const';

const MLFLOW_DEFAULT_PATH = '/experiments';

export const setWorkspaceQueryParam = (hashPathQuery: string, workspace: string): string => {
  const queryIndex = hashPathQuery.indexOf('?');
  const pathname = queryIndex === -1 ? hashPathQuery : hashPathQuery.slice(0, queryIndex);
  const existingQuery = queryIndex === -1 ? '' : hashPathQuery.slice(queryIndex + 1);
  const params = new URLSearchParams(existingQuery);
  params.set(WORKSPACE_QUERY_PARAM, workspace);
  return `${pathname}?${params.toString()}`;
};

export const buildMLflowExperimentsWorkspaceHref = (href: string, projectName: string): string => {
  const base = href.replace(/\/+$/, '');
  const hashPath = setWorkspaceQueryParam(MLFLOW_DEFAULT_PATH, projectName);
  return `${base}/#${hashPath}`;
};

const MLflowCard: React.FC = () => {
  const navigate = useNavigate();
  const { currentProject } = React.useContext(ProjectDetailsContext);
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);
  const { consoleLinks } = useWatchConsoleLinks();
  const mlflowLink = consoleLinks.find((link) => isMLflowConsoleLink(link.metadata?.name));
  const projectName = currentProject.metadata.name;
  const projectDisplayName = getDisplayNameFromK8sResource(currentProject);

  const handleGoToExperiments = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === projectName) {
      navigate(mlflowExperimentsPath);
      return;
    }
    setProjectChangeRequested(true);
  }, [activeProject?.name, navigate, projectName, unifiedProjectSelectorEnabled]);

  const trackGoToExperiments = React.useCallback(() => {
    fireLinkTrackingEvent(MlflowTrackingEvents.EMBEDDED_VIEW_OPENED, {
      from: window.location.pathname,
      section: 'project-overview',
    });
  }, []);

  if (!mlflowLink) {
    return null;
  }

  const mlflowWorkspaceHref = projectName
    ? buildMLflowExperimentsWorkspaceHref(mlflowLink.spec.href, projectName)
    : mlflowLink.spec.href;

  return (
    <>
      {projectChangeRequested && (
        <ProjectChangeConfirmation
          projectName={projectName}
          projectDisplayName={projectDisplayName}
          activeProjectName={activeProject?.name}
          activeProjectDisplayName={activeProject?.displayName}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            navigate(mlflowExperimentsPath);
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      <Card>
        <CardHeader>
          <Flex gap={{ default: 'gapSm' }} alignItems={{ default: 'alignItemsCenter' }}>
            <FlexItem>
              <HeaderIcon type={ProjectObjectType.mlflow} sectionType={SectionType.training} />
            </FlexItem>
            <FlexItem>
              <Title headingLevel="h1" size="xl">
                Experiment tracking
              </Title>
            </FlexItem>
          </Flex>
        </CardHeader>
        <CardBody>
          <Content component="p" style={{ maxWidth: '620px' }}>
            Track your pipeline experiments with the embedded MLflow experience on the{' '}
            <strong>Experiments</strong> page, or launch MLflow in a new tab.
          </Content>
        </CardBody>
        <CardFooter>
          <Flex gap={{ default: 'gapMd' }}>
            <FlexItem>
              <Button
                data-testid="embedded-mlflow-experiments-link"
                variant="link"
                onClick={() => {
                  trackGoToExperiments();
                  handleGoToExperiments();
                }}
              >
                Go to <strong>Experiments</strong>
              </Button>
            </FlexItem>
            <FlexItem>
              <Button
                data-testid="mlflow-jump-link"
                component="a"
                variant="link"
                href={mlflowWorkspaceHref}
                target="_blank"
                rel="noopener noreferrer"
                icon={<ExternalLinkAltIcon />}
                iconPosition="right"
                onClick={() =>
                  fireLinkTrackingEvent(MlflowTrackingEvents.LAUNCH_CLICKED, {
                    from: window.location.pathname,
                    href: mlflowWorkspaceHref,
                    section: 'project-overview',
                  })
                }
              >
                Launch MLflow
              </Button>
            </FlexItem>
          </Flex>
        </CardFooter>
      </Card>
    </>
  );
};

export default MLflowCard;
