import React, { useState, type FC } from 'react';
import { Dropdown, DropdownItem, DropdownList, MenuToggle } from '@patternfly/react-core';

export type UserMenuProps = {
  userName?: string;
  onSignOut: () => void;
};

const FALLBACK_USER_NAME = 'User';

const UserMenu: FC<UserMenuProps> = ({ userName, onSignOut }) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Dropdown
      popperProps={{ position: 'right' }}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      shouldFocusToggleOnSelect
      toggle={(toggleRef) => (
        <MenuToggle
          ref={toggleRef}
          data-testid="user-menu-toggle"
          onClick={() => setIsOpen((prev) => !prev)}
          isExpanded={isOpen}
        >
          {userName?.trim() || FALLBACK_USER_NAME}
        </MenuToggle>
      )}
    >
      <DropdownList>
        <DropdownItem
          key="logout"
          data-testid="user-menu-logout"
          onClick={() => {
            setIsOpen(false);
            onSignOut();
          }}
        >
          Log out
        </DropdownItem>
      </DropdownList>
    </Dropdown>
  );
};

export default UserMenu;
