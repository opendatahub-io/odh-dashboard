import React from 'react';

import {
  Title,
  Flex,
  FlexItem,
  Stack,
  DescriptionList,
  DescriptionListGroup,
  DescriptionListTerm,
  DescriptionListDescription,
} from '@patternfly/react-core';

import { Artifact } from '#~/third_party/mlmd';
import { getArtifactName } from '#~/pages/pipelines/global/experiments/artifacts/utils';
import PipelinesTableRowTime from '#~/concepts/pipelines/content/tables/PipelinesTableRowTime';
import PipelineRunDrawerRightContent from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/PipelineRunDrawerRightContent';
import { ArtifactUriLink } from '#~/concepts/pipelines/content/artifacts/ArtifactUriLink';

type ArtifactNodeDetailsProps = Pick<
  React.ComponentProps<typeof PipelineRunDrawerRightContent>,
  'upstreamTaskName'
> & {
  artifact: Artifact;
};

export const ArtifactNodeDetails: React.FC<ArtifactNodeDetailsProps> = ({
  artifact,
  upstreamTaskName,
}) => {
  const artifactName = getArtifactName(artifact);

  return (
    <Flex spaceItems={{ default: 'spaceItems2xl' }} direction={{ default: 'column' }}>
      <FlexItem>
        <Stack hasGutter>
          <Title headingLevel="h3">Artifact details</Title>
          <DescriptionList
            isHorizontal
            horizontalTermWidthModifier={{ default: '15ch' }}
            data-testid="artifact-details-description-list"
          >
            <DescriptionListGroup>
              <DescriptionListTerm>Upstream task</DescriptionListTerm>
              <DescriptionListDescription>{upstreamTaskName}</DescriptionListDescription>

              <DescriptionListTerm>Artifact name</DescriptionListTerm>
              <DescriptionListDescription>{artifactName}</DescriptionListDescription>

              <DescriptionListTerm>Artifact type</DescriptionListTerm>
              <DescriptionListDescription>{artifact.getType()}</DescriptionListDescription>

              <DescriptionListTerm>Created at</DescriptionListTerm>
              <DescriptionListDescription>
                <PipelinesTableRowTime date={new Date(artifact.getCreateTimeSinceEpoch())} />
              </DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </Stack>
      </FlexItem>

      <FlexItem>
        <Stack hasGutter>
          <Title headingLevel="h3">Artifact URI</Title>
          <DescriptionList
            isHorizontal
            horizontalTermWidthModifier={{ default: '15ch' }}
            data-testid="artifact-uri-description-list"
          >
            <DescriptionListGroup>
              <DescriptionListTerm>{artifactName}</DescriptionListTerm>
              <DescriptionListDescription>
                <ArtifactUriLink artifact={artifact} />
              </DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </Stack>
      </FlexItem>
    </Flex>
  );
};
