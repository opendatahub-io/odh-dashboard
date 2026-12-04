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
  // The create run, duplicate run and schedule pages all render this section with their own
  // project, so the section stays presentational: only the masthead selector changes the project.
  it('shows the project as read-only text', () => {
    const { container } = render(<ProjectSection projectName="project-create" />);

    const section = getProjectSection();
    expect(section).toHaveTextContent('Project');
    expect(screen.getByText('project-create')).toBeInTheDocument();
    expect(section.querySelectorAll('input, select, textarea, button')).toHaveLength(0);
    expect(
      section.querySelectorAll('[role="combobox"], [role="textbox"], [role="listbox"]'),
    ).toHaveLength(0);
    // No project selector of its own: the page keeps the masthead one only.
    expect(container.querySelector('[data-testid="project-selector-toggle"]')).toBeNull();
  });
});
