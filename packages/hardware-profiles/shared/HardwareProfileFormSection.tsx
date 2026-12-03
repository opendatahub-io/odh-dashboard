import * as React from 'react';
import {
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Stack,
  StackItem,
  ExpandableSection,
  Popover,
  Button,
} from '@patternfly/react-core';
import { ExclamationTriangleIcon } from '@patternfly/react-icons';
import { t_global_icon_color_status_warning_default as WarningIconColor } from '@patternfly/react-tokens';
import {
  type HardwareProfileKind,
  HardwareProfileFeatureVisibility,
  ContainerResources,
} from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useValidation, ValidationContext } from '@odh-dashboard/ui-core/utilities/useValidation';
import { ZodErrorHelperText } from '@odh-dashboard/ui-core/components/ZodErrorFormHelperText';
import { ProjectScopedPopover } from '@odh-dashboard/ui-core';
import DashboardHelpTooltip from '@odh-dashboard/ui-core/components/DashboardHelpTooltip';
import {
  DRA_HARDWARE_PROFILE_WORKLOAD_LOCKED_MESSAGE,
  HARDWARE_PROFILE_SELECTION_HELP,
  LOCAL_QUEUE_MISSING_BODY,
} from './const';
import { hardwareProfileValidationSchema } from './validationUtils';
import HardwareProfileSelect from './HardwareProfileSelect';
import HardwareProfileCustomize from './HardwareProfileCustomize';
import { PodSpecOptions, HardwarePodSpecOptionsState, HardwarePodSpecOptions } from './types';
import {
  getContainerResourcesFromHardwareProfile,
  isDRAHardwareProfile,
  isSameHardwareProfileBinding,
} from './utils';
import { useHardwareProfilesByFeatureVisibility } from '../src/pages/useHardwareProfilesByFeatureVisibility';

type HardwareProfileFormSectionProps<T extends HardwarePodSpecOptions> = {
  isEditing: boolean;
  project?: string;
  visibleIn?: HardwareProfileFeatureVisibility[];
  podSpecOptionsState: HardwarePodSpecOptionsState<T>;
  isHardwareProfileSupported?: (profile: HardwareProfileKind) => boolean;
  isHardwareProfilePreferred?: (profile: HardwareProfileKind) => boolean;
  isLocalQueueMissing?: boolean;
  menuAppendTo?: 'inline' | HTMLElement | (() => HTMLElement);
};

