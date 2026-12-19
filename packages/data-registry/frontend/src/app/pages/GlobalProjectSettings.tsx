import * as React from 'react';
import {
  Alert,
  Button,
  Content,
  Form,
  FormGroup,
  Label,
  PageSection,
  Spinner,
} from '@patternfly/react-core';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import {
  DataRegistryApiError,
  fetchGlobalProjectSetting,
  updateGlobalProjectSetting,
} from '~/app/api/dataRegistry';
import type { GlobalProjectSetting } from '~/app/api/dataRegistry';
import useIsDataRegistryAdmin from '~/app/hooks/useIsDataRegistryAdmin';
import ProjectsBridgeProviderWrapper from '~/odh/components/ProjectsBridgeProviderWrapper';
import type { DataRegistryProjectsBridgeData } from '~/odh/extension-points';

const selectionName = (setting: GlobalProjectSetting | undefined): string =>
  setting?.state === 'selected' ? (setting.projects[0]?.namespace ?? '') : '';

const invalidSettingMessage = (setting: GlobalProjectSetting): string =>
  setting.invalidReason
    ? `The stored source selection is invalid (${setting.invalidReason}). Choose an eligible project or remove the global source.`
    : 'The stored source selection is invalid. Choose an eligible project or remove the global source.';

const GlobalProjectSettingsContent: React.FC<DataRegistryProjectsBridgeData> = ({
  projects,
  loaded: projectsLoaded,
  loadError: projectsLoadError,
}) => {
  const isAdmin = useIsDataRegistryAdmin();
  const [setting, setSetting] = React.useState<GlobalProjectSetting>();
  const [selectedProject, setSelectedProject] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string>();
  const [saveError, setSaveError] = React.useState<string>();
  const [saved, setSaved] = React.useState(false);
  const [conflict, setConflict] = React.useState(false);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    setLoadError(undefined);
    try {
      const nextSetting = await fetchGlobalProjectSetting();
      setSetting(nextSetting);
      setSelectedProject(selectionName(nextSetting));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load global data settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (isAdmin) {
      void loadData();
    } else {
      setLoading(false);
    }
  }, [isAdmin, loadData]);

  const unavailableSavedSelection =
    setting?.state === 'selected' &&
    !projects.some((project) => project.name === setting.projects[0]?.namespace);
  const selectedProjectIsAvailable =
    !selectedProject || projects.some((project) => project.name === selectedProject);
  const isLoading = loading || (!projectsLoaded && !projectsLoadError);
  const pageLoadError =
    loadError ??
    (projectsLoadError
      ? `Unable to load available projects: ${projectsLoadError.message}`
      : undefined);

  const requestProjects = React.useMemo(
    () => (selectedProject ? [{ namespace: selectedProject }] : []),
    [selectedProject],
  );
  const hasChanges =
    !!setting &&
    (setting.state === 'invalid' ||
      JSON.stringify(requestProjects) !== JSON.stringify(setting.projects));

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!setting || !hasChanges || saving) {
      return;
    }
    if (!selectedProjectIsAvailable) {
      setSaveError(
        'The selected project is no longer available. Choose an active project and try again.',
      );
      return;
    }
    setSaving(true);
    setSaved(false);
    setSaveError(undefined);
    setConflict(false);
    try {
      const next = await updateGlobalProjectSetting({
        projects: requestProjects,
        expectedUID: setting.uid,
        expectedResourceVersion: setting.resourceVersion,
      });
      setSetting(next);
      setSelectedProject(selectionName(next));
      setSaved(true);
    } catch (error) {
      if (error instanceof DataRegistryApiError && error.status === 409) {
        try {
          const current = await fetchGlobalProjectSetting();
          setSetting(current);
          setSelectedProject(selectionName(current));
          setConflict(true);
          setSaveError('The setting changed. Review the current selection before saving again.');
        } catch (refreshError) {
          setConflict(false);
          setSaveError(
            refreshError instanceof Error
              ? `The setting changed, but its latest value could not be loaded: ${refreshError.message}`
              : 'The setting changed, but its latest value could not be loaded. Reload before saving.',
          );
        }
      } else {
        setSaveError(error instanceof Error ? error.message : 'Unable to save the setting.');
      }
    } finally {
      setSaving(false);
    }
  };

  if (!isAdmin) {
    return (
      <PageSection>
        <Content component="h1">Settings access restricted</Content>
        <Content component="p">
          You do not have permission to change the global data source.
        </Content>
      </PageSection>
    );
  }

  return (
    <PageSection>
      <Content component="h1">Data settings</Content>
      <Label color="orange">Tech preview</Label>
      <Content component="p">
        Choose the existing project that supplies assets in the Global data assets view. This does
        not create a project or register assets. Register assets from AI Hub → Data.
      </Content>

      {isLoading ? (
        <Spinner aria-label="Loading global data settings" />
      ) : pageLoadError ? (
        <Alert variant="danger" isInline title="Unable to load global data settings">
          {pageLoadError}
        </Alert>
      ) : (
        <Form onSubmit={handleSave}>
          {setting?.state === 'invalid' ? (
            <Alert variant="warning" isInline title="Stored source selection needs attention">
              {invalidSettingMessage(setting)}
            </Alert>
          ) : null}
          {unavailableSavedSelection ? (
            <Alert variant="warning" isInline title="Saved source is not currently selectable">
              The saved project “{setting.projects[0].namespace}” is not in your caller-visible
              Active Projects. You can remove it or select a project you can currently access.
            </Alert>
          ) : null}
          {conflict ? (
            <Alert variant="warning" isInline title="Selection changed">
              The latest stored selection has been loaded. Review it before saving.
            </Alert>
          ) : null}
          {saveError ? (
            <Alert variant="danger" isInline title="Unable to save global data settings">
              {saveError}
            </Alert>
          ) : null}
          {saved ? <Alert variant="success" isInline title="Global data settings saved" /> : null}
          {!selectedProject && (setting?.state === 'selected' || setting?.projects.length) ? (
            <Alert variant="warning" isInline title="Remove the global source">
              Saving this change removes shared assets from users’ Global data assets views.
            </Alert>
          ) : null}
          <FormGroup label="Source project" isRequired fieldId="global-project-source">
            <ProjectSelector
              namespace={selectedProject}
              onSelection={(name) => {
                setSelectedProject(name);
                setSaved(false);
                setConflict(false);
              }}
              isLoading={saving}
              isDisabled={projects.length === 0}
              namespacesOverride={projects}
              showDescription
              placeholder="No project selected"
              selectorLabel="Source project"
            />
            {projects.length === 0 ? (
              <Content component="small">No eligible projects are available.</Content>
            ) : null}
          </FormGroup>
          {selectedProject || (setting?.state === 'invalid' && setting.projects.length > 0) ? (
            <Button
              variant="link"
              isInline
              isDisabled={saving}
              onClick={() => {
                setSelectedProject('');
                setSaved(false);
                setConflict(false);
              }}
            >
              Remove as global project
            </Button>
          ) : null}
          <Button type="submit" variant="primary" isDisabled={!hasChanges || saving}>
            {saving ? 'Saving' : 'Save changes'}
          </Button>
        </Form>
      )}
    </PageSection>
  );
};

const GlobalProjectSettings: React.FC = () => (
  <ProjectsBridgeProviderWrapper>
    {(projectData) => <GlobalProjectSettingsContent {...projectData} />}
  </ProjectsBridgeProviderWrapper>
);

export default GlobalProjectSettings;
