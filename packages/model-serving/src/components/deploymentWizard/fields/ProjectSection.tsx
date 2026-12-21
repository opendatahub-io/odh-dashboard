import * as React from 'react';
import {
  Content,
  FormGroup,
  HelperText,
  HelperTextItem,
  Icon,
  TextInput,
} from '@patternfly/react-core';
import { InfoCircleIcon } from '@patternfly/react-icons';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ProjectsContext, ProjectSelector, useWorkingProject } from '@odh-dashboard/ui-core';
import { byName } from '@odh-dashboard/k8s-core';

export type ProjectSectionType = {
  initialProjectName?: string;
  projectName?: string;
  setProjectName: (projectName?: string) => void;
  fieldId?: string;
  projectNameTestId?: string;
  projectInfoTestId?: string;
  selectorPlaceholder?: string;
  isRequired?: boolean;
  labelHelp?: React.ReactElement;
  showHelperText?: boolean;
  displayInitialProjectAsContent?: boolean;
};

export const PROJECT_HELPER_TEXT =
  'This is the current working project where the model will be deployed.';
export const EXPLICIT_PROJECT_HELPER_TEXT = 'This is the project where the model will be deployed.';

export const getProjectHelperText = (projectName?: string, activeProjectName?: string): string =>
  projectName && projectName === activeProjectName
    ? PROJECT_HELPER_TEXT
    : EXPLICIT_PROJECT_HELPER_TEXT;

export const isValidProjectName = (projectName?: string): boolean => {
  return !!projectName;
};

export const useProjectSection = (initialProjectName?: string): ProjectSectionType => {
  const [projectName, setProjectNameState] = React.useState<string | undefined>(initialProjectName);
  const { projects, updatePreferredProject } = React.useContext(ProjectsContext);
  const previousInitialProjectName = React.useRef(initialProjectName);

  React.useEffect(() => {
    if (!previousInitialProjectName.current && initialProjectName && !projectName) {
      setProjectNameState(initialProjectName);
    }
    previousInitialProjectName.current = initialProjectName;
  }, [initialProjectName, projectName]);

  const setProjectName = React.useCallback(
    (newProjectName?: string) => {
      setProjectNameState(newProjectName);

      const project = projects.find(byName(newProjectName));
      if (project) {
        updatePreferredProject(project);
      }
    },
    [projects, updatePreferredProject],
  );
  return { initialProjectName, projectName, setProjectName };
};

const ProjectSection: React.FC<ProjectSectionType> = ({
  initialProjectName,
  projectName,
  setProjectName,
  fieldId = 'project-selector',
  projectNameTestId = 'project-name',
  projectInfoTestId = 'project-info-icon',
  selectorPlaceholder = 'Select target project',
  isRequired = false,
  labelHelp,
  showHelperText = false,
  displayInitialProjectAsContent = false,
}) => {
  const { activeProject } = useWorkingProject();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;

  if (!initialProjectName && !isUnifiedProjectSelectorEnabled) {
    return (
      <FormGroup label="Project" fieldId={fieldId} isRequired={isRequired} labelHelp={labelHelp}>
        <ProjectSelector
          namespace={projectName ?? ''}
          onSelection={(newProjectName: string) => setProjectName(newProjectName)}
          placeholder={selectorPlaceholder}
          isFullWidth
        />
      </FormGroup>
    );
  }

  return (
    <FormGroup label={<>Project</>} fieldId={fieldId} isRequired={isRequired} labelHelp={labelHelp}>
      {isUnifiedProjectSelectorEnabled || displayInitialProjectAsContent ? (
        <Content component="p" data-testid={projectNameTestId}>
          {projectName}
        </Content>
      ) : (
        <TextInput
          id={projectNameTestId}
          value={projectName ?? ''}
          isDisabled
          data-testid={projectNameTestId}
        />
      )}
      {(isUnifiedProjectSelectorEnabled || showHelperText) && (
        <HelperText>
          <HelperTextItem>
            <Icon status="info" data-testid={projectInfoTestId}>
              <InfoCircleIcon />
            </Icon>{' '}
            {getProjectHelperText(projectName, activeProject?.name)}
          </HelperTextItem>
        </HelperText>
      )}
    </FormGroup>
  );
};

export default ProjectSection;
