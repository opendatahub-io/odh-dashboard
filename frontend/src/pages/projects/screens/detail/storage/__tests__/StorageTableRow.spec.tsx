import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import userEvent from '@testing-library/user-event';
import { Table, Tbody } from '@patternfly/react-table';
import { mockPVCK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPVCK8sResource';
import StorageTableRow from '#~/pages/projects/screens/detail/storage/StorageTableRow';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(() => ({ status: false })),
}));

jest.mock('../useIsRootVolume', () => ({
  __esModule: true,
  default: jest.fn(() => false),
}));

jest.mock('#~/pages/projects/useInferenceServicesForConnection', () => ({
  useInferenceServicesForConnection: jest.fn(() => []),
}));

jest.mock('#~/pages/projects/components/StorageSizeBars', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('../StorageWarningStatus', () => ({
  __esModule: true,
  default: () => null,
}));

describe('StorageTableRow', () => {
  it.each([0, 1])(
    'should replace actions with the deleting state after a PVC update at row %i',
    async (rowIndex) => {
      const user = userEvent.setup();
      const pvc = mockPVCK8sResource({});
      const onEditPVC = jest.fn();
      const onDeletePVC = jest.fn();
      const props = {
        rowIndex,
        storageClassesLoaded: true,
        showConnectedResources: false,
        additionalResourcesLoaded: true,
        getConnectedResourceLabels: jest.fn(() => []),
        onEditPVC,
        onDeletePVC,
        onAddPVC: jest.fn(),
      };
      const renderRow = (rowPvc: typeof pvc) => (
        <Table>
          <Tbody>
            <StorageTableRow {...props} obj={{ pvc: rowPvc, storageClass: undefined }} />
          </Tbody>
        </Table>
      );
      const { rerender } = render(renderRow(pvc));

      expect(screen.getByRole('row')).not.toHaveClass('odh-resource-tr--deleting');
      await user.click(screen.getByRole('button', { name: 'Kebab toggle' }));
      await user.click(screen.getByTestId('edit-storage-action'));
      expect(onEditPVC).toHaveBeenCalledWith(pvc);
      await user.click(screen.getByRole('button', { name: 'Kebab toggle' }));
      await user.click(screen.getByTestId('delete-storage-action'));
      expect(onDeletePVC).toHaveBeenCalledWith(pvc);

      rerender(
        renderRow({
          ...pvc,
          metadata: {
            ...pvc.metadata,
            deletionTimestamp: '2026-01-01T12:00:00Z',
            finalizers: ['kubernetes.io/pvc-protection'],
          },
        }),
      );

      expect(screen.getByTestId('table-row-title')).toHaveTextContent('Test Storage');
      expect(screen.getByRole('row')).toHaveClass('odh-resource-tr--deleting');
      expect(
        screen.getByRole('button', { name: 'This resource is marked for deletion.' }),
      ).toHaveAttribute('aria-disabled', 'true');
      expect(screen.queryByRole('button', { name: 'Kebab toggle' })).not.toBeInTheDocument();
    },
  );
});
