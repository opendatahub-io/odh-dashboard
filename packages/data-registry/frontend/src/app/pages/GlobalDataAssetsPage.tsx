import * as React from 'react';
import {
  Alert,
  Button,
  Content,
  EmptyState,
  EmptyStateBody,
  PageSection,
  SearchInput,
  Spinner,
  Select,
  SelectOption,
  SelectList,
  MenuToggle,
  MenuToggleElement,
  Label,
  LabelGroup,
  Flex,
  FlexItem,
  Pagination,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
} from '@patternfly/react-core';
import { FilterIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useAssets } from '~/app/hooks/useAssets';
import { useGlobalProjectDiscovery } from '~/app/hooks/useGlobalProjectDiscovery';
import { useGlobalProjectNavigationFilter } from '~/app/hooks/useGlobalProjectNavigationFilter';
import useIsDataRegistryAdmin from '~/app/hooks/useIsDataRegistryAdmin';
import { globalAssetDetailUrl, browseUrl } from '~/app/utilities/routes';
import { is403Error } from '~/app/api/dataRegistry';
import { FORMAT_OPTIONS } from '~/app/utilities/formatUtils';

type FilterCategory = 'labels' | 'assetType' | 'format';

const CATEGORY_LABELS: Record<FilterCategory, string> = {
  labels: 'Labels',
  assetType: 'Asset type',
  format: 'Format',
};

const SEARCH_PLACEHOLDER = 'Filter by name, description, properties or labels';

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

