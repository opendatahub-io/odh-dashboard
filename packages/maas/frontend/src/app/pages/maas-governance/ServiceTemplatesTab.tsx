import * as React from 'react';
import {
  Bullseye,
  EmptyState,
  EmptyStateBody,
  EmptyStateVariant,
  PageSection,
  Spinner,
} from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';
import { useListServiceTemplates } from '~/app/hooks/useListServiceTemplates';
import {
  initialServiceTemplatesFilterData,
  ServiceTemplatesFilterDataType,
} from '~/app/pages/service-templates/allServiceTemplates/const';
import ServiceTemplatesTable from '~/app/pages/service-templates/allServiceTemplates/ServiceTemplatesTable';
import ServiceTemplatesToolbar from '~/app/pages/service-templates/allServiceTemplates/ServiceTemplatesToolbar';
import {
  filterServiceTemplates,
  toServiceTemplateListItems,
} from '~/app/pages/service-templates/allServiceTemplates/utils';
import EmptyStatePage from './EmptyStatePage';

const ServiceTemplatesTab: React.FC = () => {
  const { modelRefs } = useMaaSGovernanceContext();
  const [serviceTemplates, loaded, error] = useListServiceTemplates();
  const [filterData, setFilterData] = React.useState<ServiceTemplatesFilterDataType>(
    initialServiceTemplatesFilterData,
  );

  const listItems = React.useMemo(
    () => toServiceTemplateListItems(serviceTemplates, modelRefs),
    [serviceTemplates, modelRefs],
  );

  if (error) {
    return (
      <PageSection isFilled>
        <EmptyState
          headingLevel="h2"
          icon={ExclamationCircleIcon}
          titleText="Error loading service templates"
          variant={EmptyStateVariant.lg}
          data-testid="error-empty-state"
        >
          <EmptyStateBody data-testid="error-empty-state-body">{error.message}</EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }

  if (!loaded) {
    return (
      <PageSection isFilled>
        <Bullseye>
          <Spinner aria-label="Loading service templates" />
        </Bullseye>
      </PageSection>
    );
  }

  if (listItems.length === 0) {
    return (
      <EmptyStatePage
        testId="empty-service-templates-page"
        title="No service templates"
        bodyText="Service templates offer a model with set token limits. Organizations enable a service template to use its model."
        cubeIcon
      />
    );
  }

  return (
    <PageSection isFilled>
      <ServiceTemplatesTable
        serviceTemplates={filterServiceTemplates(listItems, filterData)}
        onClearFilters={() => setFilterData(initialServiceTemplatesFilterData)}
        toolbarContent={
          <ServiceTemplatesToolbar
            serviceTemplates={listItems}
            filterData={filterData}
            onFilterUpdate={(key, value) => setFilterData((prev) => ({ ...prev, [key]: value }))}
          />
        }
      />
    </PageSection>
  );
};

export default ServiceTemplatesTab;
