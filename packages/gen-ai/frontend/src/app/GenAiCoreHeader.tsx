import * as React from 'react';
import { Flex, FlexItem, Title } from '@patternfly/react-core';
import HeaderIcon from '~/app/HeaderIcon';
import { IconType } from '~/app/types';

type GenAiCoreHeaderProps = {
  title: string;
  icon?: IconType;
};

const GenAiCoreHeader: React.FC<GenAiCoreHeaderProps> = ({ title, icon }) => (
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
  </Flex>
);
export default GenAiCoreHeader;
