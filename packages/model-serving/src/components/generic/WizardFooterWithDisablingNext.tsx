import React from 'react';
import {
  Button,
  ActionListItem,
  ActionListGroup,
  ActionList,
  useWizardContext,
  WizardFooterWrapper,
  StackItem,
  Alert,
  Stack,
  AlertActionCloseButton,
  AlertActionLink,
} from '@patternfly/react-core';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { translateModelServingError } from '@odh-dashboard/model-serving/shared';

type DeploymentFooterProps = {
  submitButtonText?: string;
  isSubmitDisabled?: boolean;
  onSave: (overwrite?: boolean) => void;
  onOverwrite?: () => void;
  onRefresh?: () => void;
  onCancel: () => void;
  isLoading?: boolean;
  error?: Error | null;
  accessError?: string;
  clearError?: () => void;
  deploymentName?: string;
};

/**
 * Used for the inside the `<Wizard />` component.
 * `onSave` and `onCancel` are not provided because they are handled by the useWizardContext inside.
 */
export const ModelDeploymentWizardFooter: React.FC<
  Omit<DeploymentFooterProps, 'onSave' | 'onCancel'>
> = ({
  submitButtonText = 'Deploy model',
  isSubmitDisabled,
  onOverwrite,
  onRefresh,
  isLoading,
  error,
  accessError,
  clearError,
  deploymentName,
}) => {
  const { activeStep, steps, goToNextStep, goToPrevStep, close } = useWizardContext();

  const isFinalStep = activeStep.index === steps.length;

  return (
    <WizardFooterWrapper>
      <Stack hasGutter style={{ flex: 'auto' }}>
        {isFinalStep && accessError ? (
          <Alert isInline variant="danger" title={accessError} />
        ) : error ? (
          <DeployErrorAlert
            error={error}
            clearError={clearError}
            onOverwrite={onOverwrite}
            onRefresh={onRefresh}
            deploymentName={deploymentName}
          />
        ) : null}
        <StackItem>
          <ActionList>
            <ActionListGroup>
              <ActionListItem>
                <Button
                  variant="secondary"
                  onClick={goToPrevStep}
                  isDisabled={activeStep.index === 1}
                >
                  Back
                </Button>
              </ActionListItem>
              <ActionListItem>
                <Button
                  data-testid={isFinalStep ? 'wizard-submit-button' : 'wizard-next-button'}
                  variant="primary"
                  onClick={goToNextStep}
                  isLoading={isLoading}
                  isDisabled={
                    isLoading ||
                    (isFinalStep ? isSubmitDisabled : steps[activeStep.index]?.isDisabled)
                  }
                >
                  {isFinalStep ? submitButtonText : 'Next'}
                </Button>
              </ActionListItem>
            </ActionListGroup>
            <ActionListGroup>
              <ActionListItem>
                <Button variant="link" onClick={close}>
                  Cancel
                </Button>
              </ActionListItem>
            </ActionListGroup>
          </ActionList>
        </StackItem>
      </Stack>
    </WizardFooterWrapper>
  );
};

/**
 * Used for the outside the `<Wizard />` component.
 */
export const ModelDeploymentFooter: React.FC<DeploymentFooterProps> = ({
  submitButtonText = 'Deploy model',
  isSubmitDisabled,
  onSave,
  onOverwrite,
  onRefresh,
  onCancel,
  isLoading,
  error,
  accessError,
  clearError,
  deploymentName,
}) => {
  return (
    // The WizardFooterWrapper basically just adds a <footer> tag to the DOM.
    <WizardFooterWrapper>
      <Stack hasGutter>
        {accessError ? (
          <Alert isInline variant="danger" title={accessError} />
        ) : error ? (
          <DeployErrorAlert
            error={error}
            clearError={clearError}
            onOverwrite={onOverwrite}
            onRefresh={onRefresh}
            deploymentName={deploymentName}
          />
        ) : null}
        <StackItem>
          <ActionList>
            <ActionListGroup>
              <ActionListItem>
                <Button
                  data-testid="wizard-submit-button"
                  variant="primary"
                  onClick={() => onSave()}
                  isLoading={isLoading}
                  isDisabled={isLoading || isSubmitDisabled}
                >
                  {submitButtonText}
                </Button>
              </ActionListItem>
            </ActionListGroup>
            <ActionListGroup>
              <ActionListItem>
                <Button variant="link" onClick={onCancel}>
                  Cancel
                </Button>
              </ActionListItem>
            </ActionListGroup>
          </ActionList>
        </StackItem>
      </Stack>
    </WizardFooterWrapper>
  );
};

const DeployErrorAlert: React.FC<{
  onOverwrite?: () => void;
  onRefresh?: () => void;
  error?: Error | null;
  clearError?: () => void;
  deploymentName?: string;
}> = ({ error, clearError, onOverwrite: onOverwrite, onRefresh, deploymentName }) => {
  const translatedMessage = error ? translateModelServingError(error, deploymentName) : '';

  return (
    <StackItem>
      <Alert
        data-testid="error-message-alert"
        isInline
        variant="danger"
        title="Error"
        actionClose={<AlertActionCloseButton onClose={clearError} />}
        actionLinks={
          // If this is a 409 conflict error on the model resource (not Secret or ServiceAccount)
          onOverwrite &&
          error instanceof K8sStatusError &&
          error.statusObject.code === 409 &&
          error.statusObject.details?.kind !== 'secrets' &&
          error.statusObject.details?.kind !== 'serviceaccounts' ? (
            <>
              <AlertActionLink onClick={onOverwrite}>Force update</AlertActionLink>
              {onRefresh && <AlertActionLink onClick={onRefresh}>Refresh</AlertActionLink>}
            </>
          ) : undefined
        }
      >
        {translatedMessage}
      </Alert>
    </StackItem>
  );
};
