import React from 'react';
import { LogViewer } from '@patternfly/react-log-viewer';

const DeploymentLogViewer: React.FC<{ text: string }> = ({ text }) => (
  // Wrapped measurement in LogViewer 6.5 uses an HTML sink for long lines.
  <LogViewer
    data={text.split('\n')}
    height="40vh"
    hasLineNumbers
    isTextWrapped={false}
    initialIndexWidth={3}
  />
);

export default DeploymentLogViewer;
