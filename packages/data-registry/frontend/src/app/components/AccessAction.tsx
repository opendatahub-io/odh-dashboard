import React from 'react';
import { Button, ButtonProps, DropdownItem, Tooltip } from '@patternfly/react-core';

type GuardedButtonProps = Omit<ButtonProps, 'onClick' | 'isDisabled' | 'isAriaDisabled'> & {
  reason?: string;
  isDisabled?: boolean;
  onClick: () => void;
};

export const GuardedButton: React.FC<GuardedButtonProps> = ({
  reason,
  isDisabled = false,
  onClick,
  children,
  ...props
}) => {
  const blocked = Boolean(reason) || isDisabled;
  const button = (
    <Button
      {...props}
      isAriaDisabled={Boolean(reason)}
      isDisabled={!reason && isDisabled}
      onClick={() => {
        if (!blocked) {
          onClick();
        }
      }}
    >
      {children}
    </Button>
  );
  if (!reason) {
    return button;
  }
  return <Tooltip content={reason}>{button}</Tooltip>;
};

type GuardedDropdownItemProps = {
  reason?: string;
  onSelect: () => void;
  testId?: string;
  isDanger?: boolean;
  children: React.ReactNode;
};

export const GuardedDropdownItem: React.FC<GuardedDropdownItemProps> = ({
  reason,
  onSelect,
  testId,
  isDanger,
  children,
}) => (
  <DropdownItem
    onClick={() => {
      if (!reason) {
        onSelect();
      }
    }}
    isAriaDisabled={Boolean(reason)}
    isDanger={isDanger}
    data-testid={testId}
    tooltipProps={reason ? { content: reason } : undefined}
  >
    {children}
  </DropdownItem>
);
