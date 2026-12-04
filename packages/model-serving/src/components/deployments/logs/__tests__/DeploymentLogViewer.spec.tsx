import React from 'react';
import { render } from '@testing-library/react';
import { LogViewer } from '@patternfly/react-log-viewer';
import DeploymentLogViewer from '../DeploymentLogViewer';

jest.mock('@patternfly/react-log-viewer', () => ({ LogViewer: jest.fn(() => null) }));

it('keeps HTML-based wrapped measurement disabled for untrusted log text', () => {
  const line = 'x'.repeat(6000);
  render(<DeploymentLogViewer text={line} />);
  expect(jest.mocked(LogViewer).mock.lastCall?.[0]).toMatchObject({
    data: [line],
    isTextWrapped: false,
  });
});
