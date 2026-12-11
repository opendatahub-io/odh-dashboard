import * as React from 'react';
import { Content, Flex, FlexItem, Title } from '@patternfly/react-core';
import { useParams } from 'react-router-dom';
import { ProjectIconWithSize } from '@odh-dashboard/internal/concepts/projects/ProjectIconWithSize';
import { IconSize } from '@odh-dashboard/internal/types';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import GenAiCoreProjectSelector from '~/app/GenAiCoreProjectSelector';
import HeaderIcon from '~/app/HeaderIcon';
import { IconType } from '~/app/types';

type GenAiCoreHeaderProps = {
  title: string;
  icon?: IconType;
  getRedirectPath?: (namespace: string) => string;
};

const LegacyProjectSelector: React.FC<{ getRedirectPath: (namespace: string) => string }> = ({
  getRedirectPath,
}) => {
  const { namespace } = useParams<{ namespace: string }>();

  return (
    <FlexItem>
      <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
        <ProjectIconWithSize size={IconSize.LG} />
        <FlexItem>
          <Content component="p">Project</Content>
        </FlexItem>
        <FlexItem>
          <GenAiCoreProjectSelector namespace={namespace} getRedirectPath={getRedirectPath} />
        </FlexItem>
      </Flex>
    </FlexItem>
  );
};

const GenAiCoreHeader: React.FC<GenAiCoreHeaderProps> = ({ title, icon, getRedirectPath }) => {
  const { status } = useWorkingProject();
  // Without a working-project provider the module runs standalone and keeps the namespace selector.
  const isStandaloneMode = status === WorkingProjectStatusValue.ProviderAbsent;

  return (
    <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapLg' }}>
      <FlexItem>
        <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
          {icon && (
            <FlexItem>
              <HeaderIcon icon={icon} />
            </FlexItem>
          )}
          <FlexItem>
            <Title headingLevel="h1" data-testid="page-title">
              {title}
            </Title>
          </FlexItem>
        </Flex>
      </FlexItem>
      {isStandaloneMode && getRedirectPath && (
        <LegacyProjectSelector getRedirectPath={getRedirectPath} />
      )}
    </Flex>
  );
};
export default GenAiCoreHeader;
