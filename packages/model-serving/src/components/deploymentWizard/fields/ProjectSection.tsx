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
import { ProjectsContext, ProjectSelector } from '@odh-dashboard/ui-core';
import { byName } from '@odh-dashboard/k8s-core';

export type ProjectSectionType = {
  initialProjectName?: string;
  projectName?: string;
  setProjectName: (projectName?: string) => void;
};

export const PROJECT_HELPER_TEXT =
  'This is the current working project where the model will be deployed.';

export const isValidProjectName = (projectName?: string): boolean => {
  return !!projectName;
};

export const useProjectSection = (initialProjectName?: string): ProjectSectionType => {
  const [projectName, setProjectNameState] = React.useState<string | undefined>(initialProjectName);
  const { projects, updatePreferredProject } = React.useContext(ProjectsContext);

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
}) => {
  const projectLabel = `This is the project where the model will be deployed.`;
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;

  if (!initialProjectName && !isUnifiedProjectSelectorEnabled) {
    return (
      <FormGroup label="Project" isRequired>
        <HelperText>
          <HelperTextItem>{projectLabel}</HelperTextItem>
        </HelperText>
        <ProjectSelector
          namespace={projectName ?? ''}
          onSelection={(newProjectName: string) => setProjectName(newProjectName)}
          placeholder="Select target project"
          isFullWidth
        />
      </FormGroup>
    );
  }

  return (
    <FormGroup label={<>Project</>}>
      {isUnifiedProjectSelectorEnabled ? (
        <Content component="p" data-testid="project-name">
          {projectName}
        </Content>
      ) : (
        <TextInput
          id="project-name"
          value={projectName ?? ''}
          isDisabled
          data-testid="project-name"
        />
      )}
      {isUnifiedProjectSelectorEnabled && (
        <HelperText>
          <HelperTextItem>
            <Icon status="info" data-testid="project-info-icon">
              <InfoCircleIcon />
            </Icon>{' '}
            {PROJECT_HELPER_TEXT}
          </HelperTextItem>
        </HelperText>
      )}
    </FormGroup>
  );
};

export default ProjectSection;
