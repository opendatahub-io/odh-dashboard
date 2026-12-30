import { Truncate } from '@patternfly/react-core';
import * as React from 'react';
import { Link, LinkProps } from 'react-router-dom';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';

type ProjectLinkProps = {
  project: ProjectKind;
  onProjectClick?: (project: ProjectKind) => void;
};

const ProjectLink: React.FC<Omit<LinkProps, 'to'> & ProjectLinkProps> = ({
  project,
  onProjectClick,
  ...props
}) => {
  const projectName = getDisplayNameFromK8sResource(project);

  return (
    <Link
      to={`/projects/${project.metadata.name}`}
      {...props}
      onClick={(event) => {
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
        props.onClick?.(event);
      }}
    >
      <Truncate content={projectName} />
    </Link>
  );
};

export default ProjectLink;
