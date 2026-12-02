import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ProjectSection from '#~/concepts/pipelines/content/createRun/contentSections/ProjectSection';
import { CreateRunPageSections } from '#~/concepts/pipelines/content/createRun/const';

const getProjectSection = (): HTMLElement => {
  const section = document.getElementById(CreateRunPageSections.PROJECT);
  if (!section) {
    throw new Error('Project section not found');
  }
  return section;
};

describe('ProjectSection', () => {
  // The run, duplicate and schedule pages share this section, so each one keeps the project
  // read-only: only the masthead selector may change it.
  it.each([
    ['create run', 'project-create'],
    ['duplicate run', 'project-duplicate'],
    ['create schedule', 'project-schedule'],
  ])('shows the project of the %s page as text', (format, projectName) => {
    render(<ProjectSection projectName={projectName} />);

    const section = getProjectSection();
    expect(section).toHaveTextContent('Project');
    expect(screen.getByText(projectName)).toBeInTheDocument();
  });

  it.each([
    ['create run', 'project-create'],
    ['duplicate run', 'project-duplicate'],
    ['create schedule', 'project-schedule'],
  ])('offers no editable control on the %s page', (format, projectName) => {
    const { container } = render(<ProjectSection projectName={projectName} />);

    const section = getProjectSection();
    expect(section).toHaveTextContent(projectName);
    expect(section.querySelectorAll('input, select, textarea, button')).toHaveLength(0);
    expect(
      section.querySelectorAll('[role="combobox"], [role="textbox"], [role="listbox"]'),
    ).toHaveLength(0);
    // No project selector of its own: the page keeps the masthead one only.
    expect(container.querySelector('[data-testid="project-selector-toggle"]')).toBeNull();
  });
});
