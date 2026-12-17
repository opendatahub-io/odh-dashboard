import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StorageData, StorageType } from '#~/pages/projects/types';
import { ClusterStorageTable } from '#~/pages/projects/screens/spawner/storage/ClusterStorageTable';

jest.mock('#~/pages/projects/screens/spawner/storage/WorkbenchStorageModal', () => ({
  __esModule: true,
  default: () => null,
}));

describe('ClusterStorageTable', () => {
  it.each([
    {
      description: 'the default draft storage without an ID',
      storageType: StorageType.NEW_PVC,
      id: undefined,
      action: 'Remove',
      otherAction: 'Detach',
      body: 'The test-storage storage will be removed from this form. It has not been created in the cluster yet.',
    },
    {
      description: 'an additional draft storage row',
      storageType: StorageType.NEW_PVC,
      id: 1,
      action: 'Remove',
      otherAction: 'Detach',
      body: 'The test-storage storage will be removed from this form. It has not been created in the cluster yet.',
    },
    {
      description: 'an attached existing storage row',
      storageType: StorageType.EXISTING_PVC,
      id: 1,
      action: 'Detach',
      otherAction: 'Remove',
      body: 'The test-storage storage and all of its resources will be detached from the workbench.',
    },
    {
      description: 'an existing workbench storage row',
      storageType: StorageType.EXISTING_PVC,
      id: 0,
      action: 'Detach',
      otherAction: 'Remove',
      body: 'The test-storage storage and all of its resources will be detached from the workbench.',
    },
  ])(
    'should offer $action for $description',
    async ({ storageType, id, action, otherAction, body }) => {
      const user = userEvent.setup();
      const storage: StorageData = {
        id,
        name: 'test-storage',
        storageType,
        size: '20Gi',
        mountPath: '/opt/app-root/src',
      };
      const otherStorage: StorageData = {
        id: 2,
        name: 'other-storage',
        storageType:
          storageType === StorageType.NEW_PVC ? StorageType.EXISTING_PVC : StorageType.NEW_PVC,
        size: '10Gi',
        mountPath: '/data',
      };
      const storageData = id === 1 ? [otherStorage, storage] : [storage, otherStorage];
      const setStorageData = jest.fn<void, [React.SetStateAction<StorageData[]>]>();
      render(
        <ClusterStorageTable
          storageData={storageData}
          workbenchName=""
          existingStorageNames={storageData.map((row) => row.name)}
          existingMountPaths={['/opt/app-root/src', '/data']}
          setStorageData={setStorageData}
        />,
      );
      setStorageData.mockClear();

      const table = within(screen.getByTestId('cluster-storage-table'));
      const row = within(table.getByTestId(`cluster-storage-table-row ${id ?? ''}`.trim()));
      await user.click(row.getByRole('button', { name: 'Kebab toggle' }));
      expect(screen.queryByRole('menuitem', { name: otherAction })).not.toBeInTheDocument();
      await user.click(screen.getByRole('menuitem', { name: action }));

      const modalElement = screen.getByTestId('detach-storage-modal');
      const modal = within(modalElement);
      expect(modal.getByRole('heading', { name: `${action} storage?` })).toBeInTheDocument();
      expect(modalElement).toHaveTextContent(body);
      expect(modal.getByTestId('detach-storage-modal-button')).toHaveTextContent(action);
      expect(modal.getByTestId('cancel-storage-modal-button')).toHaveTextContent('Cancel');
      await user.click(modal.getByTestId('detach-storage-modal-button'));

      expect(setStorageData).toHaveBeenCalledTimes(1);
      const [updateStorageData] = setStorageData.mock.calls[0];
      if (typeof updateStorageData !== 'function') {
        throw new Error('Expected a storage state updater');
      }
      expect(updateStorageData(storageData)).toEqual([otherStorage]);
      expect(screen.queryByTestId('detach-storage-modal')).not.toBeInTheDocument();
    },
  );
});
