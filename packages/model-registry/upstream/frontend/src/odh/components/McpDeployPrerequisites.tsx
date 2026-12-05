import React from 'react';
import {
  Alert,
  Button,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Flex,
  FlexItem,
  Label,
  Popover,
  Spinner,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';
import CodeBlockComponent from '~/app/shared/markdown/components/CodeBlockComponent';
import {
  McpPrerequisiteState,
  type McpDeployPrerequisitesStatus,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getEnvironmentVariableState,
  getPrerequisiteDescription,
  getPrerequisiteRows,
  getPrerequisiteState,
  groupPrerequisiteRowsByKind,
  MCP_PREREQUISITE_ENVIRONMENT_VISIBLE,
  McpPrerequisiteGroup,
  type McpPrerequisiteRow,
} from '~/odh/utils/mcpDeployPrerequisites';

type McpDeployPrerequisitesProps = {
  prerequisites?: McpPrerequisites;
  /** Which prerequisites the selected project already has, once known. */
  status?: McpDeployPrerequisitesStatus;
  /** The selected project is being checked, so the rows it will answer for say so. */
  isCheckingStatus?: boolean;
  /** The variables the YAML configuration sets; left out when the YAML cannot be read. */
  setEnvVars?: string[];
  /** Called when one of the panel's popovers opens or goes away. */
  onPopoverOpenChange?: (isOpen: boolean) => void;
};

type RowLabelsProps = {
  row: McpPrerequisiteRow;
  state?: McpPrerequisiteState;
  /** The project has been asked about this row and has not answered yet. */
  isChecking: boolean;
};

const RowLabels: React.FC<RowLabelsProps> = ({ row, state, isChecking }) => {
  const stateTestId = `mcp-deploy-prerequisite-${row.key}-state`;
  const foundLabel = (
    <Label isCompact status="success" data-testid={stateTestId}>
      {row.group === McpPrerequisiteGroup.ENVIRONMENT ? 'Set' : 'Found'}
    </Label>
  );
  const checkingLabel = (
    <Label
      isCompact
      variant="outline"
      icon={<Spinner size="sm" aria-label="Checking the project" />}
      data-testid={`mcp-deploy-prerequisite-${row.key}-checking`}
    >
      Checking
    </Label>
  );

  if (row.createdIfMissing) {
    if (isChecking) {
      return checkingLabel;
    }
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
        <Label isCompact color={row.required ? 'red' : 'grey'}>
          {row.required ? 'Required' : 'Optional'}
        </Label>
      </FlexItem>
      {isChecking ? <FlexItem>{checkingLabel}</FlexItem> : null}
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

const ENVIRONMENT_LIST_ID = 'mcp-deploy-prerequisites-environment-list';
const COMMAND_HELP =
  'Run this in the selected project, with your own values in place of the examples.';
const CONTENT_HELP = 'Deploying creates the ConfigMap with this content.';
const NEEDED_INTRO =
  'This MCP server needs the following in the selected project. Set them up before deploying.';
const OPTIONAL_INTRO = 'This MCP server can use the following. None of them is required to deploy.';
// Wide enough for the longest kind, "Environment variable", and the same in both lists.
const TERM_WIDTH = { default: '20ch' };

const PopoverOpenContext = React.createContext<((isOpen: boolean) => void) | undefined>(undefined);

type CodePopoverProps = {
  linkText: string;
  header: string;
  help: string;
  code: string;
  popoverTestId: string;
  linkTestId: string;
  copyTestId: string;
};

/** A link that shows something to copy, kept out of the way until it is asked for. */
const CodePopover: React.FC<CodePopoverProps> = ({
  linkText,
  header,
  help,
  code,
  popoverTestId,
  linkTestId,
  copyTestId,
}) => {
  const onOpenChange = React.useContext(PopoverOpenContext);
  const [isOpen, setIsOpen] = React.useState(false);
  // An effect, so that a popover whose row loses the link while it is open is counted out too.
  React.useEffect(() => {
    if (!isOpen || !onOpenChange) {
      return undefined;
    }
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [isOpen, onOpenChange]);

  return (
    <Popover
      headerContent={header}
      bodyContent={
        <Stack hasGutter>
          <StackItem>
            <Content component="small">{help}</Content>
          </StackItem>
          <StackItem>
            <CodeBlockComponent copyTestId={copyTestId}>{code}</CodeBlockComponent>
          </StackItem>
        </Stack>
      }
      position="auto"
      maxWidth="450px"
      data-testid={popoverTestId}
      onShow={() => setIsOpen(true)}
      onHide={() => setIsOpen(false)}
    >
      <Button variant="link" isInline data-testid={linkTestId}>
        {linkText}
      </Button>
    </Popover>
  );
};

type PrerequisiteRowProps = {
  row: McpPrerequisiteRow;
  status?: McpDeployPrerequisitesStatus;
  isCheckingStatus?: boolean;
  setEnvVars?: string[];
};

/** A prerequisite's name, whether it is required and there, and what it is for. */
const PrerequisiteDetail: React.FC<PrerequisiteRowProps> = ({
  row,
  status,
  isCheckingStatus,
  setEnvVars,
}) => {
  const state =
    row.group === McpPrerequisiteGroup.ENVIRONMENT
      ? getEnvironmentVariableState(row, setEnvVars)
      : getPrerequisiteState(row, status);
  // Only rows that name an object the project can be asked about.
  const isChecking = !!isCheckingStatus && !state && !!row.resourceType && !!row.name;
  const description = getPrerequisiteDescription(row, state);
  const testId = `mcp-deploy-prerequisite-${row.key}`;
  return (
    <>
      <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
        {row.name ? <FlexItem>{row.name}</FlexItem> : null}
        <FlexItem>
          <RowLabels row={row} state={state} isChecking={isChecking} />
        </FlexItem>
        {row.createCommand ? (
          <FlexItem>
            <CodePopover
              linkText="View create command"
              header="Create the secret"
              help={COMMAND_HELP}
              code={row.createCommand}
              popoverTestId={`${testId}-popover`}
              linkTestId={`${testId}-view-command`}
              copyTestId={`${testId}-copy`}
            />
          </FlexItem>
        ) : null}
        {row.defaultContent && state !== McpPrerequisiteState.FOUND ? (
          <FlexItem>
            <CodePopover
              linkText="View content"
              header="ConfigMap content"
              help={CONTENT_HELP}
              code={row.defaultContent}
              popoverTestId={`${testId}-content-popover`}
              linkTestId={`${testId}-view-content`}
              copyTestId={`${testId}-content-copy`}
            />
          </FlexItem>
        ) : null}
      </Flex>
      {description ? (
        <Content component="small" data-testid={`${testId}-description`}>
          {description}
        </Content>
      ) : null}
    </>
  );
};

type PrerequisiteKindGroupProps = {
  kind: string;
  rows: McpPrerequisiteRow[];
  status?: McpDeployPrerequisitesStatus;
  isCheckingStatus?: boolean;
  setEnvVars?: string[];
};

/** The prerequisites of one kind, with the kind said once for all of them. */
const PrerequisiteKindGroup: React.FC<PrerequisiteKindGroupProps> = ({
  kind,
  rows,
  status,
  isCheckingStatus,
  setEnvVars,
}) => (
  <DescriptionListGroup>
    <DescriptionListTerm>{kind}</DescriptionListTerm>
    <DescriptionListDescription>
      <Stack hasGutter>
        {rows.map((row) => (
          <StackItem key={row.key} data-testid={`mcp-deploy-prerequisite-${row.key}`}>
            <PrerequisiteDetail
              row={row}
              status={status}
              isCheckingStatus={isCheckingStatus}
              setEnvVars={setEnvVars}
            />
          </StackItem>
        ))}
      </Stack>
    </DescriptionListDescription>
  </DescriptionListGroup>
);

const McpDeployPrerequisites: React.FC<McpDeployPrerequisitesProps> = ({
  prerequisites,
  status,
  isCheckingStatus,
  setEnvVars,
  onPopoverOpenChange,
}) => {
  const rows = React.useMemo(() => getPrerequisiteRows(prerequisites), [prerequisites]);
  // The first few variables are always listed. They are the required ones, which come first.
  const [isShowingAllVariables, setShowingAllVariables] = React.useState(false);

  if (rows.length === 0) {
    return null;
  }

  const projectGroups = groupPrerequisiteRowsByKind(
    rows.filter((row) => row.group === McpPrerequisiteGroup.PROJECT),
  );
  const environmentRows = rows.filter((row) => row.group === McpPrerequisiteGroup.ENVIRONMENT);
  const hiddenVariableCount = environmentRows.length - MCP_PREREQUISITE_ENVIRONMENT_VISIBLE;
  const visibleEnvironmentRows = isShowingAllVariables
    ? environmentRows
    : environmentRows.slice(0, MCP_PREREQUISITE_ENVIRONMENT_VISIBLE);

  return (
    <Alert variant="info" isInline title="Prerequisites" data-testid="mcp-deploy-prerequisites">
      <Content component="p" className="pf-v6-u-mb-sm" data-testid="mcp-deploy-prerequisites-intro">
        {rows.some((row) => row.required) ? NEEDED_INTRO : OPTIONAL_INTRO}
      </Content>
      <Stack hasGutter>
        {projectGroups.length > 0 ? (
          <StackItem data-testid="mcp-deploy-prerequisites-project">
            <PopoverOpenContext.Provider value={onPopoverOpenChange}>
              <DescriptionList isCompact isHorizontal horizontalTermWidthModifier={TERM_WIDTH}>
                {projectGroups.map((group) => (
                  <PrerequisiteKindGroup
                    key={group.kind}
                    {...group}
                    status={status}
                    isCheckingStatus={isCheckingStatus}
                  />
                ))}
              </DescriptionList>
            </PopoverOpenContext.Provider>
          </StackItem>
        ) : null}
        {environmentRows.length > 0 ? (
          <StackItem data-testid="mcp-deploy-prerequisites-environment">
            <Content component="p" className="pf-v6-u-mb-sm">
              Set the following in the YAML configuration below.
            </Content>
            <DescriptionList
              isCompact
              isHorizontal
              horizontalTermWidthModifier={TERM_WIDTH}
              id={ENVIRONMENT_LIST_ID}
            >
              <PrerequisiteKindGroup
                kind={environmentRows[0].kind}
                rows={visibleEnvironmentRows}
                setEnvVars={setEnvVars}
              />
            </DescriptionList>
            {hiddenVariableCount > 0 ? (
              <Button
                variant="link"
                isInline
                className="pf-v6-u-mt-sm"
                aria-expanded={isShowingAllVariables}
                aria-controls={ENVIRONMENT_LIST_ID}
                onClick={() => setShowingAllVariables((isShowingAll) => !isShowingAll)}
                data-testid="mcp-deploy-prerequisites-environment-toggle"
              >
                {isShowingAllVariables ? 'Show less' : `Show ${hiddenVariableCount} more`}
              </Button>
            ) : null}
          </StackItem>
        ) : null}
      </Stack>
    </Alert>
  );
};

export default McpDeployPrerequisites;
