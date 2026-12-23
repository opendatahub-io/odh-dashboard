import * as React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import ProjectLink from '#~/pages/projects/screens/projects/ProjectLink';

describe('ProjectLink', () => {
  const project = mockProjectK8sResource({ k8sName: 'project-a', displayName: 'Project A' });

  const renderLink = () => {
    const onProjectClick = jest.fn();
    render(
      <MemoryRouter>
        <ProjectLink project={project} onProjectClick={onProjectClick} />
      </MemoryRouter>,
    );
    return { link: screen.getByRole('link'), onProjectClick };
  };

  it.each([
    ['normal click', {}],
    ['keyboard modifier click', { ctrlKey: true }],
    ['macOS modifier click', { metaKey: true }],
    ['shift click', { shiftKey: true }],
    ['alternate click', { altKey: true }],
  ])('should handle %s correctly', (_description, modifiers) => {
    const { link, onProjectClick } = renderLink();
    fireEvent.click(link, modifiers);
    if (Object.values(modifiers).some(Boolean)) {
      expect(onProjectClick).not.toHaveBeenCalled();
    } else {
      expect(onProjectClick).toHaveBeenCalledWith(project);
    }
  });

  it('should preserve middle-click behavior', () => {
    const { link, onProjectClick } = renderLink();

    fireEvent.mouseDown(link, { button: 1 });

    expect(onProjectClick).not.toHaveBeenCalled();
  });
});
