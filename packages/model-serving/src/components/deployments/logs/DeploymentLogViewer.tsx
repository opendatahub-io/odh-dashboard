import React from 'react';
import { LogViewer } from '@patternfly/react-log-viewer';

export const DEPLOYMENT_LOG_VIEWER_HEIGHT = '40vh';

const DeploymentLogViewer: React.FC<{ text: string }> = ({ text }) => (
  // Wrapped measurement in LogViewer 6.5 uses an HTML sink for long lines.
  <LogViewer
    data={text.split('\n')}
    height={DEPLOYMENT_LOG_VIEWER_HEIGHT}
    hasLineNumbers
    isTextWrapped={false}
    initialIndexWidth={3}
  />
);

export default DeploymentLogViewer;
