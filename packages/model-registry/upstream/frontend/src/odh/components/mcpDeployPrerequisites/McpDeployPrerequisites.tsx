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
  type PopoverProps,
  Spinner,
  Stack,
  StackItem,
  Tooltip,
} from '@patternfly/react-core';
import type { McpPrerequisites } from '~/app/mcpServerCatalogTypes';
import CodeBlockComponent from '~/app/shared/markdown/components/CodeBlockComponent';
import {
  McpPrerequisiteState,
  type McpDeployPrerequisitesStatus,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getConfigMapCreation,
  getEnvironmentVariableState,
  getPrerequisiteNote,
  getPrerequisiteRows,
  getPrerequisitesIntro,
  getPrerequisiteState,
  getPrerequisiteStatusSummary,
  getVisibleEnvironmentRowCount,
  groupPrerequisiteRowsByKind,
  type McpPrerequisiteRow,
} from '~/odh/components/mcpDeployPrerequisites/utils';
import {
  COMMAND_HELP,
  CONTENT_HELP,
  MCP_PREREQUISITES_OPTIONAL_VARIABLES_INTRO,
  MCP_PREREQUISITES_VARIABLES_INTRO,
  McpConfigMapCreation,
  McpPrerequisiteGroup,
} from '~/odh/components/mcpDeployPrerequisites/const';
import { useIsClamped } from '~/odh/components/mcpDeployPrerequisites/useIsClamped';
import type { McpYamlEnvVars } from '~/odh/utils/mcpServerYaml';
import './McpDeployPrerequisites.scss';

type McpDeployPrerequisitesProps = {
  prerequisites?: McpPrerequisites;
  status?: McpDeployPrerequisitesStatus;
  isCheckingStatus?: boolean;
  isProjectSelected?: boolean;
  /** Left out when the YAML cannot be read. */
  yamlEnvVars?: McpYamlEnvVars;
};

type RowLabelsProps = {
  row: McpPrerequisiteRow;
  state?: McpPrerequisiteState;
  creation?: McpConfigMapCreation;
  isChecking: boolean;
};

