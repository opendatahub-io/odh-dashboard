import React from 'react';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardTitle,
  PageSection,
  Stack,
  StackItem,
  Title,
} from '@patternfly/react-core';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import EmbeddableConnectionSelector from '~/app/components/EmbeddableConnectionSelector/EmbeddableConnectionSelector';
import EmbeddableConnectionWizard from '~/app/components/EmbeddableConnectionWizard/EmbeddableConnectionWizard';
import type { DchConnection } from '~/types';
import './EmbeddedTestPage.scss';

const EmbeddedExamples: React.FC<{ namespace: string }> = ({ namespace }) => {
  const [isWizardOpen, setIsWizardOpen] = React.useState(false);
  const [selectedConnection, setSelectedConnection] = React.useState<DchConnection>();
  const [selectorSession, setSelectorSession] = React.useState(0);

  const ConnectionWizard = (
    <Card>
      <CardTitle>Embedded connection wizard</CardTitle>
      <CardBody>
        <Button onClick={() => setIsWizardOpen(true)} data-testid="embedded-test-open-wizard">
          Create connection
        </Button>
        <EmbeddableConnectionWizard
          namespace={namespace}
          isOpen={isWizardOpen}
          onClose={() => setIsWizardOpen(false)}
          onCreated={(connection) => {
            setSelectedConnection(connection);
            setSelectorSession((session) => session + 1);
          }}
        />
      </CardBody>
    </Card>
  );

  const ConnectionSelectorCard = (
    <Card className="dch-embedded-test__selector-card pf-v6-u-min-height">
      <CardTitle>Embedded connection selector</CardTitle>
      <CardBody>
        <Stack hasGutter>
          <StackItem>
            <EmbeddableConnectionSelector
              key={selectorSession}
              namespace={namespace}
              selectedConnectionId={selectedConnection?.metadata.id}
              onSelect={setSelectedConnection}
            />
          </StackItem>
          <StackItem>
            <p data-testid="embedded-test-selected-connection">
              Selected connection: {selectedConnection?.resource.name ?? 'None'}
            </p>
          </StackItem>
          <StackItem>
            <Button
              variant="secondary"
              onClick={() => setSelectorSession((session) => session + 1)}
              data-testid="embedded-test-refresh-connections"
            >
              Refresh connections
            </Button>
          </StackItem>
        </Stack>
      </CardBody>
    </Card>
  );
  return (
    <Stack hasGutter>
      <StackItem>{ConnectionWizard}</StackItem>
      <StackItem>{ConnectionSelectorCard}</StackItem>
    </Stack>
  );
};

const EmbeddedTestPage: React.FC = () => {
  const { activeProject } = useWorkingProject();
  const [namespaces, namespacesLoaded, namespacesError] = useNamespaces();
  const [selectedProject, setSelectedProject] = React.useState<string>();
  const projectNamespaces = namespaces.map((project) => ({
    ...project,
    displayName: project.displayName ?? project.name,
  }));
  const namespace =
    namespaces.find((project) => project.name === selectedProject)?.name ??
    namespaces.find((project) => project.name === activeProject?.name)?.name ??
    namespaces[0]?.name ??
    '';

  return (
    <PageSection>
      <Stack hasGutter>
        <StackItem>
          <Title headingLevel="h1">Data Connect Hub embedded components</Title>
          <p>Test the embedded components against the running DCH backend.</p>
        </StackItem>
        <StackItem>
          <ProjectSelector
            namespace={namespace}
            onSelection={setSelectedProject}
            namespacesOverride={projectNamespaces}
            isLoading={!namespacesLoaded && !namespacesError}
            isDisabled={Boolean(namespacesError)}
            showTitle
          />
        </StackItem>
        {namespacesError ? (
          <StackItem>
            <Alert variant="danger" isInline title="Unable to load projects">
              {namespacesError.message}
            </Alert>
          </StackItem>
        ) : namespace ? (
          <StackItem>
            <EmbeddedExamples key={namespace} namespace={namespace} />
          </StackItem>
        ) : namespacesLoaded ? (
          <StackItem>
            <Alert
              variant="info"
              isInline
              title="No projects available to test embedded components"
            />
          </StackItem>
        ) : null}
      </Stack>
    </PageSection>
  );
};

export default EmbeddedTestPage;
