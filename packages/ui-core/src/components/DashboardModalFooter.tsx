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
} from '@patternfly/react-core';

export type DashboardModalFooterProps = {
  submitLabel: string;
  submitButtonVariant?: ButtonProps['variant'];
  onSubmit: () => void;
  onCancel: () => void;
  secondaryActions?: React.ReactNode;
  isSubmitDisabled?: boolean;
  isSubmitLoading?: boolean;
  isCancelDisabled?: boolean;
  submitButtonTestId?: string;
  cancelButtonTestId?: string;
  alertTitle?: string;
  error?: Error | React.ReactNode;
  alertLinks?: React.ReactNode;
};

const DashboardModalFooter: React.FC<DashboardModalFooterProps> = ({
  submitLabel,
  submitButtonVariant = 'primary',
  onSubmit,
  onCancel,
  secondaryActions,
  isSubmitDisabled,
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
            <Button
              key="submit"
              variant={submitButtonVariant}
              isDisabled={isSubmitDisabled}
              onClick={onSubmit}
              isLoading={isSubmitLoading}
              data-testid={submitButtonTestId}
            >
              {submitLabel}
            </Button>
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
