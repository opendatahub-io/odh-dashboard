import React from 'react';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
} from '@patternfly/react-core';
import { MaxHeightCodeEditor } from '#~/components/MaxHeightCodeEditor';

type ArtifactMetadataDescriptionListProps = {
  entries: [string, unknown][];
};

export const ArtifactMetadataDescriptionList: React.FC<ArtifactMetadataDescriptionListProps> = ({
  entries,
}) => (
  <DescriptionList
    isHorizontal
    horizontalTermWidthModifier={{ default: '20ch' }}
    data-testid="artifact-metadata-list"
  >
    {entries.map(([name, value]) => (
      <DescriptionListGroup key={name}>
        <DescriptionListTerm className="pf-v6-u-text-nowrap">{name}</DescriptionListTerm>
        <DescriptionListDescription>
          {value != null && typeof value === 'object' ? (
            <MaxHeightCodeEditor isReadOnly code={JSON.stringify(value, null, 2)} maxHeight={300} />
          ) : (
            String(value ?? '—')
          )}
        </DescriptionListDescription>
      </DescriptionListGroup>
    ))}
  </DescriptionList>
);
