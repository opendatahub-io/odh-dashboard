import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { Table } from '@patternfly/react-table';
import { ModelOverviewItem } from '~/app/types/subscriptions';
import OverviewTableRow from '~/app/pages/maas-governance/overview/OverviewTableRow';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));

jest.mock('@odh-dashboard/analytics/react', () => ({
  useTrackEvent: () => jest.fn(),
}));

// Host-only presentation depends on the dashboard's module aliases.
jest.mock('@odh-dashboard/internal/components/table/TableRowTitleDescription', () => ({
  __esModule: true,
  default: ({
    title,
    subtitle,
    description,
  }: {
    title: React.ReactNode;
    subtitle?: React.ReactNode;
    description?: React.ReactNode;
  }) => (
    <div>
      <div data-testid="table-row-title">{title}</div>
      {subtitle}
      {description ? <span data-testid="table-row-title-description">{description}</span> : null}
    </div>
  ),
}));

jest.mock('~/app/pages/maas-governance/overview/ExpandedModelContent', () => ({
  __esModule: true,
  default: () => <div data-testid="mock-expanded-model-content" />,
}));

const MODEL_DESCRIPTION = 'A compact text-to-text model';

const mockOverviewItem = (overrides: Partial<ModelOverviewItem> = {}): ModelOverviewItem => ({
  id: 'flan-t5-small',
  namespace: 'maas-models',
  modelDetails: {
    displayName: 'Flan T5 Small',
    description: MODEL_DESCRIPTION,
    phase: 'Ready',
  },
  subscriptions: [],
  authPolicies: [],
  ...overrides,
});

const renderRow = (row: ModelOverviewItem): void => {
  render(
    <MemoryRouter>
      <Table aria-label="models">
        <OverviewTableRow row={row} rowIndex={0} isExpanded={false} onToggleExpand={jest.fn()} />
      </Table>
    </MemoryRouter>,
  );
};

describe('OverviewTableRow', () => {
  it('should render the display name and model id without the model description', () => {
    renderRow(
      mockOverviewItem({
        subscriptions: [
          { name: 'sub-1', namespace: 'test-namespace' },
          { name: 'sub-2', namespace: 'test-namespace' },
        ],
        authPolicies: [{ name: 'policy-1', namespace: 'test-namespace' }],
      }),
    );

    expect(screen.getByTestId('overview-model-row-flan-t5-small__maas-models')).toBeInTheDocument();
    expect(screen.getByText('Flan T5 Small')).toBeInTheDocument();
    expect(screen.getByText('flan-t5-small')).toBeInTheDocument();
    expect(screen.queryByTestId('table-row-title-description')).not.toBeInTheDocument();
    expect(screen.queryByText(MODEL_DESCRIPTION)).not.toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('should fall back to the model id when there is no display name', () => {
    renderRow(mockOverviewItem({ modelDetails: { phase: 'Ready' } }));

    expect(screen.getByTestId('table-row-title')).toHaveTextContent('flan-t5-small');
    expect(screen.queryByTestId('table-row-title-description')).not.toBeInTheDocument();
  });
});
