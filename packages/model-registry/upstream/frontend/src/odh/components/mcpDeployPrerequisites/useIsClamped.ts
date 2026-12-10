import React from 'react';
import { getResizeObserver } from '@patternfly/react-core';

/** Whether a line clamp cuts off the element given to the returned ref, as it is laid out now. */
export const useIsClamped = <T extends HTMLElement>(
  text: string,
): [ref: React.RefCallback<T>, isClamped: boolean] => {
  const [element, setElement] = React.useState<T | null>(null);
  const [isClamped, setClamped] = React.useState(false);

  React.useLayoutEffect(() => {
    if (!element) {
      return undefined;
    }
    const measure = () => {
      if (element.isConnected) {
        setClamped(element.scrollHeight > element.clientHeight);
      }
    };
    measure();
    return getResizeObserver(element, measure, true);
  }, [element, text]);

  return [setElement, isClamped];
};
