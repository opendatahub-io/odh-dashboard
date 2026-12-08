import React from 'react';
import { LogViewer } from '@patternfly/react-log-viewer';

export const DEPLOYMENT_LOG_VIEWER_HEIGHT = '40vh';

const DeploymentLogViewer: React.FC<{ text: string; height?: string }> = ({
  text,
  height = DEPLOYMENT_LOG_VIEWER_HEIGHT,
}) => {
  const lines = React.useMemo(() => text.split('\n'), [text]);
  const listRef = React.useRef<{ scrollTo: (offset: number) => void }>(null);
  const position = React.useRef({ height, offset: 0 });
  const restoreFrame = React.useRef<number>();
  const [layout, setLayout] = React.useState({ height, text, restoreScroll: false });
  if (layout.height !== height || layout.text !== text) {
    setLayout({ height, text, restoreScroll: layout.height !== height && layout.text === text });
  }

  React.useLayoutEffect(
    () => () => {
      if (restoreFrame.current !== undefined) {
        cancelAnimationFrame(restoreFrame.current);
        restoreFrame.current = undefined;
      }
    },
    [height, text],
  );

  const handleScroll = React.useCallback(
    ({ scrollOffset }: { scrollOffset: number }) => {
      if (layout.restoreScroll && position.current.height !== height) {
        const { offset } = position.current;
        position.current.height = height;
        // The new list reports its initial scroll before its ref is attached.
        restoreFrame.current = requestAnimationFrame(() => {
          restoreFrame.current = undefined;
          listRef.current?.scrollTo(offset);
        });
      } else if (restoreFrame.current === undefined) {
        position.current = { height, offset: scrollOffset };
      }
    },
    [height, layout.restoreScroll],
  );
  // Remount on height changes so PatternFly remeasures the virtual list's viewport.
  // Keep wrapping disabled: LogViewer 6.5 measures long wrapped lines via an HTML sink.
  return (
    <LogViewer
      key={height}
      data={lines}
      scrollToRow={layout.restoreScroll ? undefined : lines.length - 1}
      innerRef={listRef}
      onScroll={handleScroll}
      height={height}
      hasLineNumbers
      isTextWrapped={false}
      initialIndexWidth={3}
    />
  );
};

export default DeploymentLogViewer;