const HardwareProfileFormSection: React.FC<HardwareProfileFormSectionProps<PodSpecOptions>> = ({
  podSpecOptionsState,
  project,
  isEditing,
  visibleIn = [],
  isHardwareProfileSupported = () => false,
  isHardwareProfilePreferred,
  isLocalQueueMissing = false,
  menuAppendTo,
}) => {
  const {
    hardwareProfile: {
      formData,
      initialHardwareProfile,
      initialResources,
      excludeDRAProfiles,
      claimTemplateNames,
      claimTemplateMissingText,
      setFormData,
    },
  } = podSpecOptionsState;
  const isProjectScoped = useIsAreaAvailable(SupportedArea.DS_PROJECT_SCOPED).status;
  const isLockedDRAProfile =
    excludeDRAProfiles &&
    !!formData.selectedProfile &&
    isDRAHardwareProfile(formData.selectedProfile);
  const isProfileChosen = !!formData.selectedProfile || formData.useExistingSettings;

  const validation = useValidation(formData, hardwareProfileValidationSchema);
  const hasValidationErrors = Object.keys(validation.getAllValidationIssues()).length > 0;
  const {
    globalProfiles: [hardwareProfiles, loaded, error],
    projectProfiles: projectScopedHardwareProfiles,
  } = useHardwareProfilesByFeatureVisibility(visibleIn, project, {
    dra: excludeDRAProfiles ? 'none' : 'valid',
  });

  const [isExpanded, setIsExpanded] = React.useState(false);

  React.useEffect(() => {
    if (initialHardwareProfile && hasValidationErrors) {
      setIsExpanded(true);
    }
  }, [initialHardwareProfile, hasValidationErrors]);

  const onProfileSelect = (profile?: HardwareProfileKind) => {
    // if no profile provided, use existing settings
    if (!profile) {
      setFormData('selectedProfile', undefined);
      setFormData('useExistingSettings', true);
      return;
    }

    if (excludeDRAProfiles && isDRAHardwareProfile(profile)) {
      return;
    }

    if (
      isDRAHardwareProfile(profile) &&
      formData.selectedProfile &&
      isSameHardwareProfileBinding(profile.metadata, formData.selectedProfile.metadata)
    ) {
      return;
    }

    setFormData('selectedProfile', profile);
    setFormData('useExistingSettings', false);

    if (
      initialHardwareProfile &&
      isDRAHardwareProfile(initialHardwareProfile) &&
      isSameHardwareProfileBinding(profile.metadata, initialHardwareProfile.metadata)
    ) {
      setFormData('resources', initialResources);
      return;
    }

    // Reset customization when changing profiles
    const claims = formData.resources?.claims;
    setFormData('resources', {
      ...getContainerResourcesFromHardwareProfile(profile),
      ...(claims?.length ? { claims } : {}),
    });
  };

  return (
    <ValidationContext.Provider value={validation}>
      <Stack hasGutter data-testid="hardware-profile-section">
        <StackItem>
          <FormGroup
            label="Hardware profile"
            isRequired
            labelHelp={
              isProjectScoped &&
              project &&
              (projectScopedHardwareProfiles[0].length > 0 ||
                formData.selectedProfile?.metadata.namespace === project) ? (
                <ProjectScopedPopover
                  title="Hardware profile"
                  item="hardware profiles"
                  description={HARDWARE_PROFILE_SELECTION_HELP}
                />
              ) : (
                <DashboardHelpTooltip content={HARDWARE_PROFILE_SELECTION_HELP} />
              )
            }
          >
            <HardwareProfileSelect
              isProjectScoped={isProjectScoped}
              hardwareProfileConfig={formData}
              previewDescription
              hardwareProfiles={hardwareProfiles}
              hardwareProfilesLoaded={loaded}
              hardwareProfilesError={error}
              projectScopedHardwareProfiles={
                !project ? [[], true, undefined] : projectScopedHardwareProfiles
              }
              isHardwareProfileSupported={isHardwareProfileSupported}
              isHardwareProfilePreferred={isHardwareProfilePreferred}
              initialHardwareProfile={initialHardwareProfile}
              onChange={onProfileSelect}
              allowExistingSettings={isEditing && !initialHardwareProfile}
              project={project}
              excludeDRAProfiles={excludeDRAProfiles}
              claimTemplateNames={claimTemplateNames}
              menuAppendTo={menuAppendTo}
              selectionIndicator={
                isLocalQueueMissing ? (
                  <Popover
                    appendTo={menuAppendTo === 'inline' ? 'inline' : menuAppendTo}
                    alertSeverityVariant="warning"
                    headerContent="Invalid hardware profile"
                    bodyContent={LOCAL_QUEUE_MISSING_BODY}
                  >
                    <Button
                      variant="plain"
                      aria-label="Invalid hardware profile"
                      data-testid="local-queue-missing-icon"
                    >
                      <ExclamationTriangleIcon color={WarningIconColor.var} />
                    </Button>
                  </Popover>
                ) : undefined
              }
            />
            {isProfileChosen && (
              <ZodErrorHelperText zodIssue={validation.getAllValidationIssues()} showAllErrors />
            )}
            {claimTemplateMissingText && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem
                    variant="error"
                    data-testid="hardware-profile-claim-template-missing"
                  >
                    {claimTemplateMissingText}
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
            {isLockedDRAProfile && (
              <FormHelperText>
                <HelperText>
                  <HelperTextItem data-testid="dra-hardware-profile-locked">
                    {DRA_HARDWARE_PROFILE_WORKLOAD_LOCKED_MESSAGE}
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </FormGroup>
        </StackItem>
        {!isLockedDRAProfile &&
          formData.selectedProfile?.spec.identifiers &&
          formData.selectedProfile.spec.identifiers.length > 0 &&
          formData.resources && (
            <StackItem>
              <ExpandableSection
                isIndented
                toggleText="Customize resource requests and limits"
                isExpanded={isExpanded}
                onToggle={() => setIsExpanded(!isExpanded)}
                data-testid="hardware-profile-customize"
              >
                <HardwareProfileCustomize
                  identifiers={formData.selectedProfile.spec.identifiers}
                  data={formData.resources}
                  setData={(newData: ContainerResources) => setFormData('resources', newData)}
                />
              </ExpandableSection>
            </StackItem>
          )}
      </Stack>
    </ValidationContext.Provider>
  );
};

export default HardwareProfileFormSection;
