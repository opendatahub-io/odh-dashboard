import * as React from 'react';

export type ModalMenuContextValue = {
  /** Element menus inside this modal should portal into (the modal's focus-trap element). */
  getMenuAppendTo: () => HTMLElement;
};

export const ModalMenuContext = React.createContext<ModalMenuContextValue | undefined>(undefined);

/** Returns undefined outside ContentModal so menu wrappers can use their existing appendTo fallback. */
export const useModalMenuContext = (): ModalMenuContextValue | undefined =>
  React.useContext(ModalMenuContext);
