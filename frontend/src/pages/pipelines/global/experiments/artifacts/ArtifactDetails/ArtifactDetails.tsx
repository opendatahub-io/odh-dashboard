import React from 'react';
import { useParams } from 'react-router';

import {
  BreadcrumbItem,
  Button,
  Bullseye,
  EmptyState,
  EmptyStateBody,
  EmptyStateActions,
  EmptyStateFooter,
  EmptyStateVariant,
  Spinner,
  Tab,
  TabTitleText,
  Tabs,
  Truncate,
} from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';

import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import UnauthorizedError from '@odh-dashboard/ui-core/components/UnauthorizedError';
import { PipelineCoreDetailsPageComponent } from '#~/concepts/pipelines/content/types';
import {
  getArtifactResourceName,
  getIsArtifactResourceModelRegistered,
  isArtifactAccessDenied,
} from '#~/pages/pipelines/global/experiments/artifacts/artifactResourceUtils';
import { ArtifactDetailsTabKey } from '#~/pages/pipelines/global/experiments/artifacts/constants';
import { useGetArtifactById } from '#~/concepts/pipelines/apiHooks/useGetArtifactById';
import PipelineContextBreadcrumb from '#~/concepts/pipelines/content/PipelineContextBreadcrumb';
import { ArtifactOverviewDetails } from './ArtifactOverviewDetails';
import ArtifactDetailsTitle from './ArtifactDetailsTitle';

export const ArtifactDetails: PipelineCoreDetailsPageComponent = ({ breadcrumbPath }) => {
  const { artifactId = '' } = useParams();
  const {
    data: artifact,
    loaded: isArtifactLoaded,
    error: artifactError,
    refresh: refreshArtifact,
  } = useGetArtifactById(artifactId);
  const artifactName = getArtifactResourceName(artifact);
  const { status: modelRegistryAvailable } = useIsAreaAvailable(SupportedArea.MODEL_REGISTRY);
  const isArtifactModelRegistered =
    modelRegistryAvailable && getIsArtifactResourceModelRegistered(artifact);

  if (artifactError) {
    if (isArtifactAccessDenied(artifactError)) {
      return <UnauthorizedError accessDomain="artifacts" />;
    }
    return (
      <EmptyState
        headingLevel="h4"
        icon={ExclamationCircleIcon}
        titleText="Error loading artifact details"
        variant={EmptyStateVariant.lg}
      >
        <EmptyStateBody>{artifactError.message}</EmptyStateBody>
        <EmptyStateFooter>
          <EmptyStateActions>
            <Button variant="primary" onClick={() => void refreshArtifact()}>
              Retry
            </Button>
          </EmptyStateActions>
        </EmptyStateFooter>
      </EmptyState>
    );
  }

  if (!isArtifactLoaded) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  return (
    <ApplicationsPage
      title={
        <ArtifactDetailsTitle
          name={artifactName}
          isArtifactModelRegistered={isArtifactModelRegistered}
        />
      }
      loaded={isArtifactLoaded}
      loadError={artifactError}
      breadcrumb={
        <PipelineContextBreadcrumb>
          {breadcrumbPath}
          <BreadcrumbItem isActive>
            <Truncate content={artifactName} />
          </BreadcrumbItem>
        </PipelineContextBreadcrumb>
      }
      empty={false}
      provideChildrenPadding
    >
      <Tabs aria-label="Artifact details tabs" activeKey={ArtifactDetailsTabKey.Overview}>
        <Tab
          eventKey={ArtifactDetailsTabKey.Overview}
          title={<TabTitleText>Overview</TabTitleText>}
          aria-label="Overview"
        >
          <ArtifactOverviewDetails artifact={artifact} />
        </Tab>
        <Tab
          eventKey={ArtifactDetailsTabKey.LineageExplorer}
          title={<TabTitleText>Lineage explorer</TabTitleText>}
          isAriaDisabled
        />
      </Tabs>
    </ApplicationsPage>
  );
};
