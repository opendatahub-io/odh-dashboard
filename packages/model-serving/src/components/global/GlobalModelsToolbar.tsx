import * as React from 'react';
import { SearchInput, ToolbarGroup, ToolbarItem } from '@patternfly/react-core';
import FilterToolbar from '@odh-dashboard/ui-core/components/FilterToolbar';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import { LazyCodeRefComponent, useExtensions } from '@odh-dashboard/plugin-core';
import { byName } from '@odh-dashboard/k8s-core';
import { useParams } from 'react-router';
import { isModelServingDeploymentsToolbarAction, type Deployment } from '../../../extension-points';
import {
  type ModelServingFilterDataType,
  modelServingFilterOptions,
  ModelServingToolbarFilterOptions,
} from '../../shared/const';
import { DeployButton } from '../deploy/DeployButton';

type GlobalModelsToolbarProps = {
  deployments: readonly Deployment[];
  filterData: ModelServingFilterDataType;
  onFilterUpdate: (key: string, value?: string | { label: string; value: string }) => void;
  hideDeployButton?: boolean;
};

const GlobalModelsToolbar: React.FC<GlobalModelsToolbarProps> = ({
  deployments,
  filterData,
  onFilterUpdate,
  hideDeployButton = false,
}) => {
  const { projects } = React.useContext(ProjectsContext);
  const { namespace: modelNamespace } = useParams<{ namespace: string }>();
  const currentProject = projects.find(byName(modelNamespace));
  const toolbarActions = useExtensions(isModelServingDeploymentsToolbarAction);

  return (
    <FilterToolbar<keyof typeof modelServingFilterOptions>
      data-testid="model-serving-table-toolbar"
      filterOptions={modelServingFilterOptions}
      filterOptionRenders={{
        [ModelServingToolbarFilterOptions.name]: ({ onChange, ...props }) => (
          <SearchInput
            {...props}
            aria-label="Filter by name"
            placeholder="Filter by name"
            onChange={(_event, value) => onChange(value)}
          />
        ),
        [ModelServingToolbarFilterOptions.project]: ({ onChange, ...props }) => (
          <SearchInput
            {...props}
            aria-label="Filter by project"
            placeholder="Filter by project"
            onChange={(_event, value) => onChange(value)}
          />
        ),
      }}
      filterData={filterData}
      onFilterUpdate={onFilterUpdate}
    >
      {(!hideDeployButton || toolbarActions.length > 0) && (
        <ToolbarGroup>
          {!hideDeployButton && (
            <ToolbarItem>
              <DeployButton project={currentProject ?? null} />
            </ToolbarItem>
          )}
          {toolbarActions.map(({ properties }) => (
            <LazyCodeRefComponent
              key={properties.id}
              component={properties.component}
              props={{ deployments }}
            />
          ))}
        </ToolbarGroup>
      )}
    </FilterToolbar>
  );
};

export default GlobalModelsToolbar;
