import React from 'react';
import {
  PageSection,
  Content,
  SearchInput,
  Button,
  Label,
  LabelGroup,
  Select,
  SelectOption,
  SelectList,
  MenuToggle,
  MenuToggleElement,
  EmptyState,
  EmptyStateBody,
  EmptyStateFooter,
  EmptyStateActions,
  EmptyStateVariant,
  Spinner,
  Flex,
  FlexItem,
  Pagination,
  Dropdown,
  DropdownItem,
  DropdownList,
  Divider,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
  Tooltip,
} from '@patternfly/react-core';
import { FilterIcon, EllipsisVIcon } from '@patternfly/react-icons';
import { Table, Thead, Tr, Th, Tbody, Td, ThProps } from '@patternfly/react-table';
import { Link } from 'react-router-dom';
import { RegistryAsset } from '~/app/hooks/useAssets';
import {
  deleteGenericTable,
  deleteVolume,
  is503Error,
  is403Error,
  isConnectionError,
} from '~/app/api/dataRegistry';
import { useNotification } from '~/app/hooks/useNotification';
import { assetDetailUrl, projectConnectionUrl } from '~/app/utilities/routes';
import { getFormatBadge, FORMAT_OPTIONS } from '~/app/utilities/formatUtils';
import { useDataRegistryTrackEvent } from '~/app/hooks/useDataRegistryTrackEvent';
import { DATA_REGISTRY_EVENT_NAMES } from '~/app/utilities/tracking';
import AccessDeniedError from '~/app/components/errors/AccessDeniedError';
import ConnectionError from '~/app/components/errors/ConnectionError';
import ConnectionRefLink from '~/app/components/ConnectionRefLink';
import { ConnectionModel } from '~/app/types';
import { getConnectionKey } from '~/app/utilities/connectionUtils';
import ServiceUnavailableError from '~/app/components/errors/ServiceUnavailableError';
import { GuardedButton, GuardedDropdownItem } from '~/app/components/AccessAction';
import {
  canManageRegistryResources,
  registryAccessBlockReason,
  registryPermissionTooltip,
  type RegistryAccess,
} from '~/app/utilities/access';
import noAssetsImage from '~/images/no-assets.png';
import DeleteAssetModal from './DeleteAssetModal';
import EditAssetModal from './EditAssetModal';
import MoveAssetModal from './MoveAssetModal';
import './RegistryTable.scss';

type RegistryTableProps = {
  assets: RegistryAsset[];
  loaded: boolean;
  error: Error | undefined;
  labels: string[];
  project: string;
  collections?: string[];
  connections?: ConnectionModel[];
  connectionDisplayData?: ConnectionModel[];
  connectionsLoaded?: boolean;
  connectionsError?: Error;
  onManageCollections: (onReturnToEdit?: () => void) => void;
  onManageLabels: (onReturnToEdit?: () => void) => void;
  onRegisterData: () => void;
  onRetry: () => void;
  access: RegistryAccess;
  hasWriteAccess?: boolean;
};

type FilterCategory = 'labels' | 'assetType' | 'format';

const getSearchableValues = (value: unknown): string[] => {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return [String(value)];
  }
  if (Array.isArray(value)) {
    return value.flatMap(getSearchableValues);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(getSearchableValues);
  }
  return [];
};

const getSearchableAssetText = (asset: RegistryAsset): string =>
  [
    asset.name,
    asset.description,
    asset.format,
    asset.assetType,
    asset.location,
    asset.connectionRef,
    asset.collection,
    ...asset.labels,
    ...Object.entries(asset.properties).flatMap(([key, value]) => [key, value]),
    ...(asset.rawAsset ? getSearchableValues(asset.rawAsset) : []),
  ]
    .join(' ')
    .toLowerCase();

type RegistryFilterState = {
  searchText: string;
  selectedLabels: string[];
  selectedAssetTypes: string[];
  selectedFormats: string[];
  activeSortIndex: number | undefined;
  activeSortDirection: 'asc' | 'desc';
};

