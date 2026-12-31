import * as React from 'react';
import {
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateVariant,
  EmptyStateActions,
  PageSection,
  SearchInput,
  Title,
  ToolbarGroup,
  ToolbarItem,
} from '@patternfly/react-core';
import { CubesIcon } from '@patternfly/react-icons';
import { Link } from 'react-router-dom';
import {
  ApplicationsPage,
  Table,
  DashboardEmptyTableView,
  SortableData,
} from '@odh-dashboard/ui-core';
import { FeatureStoreModel } from '@odh-dashboard/internal/api/models/odh';
import { useAccessAllowed } from '@odh-dashboard/internal/concepts/userSSAR/useAccessAllowed';
import { verbModelAccess } from '@odh-dashboard/internal/concepts/userSSAR/utils';
import DeleteFeatureStoreModal from './DeleteFeatureStoreModal';
import FeatureStoreTableRow from './FeatureStoreTableRow';
import useExistingFeatureStores from '../../hooks/useExistingFeatureStores';
import FeatureStoreObjectIcon from '../../components/FeatureStoreObjectIcon';
import { FEATURE_STORE_UI_LABEL_KEY, FEATURE_STORE_UI_LABEL_VALUE } from '../../const';
import { FeatureStoreKind } from '../../k8sTypes';

const columns: SortableData<FeatureStoreKind>[] = [
  {
    field: 'expand',
    label: '',
    sortable: false,
  },
  {
    field: 'name',
    label: 'Name',
    width: 25,
    sortable: (a, b) => a.metadata.name.localeCompare(b.metadata.name),
  },
  {
    field: 'namespace',
    label: 'Project',
    width: 20,
    sortable: (a, b) => a.metadata.namespace.localeCompare(b.metadata.namespace),
  },
  {
    field: 'phase',
    label: 'Status',
    width: 15,
    sortable: (a, b) => (a.status?.phase ?? '').localeCompare(b.status?.phase ?? ''),
  },
  {
    field: 'feastVersion',
    label: 'Feature Store Version',
    width: 10,
    sortable: (a, b) =>
      (a.status?.feastVersion ?? '').localeCompare(b.status?.feastVersion ?? '', undefined, {
        numeric: true,
        sensitivity: 'base',
      }),
  },
  {
    field: 'created',
    label: 'Created',
    width: 15,
    sortable: (a, b) =>
      (a.metadata.creationTimestamp ? new Date(a.metadata.creationTimestamp).getTime() : 0) -
      (b.metadata.creationTimestamp ? new Date(b.metadata.creationTimestamp).getTime() : 0),
  },
  {
    field: 'kebab',
    label: '',
    sortable: false,
  },
];

const CreateFeatureStoreLink = (props: React.ComponentProps<'a'>) => (
  <Link {...props} to="/develop-train/feature-store/create" />
);

const CreateFeatureStoreButton: React.FC<{ 'data-testid'?: string }> = (props) => (
  <Button variant="primary" component={CreateFeatureStoreLink} data-testid={props['data-testid']}>
    Create feature store
  </Button>
);

const FeatureStoreListPage: React.FC = () => {
  const { featureStores, loaded, error, refresh } = useExistingFeatureStores({ poll: true });
  const [canCreate] = useAccessAllowed(verbModelAccess('create', FeatureStoreModel));
  const [canDelete] = useAccessAllowed(verbModelAccess('delete', FeatureStoreModel));
  const [deleteTarget, setDeleteTarget] = React.useState<FeatureStoreKind | undefined>();
  const [expandedRows, setExpandedRows] = React.useState<Set<string>>(new Set());
  const [nameFilter, setNameFilter] = React.useState('');

  const filteredStores = React.useMemo(() => {
    if (!nameFilter) {
      return featureStores;
    }
    const lower = nameFilter.toLowerCase();
    return featureStores.filter(
      (fs) =>
        fs.metadata.name.toLowerCase().includes(lower) ||
        fs.metadata.namespace.toLowerCase().includes(lower),
    );
  }, [featureStores, nameFilter]);

  const toggleRowExpansion = React.useCallback((name: string) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  }, []);

  const onDeleteClose = (deleted: boolean) => {
    setDeleteTarget(undefined);
    if (deleted) {
      refresh();
    }
  };

  const emptyStatePage = (
    <PageSection isFilled>
      <EmptyState
        variant={EmptyStateVariant.full}
        data-testid="empty-feature-stores"
        icon={CubesIcon}
      >
        <Title data-testid="no-available-feature-stores" headingLevel="h5" size="lg">
          No feature stores yet
        </Title>
        <EmptyStateBody>To get started, create a feature store.</EmptyStateBody>
        {canCreate && (
          <EmptyStateFooter>
            <EmptyStateActions>
              <CreateFeatureStoreButton data-testid="create-feature-store-empty-btn" />
            </EmptyStateActions>
          </EmptyStateFooter>
        )}
      </EmptyState>
    </PageSection>
  );

  const toolbarContent = (
    <ToolbarGroup>
      <ToolbarItem>
        <SearchInput
          aria-label="Filter by name or project"
          placeholder="Filter by name or project"
          value={nameFilter}
          onChange={(_event: React.FormEvent, value: string) => setNameFilter(value)}
          onClear={() => setNameFilter('')}
          data-testid="feature-store-filter-input"
        />
      </ToolbarItem>
      {canCreate && (
        <ToolbarItem>
          <CreateFeatureStoreButton data-testid="create-feature-store-toolbar-btn" />
        </ToolbarItem>
      )}
    </ToolbarGroup>
  );

  return (
    <>
      <ApplicationsPage
        title={<FeatureStoreObjectIcon objectType="feature_store" title="Feature stores" />}
        description="Manage feature store instances for your organization."
        loaded={loaded}
        loadError={error}
        empty={featureStores.length === 0}
        emptyStatePage={emptyStatePage}
        provideChildrenPadding
      >
        <Table
          data-testid="feature-store-list-table"
          id="feature-store-list-table"
          enablePagination
          data={filteredStores}
          onClearFilters={() => setNameFilter('')}
          columns={columns}
          defaultSortColumn={1}
          toolbarContent={toolbarContent}
          emptyTableView={<DashboardEmptyTableView onClearFilters={() => setNameFilter('')} />}
          rowRenderer={(fs, rowIndex) => (
            <FeatureStoreTableRow
              key={fs.metadata.uid}
              featureStore={fs}
              rowIndex={rowIndex}
              isExpanded={expandedRows.has(`${fs.metadata.namespace}/${fs.metadata.name}`)}
              onToggleExpansion={() =>
                toggleRowExpansion(`${fs.metadata.namespace}/${fs.metadata.name}`)
              }
              isUILabeled={
                fs.metadata.labels?.[FEATURE_STORE_UI_LABEL_KEY] === FEATURE_STORE_UI_LABEL_VALUE
              }
              canDelete={canDelete}
              onDelete={setDeleteTarget}
            />
          )}
        />
      </ApplicationsPage>

      {deleteTarget && (
        <DeleteFeatureStoreModal featureStore={deleteTarget} onClose={onDeleteClose} />
      )}
    </>
  );
};

export default FeatureStoreListPage;
