import * as React from 'react';
import {
  ActionList,
  ActionListItem,
  ActionListGroup,
  Alert,
  Button,
  ButtonProps,
  Stack,
  StackItem,
  Tooltip,
} from '@patternfly/react-core';

type DashboardModalFooterProps = {
  submitLabel: string;
  submitButtonVariant?: ButtonProps['variant'];
  onSubmit: () => void;
  onCancel: () => void;
  secondaryActions?: React.ReactNode;
  isSubmitDisabled?: boolean;
  submitDisabledReason?: string;
  isSubmitLoading?: boolean;
  isCancelDisabled?: boolean;
  submitButtonTestId?: string;
  cancelButtonTestId?: string;
  alertTitle?: string;
  error?: Error | React.ReactNode;
  alertLinks?: React.ReactNode;
};

const ModalSubmitButton: React.FC<{
  label: string;
  variant: ButtonProps['variant'];
  onSubmit: () => void;
  isDisabled?: boolean;
  disabledReason?: string;
  isLoading?: boolean;
  testId: string;
}> = ({ label, variant, onSubmit, isDisabled, disabledReason, isLoading, testId }) => {
  const submitBlocked = Boolean(isDisabled || disabledReason);
  const submitButton = (
    <Button
      variant={variant}
      isDisabled={submitBlocked && !disabledReason}
      isAriaDisabled={Boolean(disabledReason)}
      onClick={() => {
        if (!submitBlocked) {
          onSubmit();
        }
      }}
      isLoading={isLoading}
      data-testid={testId}
    >
      {label}
    </Button>
  );
  if (!disabledReason) {
    return submitButton;
  }
  return <Tooltip content={disabledReason}>{submitButton}</Tooltip>;
};

const DashboardModalFooter: React.FC<DashboardModalFooterProps> = ({
  submitLabel,
  submitButtonVariant = 'primary',
  onSubmit,
  onCancel,
  secondaryActions,
  isSubmitDisabled,
  submitDisabledReason,
  isSubmitLoading,
  isCancelDisabled,
  submitButtonTestId = 'modal-submit-button',
  cancelButtonTestId = 'modal-cancel-button',
  error,
  alertTitle,
  alertLinks,
}) => (
  // make sure alert uses the full width
  <Stack hasGutter style={{ flex: 'auto' }}>
    {error && (
      <StackItem>
        <Alert
          data-testid="error-message-alert"
          isInline
          variant="danger"
          title={alertTitle}
          actionLinks={alertLinks}
        >
          {error instanceof Error ? error.message : error}
        </Alert>
      </StackItem>
    )}
    <StackItem>
      <ActionList>
        <ActionListGroup>
          <ActionListItem>
            <ModalSubmitButton
              label={submitLabel}
              variant={submitButtonVariant}
              onSubmit={onSubmit}
              isDisabled={isSubmitDisabled}
              disabledReason={submitDisabledReason}
              isLoading={isSubmitLoading}
              testId={submitButtonTestId}
            />
          </ActionListItem>
          {secondaryActions && <ActionListItem>{secondaryActions}</ActionListItem>}
          <ActionListItem>
            <Button
              key="cancel"
              variant="link"
              isDisabled={isCancelDisabled}
              onClick={onCancel}
              data-testid={cancelButtonTestId}
            >
              Cancel
            </Button>
          </ActionListItem>
        </ActionListGroup>
      </ActionList>
    </StackItem>
  </Stack>
);

export default DashboardModalFooter;
