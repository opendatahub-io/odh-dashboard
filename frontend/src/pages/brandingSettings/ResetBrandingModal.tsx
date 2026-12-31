import * as React from 'react';
import { AlertActionLink, Content } from '@patternfly/react-core';
import ContentModal from '@odh-dashboard/ui-core/components/ContentModal';
import { BRANDING_RESET_ERROR_ID } from './const';
import type { BrandingRefusal } from './types';
import { toBrandingRefusal } from './utils';

type ResetBrandingModalProps = {
  hasUnsavedChanges: boolean;
  /** Rejects when the reset is refused; the dialog then shows the reason. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  /** Closes the dialog and loads the stored values, after a conflict. */
  onLoadStored: () => void;
};

const ResetBrandingModal: React.FC<ResetBrandingModalProps> = ({
  hasUnsavedChanges,
  onConfirm,
  onClose,
  onLoadStored,
}) => {
  const [isResetting, setIsResetting] = React.useState(false);
  const [refusal, setRefusal] = React.useState<BrandingRefusal>();
  // The disabled button stops a second click only after a render.
  const isResettingRef = React.useRef(false);

  React.useEffect(() => {
    if (refusal) {
      document.getElementById(BRANDING_RESET_ERROR_ID)?.focus();
    }
  }, [refusal]);

  const onReset = () => {
    if (isResettingRef.current) {
      return;
    }
    isResettingRef.current = true;
    setIsResetting(true);
    setRefusal(undefined);
    onConfirm().catch((e) => {
      setRefusal(toBrandingRefusal(e));
      setIsResetting(false);
      isResettingRef.current = false;
    });
  };

  return (
    <ContentModal
      title="Reset to default branding?"
      titleIconVariant="warning"
      variant="small"
      // A reset that was sent cannot be taken back, so the dialog stays until the answer is there.
      onClose={() => {
        if (!isResetting) {
          onClose();
        }
      }}
      dataTestId="branding-reset-modal"
      // Not as contents: only the description is read out when the dialog opens.
      contents={null}
      description={
        <Content component="p">
          The stored names, About text, and all logos and browser icons will be removed from the
          dashboard and the Models-as-a-Service portal.
          {hasUnsavedChanges ? ' Your unsaved changes on this page will be lost.' : ''}
        </Content>
      }
      error={
        refusal ? (
          <span id={BRANDING_RESET_ERROR_ID} tabIndex={-1} data-testid={BRANDING_RESET_ERROR_ID}>
            {refusal.message}
          </span>
        ) : undefined
      }
      alertTitle="The branding was not reset"
      alertLinks={
        refusal?.isConflict ? (
          <AlertActionLink onClick={onLoadStored} data-testid="branding-reset-load-stored">
            Reload stored values
          </AlertActionLink>
        ) : undefined
      }
      buttonActions={[
        {
          label: 'Reset',
          onClick: onReset,
          variant: 'danger',
          isLoading: isResetting,
          isDisabled: isResetting,
          dataTestId: 'branding-reset-confirm',
        },
        {
          label: 'Cancel',
          onClick: onClose,
          variant: 'link',
          isDisabled: isResetting,
          dataTestId: 'branding-reset-cancel',
        },
      ]}
    />
  );
};

export default ResetBrandingModal;