const filterRegistryAssets = (
  assets: RegistryAsset[],
  filters: RegistryFilterState,
): RegistryAsset[] => {
  let result = assets;
  if (filters.searchText) {
    const lower = filters.searchText.toLowerCase();
    result = result.filter((asset) => getSearchableAssetText(asset).includes(lower));
  }
  if (filters.selectedLabels.length > 0) {
    result = result.filter((asset) =>
      filters.selectedLabels.some((label) => asset.labels.includes(label)),
    );
  }
  if (filters.selectedAssetTypes.length > 0) {
    result = result.filter((asset) =>
      filters.selectedAssetTypes.some((selectedType) =>
        selectedType === 'Structured' ? asset.assetType === 'table' : asset.assetType === 'volume',
      ),
    );
  }
  if (filters.selectedFormats.length > 0) {
    result = result.filter((asset) =>
      filters.selectedFormats.some((selectedFormat) => {
        const selectedOption = FORMAT_OPTIONS.find((option) => option.key === selectedFormat);
        return (
          asset.format.toLowerCase() === (selectedOption?.value ?? selectedFormat).toLowerCase() &&
          (!selectedOption || asset.assetType === selectedOption.assetType)
        );
      }),
    );
  }
  if (filters.activeSortIndex !== undefined) {
    const sortIndex = filters.activeSortIndex;
    const getSortValue = (asset: RegistryAsset, columnIndex: number): string => {
      if (columnIndex === 0) {
        return asset.name;
      }
      if (columnIndex === 1) {
        return asset.format;
      }
      return asset.connectionRef || asset.location;
    };
    result = result.toSorted((a, b) => {
      const aVal = getSortValue(a, sortIndex);
      const bVal = getSortValue(b, sortIndex);
      return filters.activeSortDirection === 'asc'
        ? aVal.localeCompare(bVal)
        : bVal.localeCompare(aVal);
    });
  }
  return result;
};

const CATEGORY_LABELS: Record<FilterCategory, string> = {
  labels: 'Labels',
  assetType: 'Asset type',
  format: 'Format',
};

const REGISTRY_SEARCH_PLACEHOLDER = 'Filter by name, description, properties or labels';

const EMPTY_REGISTRY_DESCRIPTION =
  'To help users in your organization discover and understand external data, create a data asset. Data assets are metadata records that store information like location, format, and schema, but not the data itself.';

const ASSET_LOCATION_INFO =
  'This column shows the connection or path for each data asset. If both are specified, the connection is shown.';

const EmptyRegistryStateIcon: React.FC<React.ImgHTMLAttributes<HTMLImageElement>> = ({
  className,
  ...props
}) => (
  <img
    {...props}
    className={`odh-data-registry__empty-state-image ${className ?? ''}`}
    src={noAssetsImage}
    alt=""
    data-testid="registry-empty-state-image"
  />
);

