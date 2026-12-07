import * as React from 'react';
import {
  Button,
  EmptyState,
  EmptyStateActions,
  EmptyStateBody,
  EmptyStateFooter,
  SearchInput,
  ToolbarItem,
} from '@patternfly/react-core';
import { PlusCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useNavigate } from 'react-router-dom';
import { Table, DashboardEmptyTableView } from '@odh-dashboard/ui-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { RoleModel } from '@odh-dashboard/k8s-core/api/models';
import type { RoleRef } from '#~/concepts/permissions/types';
import { usePermissionsContext } from '#~/concepts/permissions/PermissionsContext';
import { fireLinkTrackingEvent } from '#~/concepts/analyticsTracking/segmentIOUtils';
import ProjectChangeConfirmation from '#~/components/ProjectChangeConfirmation';
import RoleDetailsModal from '#~/pages/projects/projectPermissions/roleDetails/RoleDetailsModal';
import { CUSTOM_ROLE_TRACKING_EVENTS } from './trackingUtils';
import { SEARCH_PLACEHOLDER } from './const';
import type { RoleListRow } from './types';
import { columns } from './columns';
import RolesTableRow from './RolesTableRow';
import PreviewYAMLModal from './PreviewYAMLModal';
import DeleteRoleModal from './DeleteRoleModal';
import './RolesTable.scss';

type RolesTableProps = {
  rows: RoleListRow[];
  namespace: string;
  projectDisplayName?: string;
  searchFilter: string;
  onSearchChange: (value: string) => void;
};

const RolesTable: React.FC<RolesTableProps> = ({
  rows,
  namespace,
  projectDisplayName,
  searchFilter,
  onSearchChange,
}) => {
  const navigate = useNavigate();
  const { activeProject } = useWorkingProject();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [projectChangeRequested, setProjectChangeRequested] = React.useState(false);
  const { roles } = usePermissionsContext();
  const [detailsRoleRef, setDetailsRoleRef] = React.useState<RoleRef>();
  const [previewRow, setPreviewRow] = React.useState<RoleListRow>();
  const [deleteRow, setDeleteRow] = React.useState<RoleListRow>();

  const [allowDelete, allowDeleteLoaded] = useAccessReview({
    group: RoleModel.apiGroup,
    resource: RoleModel.plural,
    namespace,
    verb: 'delete',
  });

  const hasFilters = searchFilter.trim().length > 0;

  const handleClearFilters = () => {
    onSearchChange('');
  };

  const navigateToCreateRole = React.useCallback(
    () => navigate(`/projects/${namespace}/roles/create`),
    [navigate, namespace],
  );

  const handleCreateRole = React.useCallback(() => {
    if (!unifiedProjectSelectorEnabled || activeProject?.name === namespace) {
      navigateToCreateRole();
      return;
    }
    setProjectChangeRequested(true);
  }, [activeProject?.name, namespace, navigateToCreateRole, unifiedProjectSelectorEnabled]);

  const emptyTableView = hasFilters ? (
    <DashboardEmptyTableView onClearFilters={handleClearFilters} />
  ) : undefined;

  const toolbarContent = (
    <>
      {projectChangeRequested && (
        <ProjectChangeConfirmation
          projectName={namespace}
          projectDisplayName={projectDisplayName}
          activeProjectName={activeProject?.name}
          activeProjectDisplayName={activeProject?.displayName}
          onConfirmed={() => {
            setProjectChangeRequested(false);
            navigateToCreateRole();
          }}
          onCancelled={() => setProjectChangeRequested(false)}
        />
      )}
      <ToolbarItem>
        <SearchInput
          className="odh-roles-table__search"
          placeholder={SEARCH_PLACEHOLDER}
          value={searchFilter}
          onChange={(_e, value) => onSearchChange(value)}
          onClear={() => onSearchChange('')}
          data-testid="roles-table-search"
          aria-label="Search roles"
        />
      </ToolbarItem>
      <ToolbarItem>
        <Button
          variant="primary"
          data-testid="create-role-button"
          onClick={() => {
            handleCreateRole();
            fireLinkTrackingEvent(CUSTOM_ROLE_TRACKING_EVENTS.CREATION_INITIATED, {
              to: `/projects/${namespace}/roles/create`,
              type: 'roles-list-page',
            });
          }}
        >
          Create custom role
        </Button>
      </ToolbarItem>
    </>
  );

  if (rows.length === 0 && !hasFilters) {
    return (
      <EmptyState
        headingLevel="h2"
        icon={PlusCircleIcon}
        titleText="No custom roles"
        data-testid="no-roles-empty-state"
      >
        <EmptyStateBody>
          Custom roles allow you to define fine-grained permissions for project members.
        </EmptyStateBody>
        <EmptyStateFooter>
          <EmptyStateActions>
            <Button
              variant="primary"
              data-testid="create-role-button"
              onClick={() => {
                handleCreateRole();
                fireLinkTrackingEvent(CUSTOM_ROLE_TRACKING_EVENTS.CREATION_INITIATED, {
                  to: `/projects/${namespace}/roles/create`,
                  type: 'empty-state',
                });
              }}
            >
              Create custom role
            </Button>
          </EmptyStateActions>
        </EmptyStateFooter>
      </EmptyState>
    );
  }

  return (
    <>
      <Table
        aria-label="Roles table"
        data-testid="roles-table"
        variant="compact"
        data={rows}
        columns={columns}
        enablePagination="compact"
        toolbarContent={toolbarContent}
        onClearFilters={hasFilters ? handleClearFilters : undefined}
        emptyTableView={emptyTableView}
        rowRenderer={(row) => (
          <RolesTableRow
            key={row.key}
            row={row}
            onViewDetails={() => setDetailsRoleRef(row.roleRef)}
            onViewYAML={() => setPreviewRow(row)}
            onEdit={() => navigate(`/projects/${namespace}/roles/${row.roleRef.name}/edit`)}
            onDuplicate={() =>
              navigate(`/projects/${namespace}/roles/${row.roleRef.name}/duplicate`)
            }
            onDelete={() => setDeleteRow(row)}
            allowDelete={allowDelete}
            allowDeleteLoaded={allowDeleteLoaded}
          />
        )}
      />
      {detailsRoleRef && (
        <RoleDetailsModal roleRef={detailsRoleRef} onClose={() => setDetailsRoleRef(undefined)} />
      )}
      {previewRow && (
        <PreviewYAMLModal
          roleRef={previewRow.roleRef}
          role={previewRow.role}
          onClose={() => setPreviewRow(undefined)}
        />
      )}
      {deleteRow && (
        <DeleteRoleModal
          row={deleteRow}
          namespace={namespace}
          onClose={(deleted) => {
            setDeleteRow(undefined);
            if (deleted) {
              roles.refresh();
            }
          }}
        />
      )}
    </>
  );
};

export default RolesTable;
