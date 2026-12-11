import * as React from 'react';
import { render, screen } from '@testing-library/react';
import GenAiCoreHeader from '~/app/GenAiCoreHeader';

jest.mock('~/app/HeaderIcon', () => ({
  __esModule: true,
  default: () => <span data-testid="header-icon" />,
}));

const TestIcon = () => <svg />;

const renderHeader = (icon?: typeof TestIcon) =>
  render(<GenAiCoreHeader title="Playground" icon={icon} />);

describe('GenAiCoreHeader', () => {
  it('should render the title', () => {
    renderHeader();

    expect(screen.getByTestId('page-title')).toHaveTextContent('Playground');
  });

  it('should render the header icon when one is provided', () => {
    renderHeader(TestIcon);

    expect(screen.getByTestId('header-icon')).toBeInTheDocument();
  });

  it('should not render the legacy project selector next to the title', () => {
    renderHeader();

    expect(screen.queryByText('Project')).not.toBeInTheDocument();
    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
  });
});
