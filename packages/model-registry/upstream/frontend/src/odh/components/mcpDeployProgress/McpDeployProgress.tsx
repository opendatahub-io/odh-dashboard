import React from 'react';
import {
  Alert,
  Content,
  Icon,
  ProgressStep,
  ProgressStepper,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { InProgressIcon } from '@patternfly/react-icons';
import type { McpDeploymentStatusInfo } from '~/odh/pages/mcpDeployments/utils';
import type { McpDeployStep, McpDeploySubStep } from '~/odh/components/mcpDeployProgress/utils';
import {
  getMcpDeployStepDetailsLabel,
  MCP_DEPLOY_PROGRESS_ALERT_TITLES,
  MCP_DEPLOY_PROGRESS_MESSAGES,
  MCP_DEPLOY_PROGRESS_STEPPER_LABEL,
  MCP_DEPLOY_READ_FAILURE_ALERTS,
  MCP_DEPLOY_STEP_STATUS_TEXT,
  MCP_DEPLOY_VERSION_LABEL,
  McpDeployProgressPhase,
  McpDeployStepStatus,
} from '~/odh/components/mcpDeployProgress/const';

type McpDeployProgressProps = {
  phase: McpDeployProgressPhase;
  steps: McpDeployStep[];
  status: McpDeploymentStatusInfo;
  description: string;
  version?: string;
};

type StepVariant = React.ComponentProps<typeof ProgressStep>['variant'];

const STEP_VARIANTS: Record<McpDeployStepStatus, StepVariant> = {
  [McpDeployStepStatus.DONE]: 'success',
  [McpDeployStepStatus.IN_PROGRESS]: 'info',
  [McpDeployStepStatus.PENDING]: 'pending',
  [McpDeployStepStatus.FAILED]: 'danger',
};

const IN_PROGRESS_ICON = (
  <Icon isInline status="info">
    <InProgressIcon className="ai-u-spin" />
  </Icon>
);

const getStepProps = (
  testId: string,
  step: McpDeployStep | McpDeploySubStep,
): React.ComponentProps<typeof ProgressStep> & {
  'data-testid': string;
  'data-status': string;
} => ({
  id: testId,
  titleId: `${testId}-title`,
  variant: STEP_VARIANTS[step.status],
  isCurrent: step.status === McpDeployStepStatus.IN_PROGRESS,
  icon: step.status === McpDeployStepStatus.IN_PROGRESS ? IN_PROGRESS_ICON : undefined,
  'aria-label': `${step.label}: ${MCP_DEPLOY_STEP_STATUS_TEXT[step.status]}`,
  'data-testid': testId,
  'data-status': step.status,
});

type StepMessageProps = {
  testId: string;
  step: McpDeployStep | McpDeploySubStep;
};

const StepMessage: React.FC<StepMessageProps> = ({ testId, step }) =>
  step.message && step.status !== McpDeployStepStatus.PENDING ? (
    <span data-testid={`${testId}-message`}>{step.message}</span>
  ) : null;

const McpDeployProgress: React.FC<McpDeployProgressProps> = ({
  phase,
  steps,
  status,
  description,
  version,
}) => {
  const readFailure = MCP_DEPLOY_READ_FAILURE_ALERTS[phase];

  return (
    <Stack hasGutter data-testid="mcp-deploy-progress">
      {readFailure ? null : (
        <StackItem>
          <ProgressStepper isVertical aria-label={MCP_DEPLOY_PROGRESS_STEPPER_LABEL}>
            {steps.map((step) => {
              const testId = `mcp-deploy-step-${step.key}`;
              return (
                <ProgressStep
                  key={step.key}
                  {...getStepProps(testId, step)}
                  description={
                    <>
                      <StepMessage testId={testId} step={step} />
                      {step.children.length > 0 ? (
                        <ProgressStepper
                          isVertical
                          className="pf-v6-u-pt-sm"
                          aria-label={getMcpDeployStepDetailsLabel(step.label)}
                        >
                          {step.children.map((child) => {
                            const childTestId = `mcp-deploy-substep-${child.key}`;
                            return (
                              <ProgressStep
                                key={child.key}
                                {...getStepProps(childTestId, child)}
                                description={<StepMessage testId={childTestId} step={child} />}
                              >
                                {child.label}
                              </ProgressStep>
                            );
                          })}
                        </ProgressStepper>
                      ) : null}
                    </>
                  }
                >
                  {step.label}
                </ProgressStep>
              );
            })}
          </ProgressStepper>
        </StackItem>
      )}
      {phase === McpDeployProgressPhase.STARTING ? (
        <StackItem>
          <Content component="small" data-testid="mcp-deploy-progress-note">
            {MCP_DEPLOY_PROGRESS_MESSAGES.STARTING}
          </Content>
        </StackItem>
      ) : null}
      {phase === McpDeployProgressPhase.COMPLETE ? (
        <StackItem>
          <Alert
            variant="success"
            isInline
            isLiveRegion
            title={MCP_DEPLOY_PROGRESS_ALERT_TITLES.COMPLETE}
            data-testid="mcp-deploy-complete-alert"
          >
            <Content component="p">{description}</Content>
            {version ? (
              <Content component="p" data-testid="mcp-deploy-complete-version">
                {MCP_DEPLOY_VERSION_LABEL} <code>{version}</code>
              </Content>
            ) : null}
          </Alert>
        </StackItem>
      ) : null}
      {phase === McpDeployProgressPhase.INVALID ? (
        <StackItem>
          <Alert
            variant="danger"
            isInline
            isLiveRegion
            title={status.label}
            data-testid="mcp-deploy-invalid-alert"
          >
            <Content component="p">{MCP_DEPLOY_PROGRESS_MESSAGES.INVALID}</Content>
          </Alert>
        </StackItem>
      ) : null}
      {phase === McpDeployProgressPhase.SCALED_TO_ZERO ? (
        <StackItem>
          <Alert
            variant="info"
            isInline
            isLiveRegion
            title={status.label}
            data-testid="mcp-deploy-scaled-to-zero-alert"
          >
            <Content component="p">{MCP_DEPLOY_PROGRESS_MESSAGES.SCALED_TO_ZERO}</Content>
          </Alert>
        </StackItem>
      ) : null}
      {phase === McpDeployProgressPhase.TIMED_OUT ? (
        <StackItem>
          <Alert
            variant="warning"
            isInline
            isLiveRegion
            title={MCP_DEPLOY_PROGRESS_ALERT_TITLES.TIMED_OUT}
            data-testid="mcp-deploy-pending-alert"
          >
            <Content component="p">{MCP_DEPLOY_PROGRESS_MESSAGES.TIMED_OUT}</Content>
          </Alert>
        </StackItem>
      ) : null}
      {readFailure ? (
        <StackItem>
          <Alert
            variant="danger"
            isInline
            isLiveRegion
            title={readFailure.title}
            data-testid="mcp-deploy-read-failure-alert"
          >
            <Content component="p">{readFailure.body}</Content>
          </Alert>
        </StackItem>
      ) : null}
    </Stack>
  );
};

export default McpDeployProgress;
