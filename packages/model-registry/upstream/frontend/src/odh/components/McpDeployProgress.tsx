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
import {
  McpDeployProgressPhase,
  McpDeployStepStatus,
  type McpDeployStep,
  type McpDeploySubStep,
} from '~/odh/utils/mcpDeployProgress';

type McpDeployProgressProps = {
  phase: McpDeployProgressPhase;
  steps: McpDeployStep[];
  /** Shown once the server is running. */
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

const STEP_STATUS_TEXT: Record<McpDeployStepStatus, string> = {
  [McpDeployStepStatus.DONE]: 'done',
  [McpDeployStepStatus.IN_PROGRESS]: 'in progress',
  [McpDeployStepStatus.PENDING]: 'not started',
  [McpDeployStepStatus.FAILED]: 'failed',
};

const IN_PROGRESS_ICON = (
  <Icon isInline status="info">
    <InProgressIcon className="ai-u-spin" />
  </Icon>
);

type StepLike = Pick<McpDeploySubStep, 'key' | 'label' | 'status' | 'message'>;

/** The ProgressStep props shared by steps and sub-steps. */
const getStepProps = (
  testId: string,
  step: StepLike,
): React.ComponentProps<typeof ProgressStep> & {
  'data-testid': string;
  'data-status': string;
} => ({
  id: testId,
  titleId: `${testId}-title`,
  variant: STEP_VARIANTS[step.status],
  isCurrent: step.status === McpDeployStepStatus.IN_PROGRESS,
  icon: step.status === McpDeployStepStatus.IN_PROGRESS ? IN_PROGRESS_ICON : undefined,
  'aria-label': `${step.label}: ${STEP_STATUS_TEXT[step.status]}`,
  'data-testid': testId,
  'data-status': step.status,
});

const StepMessage: React.FC<{ testId: string; step: StepLike }> = ({ testId, step }) =>
  step.message && step.status !== McpDeployStepStatus.PENDING ? (
    <span data-testid={`${testId}-message`}>{step.message}</span>
  ) : null;

/**
 * The deploy modal's contents after Deploy is clicked: the steps and how far the server has
 * got, in the style of the model serving deployment status.
 */
const McpDeployProgress: React.FC<McpDeployProgressProps> = ({
  phase,
  steps,
  description,
  version,
}) => {
  const isWaiting = phase === McpDeployProgressPhase.STARTING;
  const isTimedOut = phase === McpDeployProgressPhase.TIMED_OUT;

  return (
    <Stack hasGutter data-testid="mcp-deploy-progress">
      <StackItem>
        <ProgressStepper isVertical aria-label="Deployment progress">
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
                        aria-label={`${step.label} details`}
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
      {isWaiting ? (
        <StackItem>
          <Content component="small" data-testid="mcp-deploy-progress-note">
            This can take a few minutes. You can close this dialog and the deployment will continue.
            Its status is on the deployments page.
          </Content>
        </StackItem>
      ) : null}
      {phase === McpDeployProgressPhase.COMPLETE ? (
        <StackItem>
          <Alert
            variant="success"
            isInline
            title="MCP server is running"
            data-testid="mcp-deploy-complete-alert"
          >
            <Content component="p">{description}</Content>
            {version ? (
              <Content component="p" data-testid="mcp-deploy-complete-version">
                Version: <code>{version}</code>
              </Content>
            ) : null}
          </Alert>
        </StackItem>
      ) : null}
      {phase === McpDeployProgressPhase.REJECTED ? (
        <StackItem>
          <Alert
            variant="danger"
            isInline
            title="The configuration is invalid"
            data-testid="mcp-deploy-rejected-alert"
          >
            <Content component="p">
              The deployment was created, but the MCP lifecycle operator rejected its configuration.
              Fix the problem shown above. This dialog keeps checking, and its status is also on the
              deployments page.
            </Content>
          </Alert>
        </StackItem>
      ) : null}
      {isTimedOut ? (
        <StackItem>
          <Alert
            variant="warning"
            isInline
            title="The MCP server hasn't started yet"
            data-testid="mcp-deploy-pending-alert"
          >
            <Content component="p">
              The deployment was created, but the server is still starting or needs attention. This
              dialog keeps checking, and its status is also on the deployments page.
            </Content>
          </Alert>
        </StackItem>
      ) : null}
    </Stack>
  );
};

export default McpDeployProgress;
