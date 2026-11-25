import React from 'react';
import {
  Alert,
  Bullseye,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  DrawerActions,
  DrawerCloseButton,
  DrawerHead,
  DrawerPanelBody,
  DrawerPanelContent,
  Label,
  Spinner,
  Title,
} from '@patternfly/react-core';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useGuardrailServer } from '~/app/hooks/useGuardrails';
import { formatDate, getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import { GuardrailServerConfig } from '~/app/types';

type ServerDrawerPanelProps = {
  namespace: string;
  name: string | null;
  onClose: () => void;
  onTestConfig: (serverName: string, config: GuardrailServerConfig) => void;
  onRemoveConfig: (serverName: string, config: GuardrailServerConfig) => void;
};

const ServerDrawerPanel: React.FC<ServerDrawerPanelProps> = ({
  namespace,
  name,
  onClose,
  onTestConfig,
  onRemoveConfig,
}) => {
  const [detail, detailLoaded, detailError] = useGuardrailServer(namespace, name);

  return (
    <DrawerPanelContent
      widths={{ default: 'width_50' }}
      isResizable
      data-testid="guardrails-server-drawer"
    >
      <DrawerHead>
        <DrawerActions>
          <DrawerCloseButton onClick={onClose} data-testid="guardrails-server-drawer-close" />
        </DrawerActions>
        {name && (
          <Title headingLevel="h2" size="lg">
            {name}
          </Title>
        )}
      </DrawerHead>
      <DrawerPanelBody>
        {detailError && (
          <Alert variant="danger" title="Failed to load server details" isInline>
            {detailError.message}
          </Alert>
        )}
        {name && (!detail || !detailLoaded) && !detailError && (
          <Bullseye>
            <Spinner />
          </Bullseye>
        )}
        {name && detail && detailLoaded && (
          <>
            <DescriptionList isHorizontal columnModifier={{ default: '1Col' }}>
              <DescriptionListGroup>
                <DescriptionListTerm>Namespace</DescriptionListTerm>
                <DescriptionListDescription data-testid="guardrails-server-detail-namespace">
                  {detail.namespace}
                </DescriptionListDescription>
              </DescriptionListGroup>
              <DescriptionListGroup>
                <DescriptionListTerm>Phase</DescriptionListTerm>
                <DescriptionListDescription>{detail.phase}</DescriptionListDescription>
              </DescriptionListGroup>
              {detail.integrationMode && (
                <DescriptionListGroup>
                  <DescriptionListTerm>Integration</DescriptionListTerm>
                  <DescriptionListDescription data-testid="guardrails-server-detail-integration">
                    {detail.integrationMode === 'direct'
                      ? 'Direct — clients call this server and messages are forwarded to a model'
                      : 'AI Gateway — an AI Gateway calls this server to screen messages'}
                  </DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {detail.endpoint && (
                <DescriptionListGroup>
                  <DescriptionListTerm>Endpoint</DescriptionListTerm>
                  <DescriptionListDescription>{detail.endpoint}</DescriptionListDescription>
                </DescriptionListGroup>
              )}
              {typeof detail.replicas === 'number' && (
                <DescriptionListGroup>
                  <DescriptionListTerm>Replicas</DescriptionListTerm>
                  <DescriptionListDescription>{detail.replicas}</DescriptionListDescription>
                </DescriptionListGroup>
              )}
            </DescriptionList>

            <Title headingLevel="h3" size="md" className="pf-v6-u-mt-lg pf-v6-u-mb-sm">
              Guardrails
            </Title>
            <Table
              aria-label="Server guardrail configurations"
              variant="compact"
              data-testid="guardrails-server-configs-table"
            >
              <Thead>
                <Tr>
                  <Th>Configuration</Th>
                  <Th>Template</Th>
                  <Th>Model</Th>
                  <Th>Status</Th>
                  <Th>Actions</Th>
                </Tr>
              </Thead>
              <Tbody>
                {detail.configs.map((config) => (
                  <Tr
                    key={config.configId}
                    data-testid={`guardrails-server-config-row-${config.configId}`}
                  >
                    <Td dataLabel="Configuration">
                      {config.configId}
                      {config.default && (
                        <Label color="teal" className="pf-v6-u-ml-sm" isCompact>
                          default
                        </Label>
                      )}
                    </Td>
                    <Td dataLabel="Template">
                      {config.templateName ? getTemplateDisplayName(config.templateName) : '—'}
                    </Td>
                    <Td dataLabel="Model">
                      {config.mainModel ??
                        (config.checksOnly
                          ? 'Checks only'
                          : config.modelWired
                            ? 'Server-wide model'
                            : 'None')}
                    </Td>
                    <Td dataLabel="Status">{config.found ? 'Ready' : 'Missing configuration'}</Td>
                    <Td isActionCell>
                      {config.found && (
                        <a
                          href="#test-config"
                          onClick={(e) => {
                            e.preventDefault();
                            onTestConfig(detail.name, config);
                          }}
                          data-testid={`guardrails-config-test-${config.configId}`}
                        >
                          Test
                        </a>
                      )}
                      {detail.dashboardManaged && (
                        <>
                          {' | '}
                          <a
                            href="#remove-config"
                            onClick={(e) => {
                              e.preventDefault();
                              onRemoveConfig(detail.name, config);
                            }}
                            data-testid={`guardrails-config-remove-${config.configId}`}
                          >
                            Remove
                          </a>
                        </>
                      )}
                    </Td>
                  </Tr>
                ))}
                {detail.configs.length === 0 && (
                  <Tr>
                    <Td colSpan={5}>No configurations hosted on this server.</Td>
                  </Tr>
                )}
              </Tbody>
            </Table>

            {detail.conditions.length > 0 && (
              <>
                <Title headingLevel="h3" size="md" className="pf-v6-u-mt-lg pf-v6-u-mb-sm">
                  Conditions
                </Title>
                <Table aria-label="Server conditions" variant="compact">
                  <Thead>
                    <Tr>
                      <Th>Type</Th>
                      <Th>Status</Th>
                      <Th width={50}>Message</Th>
                      <Th>Last transition</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {detail.conditions.map((condition) => (
                      <Tr key={`${condition.type}-${condition.lastTransitionTime ?? ''}`}>
                        <Td dataLabel="Type">{condition.type}</Td>
                        <Td dataLabel="Status">{condition.status}</Td>
                        <Td dataLabel="Message">{condition.message ?? condition.reason ?? '—'}</Td>
                        <Td dataLabel="Last transition">
                          {condition.lastTransitionTime
                            ? formatDate(condition.lastTransitionTime)
                            : '—'}
                        </Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </>
            )}

            {detail.envVarNames && detail.envVarNames.length > 0 && (
              <>
                <Title headingLevel="h3" size="md" className="pf-v6-u-mt-lg pf-v6-u-mb-sm">
                  Environment variables
                </Title>
                {detail.envVarNames.map((envVarName: string) => (
                  <Label key={envVarName} className="pf-v6-u-mr-xs">
                    {envVarName}
                  </Label>
                ))}
              </>
            )}
          </>
        )}
      </DrawerPanelBody>
    </DrawerPanelContent>
  );
};

export default ServerDrawerPanel;
