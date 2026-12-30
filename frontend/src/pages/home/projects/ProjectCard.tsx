import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  CardBody,
  CardFooter,
  CardHeader,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Content,
  Timestamp,
  Truncate,
  Flex,
  FlexItem,
} from '@patternfly/react-core';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import {
  getDescriptionFromK8sResource,
  getDisplayNameFromK8sResource,
} from '@odh-dashboard/k8s-core';
import TruncatedText from '@odh-dashboard/ui-core/components/TruncatedText';
import { TypeBorderedCard } from '@odh-dashboard/ui-core';
import { SectionType } from '#~/concepts/design/utils';
import { getProjectOwner } from '#~/concepts/projects/utils';
import { fireLinkTrackingEvent } from '#~/concepts/analyticsTracking/segmentIOUtils';
import { AILabel } from '#~/pages/projects/screens/projects/AILabel';

interface ProjectCardProps {
  project: ProjectKind;
  onProjectClick?: (project: ProjectKind) => void;
}

const ProjectCard: React.FC<ProjectCardProps> = ({ project, onProjectClick }) => {
  const projectHref = `/projects/${project.metadata.name}`;

  return (
    <TypeBorderedCard
      key={project.metadata.uid}
      sectionType={SectionType.organize}
      isGlass
      data-testid={`project-card-${project.metadata.name}`}
    >
      <CardHeader>
        <Flex spaceItems={{ default: 'spaceItemsSm' }}>
          <FlexItem>
            <Button
              data-testid={`project-link-${project.metadata.name}`}
              variant="link"
              isInline
              component={(props: React.ComponentProps<'a'>) => <Link {...props} to={projectHref} />}
              onClick={(event) => {
                fireLinkTrackingEvent('HomeCardClicked', {
                  to: projectHref,
                  type: 'project',
                });
                const isPrimaryUnmodifiedClick =
                  event.button === 0 &&
                  !event.metaKey &&
                  !event.ctrlKey &&
                  !event.shiftKey &&
                  !event.altKey;
                if (onProjectClick && isPrimaryUnmodifiedClick) {
                  event.preventDefault();
                  onProjectClick(project);
                }
              }}
              style={{ fontSize: 'var(--pf-t--global--font--size--body--default)' }}
            >
              <Truncate
                // TODO: Remove the inline style for underline once https://github.com/patternfly/patternfly/issues/7255 is resolved and PF versions are updated
                style={{ textDecoration: 'underline' }}
                content={getDisplayNameFromK8sResource(project)}
              />
            </Button>
          </FlexItem>
          <FlexItem>
            <AILabel />
          </FlexItem>
        </Flex>
      </CardHeader>
      <CardBody>
        <Content>
          <Content component="small">
            <TruncatedText maxLines={3} content={getDescriptionFromK8sResource(project)} />
          </Content>
        </Content>
      </CardBody>
      <CardFooter>
        <DescriptionList isCompact>
          <DescriptionListGroup>
            <DescriptionListTerm>Created</DescriptionListTerm>
            <DescriptionListDescription>
              {project.metadata.creationTimestamp ? (
                <Timestamp
                  date={new Date(project.metadata.creationTimestamp)}
                  style={{ color: 'var(--pf-t--global--text--color--regular)' }}
                />
              ) : (
                'Unknown'
              )}
            </DescriptionListDescription>
          </DescriptionListGroup>
          <DescriptionListGroup>
            <DescriptionListTerm>Owner</DescriptionListTerm>
            <DescriptionListDescription>
              <Truncate content={getProjectOwner(project) || 'Unknown'} />
            </DescriptionListDescription>
          </DescriptionListGroup>
        </DescriptionList>
      </CardFooter>
    </TypeBorderedCard>
  );
};

export default ProjectCard;
