import React from 'react';
import {
  ActionGroup,
  Alert,
  Button,
  Form,
  FormGroup,
  FormSelect,
  FormSelectOption,
} from '@patternfly/react-core';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import { useDataConnectHubProjectSelection } from '~/app/hooks/useDataConnectHubProjectSelection';

const GlobalConnectionsPage: React.FC = () => {
  const { availableProjects, projectsLoaded, projectsError, projectSelector } =
    useDataConnectHubProjectSelection();
  // Keep the setting in page state until the global connections API is available.
  const [savedSource, setSavedSource] = React.useState('');
  const [selectedSource, setSelectedSource] = React.useState('');
  const sourceChanged = selectedSource !== savedSource;

  return (
    <ApplicationsPage
      title="Global connections"
      description="Set a project as the global connection source to make its connections available for use to all users in your organization."
      loaded={projectsLoaded}
      loadError={projectsError}
      errorMessage="Unable to load projects"
      empty={projectsLoaded && availableProjects.length === 0}
      emptyMessage="No projects available"
      headerContent={projectSelector}
      provideChildrenPadding
    >
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          setSavedSource(selectedSource);
        }}
      >
        <FormGroup label="Source project" fieldId="global-connections-source">
          <FormSelect
            id="global-connections-source"
            data-testid="global-connections-source"
            value={selectedSource}
            onChange={(_event, value) => setSelectedSource(value)}
          >
            <FormSelectOption value="" label="No source project" />
            {availableProjects.map(({ name, displayName }) => (
              <FormSelectOption key={name} value={name} label={displayName ?? name} />
            ))}
          </FormSelect>
        </FormGroup>
        {sourceChanged ? (
          <Alert isInline variant="warning" title="Access will be revoked">
            Removing or changing the global connection source will revoke user access to the current
            project’s resources. This might be disruptive to users who have integrated them into
            their workflow.
          </Alert>
        ) : savedSource ? (
          <Alert isInline variant="warning" title="Connections will be shared">
            This project’s connections will be accessible to everyone in your organization. Before
            saving, ensure the correct project is selected, and that the project’s owner is aware of
            the change.
          </Alert>
        ) : null}
        <ActionGroup>
          <Button type="submit" data-testid="global-connections-save" isDisabled={!sourceChanged}>
            Save
          </Button>
        </ActionGroup>
      </Form>
    </ApplicationsPage>
  );
};

export default GlobalConnectionsPage;
