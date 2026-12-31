import * as React from 'react';
import {
  Alert,
  AlertActionLink,
  Button,
  Flex,
  FlexItem,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { BRANDING_SUMMARY_ID } from './const';
import type { BrandingRefusal } from './types';

type BrandingSettingsFooterProps = {
  /** A refusal no field on the page can show. */
  summary?: BrandingRefusal & { title: string };
  isSaving: boolean;
  isSaveDisabled: boolean;
  isDiscardDisabled: boolean;
  isResetDisabled: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onReset: () => void;
  onLoadStored: () => void;
};

const BrandingSettingsFooter: React.FC<BrandingSettingsFooterProps> = ({
  summary,
  isSaving,
  isSaveDisabled,
  isDiscardDisabled,
  isResetDisabled,
  onSave,
  onDiscard,
  onReset,
  onLoadStored,
}) => (
  <Stack hasGutter>
    {summary ? (
      <StackItem>
        <Alert
          variant="danger"
          isInline
          title={summary.title}
          id={BRANDING_SUMMARY_ID}
          tabIndex={-1}
          data-testid="branding-save-error"
          actionLinks={
            summary.isConflict ? (
              <AlertActionLink onClick={onLoadStored} data-testid="branding-load-stored">
                Reload stored values
              </AlertActionLink>
            ) : undefined
          }
        >
          {summary.message}
          {summary.isConflict ? ' Reloading replaces your changes on this page.' : null}
        </Alert>
      </StackItem>
    ) : null}
    <StackItem>
      <Flex>
        <FlexItem>
          <Button
            variant="primary"
            isLoading={isSaving}
            // A disabled button loses focus, and a save has nowhere to put it before the answer.
            isDisabled={isSaveDisabled && !isSaving}
            isAriaDisabled={isSaving}
            onClick={onSave}
            data-testid="branding-save"
          >
            Save
          </Button>
        </FlexItem>
        <FlexItem>
          <Button
            variant="link"
            isDisabled={isDiscardDisabled}
            onClick={onDiscard}
            data-testid="branding-discard"
          >
            Discard changes
          </Button>
        </FlexItem>
        <FlexItem>
          <Button
            variant="link"
            isDanger
            isDisabled={isResetDisabled}
            onClick={onReset}
            data-testid="branding-reset"
          >
            Reset to default branding
          </Button>
        </FlexItem>
      </Flex>
    </StackItem>
  </Stack>
);

export default BrandingSettingsFooter;
