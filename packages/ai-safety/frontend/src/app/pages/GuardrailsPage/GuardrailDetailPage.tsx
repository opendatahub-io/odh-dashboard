import React from 'react';
import {
  Alert,
  Breadcrumb,
  BreadcrumbItem,
  Bullseye,
  Button,
  Card,
  CardBody,
  CardTitle,
  CodeBlock,
  CodeBlockCode,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Dropdown,
  DropdownItem,
  DropdownList,
  Grid,
  GridItem,
  Label,
  LabelGroup,
  MenuToggle,
  Spinner,
} from '@patternfly/react-core';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { MenuToggleElement } from '@patternfly/react-core';
import { useNamespaceSelector } from 'mod-arch-core';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import {
  useGuardrailConfiguration,
  useGuardrailConfigurations,
  useGuardrailServers,
  useGuardrailTemplate,
} from '~/app/hooks/useGuardrails';
import { getTemplateDisplayName } from '~/app/utilities/guardrailsUtils';
import {
  useCanCreateGuardrailConfigurations,
  useCanGetGuardrailConfiguration,
} from '~/app/hooks/useGuardrailsAccess';
import { guardrailsTabRoute } from '~/app/utilities/routes';
import { GuardrailConfiguration } from '~/app/types';
import AttachConfigurationModal, { AttachConfigurationTarget } from './AttachConfigurationModal';
import DeleteConfigurationModal from './DeleteConfigurationModal';
import ManageTemplateModal, { ManageTemplateTarget } from './ManageTemplateModal';

// Where the detail page was reached from: the catalog (a template) or the
// configurations tab (a user configuration). Drives the breadcrumb parent
// and which detail endpoint is read.
export type GuardrailDetailSource = 'catalog' | 'configurations';

type GuardrailDetailPageProps = {
  source: GuardrailDetailSource;
};

// Standard copy explaining how a guardrail configuration is used.
const USING_THIS_CONFIGURATION = `Guardrail configurations run on NeMo Guardrails servers. A server hosts one or more configurations and applies their rails to model traffic: prompts and responses are screened as they pass through. Requests select a configuration by passing its id (guardrails.config_id); when a request does not name one, the server's default configuration is applied. Checks run on the server itself, so traffic is screened before it reaches the model — checks-only guardrails need no model.`;

