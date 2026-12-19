import React from 'react';
import { useLocation } from 'react-router-dom';
import {
  Form,
  FormGroup,
  Flex,
  FlexItem,
  HelperText,
  HelperTextItem,
  Icon,
  Content,
  Popover,
} from '@patternfly/react-core';
import { InfoCircleIcon, OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { ProjectSelector, useWorkingProject } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ODH_PRODUCT_NAME } from '@odh-dashboard/ui-core/utilities';
import { UseModelDeploymentWizardState } from '../useDeploymentWizard';
import { ValidatedArgumentsSection } from '../fields/validatedConfigurations/ValidatedArgumentsSection';
import { hasValidatedConfigurationOptions } from '../fields/validatedConfigurations/validatedConfigurationUtils';
import { getDeployWizardNavState } from '../../../shared/tracking/deployWizardTracking';
import { getProjectHelperText } from '../fields/ProjectSection';

type PreconfigureDeploymentStepProps = {
  wizardState: UseModelDeploymentWizardState;
};

const projectHelp = `This is the ${ODH_PRODUCT_NAME} project where the model will be deployed.`;

export const PreconfigureDeploymentStepContent: React.FC<PreconfigureDeploymentStepProps> = ({
  wizardState,
}) => {
  const { initialProjectName, projectName, setProjectName } = wizardState.state.project;
  const { activeProject } = useWorkingProject();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const effectiveProjectName = projectName;
  const validatedConfigurations = wizardState.initialData?.validatedConfigurations ?? [];
  const location = useLocation();
  const navState = getDeployWizardNavState(location.state);
  const showValidatedArgumentsSection = hasValidatedConfigurationOptions(validatedConfigurations);

  return (
    <Form>
      <HelperText>
        <HelperTextItem>Choose from the below options to configure your deployment.</HelperTextItem>
      </HelperText>
      <FormGroup
        label="Project"
        fieldId="preconfigure-project-selector"
        isRequired
        labelHelp={
          <Popover bodyContent={projectHelp}>
            <OutlinedQuestionCircleIcon />
          </Popover>
        }
      >
        {initialProjectName || isUnifiedProjectSelectorEnabled ? (
          <>
            <Content component="p" data-testid="preconfigure-project-name">
              {effectiveProjectName}
            </Content>
            <HelperText>
              <HelperTextItem>
                <Flex
                  alignItems={{ default: 'alignItemsCenter' }}
                  justifyContent={{ default: 'justifyContentSpaceBetween' }}
                >
                  <FlexItem>
                    <Icon status="info" data-testid="preconfigure-project-info-icon">
                      <InfoCircleIcon />
                    </Icon>
                  </FlexItem>
                  <FlexItem>
                    <Content>{getProjectHelperText(projectName, activeProject?.name)}</Content>
                  </FlexItem>
                </Flex>
              </HelperTextItem>
            </HelperText>
          </>
        ) : (
          <ProjectSelector
            onSelection={(name: string) => setProjectName(name)}
            namespace={projectName ?? ''}
            isFullWidth
            placeholder="Select a project"
          />
        )}
      </FormGroup>
      {showValidatedArgumentsSection && (
        <ValidatedArgumentsSection
          configurations={validatedConfigurations}
          selection={wizardState.state.validatedConfigurationSelection}
          runtimeArgs={wizardState.state.runtimeArgs}
          catalogModelId={navState.catalogModelId}
        />
      )}
    </Form>
  );
};
