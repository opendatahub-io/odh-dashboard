import React from 'react';
import { act, render } from '@testing-library/react';
import { useNavigate } from 'react-router-dom';
import { useProjectChangeHandler, useWorkingProject } from '@odh-dashboard/ui-core';
import ProjectChangeConfirmation from '../ProjectChangeConfirmation';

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
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers a confirmation request that selects and navigates to the next project', async () => {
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
        getProjectPath={(name) => `/deployments/${name}`}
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
    expect(navigate).toHaveBeenCalledWith('/deployments/next-project');
  });

  it('uses project name when display name is unavailable', () => {
    let handler:
      | ((project: { name: string; displayName?: string }) => { description: React.ReactNode })
      | undefined;
    mockUseNavigate.mockReturnValue(jest.fn());
    mockUseWorkingProject.mockReturnValue({ selectProject: jest.fn() } as unknown as ReturnType<
      typeof useWorkingProject
    >);
    mockUseProjectChangeHandler.mockImplementation((nextHandler) => {
      handler = nextHandler as typeof handler;
    });

    render(
      <ProjectChangeConfirmation
        getProjectPath={(name) => name}
        description={(name) => `Discard ${name}`}
      />,
    );

    expect(handler?.({ name: 'next-project' }).description).toBe('Discard next-project');
  });
});