const RegistryTable: React.FC<RegistryTableProps> = ({
  assets,
  loaded,
  error,
  labels,
  project,
  collections = [],
  connections = [],
  connectionDisplayData,
  connectionsLoaded = false,
  connectionsError,
  onManageCollections,
  onManageLabels,
  onRegisterData,
  onRetry,
  access,
  hasWriteAccess = true,
}) => {
  const displayConnections = connectionDisplayData ?? connections;
  const hasExistingDchConnectionReferences =
    loaded && assets.some((asset) => asset.rawAsset?.connection_ref?.type === 'dch');
  const notification = useNotification();
  const trackEvent = useDataRegistryTrackEvent();
  const searchTrackingTimer = React.useRef<ReturnType<typeof setTimeout>>();
  const clearTrackedRef = React.useRef(false);
  const [searchText, setSearchText] = React.useState('');
  const [filterCategory, setFilterCategory] = React.useState<FilterCategory>('labels');
  const [isCategoryOpen, setIsCategoryOpen] = React.useState(false);
  const [isValueOpen, setIsValueOpen] = React.useState(false);
  const [selectedLabels, setSelectedLabels] = React.useState<string[]>([]);
  const [selectedAssetTypes, setSelectedAssetTypes] = React.useState<string[]>([]);
  const [selectedFormats, setSelectedFormats] = React.useState<string[]>([]);
  const [isKebabOpen, setIsKebabOpen] = React.useState(false);
  const [activeActionsAsset, setActiveActionsAsset] = React.useState<string>();
  const [deleteAsset, setDeleteAsset] = React.useState<RegistryAsset | null>(null);
  const [moveAssetTarget, setMoveAssetTarget] = React.useState<RegistryAsset | null>(null);
  const [editAsset, setEditAsset] = React.useState<RegistryAsset | null>(null);
  const [isEditAssetModalOpen, setIsEditAssetModalOpen] = React.useState(false);
  const [activeSortIndex, setActiveSortIndex] = React.useState<number | undefined>(undefined);
  const [activeSortDirection, setActiveSortDirection] = React.useState<'asc' | 'desc'>('asc');
  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(10);

  const hasActiveFilters =
    selectedLabels.length > 0 ||
    selectedAssetTypes.length > 0 ||
    selectedFormats.length > 0 ||
    !!searchText;

  const currentFilterState = React.useMemo<RegistryFilterState>(
    () => ({
      searchText,
      selectedLabels,
      selectedAssetTypes,
      selectedFormats,
      activeSortIndex,
      activeSortDirection,
    }),
    [
      activeSortDirection,
      activeSortIndex,
      searchText,
      selectedAssetTypes,
      selectedFormats,
      selectedLabels,
    ],
  );
  const clearSearchTrackingTimer = React.useCallback(() => {
    if (searchTrackingTimer.current) {
      clearTimeout(searchTrackingTimer.current);
      searchTrackingTimer.current = undefined;
    }
  }, []);

  const getSearchResultCount = React.useCallback(
    (query: string): number =>
      filterRegistryAssets(assets, {
        ...currentFilterState,
        searchText: query,
      }).length,
    [assets, currentFilterState],
  );

  const emitSearchTracking = React.useCallback(
    (query: string, resultCount = getSearchResultCount(query)) => {
      trackEvent({
        eventName: DATA_REGISTRY_EVENT_NAMES.searchPerformed,
        properties: {
          hasQuery: query.length > 0,
          queryLength: query.length,
          resultCount,
          project,
        },
      });
    },
    [getSearchResultCount, project, trackEvent],
  );
  const emitSearchTrackingRef = React.useRef(emitSearchTracking);
  React.useLayoutEffect(() => {
    emitSearchTrackingRef.current = emitSearchTracking;
  }, [emitSearchTracking]);

  const scheduleSearchTracking = React.useCallback(
    (query: string) => {
      clearSearchTrackingTimer();
      searchTrackingTimer.current = setTimeout(() => {
        emitSearchTrackingRef.current(query);
        searchTrackingTimer.current = undefined;
      }, 750);
    },
    [clearSearchTrackingTimer],
  );

  React.useLayoutEffect(() => clearSearchTrackingTimer, [clearSearchTrackingTimer, project]);

  const clearAllFilters = React.useCallback(() => {
    clearSearchTrackingTimer();
    if (searchText && !clearTrackedRef.current) {
      emitSearchTracking('', assets.length);
      clearTrackedRef.current = true;
    }
    setSelectedLabels([]);
    setSelectedAssetTypes([]);
    setSelectedFormats([]);
    setSearchText('');
    setPage(1);
  }, [assets.length, clearSearchTrackingTimer, emitSearchTracking, searchText]);

  const filteredAssets = React.useMemo(
    () => filterRegistryAssets(assets, currentFilterState),
    [assets, currentFilterState],
  );

  const maxPage = Math.max(1, Math.ceil(filteredAssets.length / perPage));
  const currentPage = Math.min(page, maxPage);

  React.useEffect(() => {
    if (page !== currentPage) {
      setPage(currentPage);
    }
  }, [currentPage, page]);

  const paginatedAssets = filteredAssets.slice((currentPage - 1) * perPage, currentPage * perPage);

  const getSortParams = (columnIndex: number): ThProps['sort'] => ({
    sortBy: { index: activeSortIndex, direction: activeSortDirection },
    onSort: (_event, index, direction) => {
      setActiveSortIndex(index);
      setActiveSortDirection(direction);
    },
    columnIndex,
  });

  const handleDelete = React.useCallback(
    async (asset: RegistryAsset) => {
      if (asset.assetType === 'volume') {
        await deleteVolume(project, asset.collection, asset.resourceName);
      } else {
        await deleteGenericTable(project, asset.collection, asset.resourceName);
      }
      notification.success('Asset deleted', `${asset.name} was deleted successfully.`);
      setDeleteAsset(null);
      onRetry();
    },
    [notification, onRetry, project],
  );

  const handleEditSaved = React.useCallback(() => {
    setIsEditAssetModalOpen(false);
    setEditAsset(null);
    onRetry();
  }, [onRetry]);

  const handleEditClosed = React.useCallback(() => {
    setIsEditAssetModalOpen(false);
    setEditAsset(null);
  }, []);

  // Value dropdown content based on category
  const renderValueDropdown = () => {
    if (filterCategory === 'labels') {
      return (
        <Select
          isOpen={isValueOpen}
          maxMenuHeight="300px"
          onSelect={(_event, value) => {
            const val = String(value);
            setSelectedLabels((prev) =>
              prev.includes(val) ? prev.filter((l) => l !== val) : [...prev, val],
            );
            setPage(1);
          }}
          onOpenChange={setIsValueOpen}
          toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
            <MenuToggle
              ref={toggleRef}
              onClick={() => setIsValueOpen((prev) => !prev)}
              isExpanded={isValueOpen}
              data-testid="filter-value"
              className="odh-data-registry-registry-table__filter-value"
            >
              Labels{' '}
              {selectedLabels.length > 0 ? (
                <Label isCompact color="blue">
                  {selectedLabels.length}
                </Label>
              ) : null}
            </MenuToggle>
          )}
        >
          <SelectList>
            {labels.length > 0 ? (
              labels.map((label) => (
                <SelectOption
                  key={label}
                  value={label}
                  hasCheckbox
                  isSelected={selectedLabels.includes(label)}
                >
                  {label}
                </SelectOption>
              ))
            ) : (
              <SelectOption value="no-labels" isDisabled>
                No labels found.
              </SelectOption>
            )}
          </SelectList>
        </Select>
      );
    }

    if (filterCategory === 'assetType') {
      return (
        <Select
          isOpen={isValueOpen}
          selected={selectedAssetTypes}
          onSelect={(_event, value) => {
            const assetType = String(value);
            setSelectedAssetTypes((prev) =>
              prev.includes(assetType)
                ? prev.filter((item) => item !== assetType)
                : [...prev, assetType],
            );
            setPage(1);
          }}
          onOpenChange={setIsValueOpen}
          toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
            <MenuToggle
              ref={toggleRef}
              onClick={() => setIsValueOpen((prev) => !prev)}
              isExpanded={isValueOpen}
              data-testid="filter-value"
              className="odh-data-registry-registry-table__filter-value"
            >
              All asset types{' '}
              {selectedAssetTypes.length > 0 ? (
                <Label isCompact color="blue">
                  {selectedAssetTypes.length}
                </Label>
              ) : null}
            </MenuToggle>
          )}
        >
          <SelectList>
            <SelectOption
              value="Structured"
              hasCheckbox
              isSelected={selectedAssetTypes.includes('Structured')}
            >
              Structured
            </SelectOption>
            <SelectOption
              value="Unstructured"
              hasCheckbox
              isSelected={selectedAssetTypes.includes('Unstructured')}
            >
              Unstructured
            </SelectOption>
          </SelectList>
        </Select>
      );
    }

    return (
      <Select
        isOpen={isValueOpen}
        selected={selectedFormats}
        maxMenuHeight="300px"
        onSelect={(_event, value) => {
          const format = String(value);
          setSelectedFormats((prev) =>
            prev.includes(format) ? prev.filter((item) => item !== format) : [...prev, format],
          );
          setPage(1);
        }}
        onOpenChange={setIsValueOpen}
        toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
          <MenuToggle
            ref={toggleRef}
            onClick={() => setIsValueOpen((prev) => !prev)}
            isExpanded={isValueOpen}
            data-testid="filter-value"
            className="odh-data-registry-registry-table__filter-value"
          >
            All formats{' '}
            {selectedFormats.length > 0 ? (
              <Label isCompact color="blue">
                {selectedFormats.length}
              </Label>
            ) : null}
          </MenuToggle>
        )}
      >
        <SelectList>
          {FORMAT_OPTIONS.map((f) => (
            <SelectOption
              key={f.key}
              value={f.key}
              hasCheckbox
              isSelected={selectedFormats.includes(f.key)}
            >
              {f.label}
            </SelectOption>
          ))}
        </SelectList>
      </Select>
    );
  };

  if (error) {
    if (is503Error(error)) {
      return (
        <PageSection hasBodyWrapper={false} isFilled>
          <ServiceUnavailableError onRetry={onRetry} />
        </PageSection>
      );
    }
    if (is403Error(error)) {
      return (
        <PageSection hasBodyWrapper={false} isFilled>
          <AccessDeniedError resourceName="this project" />
        </PageSection>
      );
    }
    if (isConnectionError(error)) {
      return (
        <PageSection hasBodyWrapper={false} isFilled>
          <ConnectionError onRetry={onRetry} />
        </PageSection>
      );
    }
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyState
          headingLevel="h2"
          titleText="Error loading assets"
          variant={EmptyStateVariant.lg}
        >
          <EmptyStateBody>{error.message}</EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }

  const registerReason = registryAccessBlockReason(
    access,
    access.create,
    registryPermissionTooltip('register', 'this data asset'),
  );
  const editReason = registryAccessBlockReason(
    access,
    access.patch,
    registryPermissionTooltip('edit', 'this data asset'),
  );
  const deleteReason = registryAccessBlockReason(
    access,
    access.delete,
    registryPermissionTooltip('delete', 'this data asset'),
  );
  const manageCollectionsReason = registryAccessBlockReason(
    access,
    canManageRegistryResources(access),
    registryPermissionTooltip('manage', 'collections'),
  );
  const manageLabelsReason = registryAccessBlockReason(
    access,
    canManageRegistryResources(access),
    registryPermissionTooltip('manage', 'labels'),
  );

  if (!loaded) {
    return (
      <PageSection hasBodyWrapper={false} isFilled>
        <EmptyState headingLevel="h2" titleText="Loading" variant={EmptyStateVariant.lg}>
          <Spinner size="xl" />
        </EmptyState>
      </PageSection>
    );
  }

  return (
    <>
      <PageSection hasBodyWrapper={false} className="odh-data-registry-registry-table">
        <Toolbar
          className={assets.length === 0 ? 'pf-v6-u-display-none' : undefined}
          data-testid="registry-toolbar"
        >
          <ToolbarContent>
            <ToolbarGroup variant="filter-group">
              {/* Category selector */}
              <ToolbarItem>
                <Select
                  isOpen={isCategoryOpen}
                  selected={filterCategory}
                  onSelect={(_event, value) => {
                    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
                    setFilterCategory(value as FilterCategory);
                    setIsCategoryOpen(false);
                    setIsValueOpen(false);
                  }}
                  onOpenChange={setIsCategoryOpen}
                  toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
                    <MenuToggle
                      ref={toggleRef}
                      onClick={() => setIsCategoryOpen((prev) => !prev)}
                      isExpanded={isCategoryOpen}
                      data-testid="filter-category"
                      icon={<FilterIcon />}
                      className="odh-data-registry-registry-table__filter-category"
                    >
                      {CATEGORY_LABELS[filterCategory]}
                    </MenuToggle>
                  )}
                >
                  <SelectList>
                    <SelectOption value="labels">Labels</SelectOption>
                    <SelectOption value="assetType">Asset type</SelectOption>
                    <SelectOption value="format">Format</SelectOption>
                  </SelectList>
                </Select>
              </ToolbarItem>
              {/* Value selector */}
              <ToolbarItem>{renderValueDropdown()}</ToolbarItem>
              {/* Search */}
              <ToolbarItem>
                <Tooltip content={REGISTRY_SEARCH_PLACEHOLDER}>
                  <SearchInput
                    placeholder={REGISTRY_SEARCH_PLACEHOLDER}
                    value={searchText}
                    onChange={(_event, value) => {
                      if (value) {
                        clearTrackedRef.current = false;
                        scheduleSearchTracking(value);
                      } else {
                        clearSearchTrackingTimer();
                        if (searchText && !clearTrackedRef.current) {
                          emitSearchTracking('');
                          clearTrackedRef.current = true;
                        }
                      }
                      setSearchText(value);
                      setPage(1);
                    }}
                    onClear={() => {
                      clearSearchTrackingTimer();
                      if (searchText && !clearTrackedRef.current) {
                        emitSearchTracking('');
                        clearTrackedRef.current = true;
                      }
                      setSearchText('');
                      setPage(1);
                    }}
                    data-testid="asset-search"
                    className="odh-data-registry-registry-table__search"
                  />
                </Tooltip>
              </ToolbarItem>
            </ToolbarGroup>
            {/* Register data button */}
            {assets.length > 0 ? (
              <ToolbarGroup variant="action-group-plain">
                <ToolbarItem>
                  <GuardedButton
                    variant="primary"
                    onClick={onRegisterData}
                    reason={registerReason}
                    data-testid="register-data-button"
                  >
                    Register data
                  </GuardedButton>
                </ToolbarItem>
              </ToolbarGroup>
            ) : null}
            {/* Kebab */}
            <ToolbarGroup variant="action-group-plain">
              <ToolbarItem>
                <Dropdown
                  isOpen={isKebabOpen}
                  onSelect={() => setIsKebabOpen(false)}
                  onOpenChange={setIsKebabOpen}
                  toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
                    <MenuToggle
                      ref={toggleRef}
                      onClick={() => setIsKebabOpen((prev) => !prev)}
                      isExpanded={isKebabOpen}
                      variant="plain"
                      aria-label="Actions"
                      data-testid="registry-kebab"
                    >
                      <EllipsisVIcon />
                    </MenuToggle>
                  )}
                >
                  <DropdownList>
                    <GuardedDropdownItem
                      onSelect={() => onManageCollections()}
                      reason={manageCollectionsReason}
                      testId="manage-collections-action"
                    >
                      Manage collections
                    </GuardedDropdownItem>
                    <GuardedDropdownItem
                      onSelect={() => onManageLabels()}
                      reason={manageLabelsReason}
                      testId="manage-labels-action"
                    >
                      Manage labels
                    </GuardedDropdownItem>
                  </DropdownList>
                </Dropdown>
              </ToolbarItem>
            </ToolbarGroup>
            {assets.length > 0 && filteredAssets.length > 0 ? (
              <ToolbarGroup align={{ default: 'alignEnd' }}>
                <ToolbarItem>
                  <Pagination
                    itemCount={filteredAssets.length}
                    perPage={perPage}
                    page={currentPage}
                    onSetPage={(_event, p) => setPage(p)}
                    onPerPageSelect={(_event, pp) => {
                      setPerPage(pp);
                      setPage(1);
                    }}
                    perPageOptions={[
                      { title: '10', value: 10 },
                      { title: '20', value: 20 },
                      { title: '50', value: 50 },
                      { title: '100', value: 100 },
                    ]}
                    data-testid="registry-pagination"
                  />
                </ToolbarItem>
              </ToolbarGroup>
            ) : null}
          </ToolbarContent>

          {assets.length > 0 && hasActiveFilters ? (
            <ToolbarContent>
              <ToolbarGroup>
                <ToolbarItem>
                  <Flex
                    gap={{ default: 'gapSm' }}
                    wrap="wrap"
                    alignItems={{ default: 'alignItemsCenter' }}
                  >
                    {selectedLabels.length > 0 ? (
                      <FlexItem>
                        <div className="pf-v6-u-display-inline-flex">
                          <LabelGroup
                            categoryName="Labels"
                            numLabels={3}
                            expandedText="Show less"
                            collapsedText={`${selectedLabels.length - 3} more`}
                          >
                            {selectedLabels.map((l) => (
                              <Label
                                key={l}
                                variant="outline"
                                onClose={() =>
                                  setSelectedLabels((prev) => prev.filter((x) => x !== l))
                                }
                              >
                                {l}
                              </Label>
                            ))}
                          </LabelGroup>
                        </div>
                      </FlexItem>
                    ) : null}
                    {selectedAssetTypes.length > 0 ? (
                      <FlexItem>
                        <div className="pf-v6-u-display-inline-flex">
                          <LabelGroup
                            categoryName="Asset type"
                            numLabels={3}
                            expandedText="Show less"
                            collapsedText={`${selectedAssetTypes.length - 3} more`}
                          >
                            {selectedAssetTypes.map((selectedAssetType) => (
                              <Label
                                key={selectedAssetType}
                                variant="outline"
                                onClose={() =>
                                  setSelectedAssetTypes((prev) =>
                                    prev.filter((assetType) => assetType !== selectedAssetType),
                                  )
                                }
                              >
                                {selectedAssetType}
                              </Label>
                            ))}
                          </LabelGroup>
                        </div>
                      </FlexItem>
                    ) : null}
                    {selectedFormats.length > 0 ? (
                      <FlexItem>
                        <div className="pf-v6-u-display-inline-flex">
                          <LabelGroup
                            categoryName="Format"
                            numLabels={3}
                            expandedText="Show less"
                            collapsedText={`${selectedFormats.length - 3} more`}
                          >
                            {selectedFormats.map((selectedFormat) => (
                              <Label
                                key={selectedFormat}
                                variant="outline"
                                onClose={() =>
                                  setSelectedFormats((prev) =>
                                    prev.filter((format) => format !== selectedFormat),
                                  )
                                }
                              >
                                {FORMAT_OPTIONS.find((f) => f.key === selectedFormat)?.label ||
                                  selectedFormat}
                              </Label>
                            ))}
                          </LabelGroup>
                        </div>
                      </FlexItem>
                    ) : null}
                    <FlexItem>
                      <Button variant="link" isInline onClick={clearAllFilters}>
                        Clear all filters
                      </Button>
                    </FlexItem>
                  </Flex>
                </ToolbarItem>
              </ToolbarGroup>
            </ToolbarContent>
          ) : null}
        </Toolbar>

        <Table
          aria-label="Registry assets"
          borders={assets.length > 0}
          data-testid="registry-table"
        >
          {assets.length > 0 ? (
            <Thead>
              <Tr>
                <Th sort={getSortParams(0)}>Name</Th>
                <Th sort={getSortParams(1)}>Format</Th>
                <Th
                  sort={getSortParams(2)}
                  info={{
                    popover: ASSET_LOCATION_INFO,
                    ariaLabel: 'Asset location information',
                    className: 'odh-data-registry-registry-table__asset-location-info',
                  }}
                >
                  Asset location
                </Th>
                <Th>Labels</Th>
                <Th screenReaderText="Actions" />
              </Tr>
            </Thead>
          ) : null}
          <Tbody>
            {filteredAssets.length === 0 ? (
              <Tr>
                <Td colSpan={5}>
                  <EmptyState
                    headingLevel="h3"
                    icon={
                      hasActiveFilters && assets.length > 0 ? undefined : EmptyRegistryStateIcon
                    }
                    titleText={
                      hasActiveFilters && assets.length > 0 ? 'No assets found' : 'No data assets'
                    }
                    variant={
                      hasActiveFilters && assets.length > 0
                        ? EmptyStateVariant.sm
                        : EmptyStateVariant.lg
                    }
                    data-testid="registry-empty-state"
                  >
                    {hasActiveFilters && assets.length > 0 ? (
                      <EmptyStateBody>Try adjusting your filters.</EmptyStateBody>
                    ) : (
                      <>
                        <EmptyStateBody data-testid="registry-empty-state-description">
                          {EMPTY_REGISTRY_DESCRIPTION}
                        </EmptyStateBody>
                        <EmptyStateFooter>
                          <EmptyStateActions>
                            <GuardedButton
                              variant="primary"
                              onClick={onRegisterData}
                              reason={registerReason}
                              data-testid="empty-register-data-button"
                            >
                              Register data
                            </GuardedButton>
                          </EmptyStateActions>
                        </EmptyStateFooter>
                      </>
                    )}
                  </EmptyState>
                </Td>
              </Tr>
            ) : (
              paginatedAssets.map((asset) => {
                const badge = getFormatBadge(asset.format);
                const assetTypeLabel = asset.assetType === 'table' ? 'Structured' : 'Unstructured';
                const assetKey = JSON.stringify([
                  asset.assetType,
                  asset.collection,
                  asset.resourceName,
                ]);
                const connectionRef = asset.rawAsset?.connection_ref;
                const connectionType = connectionRef
                  ? displayConnections.find(
                      (connection) =>
                        getConnectionKey(connection) === getConnectionKey(connectionRef),
                    )?.connectionType
                  : undefined;
                const assetTestId = (prefix: string) =>
                  `${prefix}-${asset.assetType}-${asset.collection}-${asset.resourceName}`;
                return (
                  <Tr key={assetKey}>
                    <Td dataLabel="Name">
                      <Button
                        variant="link"
                        isInline
                        component={(props) => (
                          <Link
                            {...props}
                            to={assetDetailUrl(
                              project,
                              asset.collection,
                              asset.resourceName,
                              asset.assetType,
                            )}
                            onClick={() => {
                              trackEvent({
                                eventName: DATA_REGISTRY_EVENT_NAMES.assetOpened,
                                properties: { project },
                              });
                            }}
                          />
                        )}
                      >
                        <strong>{asset.name}</strong>
                      </Button>
                      {asset.description ? (
                        <Content component="small">{asset.description}</Content>
                      ) : null}
                    </Td>
                    <Td dataLabel="Format">
                      <Flex
                        direction={{ default: 'column' }}
                        alignItems={{ default: 'alignItemsFlexStart' }}
                      >
                        <Flex
                          direction={{ default: 'column' }}
                          alignItems={{ default: 'alignItemsFlexStart' }}
                          className="pf-v6-u-display-inline-flex"
                        >
                          <Label variant="outline" color={badge.color}>
                            {FORMAT_OPTIONS.find(
                              (option) =>
                                option.value === asset.format &&
                                option.assetType === asset.assetType,
                            )?.label || asset.format}
                          </Label>
                          <Content component="small" className="pf-v6-u-text-color-subtle">
                            {assetTypeLabel}
                          </Content>
                        </Flex>
                      </Flex>
                    </Td>
                    <Td dataLabel="Asset location">
                      {asset.connectionRef ? (
                        <>
                          <ConnectionRefLink
                            connectionRef={asset.rawAsset?.connection_ref ?? asset.connectionRef}
                            connections={displayConnections}
                            connectionsLoaded={connectionsLoaded}
                            connectionsError={connectionsError}
                            linkTo={(ref) => projectConnectionUrl(project, ref)}
                          />
                          {connectionType ? (
                            <Content component="small" data-testid="connection-type">
                              {connectionType}
                            </Content>
                          ) : null}
                        </>
                      ) : (
                        asset.location
                      )}
                    </Td>
                    <Td dataLabel="Labels">
                      {asset.labels.length > 0 ? (
                        <LabelGroup>
                          {asset.labels.map((label) => (
                            <Label key={label} variant="outline" isCompact>
                              {label}
                            </Label>
                          ))}
                        </LabelGroup>
                      ) : null}
                    </Td>
                    <Td isActionCell data-testid={assetTestId('asset-actions-cell')}>
                      <Dropdown
                        isOpen={activeActionsAsset === assetKey}
                        onSelect={() => setActiveActionsAsset(undefined)}
                        onOpenChange={(isOpen) =>
                          setActiveActionsAsset(isOpen ? assetKey : undefined)
                        }
                        toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
                          <MenuToggle
                            ref={toggleRef}
                            variant="plain"
                            isExpanded={activeActionsAsset === assetKey}
                            aria-label={`Actions for ${asset.name}`}
                            data-testid={assetTestId('asset-actions')}
                            onClick={() =>
                              setActiveActionsAsset((current) =>
                                current === assetKey ? undefined : assetKey,
                              )
                            }
                          >
                            <EllipsisVIcon />
                          </MenuToggle>
                        )}
                        popperProps={{ position: 'right' }}
                      >
                        <DropdownList>
                          <GuardedDropdownItem
                            onSelect={() => {
                              if (asset.rawAsset && !editReason) {
                                trackEvent({
                                  eventName: DATA_REGISTRY_EVENT_NAMES.assetEditInitiated,
                                  properties: { project },
                                });
                                setEditAsset(asset);
                                setIsEditAssetModalOpen(true);
                              }
                            }}
                            reason={editReason}
                            testId={assetTestId('asset-edit')}
                          >
                            Edit
                          </GuardedDropdownItem>
                          <DropdownItem
                            key="move"
                            onClick={() => {
                              if (hasWriteAccess) {
                                setMoveAssetTarget(asset);
                              }
                            }}
                            isDisabled={!hasWriteAccess}
                            data-testid={assetTestId('asset-move')}
                          >
                            Move
                          </DropdownItem>
                          <Divider component="li" />
                          <GuardedDropdownItem
                            onSelect={() => {
                              if (deleteReason) {
                                return;
                              }
                              trackEvent({
                                eventName: DATA_REGISTRY_EVENT_NAMES.assetDeleteInitiated,
                                properties: { project },
                              });
                              setDeleteAsset(asset);
                            }}
                            reason={deleteReason}
                            isDanger
                            testId={assetTestId('asset-delete')}
                          >
                            Delete
                          </GuardedDropdownItem>
                        </DropdownList>
                      </Dropdown>
                    </Td>
                  </Tr>
                );
              })
            )}
          </Tbody>
        </Table>
      </PageSection>
      {moveAssetTarget ? (
        <MoveAssetModal
          isOpen
          project={project}
          assetDisplayName={moveAssetTarget.name}
          assetResourceName={moveAssetTarget.resourceName}
          sourceCollection={moveAssetTarget.collection}
          collections={collections}
          onClose={() => setMoveAssetTarget(null)}
          onMoved={() => {
            setMoveAssetTarget(null);
            onRetry();
          }}
        />
      ) : null}
      {deleteAsset ? (
        <DeleteAssetModal
          assetName={deleteAsset.name}
          access={access}
          onDelete={() => handleDelete(deleteAsset)}
          onClose={() => setDeleteAsset(null)}
        />
      ) : null}
      {editAsset?.rawAsset ? (
        <EditAssetModal
          isOpen={isEditAssetModalOpen}
          asset={editAsset.rawAsset}
          assetKind={editAsset.assetType}
          project={project}
          collection={editAsset.collection}
          name={editAsset.resourceName}
          access={access}
          hasExistingDchConnectionReferences={hasExistingDchConnectionReferences}
          onClose={handleEditClosed}
          onSaved={handleEditSaved}
          onManageCollections={() => {
            setIsEditAssetModalOpen(false);
            onManageCollections(() => setIsEditAssetModalOpen(true));
          }}
          onManageLabels={() => {
            setIsEditAssetModalOpen(false);
            onManageLabels(() => setIsEditAssetModalOpen(true));
          }}
        />
      ) : null}
    </>
  );
};

export default RegistryTable;