const GlobalAssetList: React.FC<{ sourceProject: string; localProject?: string }> = ({
  sourceProject,
  localProject,
}) => {
  const [assets, loaded, error, refresh] = useAssets(sourceProject);
  const [searchText, setSearchText] = React.useState('');
  const [filterCategory, setFilterCategory] = React.useState<FilterCategory>('labels');
  const [isCategoryOpen, setIsCategoryOpen] = React.useState(false);
  const [isValueOpen, setIsValueOpen] = React.useState(false);
  const [selectedLabels, setSelectedLabels] = React.useState<string[]>([]);
  const [selectedAssetTypes, setSelectedAssetTypes] = React.useState<string[]>([]);
  const [selectedFormats, setSelectedFormats] = React.useState<string[]>([]);
  const [page, setPage] = React.useState(1);
  const [perPage, setPerPage] = React.useState(10);
  const normalizedSearch = searchText.trim().toLowerCase();
  const labels = React.useMemo(
    () =>
      [...new Set(assets.flatMap((asset) => asset.labels))].toSorted((a, b) => a.localeCompare(b)),
    [assets],
  );
  const hasActiveFilters =
    selectedLabels.length > 0 ||
    selectedAssetTypes.length > 0 ||
    selectedFormats.length > 0 ||
    normalizedSearch.length > 0;
  const filteredAssets = React.useMemo(() => {
    let result = assets;
    if (normalizedSearch) {
      result = result.filter((asset) =>
        [
          asset.name,
          asset.description,
          asset.format,
          asset.assetType,
          asset.location,
          asset.connectionRef,
          asset.collection,
          ...asset.labels,
          ...Object.entries(asset.properties).flat(),
          ...(asset.rawAsset ? getSearchableValues(asset.rawAsset) : []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(normalizedSearch),
      );
    }
    if (selectedLabels.length > 0) {
      result = result.filter((asset) =>
        selectedLabels.some((label) => asset.labels.includes(label)),
      );
    }
    if (selectedAssetTypes.length > 0) {
      result = result.filter((asset) =>
        selectedAssetTypes.some(
          (type) => asset.assetType === (type === 'Structured' ? 'table' : 'volume'),
        ),
      );
    }
    if (selectedFormats.length > 0) {
      result = result.filter((asset) =>
        selectedFormats.some((format) => {
          const option = FORMAT_OPTIONS.find((item) => item.key === format);
          return (
            asset.format.toLowerCase() === (option?.value ?? format).toLowerCase() &&
            (!option || asset.assetType === option.assetType)
          );
        }),
      );
    }
    return result;
  }, [assets, normalizedSearch, selectedAssetTypes, selectedFormats, selectedLabels]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filteredAssets.length / perPage)));
  const paginatedAssets = filteredAssets.slice((currentPage - 1) * perPage, currentPage * perPage);

  const clearAllFilters = () => {
    setSearchText('');
    setSelectedLabels([]);
    setSelectedAssetTypes([]);
    setSelectedFormats([]);
    setPage(1);
  };

  const renderValueDropdown = () => {
    const values =
      filterCategory === 'labels'
        ? labels
        : filterCategory === 'assetType'
          ? ['Structured', 'Unstructured']
          : FORMAT_OPTIONS.map((option) => option.key);
    const selectedValues =
      filterCategory === 'labels'
        ? selectedLabels
        : filterCategory === 'assetType'
          ? selectedAssetTypes
          : selectedFormats;
    const valueLabel =
      filterCategory === 'labels'
        ? 'Labels'
        : filterCategory === 'assetType'
          ? 'All asset types'
          : 'All formats';
    const onToggleValue = (value: string) => {
      const update = (previous: string[]) =>
        previous.includes(value) ? previous.filter((item) => item !== value) : [...previous, value];
      if (filterCategory === 'labels') {
        setSelectedLabels(update);
      } else if (filterCategory === 'assetType') {
        setSelectedAssetTypes(update);
      } else {
        setSelectedFormats(update);
      }
      setPage(1);
    };

    return (
      <Select
        role="menu"
        isOpen={isValueOpen}
        onSelect={(_event, value) => onToggleValue(String(value))}
        onOpenChange={setIsValueOpen}
        toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
          <MenuToggle
            ref={toggleRef}
            onClick={() => setIsValueOpen((previous) => !previous)}
            isExpanded={isValueOpen}
            data-testid="global-filter-value"
          >
            {valueLabel}{' '}
            {selectedValues.length > 0 ? (
              <Label isCompact color="blue">
                {selectedValues.length}
              </Label>
            ) : null}
          </MenuToggle>
        )}
      >
        <SelectList>
          {values.length === 0 ? (
            <SelectOption value="no-values" isDisabled>
              No {filterCategory === 'labels' ? 'labels' : 'values'} found.
            </SelectOption>
          ) : (
            values.map((value) => {
              const label =
                filterCategory === 'format'
                  ? FORMAT_OPTIONS.find((option) => option.key === value)?.label || value
                  : value;
              return (
                <SelectOption
                  key={value}
                  value={value}
                  hasCheckbox
                  isSelected={selectedValues.includes(value)}
                >
                  {label}
                </SelectOption>
              );
            })
          )}
        </SelectList>
      </Select>
    );
  };

  if (!loaded && !error) {
    return (
      <PageSection>
        <Spinner aria-label="Loading global data assets" />
      </PageSection>
    );
  }
  if (error) {
    const forbidden = is403Error(error);
    return (
      <PageSection>
        <Alert
          variant="danger"
          isInline
          title={
            forbidden
              ? 'Access to global source assets is forbidden'
              : 'Unable to load global data assets'
          }
        >
          {forbidden
            ? 'You do not have permission to read assets in the selected source project.'
            : error.message}
        </Alert>
        <Button variant="secondary" onClick={() => void refresh()}>
          Retry
        </Button>
      </PageSection>
    );
  }
  if (assets.length === 0) {
    return (
      <PageSection>
        <EmptyState titleText="No global data assets" headingLevel="h2">
          <EmptyStateBody>The selected source project has no registered assets.</EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }

  return (
    <PageSection>
      <Toolbar data-testid="global-assets-toolbar">
        <ToolbarContent>
          <ToolbarGroup variant="filter-group">
            <ToolbarItem>
              <Select
                isOpen={isCategoryOpen}
                selected={filterCategory}
                onSelect={(_event, value) => {
                  if (value === 'labels' || value === 'assetType' || value === 'format') {
                    setFilterCategory(value);
                  }
                  setIsCategoryOpen(false);
                  setIsValueOpen(false);
                }}
                onOpenChange={setIsCategoryOpen}
                toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
                  <MenuToggle
                    ref={toggleRef}
                    onClick={() => setIsCategoryOpen((previous) => !previous)}
                    isExpanded={isCategoryOpen}
                    data-testid="global-filter-category"
                    icon={<FilterIcon />}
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
            <ToolbarItem>{renderValueDropdown()}</ToolbarItem>
            <ToolbarItem>
              <SearchInput
                aria-label="Search global data assets"
                placeholder={SEARCH_PLACEHOLDER}
                value={searchText}
                onChange={(_event, value) => {
                  setSearchText(value);
                  setPage(1);
                }}
                onClear={() => {
                  setSearchText('');
                  setPage(1);
                }}
                data-testid="global-asset-search"
              />
            </ToolbarItem>
          </ToolbarGroup>
          {filteredAssets.length > 0 ? (
            <ToolbarGroup align={{ default: 'alignEnd' }}>
              <ToolbarItem>
                <Pagination
                  itemCount={filteredAssets.length}
                  perPage={perPage}
                  page={currentPage}
                  onSetPage={(_event, nextPage) => setPage(nextPage)}
                  onPerPageSelect={(_event, nextPerPage) => {
                    setPerPage(nextPerPage);
                    setPage(1);
                  }}
                  perPageOptions={[
                    { title: '10', value: 10 },
                    { title: '20', value: 20 },
                    { title: '50', value: 50 },
                    { title: '100', value: 100 },
                  ]}
                />
              </ToolbarItem>
            </ToolbarGroup>
          ) : null}
        </ToolbarContent>
        {hasActiveFilters ? (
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
                      <LabelGroup categoryName="Labels">
                        {selectedLabels.map((label) => (
                          <Label
                            key={label}
                            variant="outline"
                            onClose={() =>
                              setSelectedLabels((previous) =>
                                previous.filter((item) => item !== label),
                              )
                            }
                          >
                            {label}
                          </Label>
                        ))}
                      </LabelGroup>
                    </FlexItem>
                  ) : null}
                  {selectedAssetTypes.length > 0 ? (
                    <FlexItem>
                      <LabelGroup categoryName="Asset type">
                        {selectedAssetTypes.map((type) => (
                          <Label
                            key={type}
                            variant="outline"
                            onClose={() =>
                              setSelectedAssetTypes((previous) =>
                                previous.filter((item) => item !== type),
                              )
                            }
                          >
                            {type}
                          </Label>
                        ))}
                      </LabelGroup>
                    </FlexItem>
                  ) : null}
                  {selectedFormats.length > 0 ? (
                    <FlexItem>
                      <LabelGroup categoryName="Format">
                        {selectedFormats.map((format) => (
                          <Label
                            key={format}
                            variant="outline"
                            onClose={() =>
                              setSelectedFormats((previous) =>
                                previous.filter((item) => item !== format),
                              )
                            }
                          >
                            {FORMAT_OPTIONS.find((option) => option.key === format)?.label ||
                              format}
                          </Label>
                        ))}
                      </LabelGroup>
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
      {filteredAssets.length === 0 ? (
        <EmptyState titleText="No matching global data assets" headingLevel="h2">
          <EmptyStateBody>Try changing or clearing the filters.</EmptyStateBody>
        </EmptyState>
      ) : (
        <Table aria-label="Global data assets" variant="compact">
          <Thead>
            <Tr>
              <Th>Name</Th>
              <Th>Type</Th>
              <Th>Format</Th>
              <Th>Collection</Th>
              <Th>Description</Th>
            </Tr>
          </Thead>
          <Tbody>
            {paginatedAssets.map((asset) => (
              <Tr key={`${asset.assetType}-${asset.collection}-${asset.resourceName}`}>
                <Td dataLabel="Name">
                  <Link to={globalAssetDetailUrl(asset, localProject)}>{asset.name}</Link>
                </Td>
                <Td dataLabel="Type">
                  {asset.assetType === 'table' ? 'Structured' : 'Unstructured'}
                </Td>
                <Td dataLabel="Format">{asset.format}</Td>
                <Td dataLabel="Collection">{asset.collection}</Td>
                <Td dataLabel="Description">{asset.description || '—'}</Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
    </PageSection>
  );
};

const GlobalDataAssetsPage: React.FC = () => {
  const { activeProject } = useWorkingProject();
  const isAdmin = useIsDataRegistryAdmin();
  const [discovery, loaded, error, refresh] = useGlobalProjectDiscovery();
  const sourceProject = discovery?.projects[0]?.namespace;
  useGlobalProjectNavigationFilter(sourceProject, !isAdmin);
  const [searchParams] = useSearchParams();
  const localProject = searchParams.get('project') || activeProject?.name;

  if (!loaded) {
    return (
      <PageSection>
        <Spinner aria-label="Checking global data source" />
      </PageSection>
    );
  }
  if (error || discovery?.state === 'unavailable') {
    return (
      <PageSection>
        <Alert variant="danger" isInline title="Global data assets are unavailable">
          {error?.message || 'The global source configuration could not be verified.'}
        </Alert>
        <Button variant="secondary" onClick={() => void refresh()}>
          Retry
        </Button>
      </PageSection>
    );
  }
  if (discovery?.state === 'unset') {
    return (
      <PageSection>
        <EmptyState titleText="No global source project" headingLevel="h2">
          <EmptyStateBody>
            An administrator has not selected a global source project.
          </EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }

  if (!sourceProject) {
    return (
      <PageSection>
        <Alert variant="danger" isInline title="Global data assets are unavailable">
          The global source response did not contain a project.
        </Alert>
      </PageSection>
    );
  }
  if (isAdmin && activeProject?.name === sourceProject) {
    return <Navigate to={browseUrl(activeProject.name)} replace />;
  }

  return (
    <>
      <PageSection>
        <Content component="h1">Global data assets</Content>
        <Content component="p">Read-only assets from the selected source project.</Content>
      </PageSection>
      <GlobalAssetList
        key={`${sourceProject}:${localProject ?? ''}`}
        sourceProject={sourceProject}
        localProject={localProject}
      />
    </>
  );
};

export default GlobalDataAssetsPage;
