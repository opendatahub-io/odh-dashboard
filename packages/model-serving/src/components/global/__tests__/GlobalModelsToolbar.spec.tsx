import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { ExtensibilityContextProvider } from '@odh-dashboard/plugin-core/extensibility';
import { Toolbar, ToolbarContent } from '@patternfly/react-core';
import { MemoryRouter } from 'react-router';
import type {
  Deployment,
  ModelServingDeploymentsToolbarActionExtension,
} from '../../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../../__mocks__/mockInferenceServiceK8sResource';
import GlobalModelsToolbar from '../GlobalModelsToolbar';

const ToolbarAction: React.FC<{ deployments: readonly Deployment[] }> = ({ deployments }) => (
  <button type="button">
    Manage access for {deployments.map(({ model }) => model.metadata.name).join(', ')}
  </button>
);

const toolbarAction: ModelServingDeploymentsToolbarActionExtension = {
  type: 'model-serving.deployments/toolbar-action',
  properties: {
    id: 'manage-access',
    component: () => Promise.resolve(ToolbarAction),
  },
};

describe('GlobalModelsToolbar', () => {
  it('should show toolbar actions with all deployments when a filter is active and Deploy model is hidden', async () => {
    const deployments: Deployment[] = ['granite', 'llama'].map((name) => ({
      modelServingPlatformId: 'kserve',
      model: mockInferenceServiceK8sResource({ name }),
    }));

    render(
      <ExtensibilityContextProvider staticExtensions={{ test: [toolbarAction] }}>
        <MemoryRouter>
          <Toolbar>
            <ToolbarContent>
              <GlobalModelsToolbar
                deployments={deployments}
                filterData={{ Name: 'granite', Project: undefined }}
                onFilterUpdate={jest.fn()}
                hideDeployButton
              />
            </ToolbarContent>
          </Toolbar>
        </MemoryRouter>
      </ExtensibilityContextProvider>,
    );

    expect(
      await screen.findByRole('button', { name: 'Manage access for granite, llama' }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('deploy-button')).not.toBeInTheDocument();
  });
});
