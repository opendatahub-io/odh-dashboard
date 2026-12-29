import * as React from 'react';
import { Flex, FlexItem, Label } from '@patternfly/react-core';
import { Td, Tr } from '@patternfly/react-table';
import TableRowTitleDescription from '@odh-dashboard/internal/components/table/TableRowTitleDescription';
import { getPhaseProps, PhaseStatus } from '~/app/utilities/phaseLabelUtils';
import { formatTokenLimits } from '~/app/utilities/rateLimits';
import { getServiceTemplateStatus, ServiceTemplateListItem, ServiceTemplateStatus } from './utils';

type ServiceTemplatesTableRowProps = {
  serviceTemplate: ServiceTemplateListItem;
  showInferencePriority: boolean;
};

const ServiceTemplatesTableRow: React.FC<ServiceTemplatesTableRowProps> = ({
  serviceTemplate,
  showInferencePriority,
}) => {
  const [model] = serviceTemplate.models;
  const status = getServiceTemplateStatus(serviceTemplate);

  return (
    <Tr data-testid="service-template-row">
      <Td dataLabel="Name" modifier="breakWord" data-testid="service-template-name">
        <TableRowTitleDescription
          title={<span className="pf-v6-u-font-weight-bold">{serviceTemplate.displayName}</span>}
          subtitle={serviceTemplate.id}
          description={serviceTemplate.description}
          truncateDescriptionLines={2}
        />
      </Td>
      <Td dataLabel="Model" modifier="breakWord" data-testid="service-template-model">
        <TableRowTitleDescription
          title={
            <span className="pf-v6-u-font-weight-bold">{model.displayName ?? model.name}</span>
          }
          subtitle={model.name}
        />
      </Td>
      <Td dataLabel="Status">
        <Flex>
          <FlexItem>
            <Label
              variant="outline"
              isCompact
              data-testid="service-template-status"
              {...(status === ServiceTemplateStatus.READY ? getPhaseProps(PhaseStatus.READY) : {})}
            >
              {status}
            </Label>
          </FlexItem>
        </Flex>
      </Td>
      <Td dataLabel="Token limits" data-testid="service-template-token-limits">
        {model.unlimited === true ? 'Unlimited' : formatTokenLimits(model.tokenRateLimits ?? [])}
      </Td>
      {showInferencePriority ? (
        <Td dataLabel="Inference priority" data-testid="service-template-inference-priority">
          {serviceTemplate.inferencePriority ?? '—'}
        </Td>
      ) : null}
    </Tr>
  );
};

export default ServiceTemplatesTableRow;