const GuardrailDetailPage: React.FC<GuardrailDetailPageProps> = ({ source }) => {
  const { name } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const isCatalog = source === 'catalog';
  const urlNamespace = searchParams.get('namespace') ?? '';
  const { preferredNamespace } = useNamespaceSelector({
    storeLastNamespace: true,
  });
  const namespace = urlNamespace || preferredNamespace?.name || '';

  const [templateDetail, templateLoaded, templateError] = useGuardrailTemplate(
    isCatalog ? (name ?? null) : null,
    namespace,
  );
  // A named-get access review gates the configuration detail page before
  // the resource request: a user who cannot get the ConfigMap sees a
  // clear denial instead of a request that fails after loading. The
  // catalog is intentionally not gated — browsing platform templates
  // must not require project-resource permissions. The fetch is held
  // until the review allows it, so a denied user never triggers the
  // backend read.
  const { isAllowed: canViewConfiguration, loaded: configurationAccessLoaded } =
    useCanGetGuardrailConfiguration(isCatalog ? '' : namespace, isCatalog ? null : (name ?? null));
  // The configuration detail actions are deliberately not
  // permission-gated: the modals they open run the name-aware review for
  // this configuration and tell the user there when the action is not
  // permitted. Catalog pages run no mutation reviews at all.
  const [isActionsOpen, setIsActionsOpen] = React.useState(false);
  // Deriving a configuration from a template creates a ConfigMap in the
  // selected project — the create review checks that destination project,
  // not the template's namespace the catalog route carries (the modal
  // creates in the same destination).
  const createDestinationNamespace = isCatalog ? (preferredNamespace?.name ?? '') : namespace;
  const { isAllowed: canCreateConfiguration, loaded: createAccessLoaded } =
    useCanCreateGuardrailConfigurations(createDestinationNamespace);
  const [configurationDetail, configurationLoaded, configurationError] = useGuardrailConfiguration(
    isCatalog ? '' : namespace,
    !isCatalog && configurationAccessLoaded && canViewConfiguration ? (name ?? null) : null,
  );

  // Only the configuration detail page uses these (attach modal); on
  // catalog pages the namespace is the template's, so skip the fetches.
  const [servers, serversLoaded, serversError, refreshServers] = useGuardrailServers(
    isCatalog ? '' : namespace,
  );
  const [configurations, , , refreshConfigurations] = useGuardrailConfigurations(
    isCatalog ? '' : namespace,
  );

  const [manageTarget, setManageTarget] = React.useState<ManageTemplateTarget | null>(null);
  const [attachTarget, setAttachTarget] = React.useState<AttachConfigurationTarget | null>(null);
  const [deleteConfiguration, setDeleteConfiguration] =
    React.useState<GuardrailConfiguration | null>(null);

  const detail = isCatalog ? templateDetail : configurationDetail;
  const loaded = isCatalog ? templateLoaded : configurationLoaded;
  const error = isCatalog ? templateError : configurationError;

  const displayName = detail ? getTemplateDisplayName(detail.name) : (name ?? '');
  const description = detail?.description ?? '';
  const summary = detail?.summary;
  const configYAML = (detail?.files ?? []).find((file) => file.key === 'config.yaml')?.content;
  const fileKeys = (detail?.files ?? []).map((file) => file.key);

  const configureTarget: ManageTemplateTarget | null = isCatalog
    ? templateDetail && templateLoaded
      ? { mode: 'create-from-template', template: templateDetail }
      : null
    : configurationDetail && configurationLoaded
      ? { mode: 'edit', template: configurationDetail }
      : null;

  const sourceLabel = isCatalog
    ? templateDetail?.source === 'platform'
      ? 'Red Hat'
      : 'Custom'
    : configurationDetail?.templateName
      ? `Template: ${getTemplateDisplayName(configurationDetail.templateName)}`
      : 'Custom';

  // The return flow (breadcrumb, delete-success navigation) carries the
  // detail page's namespace, so the configurations list it lands on shows
  // the same project the user was reading — not whatever the preferred
  // namespace has drifted to.
  const configurationsTabRoute = namespace
    ? `${guardrailsTabRoute('configurations')}&namespace=${encodeURIComponent(namespace)}`
    : guardrailsTabRoute('configurations');
  const breadcrumb = (
    <Breadcrumb data-testid="guardrail-detail-breadcrumb">
      <BreadcrumbItem>
        <Link to={isCatalog ? guardrailsTabRoute('catalog') : configurationsTabRoute}>
          {isCatalog ? 'Guardrail catalog' : 'Configurations'}
        </Link>
      </BreadcrumbItem>
      <BreadcrumbItem isActive>{displayName}</BreadcrumbItem>
    </Breadcrumb>
  );

  if (!isCatalog && configurationAccessLoaded && !canViewConfiguration) {
    return (
      <ApplicationsPage
        title={displayName}
        breadcrumb={breadcrumb}
        loaded={false}
        empty={false}
        loadError={
          new Error(
            `You do not have permission to view guardrail configurations in namespace ${namespace}.`,
          )
        }
        errorMessage="Access denied"
      />
    );
  }

  if (error) {
    // ApplicationsPage renders its own error state from loadError; with
    // loaded={false} the children (and this alert) never render.
    return (
      <ApplicationsPage
        title={displayName}
        breadcrumb={breadcrumb}
        loaded={false}
        empty={false}
        loadError={error}
        errorMessage="Failed to load guardrail"
      />
    );
  }

  if (!loaded || !detail) {
    return (
      <ApplicationsPage title={displayName} breadcrumb={breadcrumb} loaded={false} empty={false}>
        <Bullseye data-testid="guardrail-detail-loading">
          <Spinner />
        </Bullseye>
      </ApplicationsPage>
    );
  }

  const headerAction = isCatalog ? (
    // Templates are read-only: the primary action derives a new
    // configuration from one, prefilled in the save modal.
    <Button
      variant="primary"
      onClick={() => configureTarget && setManageTarget(configureTarget)}
      isDisabled={!configureTarget || (createAccessLoaded && !canCreateConfiguration)}
      data-testid="guardrail-detail-configure-button"
    >
      Create configuration
    </Button>
  ) : (
    // Configurations are the user's own object: all management actions
    // (edit, attach, delete) live in the kebab.
    <Dropdown
      isOpen={isActionsOpen}
      onOpenChange={setIsActionsOpen}
      popperProps={{ placement: 'bottom-end' }}
      toggle={(toggleRef: React.Ref<MenuToggleElement>) => (
        <MenuToggle
          ref={toggleRef}
          variant="primary"
          aria-label="Actions"
          className="pf-v6-u-flex-shrink-0"
          onClick={() => setIsActionsOpen(!isActionsOpen)}
          isExpanded={isActionsOpen}
          data-testid="guardrail-detail-actions-toggle"
        >
          Actions
        </MenuToggle>
      )}
    >
      <DropdownList>
        <DropdownItem
          key="edit"
          onClick={() => {
            setIsActionsOpen(false);
            if (configureTarget) {
              setManageTarget(configureTarget);
            }
          }}
        >
          <span data-testid="guardrail-detail-configure-button">Edit</span>
        </DropdownItem>
        <DropdownItem
          key="attach"
          onClick={() => {
            setIsActionsOpen(false);
            if (configurationDetail) {
              setAttachTarget({ configurationName: configurationDetail.name });
            }
          }}
        >
          <span data-testid="guardrail-detail-attach-action">Attach to server</span>
        </DropdownItem>
        <DropdownItem
          key="delete"
          onClick={() => {
            setIsActionsOpen(false);
            if (configurationDetail) {
              setDeleteConfiguration(configurationDetail);
            }
          }}
        >
          <span data-testid="guardrail-detail-delete-action">Delete</span>
        </DropdownItem>
      </DropdownList>
    </Dropdown>
  );

  return (
    <>
      <ApplicationsPage
        title={displayName}
        breadcrumb={breadcrumb}
        headerAction={headerAction}
        loaded
        empty={false}
        provideChildrenPadding
      >
        <Grid hasGutter>
          <GridItem span={8}>
            <Card data-testid="guardrail-detail-description-card">
              <CardTitle>Description</CardTitle>
              <CardBody>{description || 'No description provided.'}</CardBody>
            </Card>
          </GridItem>
          <GridItem span={4} rowSpan={3}>
            <Card className="pf-v6-u-mb-lg" data-testid="guardrail-detail-labels-card">
              <CardTitle>Labels</CardTitle>
              <CardBody>
                <LabelGroup>
                  {(detail.actions ?? []).map((action) => (
                    <Label
                      key={action}
                      variant="outline"
                      color="blue"
                      data-testid={`guardrails-template-actions-${displayName}`}
                    >
                      {action}
                    </Label>
                  ))}
                  {(detail.locations ?? []).map((location) => (
                    <Label
                      key={location}
                      variant="outline"
                      data-testid={`guardrails-template-locations-${displayName}`}
                    >
                      {location}
                    </Label>
                  ))}
                </LabelGroup>
                {(detail.actions ?? []).length === 0 && (detail.locations ?? []).length === 0 && (
                  <span className="pf-v6-u-color-200">No labels</span>
                )}
              </CardBody>
            </Card>
            <Card data-testid="guardrail-detail-details-card">
              <CardTitle>Details</CardTitle>
              <CardBody>
                <DescriptionList isHorizontal columnModifier={{ default: '1Col' }}>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Inference model</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrail-detail-model">
                      {summary && summary.modelCount > 0
                        ? (summary.models[0] ?? 'Configured')
                        : 'None (checks only)'}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Source</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrail-detail-source">
                      {sourceLabel}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>ConfigMap</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrail-detail-configmap">
                      {detail.name}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Files</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrail-detail-files">
                      {fileKeys.length > 0 ? fileKeys.join(', ') : '—'}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                  <DescriptionListGroup>
                    <DescriptionListTerm>Tags</DescriptionListTerm>
                    <DescriptionListDescription data-testid="guardrail-detail-tags">
                      {detail.tags && detail.tags.length > 0 ? detail.tags.join(', ') : '—'}
                    </DescriptionListDescription>
                  </DescriptionListGroup>
                </DescriptionList>
              </CardBody>
            </Card>
          </GridItem>
          <GridItem span={8}>
            <Card data-testid="guardrail-detail-usage-card">
              <CardTitle>Using this configuration</CardTitle>
              <CardBody>{USING_THIS_CONFIGURATION}</CardBody>
            </Card>
          </GridItem>
          <GridItem span={8}>
            <Card data-testid="guardrail-detail-config-card" isFullHeight>
              <CardTitle>Configuration</CardTitle>
              <CardBody>
                {configYAML !== undefined ? (
                  <CodeBlock data-testid="guardrail-detail-config-yaml">
                    <CodeBlockCode>{configYAML}</CodeBlockCode>
                  </CodeBlock>
                ) : (
                  <Alert variant="info" isInline title="No config.yaml">
                    This guardrail does not include a config.yaml file.
                  </Alert>
                )}
              </CardBody>
            </Card>
          </GridItem>
        </Grid>
      </ApplicationsPage>
      <ManageTemplateModal
        target={manageTarget}
        // Creating from a template targets the user's namespace — the URL
        // namespace on catalog pages is the template's, not the user's.
        // The modal creates in this project; there is no project field.
        defaultNamespace={isCatalog ? (preferredNamespace?.name ?? '') : namespace}
        onClose={() => setManageTarget(null)}
        onSaved={() => {
          setManageTarget(null);
          refreshConfigurations();
          // Both flows land on the configurations list: a created
          // configuration or an edited one.
          navigate(guardrailsTabRoute('configurations'));
        }}
      />
      {!isCatalog && (
        <>
          <AttachConfigurationModal
            target={attachTarget}
            namespace={namespace}
            configurations={configurations}
            servers={servers}
            serversLoaded={serversLoaded}
            serversError={serversError}
            onClose={() => setAttachTarget(null)}
            onAttached={() => {
              setAttachTarget(null);
              refreshServers();
              refreshConfigurations();
            }}
          />
          <DeleteConfigurationModal
            configuration={deleteConfiguration}
            onClose={() => setDeleteConfiguration(null)}
            onDeleted={() => {
              setDeleteConfiguration(null);
              refreshConfigurations();
              navigate(configurationsTabRoute);
            }}
          />
        </>
      )}
    </>
  );
};

export default GuardrailDetailPage;
