import React from 'react';

import {
  DrawerHead,
  Title,
  Content,
  DrawerActions,
  DrawerCloseButton,
  DrawerPanelBody,
  Tabs,
  Tab,
  TabTitleText,
  EmptyState,
  EmptyStateVariant,
  TabContentBody,
} from '@patternfly/react-core';

import PipelineRunDrawerRightContent from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/PipelineRunDrawerRightContent';
import { isMetricsArtifactType } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils';
import { ArtifactResourceNodeDetails } from './ArtifactResourceNodeDetails';
import {
  ArtifactResourceVisualization,
  hasArtifactResourceVisualization,
} from './ArtifactResourceVisualization';
import { ArtifactNodeDetails } from './ArtifactNodeDetails';
import { ArtifactVisualization } from './ArtifactVisualization';

type ArtifactNodeDrawerContentProps = Omit<
  React.ComponentProps<typeof PipelineRunDrawerRightContent>,
  'runtimeTask' | 'artifactTasks' | 'run'
>;

enum ArtifactNodeDrawerTab {
  Details = 'details',
  Visualization = 'visualization',
}

export const ArtifactNodeDrawerContent: React.FC<ArtifactNodeDrawerContentProps> = ({
  task,
  upstreamTaskName,
  onClose,
}) => {
  const [activeTab, setActiveTab] = React.useState<string | number>(ArtifactNodeDrawerTab.Details);
  const artifact = task?.metadata;
  const resource = task?.resource;
  const schemaTitle = task?.inputs?.artifacts?.[0]?.type?.replace(/\s+\([^)]*\)$/, '');
  const showVisualization = resource
    ? hasArtifactResourceVisualization(resource, schemaTitle)
    : Boolean(artifact && isMetricsArtifactType(artifact.getType()));

  return task ? (
    <>
      <DrawerHead>
        <Title headingLevel="h2" size="xl" tabIndex={-1} data-testid="pipeline-drawer-task-title">
          {task.name}
        </Title>
        {task.status?.podName && <Content component="small">{task.status.podName}</Content>}
        <DrawerActions>
          <DrawerCloseButton onClick={onClose} />
        </DrawerActions>
      </DrawerHead>
      <DrawerPanelBody
        className="pipeline-run__drawer-panel-body pf-v6-u-p-sm"
        data-testid="pipeline-run-drawer-right-content"
      >
        {resource || artifact ? (
          <Tabs
            aria-label="Artifact node detail tabs"
            activeKey={activeTab}
            onSelect={(_, tabName: string | number) => setActiveTab(tabName)}
            style={{ flexShrink: 0 }}
          >
            <Tab
              eventKey={ArtifactNodeDrawerTab.Details}
              title={<TabTitleText>Artifact details</TabTitleText>}
              aria-label="Artifact details"
            >
              <TabContentBody className="pf-v6-u-pl-sm pf-v6-u-pt-lg">
                {resource ? (
                  <ArtifactResourceNodeDetails
                    artifact={resource}
                    schemaTitle={schemaTitle}
                    upstreamTaskName={upstreamTaskName}
                    name={task.name}
                    sources={task.resources}
                  />
                ) : (
                  artifact && (
                    <ArtifactNodeDetails artifact={artifact} upstreamTaskName={upstreamTaskName} />
                  )
                )}
              </TabContentBody>
            </Tab>
            {showVisualization && (
              <Tab
                eventKey={ArtifactNodeDrawerTab.Visualization}
                title={<TabTitleText>Visualization</TabTitleText>}
                aria-label="Visualization"
              >
                <TabContentBody className="pf-v6-u-pl-sm">
                  {resource ? (
                    <ArtifactResourceVisualization artifact={resource} schemaTitle={schemaTitle} />
                  ) : (
                    artifact && <ArtifactVisualization artifact={artifact} />
                  )}
                </TabContentBody>
              </Tab>
            )}
          </Tabs>
        ) : (
          <EmptyState
            headingLevel="h4"
            titleText="Content is not available yet."
            variant={EmptyStateVariant.xs}
          />
        )}
      </DrawerPanelBody>
    </>
  ) : null;
};
