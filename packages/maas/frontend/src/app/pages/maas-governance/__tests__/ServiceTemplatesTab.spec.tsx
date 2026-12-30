import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { mockServiceTemplate } from '~/__mocks__/mockServiceTemplates';
import { useListServiceTemplates } from '~/app/hooks/useListServiceTemplates';
import ServiceTemplatesTab from '~/app/pages/maas-governance/ServiceTemplatesTab';

jest.mock('~/app/hooks/useListServiceTemplates', () => ({
  useListServiceTemplates: jest.fn(),
}));

jest.mock('~/app/context/MaaSGovernanceContext', () => ({
  useMaaSGovernanceContext: () => ({ modelRefs: [] }),
}));

jest.mock('@odh-dashboard/internal/components/table/TableRowTitleDescription', () => ({
  __esModule: true,
  default: ({ title }: { title: React.ReactNode }) => <div>{title}</div>,
}));

const mockUseListServiceTemplates = jest.mocked(useListServiceTemplates);

describe('ServiceTemplatesTab', () => {
  it('should show a spinner while the list loads', () => {
    mockUseListServiceTemplates.mockReturnValue([[], false, undefined, jest.fn()]);
    render(<ServiceTemplatesTab />);

    expect(
      screen.getByRole('progressbar', { name: 'Loading service templates' }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('empty-service-templates-page')).not.toBeInTheDocument();
  });

  it('should show the empty state without a button', () => {
    mockUseListServiceTemplates.mockReturnValue([[], true, undefined, jest.fn()]);
    render(<ServiceTemplatesTab />);

    expect(screen.getByTestId('empty-service-templates-page')).toHaveTextContent(
      'No service templates',
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    ['the first request fails', false],
    ['a later request fails', true],
  ])('should show the error when %s', (_name, loaded) => {
    mockUseListServiceTemplates.mockReturnValue([
      loaded ? [mockServiceTemplate()] : [],
      loaded,
      new Error('the requested resource could not be found'),
      jest.fn(),
    ]);
    render(<ServiceTemplatesTab />);

    expect(screen.getByTestId('error-empty-state')).toHaveTextContent(
      'Error loading service templates',
    );
    expect(screen.getByTestId('error-empty-state-body')).toHaveTextContent(
      'the requested resource could not be found',
    );
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('service-templates-table')).not.toBeInTheDocument();
  });

  it('should list the service templates', () => {
    mockUseListServiceTemplates.mockReturnValue([
      [mockServiceTemplate()],
      true,
      undefined,
      jest.fn(),
    ]);
    render(<ServiceTemplatesTab />);

    expect(screen.getAllByTestId('service-template-row')).toHaveLength(1);
    expect(screen.getByTestId('service-template-name')).toHaveTextContent('Granite Premium');
  });
});
