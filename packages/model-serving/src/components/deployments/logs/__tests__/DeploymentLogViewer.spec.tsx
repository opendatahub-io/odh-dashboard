import React from 'react';
import { render } from '@testing-library/react';
import { LogViewer } from '@patternfly/react-log-viewer';
import DeploymentLogViewer from '../DeploymentLogViewer';

jest.mock('@patternfly/react-log-viewer', () => ({ LogViewer: jest.fn(() => null) }));

it('should target the last line when the snapshot is loaded or changes', () => {
  const { rerender } = render(<DeploymentLogViewer text={'first\nsecond\nthird'} />);
  expect(jest.mocked(LogViewer).mock.lastCall?.[0]).toMatchObject({
    data: ['first', 'second', 'third'],
    scrollToRow: 2,
  });
  const initialData = jest.mocked(LogViewer).mock.lastCall?.[0].data;
  rerender(<DeploymentLogViewer text={'first\nsecond\nthird'} />);
  expect(jest.mocked(LogViewer).mock.lastCall?.[0].data).toBe(initialData);
  rerender(<DeploymentLogViewer text={'new first\nnew second\nnew third'} />);
  expect(jest.mocked(LogViewer).mock.lastCall?.[0]).toMatchObject({
    data: ['new first', 'new second', 'new third'],
    scrollToRow: 2,
  });
  rerender(<DeploymentLogViewer text={'one\ntwo\nthree\nfour'} />);
  expect(jest.mocked(LogViewer).mock.lastCall?.[0]).toMatchObject({ scrollToRow: 3 });
});

it('keeps HTML-based wrapped measurement disabled for untrusted log text', () => {
  const line = 'x'.repeat(6000);
  render(<DeploymentLogViewer text={line} />);
  expect(jest.mocked(LogViewer).mock.lastCall?.[0]).toMatchObject({
    data: [line],
    isTextWrapped: false,
  });
});
