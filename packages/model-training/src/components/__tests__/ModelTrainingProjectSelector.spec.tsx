import * as React from 'react';
import { render, screen } from '@testing-library/react';
import ModelTrainingProjectSelector from '../ModelTrainingProjectSelector';

// Kept so the assertion that the navigator is not rendered stays meaningful.
jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelectorNavigator', () => {
  const MockProjectSelectorNavigator: React.FC = () => (
    <div data-testid="model-training-project-selector" />
  );

  return { __esModule: true, default: MockProjectSelectorNavigator };
});

describe('ModelTrainingProjectSelector', () => {
  it('should not render the legacy project selector navigator', () => {
    render(<ModelTrainingProjectSelector getRedirectPath={() => '/training-jobs/project'} />);

    expect(screen.queryByTestId('model-training-project-selector')).not.toBeInTheDocument();
  });
});
