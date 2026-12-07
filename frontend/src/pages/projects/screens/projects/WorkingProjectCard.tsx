import * as React from 'react';
import { Link } from 'react-router-dom';
import { Flex, FlexItem, Popover, Title } from '@patternfly/react-core';
import { OutlinedFolderIcon, OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { DashboardPopupIconButton } from '@odh-dashboard/ui-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';

const WorkingProjectCard: React.FC = () => {
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  const { activeProject } = useWorkingProject();

  if (!enabled || !activeProject) {
    return null;
  }

  const displayName = activeProject.displayName || activeProject.name;
  const href = `/projects/${encodeURIComponent(activeProject.name)}`;

  return (
    <Flex direction={{ default: 'column' }}>
      <Flex alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem>
          <Title headingLevel="h3" size="md" className="pf-v6-u-mb-0" style={{ marginBottom: 0 }}>
            Working project
          </Title>
        </FlexItem>
        <FlexItem>
          <Popover
            headerContent="Working project"
            bodyContent="The project you are currently working in. Actions such as deployments and configurations will apply to this project."
          >
            <DashboardPopupIconButton
              icon={<OutlinedQuestionCircleIcon />}
              aria-label="Working project information"
              className="pf-v6-u-p-0"
            />
          </Popover>
        </FlexItem>
      </Flex>
      <Flex alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem className="pf-v6-u-mr-lg">{displayName}</FlexItem>
        <FlexItem>
          <Link to={href} data-testid="working-project-card-link">
            Go to <OutlinedFolderIcon /> <strong>{displayName}</strong>
          </Link>
        </FlexItem>
      </Flex>
    </Flex>
  );
};

export default WorkingProjectCard;
