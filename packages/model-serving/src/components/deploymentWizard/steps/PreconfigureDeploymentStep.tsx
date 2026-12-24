import React from 'react';
import { useLocation } from 'react-router-dom';
import { Form, HelperText, HelperTextItem, Popover } from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { ODH_PRODUCT_NAME } from '@odh-dashboard/ui-core/utilities';
import { UseModelDeploymentWizardState } from '../useDeploymentWizard';
import { ValidatedArgumentsSection } from '../fields/validatedConfigurations/ValidatedArgumentsSection';
import { hasValidatedConfigurationOptions } from '../fields/validatedConfigurations/validatedConfigurationUtils';
import { getDeployWizardNavState } from '../../../shared/tracking/deployWizardTracking';
import ProjectSection from '../fields/ProjectSection';

type PreconfigureDeploymentStepProps = {
  wizardState: UseModelDeploymentWizardState;
};

const projectHelp = `This is the ${ODH_PRODUCT_NAME} project where the model will be deployed.`;

export const PreconfigureDeploymentStepContent: React.FC<PreconfigureDeploymentStepProps> = ({
  wizardState,
}) => {
  const { initialProjectName, projectName, setProjectName } = wizardState.state.project;
  const validatedConfigurations = wizardState.initialData?.validatedConfigurations ?? [];
  const location = useLocation();
  const navState = getDeployWizardNavState(location.state);
  const showValidatedArgumentsSection = hasValidatedConfigurationOptions(validatedConfigurations);

  return (
    <Form>
      <HelperText>
        <HelperTextItem>Choose from the below options to configure your deployment.</HelperTextItem>
      </HelperText>
      <ProjectSection
        initialProjectName={initialProjectName}
        projectName={projectName}
        setProjectName={setProjectName}
        fieldId="preconfigure-project-selector"
        projectNameTestId="preconfigure-project-name"
        projectInfoTestId="preconfigure-project-info-icon"
        selectorPlaceholder="Select a project"
        isRequired
        showHelperText
        displayInitialProjectAsContent
        labelHelp={
          <Popover bodyContent={projectHelp}>
            <OutlinedQuestionCircleIcon />
          </Popover>
        }
      />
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
