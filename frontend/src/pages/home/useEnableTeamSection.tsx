import * as React from 'react';
import { Card, CardBody, PageSection, Content, ContentVariants } from '@patternfly/react-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useBrowserStorage } from '@odh-dashboard/ui-core/utilities';
import { CollapsibleSection } from '@odh-dashboard/ui-core';
import { ProjectObjectType, SectionType, sectionTypeBorderColor } from '#~/concepts/design/utils';
import DividedGallery from '#~/concepts/design/DividedGallery';
import { useUser } from '#~/redux/selectors';
import InfoGalleryItem from '#~/concepts/design/InfoGalleryItem';
import { fireLinkTrackingEvent } from '#~/concepts/analyticsTracking/segmentIOUtils';

export const useEnableTeamSection = (): React.ReactNode => {
  const [resourcesOpen, setResourcesOpen] = useBrowserStorage<boolean>(
    'odh.home.admin.open',
    true,
    true,
    false,
  );
  const { isAdmin } = useUser();
  const { status: notebooksAvailable } = useIsAreaAvailable(SupportedArea.BYON);
  const { status: servingRuntimesAvailable } = useIsAreaAvailable(SupportedArea.CUSTOM_RUNTIMES);
  const { status: clusterSettingsAvailable } = useIsAreaAvailable(SupportedArea.CLUSTER_SETTINGS);
  const { status: userManagementAvailable } = useIsAreaAvailable(SupportedArea.USER_MANAGEMENT);

  if (!isAdmin) {
    return null;
  }

  const trackLinkClick = (section: string, to: string): void => {
    fireLinkTrackingEvent('HomeCardClicked', {
      to: `${to}`,
      type: 'enableTeam',
      section: `${section}`,
    });
  };

  const infoItems = [];

  if (notebooksAvailable) {
    infoItems.push(
      <InfoGalleryItem
        key="notebook-images"
        testId="landing-page-admin--notebook-images"
        isOpen={resourcesOpen}
        title="Workbench images"
        href="/settings/environment-setup/workbench-images"
        onClick={() =>
          trackLinkClick('workbench-images', '/settings/environment-setup/workbench-images')
        }
        resourceType={ProjectObjectType.notebookImage}
        sectionType={SectionType.setup}
        description={
          <Content>
            <Content component="small">
              These are instances of your development and experimentation environment. They
              typically contain IDEs, such as JupyterLab and Visual Studio Code.
            </Content>
          </Content>
        }
      />,
    );
  }
  if (servingRuntimesAvailable) {
    infoItems.push(
      <InfoGalleryItem
        key="serving-runtimes"
        testId="landing-page-admin--serving-runtimes"
        isOpen={resourcesOpen}
        title="Serving runtimes"
        href="/settings/model-resources-operations/model-deployment-settings/serving-runtime-templates"
        onClick={() =>
          trackLinkClick(
            'serving-runtimes',
            '/settings/model-resources-operations/model-deployment-settings/serving-runtime-templates',
          )
        }
        resourceType={ProjectObjectType.servingRuntime}
        sectionType={SectionType.setup}
        description={
          <Content>
            <Content component="small">
              A model-serving runtime adds support for a specified set of model frameworks. You can
              use a default serving runtime, or add and enable a custom serving runtime.
            </Content>
          </Content>
        }
      />,
    );
  }
  if (clusterSettingsAvailable) {
    infoItems.push(
      <InfoGalleryItem
        key="cluster-settings"
        testId="landing-page-admin--cluster-settings"
        isOpen={resourcesOpen}
        title="Cluster settings"
        href="/settings/cluster/general"
        onClick={() => trackLinkClick('cluster-settings', '/settings/cluster/general')}
        resourceType={ProjectObjectType.clusterSettings}
        sectionType={SectionType.setup}
        description={
          <Content>
            <Content component="small">
              You can change the default size of the cluster’s persistent volume claim (PVC)
              ensuring that the storage requested matches your common storage workflow.
            </Content>
          </Content>
        }
      />,
    );
  }
  if (userManagementAvailable) {
    infoItems.push(
      <InfoGalleryItem
        key="user-management"
        testId="landing-page-admin--user-management"
        isOpen={resourcesOpen}
        title="User management"
        href="/settings/user-management"
        onClick={() => trackLinkClick('user-management', '/settings/user-management')}
        resourceType={ProjectObjectType.permissions}
        sectionType={SectionType.setup}
        description={
          <Content>
            <Content component="small">
              If you plan to restrict access to your instance by defining specialized user groups,
              you must grant users permission access by adding user accounts to the Red Hat
              OpenShift AI user groups, administrator groups, or both.
            </Content>
          </Content>
        }
      />,
    );
  }

  if (!infoItems.length) {
    return null;
  }

  return (
    <PageSection variant="secondary" hasBodyWrapper={false} data-testid="landing-page-admin">
      <Card className="odh-home-card" isGlass>
        <CardBody>
          <CollapsibleSection
            title="Enable your team"
            titleVariant={ContentVariants.h2}
            open={resourcesOpen}
            setOpen={setResourcesOpen}
            showChildrenWhenClosed
          >
            <DividedGallery
              minSize="225px"
              itemCount={infoItems.length}
              style={{
                borderRadius: 'var(--pf-t--global--border--radius--medium)',
                border: `1px solid ${sectionTypeBorderColor(SectionType.setup)}`,
              }}
            >
              {infoItems}
            </DividedGallery>
          </CollapsibleSection>
        </CardBody>
      </Card>
    </PageSection>
  );
};
