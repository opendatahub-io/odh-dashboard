import React from 'react';
import { LogViewer } from '@patternfly/react-log-viewer';

const DeploymentLogViewer: React.FC<{ text: string }> = ({ text }) => (
  <LogViewer data={text.split('\n')} height="40vh" hasLineNumbers />
);

export default DeploymentLogViewer;
