import React from 'react';
import { LogViewer } from '@patternfly/react-log-viewer';

export const DEPLOYMENT_LOG_VIEWER_HEIGHT = '40vh';

const DeploymentLogViewer: React.FC<{ text: string }> = ({ text }) => {
  const lines = React.useMemo(() => text.split('\n'), [text]);
  return (
    // Wrapped measurement in LogViewer 6.5 uses an HTML sink for long lines.
    <LogViewer
      data={lines}
      scrollToRow={lines.length - 1}
      height={DEPLOYMENT_LOG_VIEWER_HEIGHT}
      hasLineNumbers
      isTextWrapped={false}
      initialIndexWidth={3}
    />
  );
};

export default DeploymentLogViewer;
