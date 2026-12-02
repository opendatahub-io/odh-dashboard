import * as React from 'react';

// Select normally dismisses on Tab. Keep Escape dismissal and focus restoration
// in PatternFly while the key handler wraps Tab within the settings.
const appearanceSwitcherCloseKeys = ['Escape'];

export const useAppearanceSwitcherFocus = (): {
  themeSwitcherId: string;
  focusFirstSetting: React.RefCallback<HTMLDivElement>;
  selectKeyboardProps: {
    onKeyDown: React.KeyboardEventHandler<HTMLDivElement>;
    onOpenChangeKeys: string[];
  };
} => {
  const themeSwitcherId = React.useId();

  // Select's focus-on-open behavior targets SelectOption elements.
  const focusFirstSetting = React.useCallback((group: HTMLDivElement | null) => {
    group?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, []);

  const handleThemeSwitcherKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'Tab') {
        return;
      }
      const buttons =
        event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      const boundary = event.shiftKey ? first : last;
      if (event.target === boundary) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    },
    [],
  );

  return {
    themeSwitcherId,
    focusFirstSetting,
    selectKeyboardProps: {
      onKeyDown: handleThemeSwitcherKeyDown,
      onOpenChangeKeys: appearanceSwitcherCloseKeys,
    },
  };
};
