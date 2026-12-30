import React from 'react';
import { act, render } from '@testing-library/react';
import { useNavigate } from 'react-router-dom';
import { useProjectChangeHandler, useWorkingProject } from '@odh-dashboard/ui-core';
import ProjectChangeConfirmation from '~/app/components/ProjectChangeConfirmation';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core', () => ({
  useProjectChangeHandler: jest.fn(),
  useWorkingProject: jest.fn(),
}));

const mockUseNavigate = jest.mocked(useNavigate);
const mockUseProjectChangeHandler = jest.mocked(useProjectChangeHandler);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

describe('ProjectChangeConfirmation', () => {
  it('selects and navigates after confirmation', async () => {
    const navigate = jest.fn();
    const selectProject = jest.fn().mockResolvedValue(undefined);
    let handler:
      | ((project: { name: string; displayName?: string }) => {
          description: React.ReactNode;
          onConfirm: () => void | Promise<void>;
        })
      | undefined;
    mockUseNavigate.mockReturnValue(navigate);
    mockUseWorkingProject.mockReturnValue({ selectProject } as unknown as ReturnType<
      typeof useWorkingProject
    >);
    mockUseProjectChangeHandler.mockImplementation((nextHandler) => {
      handler = nextHandler;
    });

    render(
      <ProjectChangeConfirmation
        getProjectPath={(name) => `/external/${name}`}
        description={(name) => `Discard changes for ${name}`}
      />,
    );

    const nextProject = { name: 'next-project', displayName: 'Next project' };
    const request = handler?.(nextProject);
    expect(request?.description).toBe('Discard changes for Next project');

    await act(async () => {
      await request?.onConfirm();
    });

    expect(selectProject).toHaveBeenCalledWith(nextProject);
    expect(navigate).toHaveBeenCalledWith('/external/next-project');
  });
});
