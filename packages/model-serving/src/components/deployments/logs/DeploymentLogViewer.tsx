import React from 'react';
import { LogViewer } from '@patternfly/react-log-viewer';

export const DEPLOYMENT_LOG_VIEWER_HEIGHT = '40vh';

const DeploymentLogViewer: React.FC<{ text: string; height?: string }> = ({
  text,
  height = DEPLOYMENT_LOG_VIEWER_HEIGHT,
}) => {
  const lines = React.useMemo(() => text.split('\n'), [text]);
  // Remount on height changes so PatternFly remeasures the virtual list's viewport.
  // Keep wrapping disabled: LogViewer 6.5 measures long wrapped lines via an HTML sink.
  return (
    <LogViewer
      key={height}
      data={lines}
      scrollToRow={lines.length - 1}
      height={height}
      hasLineNumbers
      isTextWrapped={false}
      initialIndexWidth={3}
    />
  );
};

export default DeploymentLogViewer;