const RowLabels: React.FC<RowLabelsProps> = ({ row, state, creation, isChecking }) => {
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
      icon={<Spinner size="sm" aria-hidden />}
      data-testid={`mcp-deploy-prerequisite-${row.key}-checking`}
    >
      Checking
    </Label>
  );

  if (creation) {
    if (isChecking) {
      return checkingLabel;
    }
    switch (creation) {
      case McpConfigMapCreation.FOUND:
        return foundLabel;
      case McpConfigMapCreation.WILL_BE_CREATED:
      case McpConfigMapCreation.CREATED_IF_MISSING:
        return (
          <Label isCompact color="blue" variant="outline" data-testid={stateTestId}>
            {creation === McpConfigMapCreation.WILL_BE_CREATED
              ? 'Will be created'
              : 'Created if missing'}
          </Label>
        );
      case McpConfigMapCreation.CANNOT_BE_CREATED:
        return (
          <Label isCompact status="warning" data-testid={stateTestId}>
            Cannot be created
          </Label>
        );
      default:
        return null;
    }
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
const CODE_MAX_HEIGHT = '300px';
// Below, then above, then beside (left last, over the row's label). PatternFly does not shift
// a popover into view, so the -start/-end variants let a tall one fit near the edges. A code
// link ends its row: a popover centred on it can pass the modal's edge, so it ends where the
// link does.
const POPOVER_POSITIONS: PopoverProps['flipBehavior'] = [
  'bottom-end',
  'top-end',
  'right',
  'right-start',
  'right-end',
  'left',
  'left-start',
  'left-end',
];
const POPOVER_MAX_WIDTH = '450px';
// The popover hears Escape before the modal it is in: stopped here, it closes only this.
const stopEscapeAtPopover: PopoverProps['onHide'] = (event) => {
  if (event.type === 'keydown') {
    event.stopPropagation();
  }
};
// Wide enough for the longest kind, "Environment variable", and the same in both lists.
const TERM_WIDTH = { default: '20ch' };

// Each word is a box of its own: a line breaks between words, and inside one only when the word
// is longer than the line.
const renderCommandWords = (command: string): React.ReactNode =>
  command.split(/(\s+)/).map((part, index) =>
    index % 2 === 0 && part ? (
      <span key={index} className="odh-mcp-deploy-prerequisite__command-word">
        {part}
      </span>
    ) : (
      part
    ),
  );

type CodePopoverProps = {
  linkText: string;
  linkLabel: string;
  header: string;
  help: string;
  code: string;
  renderCode?: (code: string) => React.ReactNode;
  popoverTestId: string;
  linkTestId: string;
  copyTestId: string;
  scrollTestId: string;
};

const CodePopover: React.FC<CodePopoverProps> = ({
  linkText,
  linkLabel,
  header,
  help,
  code,
  renderCode,
  popoverTestId,
  linkTestId,
  copyTestId,
  scrollTestId,
}) => (
  <Popover
    headerContent={header}
    bodyContent={
      <Stack hasGutter>
        <StackItem>
          <Content component="small">{help}</Content>
        </StackItem>
        <StackItem>
          <CodeBlockComponent
            renderCode={renderCode}
            copyTestId={copyTestId}
            scrollTestId={scrollTestId}
            maxHeight={CODE_MAX_HEIGHT}
          >
            {code}
          </CodeBlockComponent>
        </StackItem>
      </Stack>
    }
    position="bottom-end"
    flipBehavior={POPOVER_POSITIONS}
    maxWidth={POPOVER_MAX_WIDTH}
    data-testid={popoverTestId}
    onHide={stopEscapeAtPopover}
  >
    <Button variant="link" isInline aria-label={linkLabel} data-testid={linkTestId}>
      {linkText}
    </Button>
  </Popover>
);

type PrerequisiteDescriptionProps = {
  description: string;
  className?: string;
  testId: string;
};

const PrerequisiteDescription: React.FC<PrerequisiteDescriptionProps> = ({
  description,
  className,
  testId,
}) => {
  const [clampRef, isClamped] = useIsClamped<HTMLSpanElement>(description);
  const text = (
    <Content
      component="small"
      className={className}
      tabIndex={isClamped ? 0 : undefined}
      data-testid={`${testId}-description`}
    >
      <span ref={clampRef} className="odh-mcp-deploy-prerequisite__description">
        {description}
      </span>
    </Content>
  );
  // Below, clear of the row's name and labels. A screen reader already has the whole text.
  return isClamped ? (
    <Tooltip
      content={description}
      position="bottom"
      maxWidth={POPOVER_MAX_WIDTH}
      isContentLeftAligned
      aria="none"
    >
      {text}
    </Tooltip>
  ) : (
    text
  );
};

type PrerequisiteRowProps = {
  row: McpPrerequisiteRow;
  status?: McpDeployPrerequisitesStatus;
  isCheckingStatus?: boolean;
  isProjectSelected?: boolean;
  yamlEnvVars?: McpYamlEnvVars;
};

const PrerequisiteDetail: React.FC<PrerequisiteRowProps> = ({
  row,
  status,
  isCheckingStatus,
  isProjectSelected,
  yamlEnvVars,
}) => {
  const state =
    row.group === McpPrerequisiteGroup.ENVIRONMENT
      ? getEnvironmentVariableState(row, yamlEnvVars)
      : getPrerequisiteState(row, status);
  const isChecking = !!isCheckingStatus && !state && !!row.resourceType && !!row.name;
  const creation = getConfigMapCreation(row, status, isProjectSelected);
  const note = getPrerequisiteNote(row, creation);
  const testId = `mcp-deploy-prerequisite-${row.key}`;
  return (
    <>
      <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
        {row.name ? <FlexItem>{row.name}</FlexItem> : null}
        <FlexItem>
          <RowLabels row={row} state={state} creation={creation} isChecking={isChecking} />
        </FlexItem>
        {row.createCommand ? (
          <FlexItem>
            <CodePopover
              linkText="View create command"
              linkLabel={`View create command for ${row.name}`}
              header="Create the Secret"
              help={COMMAND_HELP}
              code={row.createCommand}
              renderCode={renderCommandWords}
              popoverTestId={`${testId}-popover`}
              linkTestId={`${testId}-view-command`}
              copyTestId={`${testId}-copy`}
              scrollTestId={`${testId}-scroll`}
            />
          </FlexItem>
        ) : null}
        {row.defaultContent && state !== McpPrerequisiteState.FOUND ? (
          <FlexItem>
            <CodePopover
              linkText="View content"
              linkLabel={`View content of ${row.name}`}
              header="ConfigMap content"
              help={CONTENT_HELP}
              code={row.defaultContent}
              popoverTestId={`${testId}-content-popover`}
              linkTestId={`${testId}-view-content`}
              copyTestId={`${testId}-content-copy`}
              scrollTestId={`${testId}-content-scroll`}
            />
          </FlexItem>
        ) : null}
      </Flex>
      {row.description ? (
        <PrerequisiteDescription
          description={row.description}
          className={note ? 'pf-v6-u-mb-xs' : undefined}
          testId={testId}
        />
      ) : null}
      {note ? (
        <Content component="small" data-testid={`${testId}-note`}>
          {note}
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
  isProjectSelected?: boolean;
  yamlEnvVars?: McpYamlEnvVars;
};

const PrerequisiteKindGroup: React.FC<PrerequisiteKindGroupProps> = ({
  kind,
  rows,
  status,
  isCheckingStatus,
  isProjectSelected,
  yamlEnvVars,
}) => (
  <DescriptionListGroup>
    <DescriptionListTerm>{kind}</DescriptionListTerm>
    <DescriptionListDescription>
      <Stack hasGutter>
        {rows.map((row, index) => (
          // The catalog can list a name twice, so the row's own key may repeat.
          <StackItem key={`${row.key}-${index}`} data-testid={`mcp-deploy-prerequisite-${row.key}`}>
            <PrerequisiteDetail
              row={row}
              status={status}
              isCheckingStatus={isCheckingStatus}
              isProjectSelected={isProjectSelected}
              yamlEnvVars={yamlEnvVars}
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
  isProjectSelected,
  yamlEnvVars,
}) => {
  const rows = React.useMemo(() => getPrerequisiteRows(prerequisites), [prerequisites]);
  const [isShowingAllVariables, setShowingAllVariables] = React.useState(false);

  if (rows.length === 0) {
    return null;
  }

  const projectGroups = groupPrerequisiteRowsByKind(
    rows.filter((row) => row.group === McpPrerequisiteGroup.PROJECT),
  );
  const environmentRows = rows.filter((row) => row.group === McpPrerequisiteGroup.ENVIRONMENT);
  const visibleVariableCount = getVisibleEnvironmentRowCount(environmentRows);
  const hiddenVariableCount = environmentRows.length - visibleVariableCount;
  const visibleEnvironmentRows = isShowingAllVariables
    ? environmentRows
    : environmentRows.slice(0, visibleVariableCount);

  return (
    <Alert variant="info" isInline title="Prerequisites" data-testid="mcp-deploy-prerequisites">
      <Content component="p" className="pf-v6-u-mb-sm" data-testid="mcp-deploy-prerequisites-intro">
        {getPrerequisitesIntro(rows)}
      </Content>
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pf-v6-u-screen-reader"
        data-testid="mcp-deploy-prerequisites-status-summary"
      >
        {isCheckingStatus ? '' : getPrerequisiteStatusSummary(rows, status)}
      </div>
      <Stack hasGutter>
        {projectGroups.length > 0 ? (
          <StackItem data-testid="mcp-deploy-prerequisites-project">
            <DescriptionList isCompact isHorizontal horizontalTermWidthModifier={TERM_WIDTH}>
              {projectGroups.map((group) => (
                <PrerequisiteKindGroup
                  key={group.kind}
                  {...group}
                  status={status}
                  isCheckingStatus={isCheckingStatus}
                  isProjectSelected={isProjectSelected}
                />
              ))}
            </DescriptionList>
          </StackItem>
        ) : null}
        {environmentRows.length > 0 ? (
          <StackItem data-testid="mcp-deploy-prerequisites-environment">
            <Content component="p" className="pf-v6-u-mb-sm">
              {environmentRows.some((row) => row.required)
                ? MCP_PREREQUISITES_VARIABLES_INTRO
                : MCP_PREREQUISITES_OPTIONAL_VARIABLES_INTRO}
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
                yamlEnvVars={yamlEnvVars}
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
