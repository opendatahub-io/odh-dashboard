import * as React from 'react';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Truncate,
} from '@patternfly/react-core';

type TaskDetailsPrintKeyValuesProps = {
  items: { label: string; value: React.ReactNode }[];
};

const TaskDetailsPrintKeyValues: React.FC<TaskDetailsPrintKeyValuesProps> = ({ items }) => (
  <DescriptionList
    isHorizontal
    isCompact
    horizontalTermWidthModifier={{
      default: 'minmax(16ch, 40%)',
    }}
  >
    {items.map((result, i) => (
      <DescriptionListGroup style={{ alignItems: 'start' }} key={`item-${i}`}>
        <DescriptionListTerm>
          <Truncate content={result.label} />
        </DescriptionListTerm>
        <DescriptionListDescription data-testid={`${result.label}-item`}>
          {result.value}
        </DescriptionListDescription>
      </DescriptionListGroup>
    ))}
  </DescriptionList>
);

export default TaskDetailsPrintKeyValues;
