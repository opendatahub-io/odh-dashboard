import React from 'react';
import {
  Alert,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Flex,
  FlexItem,
  Label,
} from '@patternfly/react-core';
import { LazyCodeRefComponent, useExtensions } from '@odh-dashboard/plugin-core';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';
import { isMcpDeployPrerequisiteRowExtension } from '~/odh/extension-points';
import {
  McpPrerequisiteState,
  type McpDeployPrerequisitesStatus,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getPrerequisiteDescription,
  getPrerequisiteRows,
  getPrerequisiteState,
  type McpPrerequisiteRow,
} from '~/odh/utils/mcpDeployPrerequisites';

type McpDeployPrerequisitesProps = {
  prerequisites?: McpPrerequisites;
  /** Which prerequisites the selected project already has, once known. */
  status?: McpDeployPrerequisitesStatus;
  /** Passed to rows that other packages add. */
  namespace: string;
  image: string;
};

type RowLabelsProps = {
  row: McpPrerequisiteRow;
  state?: McpPrerequisiteState;
};

const RowLabels: React.FC<RowLabelsProps> = ({ row, state }) => {
  const stateTestId = `mcp-deploy-prerequisite-${row.key}-state`;
  const foundLabel = (
    <Label isCompact status="success" data-testid={stateTestId}>
      Found
    </Label>
  );

  if (row.createdIfMissing) {
    return state === McpPrerequisiteState.FOUND ? (
      foundLabel
    ) : (
      <Label isCompact color="blue" variant="outline" data-testid={stateTestId}>
        {state === McpPrerequisiteState.MISSING ? 'Will be created' : 'Created if missing'}
      </Label>
    );
  }

  return (
    <Flex spaceItems={{ default: 'spaceItemsSm' }}>
      <FlexItem>
        <Label isCompact variant={row.required ? 'filled' : 'outline'}>
          {row.required ? 'Required' : 'Optional'}
        </Label>
      </FlexItem>
      {state === McpPrerequisiteState.FOUND ? <FlexItem>{foundLabel}</FlexItem> : null}
      {state === McpPrerequisiteState.MISSING ? (
        <FlexItem>
          <Label
            isCompact
            status={row.required ? 'warning' : undefined}
            variant={row.required ? 'filled' : 'outline'}
            data-testid={stateTestId}
          >
            Missing
          </Label>
        </FlexItem>
      ) : null}
    </Flex>
  );
};

const McpDeployPrerequisites: React.FC<McpDeployPrerequisitesProps> = ({
  prerequisites,
  status,
  namespace,
  image,
}) => {
  const rows = React.useMemo(() => getPrerequisiteRows(prerequisites), [prerequisites]);
  const extraRows = useExtensions(isMcpDeployPrerequisiteRowExtension);

  if (rows.length === 0) {
    return null;
  }

  return (
    <Alert variant="info" isInline title="Prerequisite" data-testid="mcp-deploy-prerequisites">
      <Content component="p" className="pf-v6-u-mb-sm">
        This MCP server needs the following in the selected project. Set them up before deploying.
      </Content>
      <DescriptionList isCompact isHorizontal>
        {rows.map((row) => {
          const state = getPrerequisiteState(row, status);
          const description = getPrerequisiteDescription(row, state);
          return (
            <DescriptionListGroup key={row.key} data-testid={`mcp-deploy-prerequisite-${row.key}`}>
              <DescriptionListTerm>{row.kind}</DescriptionListTerm>
              <DescriptionListDescription>
                <Flex
                  spaceItems={{ default: 'spaceItemsSm' }}
                  alignItems={{ default: 'alignItemsCenter' }}
                >
                  {row.name ? <FlexItem>{row.name}</FlexItem> : null}
                  <FlexItem>
                    <RowLabels row={row} state={state} />
                  </FlexItem>
                </Flex>
                {description ? <Content component="small">{description}</Content> : null}
              </DescriptionListDescription>
            </DescriptionListGroup>
          );
        })}
        {extraRows.map((extension) => (
          <LazyCodeRefComponent
            key={extension.properties.id}
            component={extension.properties.component}
            props={{ namespace, image }}
          />
        ))}
      </DescriptionList>
    </Alert>
  );
};

export default McpDeployPrerequisites;
