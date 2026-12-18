import * as React from 'react';
import { useId } from 'react';
import {
  Modal,
  ModalBody,
  ModalHeader,
  ModalFooter,
  Button,
  ButtonProps,
  ModalProps,
  ModalHeaderProps,
  Alert,
  Stack,
  StackItem,
  ActionList,
  ActionListGroup,
  ActionListItem,
} from '@patternfly/react-core';
import DashboardModalFooter, { DashboardModalFooterProps } from './DashboardModalFooter';
import { ModalMenuContext } from './ModalMenuContext';
import './ModalStyles.scss';

// PF MenuToggle class, kept as a literal so ui-core pulls in no PF CSS module.
const MENU_TOGGLE_CLASS = 'pf-v6-c-menu-toggle';

export type ButtonAction = {
  label: string;
  onClick: () => void;
  variant?: ButtonProps['variant'];
  dataTestId?: string;
  isDisabled?: boolean;
  isLoading?: boolean;
};

type ContentModalProps = {
  onClose: () => void;
  contents?: React.ReactNode;
  children?: React.ReactNode;
  title: string | React.ReactNode;
  buttonActions?: ButtonAction[];
  footerVariant?: 'actions' | 'submit-cancel' | 'none' | 'custom';
  submitCancelProps?: Omit<DashboardModalFooterProps, 'error' | 'alertTitle' | 'alertLinks'>;
  footer?: React.ReactNode;
  isOpen?: boolean;
  onEscapePress?: ModalProps['onEscapePress'];
  elementToFocus?: ModalProps['elementToFocus'];
  description?: React.ReactNode;
  disableFocusTrap?: boolean;
  dataTestId?: string;
  bodyClassName?: string;
  noBodyPadding?: boolean;
  variant?: ModalProps['variant'];
  bodyLabel?: string;
  titleIconVariant?: ModalHeaderProps['titleIconVariant'];
  /** When true, apply a scoped CSS override so PF modal title text wraps instead of ellipsis. */
  wrapTitle?: boolean;
  error?: Error | React.ReactNode;
  alertTitle?: string;
  alertLinks?: React.ReactNode;
};

/**
 * Shared accessible modal shell. Render contents (preferred over children) in ModalBody.
 * The default actions footer preserves buttonActions; submit-cancel composes DashboardModalFooter,
 * custom wraps the footer slot, and none omits the footer. isOpen defaults to true.
 * Menus can use ModalMenuContext to portal into the modal's focus trap. Escape delegates to
 * an open PF menu before closing the modal, unless onEscapePress overrides that behavior.
 * See docs/modals.md for footer examples and guidance on bespoke modals, wizards and routes.
 */
const ContentModal: React.FC<ContentModalProps> = ({
  onClose,
  contents,
  children,
  title,
  buttonActions,
  footerVariant = 'actions',
  submitCancelProps,
  footer,
  isOpen = true,
  onEscapePress,
  elementToFocus,
  description,
  disableFocusTrap,
  dataTestId = 'content-modal',
  bodyClassName = 'odh-modal__content-height',
  noBodyPadding,
  variant = 'medium',
  bodyLabel,
  titleIconVariant,
  wrapTitle = false,
  error,
  alertTitle,
  alertLinks,
}) => {
  const headingId = useId(); // used for aria-labelledby (a11y)
  const descriptionId = useId(); // used for aria-describedby (a11y)
  const focusTrapId = useId();
  const body = contents ?? children;
  const menuContext = React.useMemo(
    () => ({ getMenuAppendTo: () => document.getElementById(focusTrapId) ?? document.body }),
    [focusTrapId],
  );
  const handleEscapePress = React.useCallback<NonNullable<ModalProps['onEscapePress']>>(
    (event) => {
      if (onEscapePress) {
        onEscapePress(event);
        return;
      }
      const openMenu = document
        .getElementById(focusTrapId)
        ?.querySelector(
          `.${MENU_TOGGLE_CLASS}[aria-expanded="true"], .${MENU_TOGGLE_CLASS} [aria-expanded="true"]`,
        );
      // Let the menu's own Escape handler close it without also closing the modal.
      if (!openMenu) {
        onClose();
      }
    },
    [focusTrapId, onEscapePress, onClose],
  );

  if (!isOpen) {
    return null;
  }

  return (
    <Modal
      className={wrapTitle ? 'odh-content-modal--wrap-title' : undefined}
      data-testid={dataTestId}
      isOpen
      variant={variant}
      onClose={onClose}
      onEscapePress={handleEscapePress}
      elementToFocus={elementToFocus}
      disableFocusTrap={disableFocusTrap}
      focusTrapId={focusTrapId}
      aria-labelledby={headingId}
      aria-describedby={description ? descriptionId : undefined}
    >
      <ModalMenuContext.Provider value={menuContext}>
        <ModalHeader
          title={title}
          labelId={headingId}
          description={description ? <div id={descriptionId}>{description}</div> : undefined}
          titleIconVariant={titleIconVariant}
          data-testid="generic-modal-header"
        />
        {body != null && (
          <ModalBody
            className={`${bodyClassName}${noBodyPadding ? ' pf-v6-u-p-0' : ''}`}
            aria-label={bodyLabel}
          >
            {body}
          </ModalBody>
        )}
        {footerVariant === 'actions' && (error || (buttonActions && buttonActions.length > 0)) && (
          <ModalFooter>
            <Stack hasGutter style={{ flex: 'auto' }}>
              {error && (
                <StackItem>
                  <Alert
                    data-testid="error-message-alert"
                    variant="danger"
                    isInline
                    title={alertTitle}
                    actionLinks={alertLinks}
                  >
                    {error instanceof Error ? error.message : error}
                  </Alert>
                </StackItem>
              )}
              {buttonActions && buttonActions.length > 0 && (
                <StackItem>
                  <ActionList>
                    <ActionListGroup>
                      {buttonActions.map((action, index) => (
                        <ActionListItem key={`${action.label}-${index}`}>
                          <Button
                            variant={action.variant}
                            onClick={action.onClick}
                            data-testid={action.dataTestId}
                            isLoading={action.isLoading}
                            isDisabled={action.isDisabled}
                          >
                            {action.label}
                          </Button>
                        </ActionListItem>
                      ))}
                    </ActionListGroup>
                  </ActionList>
                </StackItem>
              )}
            </Stack>
          </ModalFooter>
        )}
        {footerVariant === 'submit-cancel' && submitCancelProps && (
          <ModalFooter>
            <DashboardModalFooter
              {...submitCancelProps}
              error={error}
              alertTitle={alertTitle}
              alertLinks={alertLinks}
            />
          </ModalFooter>
        )}
        {footerVariant === 'custom' && footer != null && <ModalFooter>{footer}</ModalFooter>}
      </ModalMenuContext.Provider>
    </Modal>
  );
};

export default ContentModal;
