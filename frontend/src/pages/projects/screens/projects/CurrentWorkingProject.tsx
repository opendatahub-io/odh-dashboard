import * as React from 'react';
import { Link } from 'react-router-dom';
import { Flex, FlexItem, Popover, Title } from '@patternfly/react-core';
import { OutlinedFolderIcon, OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { DashboardPopupIconButton } from '@odh-dashboard/ui-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import './CurrentWorkingProject.scss';

const CurrentWorkingProject: React.FC = () => {
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  const { activeProject } = useWorkingProject();

  if (!enabled || !activeProject) {
    return null;
  }

  const displayName = activeProject.displayName || activeProject.name;
  const href = `/projects/${encodeURIComponent(activeProject.name)}`;

  return (
    <Flex direction={{ default: 'column' }} data-testid="current-working-project">
      <Flex alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem>
          <Title headingLevel="h3" size="md" className="pf-v6-u-mb-0">
            Current working project
          </Title>
        </FlexItem>
        <FlexItem>
          <Popover bodyContent="This is the project that you are currently working in. This affects the resources you see across OpenShift AI. Actions such as configuring or deploying resources will apply to this project only.">
            <DashboardPopupIconButton
              icon={<OutlinedQuestionCircleIcon />}
              aria-label="Working project information"
              className="pf-v6-u-p-0"
              data-testid="current-working-project-help"
            />
          </Popover>
        </FlexItem>
      </Flex>
      <Flex alignItems={{ default: 'alignItemsCenter' }}>
        <FlexItem>{displayName}</FlexItem>
        <FlexItem>
          <Link
            to={href}
            className="odh-current-working-project__link"
            data-testid="current-working-project-link"
          >
            Go to <OutlinedFolderIcon /> <strong>{displayName}</strong>
          </Link>
        </FlexItem>
      </Flex>
    </Flex>
  );
};

export default CurrentWorkingProject;
