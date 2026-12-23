import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import NewProjectButton from '#~/pages/projects/screens/projects/NewProjectButton';

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({
  useAccessReview: jest.fn(() => [true, true]),
}));

jest.mock('#~/pages/projects/screens/projects/ManageProjectModal', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: (name?: string) => void }) => (
    <button type="button" onClick={() => onClose('new-project')}>
      Finish creating project
    </button>
  ),
}));

describe('NewProjectButton', () => {
  it('closes creation modal after project creation callback', () => {
    const onProjectCreated = jest.fn();

    render(<NewProjectButton allowCreate onProjectCreated={onProjectCreated} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish creating project' }));

    expect(onProjectCreated).toHaveBeenCalledWith('new-project');
    expect(
      screen.queryByRole('button', { name: 'Finish creating project' }),
    ).not.toBeInTheDocument();
  });
});
