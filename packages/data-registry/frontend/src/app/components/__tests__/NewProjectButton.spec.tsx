import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('@odh-dashboard/plugin-core', () => ({
  useHostApi: jest.fn(() => ({
    createProject: jest.fn(),
  })),
}));

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({
  useAccessReview: jest.fn(() => [true, true]),
}));

import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import NewProjectButton from '~/app/components/NewProjectButton';

const mockUseAccessReview = jest.mocked(useAccessReview);

describe('NewProjectButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAccessReview.mockReturnValue([true, true]);
  });

  it('should render the Create project button when allowed', () => {
    render(<NewProjectButton />);
    expect(screen.getByTestId('create-project')).toBeInTheDocument();
    expect(mockUseAccessReview).toHaveBeenCalledWith(
      expect.objectContaining({
        group: 'project.openshift.io',
        resource: 'projectrequests',
        verb: 'create',
      }),
      true,
    );
  });

  it('should show administrator help when create is denied', () => {
    mockUseAccessReview.mockReturnValue([false, true]);
    render(<NewProjectButton />);
    expect(screen.queryByTestId('create-project')).not.toBeInTheDocument();
    expect(screen.getByTestId('create-project-admin-help')).toBeInTheDocument();
  });

  it('should render nothing while the access review is loading', () => {
    mockUseAccessReview.mockReturnValue([false, false]);
    const { container } = render(<NewProjectButton />);
    expect(container).toBeEmptyDOMElement();
  });
});
