import { queryByTestId } from '@testing-library/dom';
import { appChrome } from './appChrome';
import { Modal } from './components/Modal';
import { TableRow } from './components/table';
import { K8sNameDescriptionField } from './components/subComponents/K8sNameDescriptionField';
import { NIMWizardFields } from './modelServing/NIMWizardFields';
import { DeploymentWizardYaml } from './modelServing/DeploymentWizardYaml';
import { Contextual } from './components/Contextual';
import { Wizard } from './components/Wizard';
import { DeleteModal } from './components/DeleteModal';
import { mixin } from '../utils/mixin';
import { ModelLocationSelectOption } from '../utils/modelServingConstants';
import { OOTBConnectionTypes } from '../types';

type DeploymentMethodKey =
  | 'legacy'
  | 'llm-inference-service-simple-vllm'
  | 'llm-inference-service-llmd';

class ModelServingToolbar extends Contextual<HTMLElement> {
  findToggleButton(id: string) {
    return this.find().pfSwitch(id).click();
  }

  findFilterMenuOption(id: string, name: string): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.findToggleButton(id).parents().findByRole('menuitem', { name });
  }

  findSearchInput(): Cypress.Chainable<JQuery<HTMLElement>> {
    return this.find().findByTestId('filter-toolbar-text-field');
  }
}
class ModelServingGlobal {
  openDeploymentStatusModal(name: string) {
    this.getModelRow(name).findByTestId('model-status-text').click();
    return this.findDeploymentStatusModal();
  }

  findDeploymentStatusModal() {
    return cy.findByTestId('deployment-status-modal');
  }

  findDeploymentStatusResourcesTab() {
    return this.findDeploymentStatusModal().findByTestId('deployment-status-resources-tab');
  }

  findDeploymentEventsTab() {
    return this.findDeploymentStatusModal().findByTestId('deployment-status-events-tab');
  }

  findDeploymentEventSearch() {
    return this.findDeploymentStatusModal().findByRole('textbox', { name: 'Search Events' });
  }

  findDeploymentEventSeverity() {
    return this.findDeploymentStatusModal().findByRole('button', { name: /^Severity:/ });
  }

  findDeploymentEventSeverityOption(severity: 'All' | 'Warning' | 'Normal') {
    return this.findDeploymentStatusModal().findByTestId(severity);
  }

  findDeploymentEventAutoRefresh() {
    return this.findDeploymentStatusModal().findByRole('switch', { name: 'Auto-refresh' });
  }

  findDeploymentEventAutoRefreshLabel() {
    return this.findDeploymentEventAutoRefresh().closest('label');
  }

  findDeploymentEventRows() {
    return this.findDeploymentStatusModal().find('[data-testid^="deployment-event-"]');
  }

  findDeploymentEventRow(uid: string) {
    return this.findDeploymentStatusModal().findByTestId(`deployment-event-${uid}`);
  }

  findDeploymentLogsTab() {
    return this.findDeploymentStatusModal().findByRole('tab', { name: 'Logs' });
  }

  findDeploymentLogPane() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-pane');
  }

  findDeploymentLogLine(text: string) {
    return this.findDeploymentLogPane().contains(text);
  }

  findDeploymentLogPod() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Pod' });
  }

  findDeploymentLogContainer() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Container' });
  }

  findDeploymentLogInstance() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Container instance' });
  }

  findDeploymentLogOption(key: string) {
    return this.findDeploymentStatusModal().findByTestId(key);
  }

  findDeploymentLogRefresh() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Refresh' });
  }

  findDeploymentLogRefreshCue() {
    return cy.findByRole('tooltip', { name: 'New log output is available.' });
  }

  findDeploymentLogDownload() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Download snapshot' });
  }

  findDeploymentKueueAlert() {
    return this.findDeploymentStatusModal().findByTestId('deployment-status-kueue-alert');
  }

  visit(project?: string) {
    cy.visitWithLogin(`/ai-hub/models/deployments${project ? `/${project}` : ''}`);
    this.wait();
  }

  assertPathname(pathname: string) {
    return cy.location('pathname').should('eq', pathname);
  }

  navigate() {
    appChrome.findNavItem({ name: 'Models', rootSection: 'AI hub' }).click();
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-tab-page-title').invoke('text').should('match', /Model/);
    cy.testA11y();
  }

  shouldBeEmpty() {
    cy.findByTestId('empty-state-title').should('exist');
    return this;
  }

  shouldShowNoProjectsPage() {
    cy.findByRole('heading', { name: 'No projects' }).should('exist');
    return this;
  }

  shouldWaitAndCancel() {
    cy.findAllByTestId('loading-empty-state');
    this.findCancelButton().click();
  }

  private findCancelButton() {
    return cy.findByTestId('empty-state-cancel-button');
  }

  findSelectAProjectButton() {
    return cy.findByRole('button', { name: 'Select a project' });
  }

  findNoPlatformsMessage() {
    return cy.findByTestId('empty-state-no-platforms-message');
  }

  findDeployModelButton() {
    return cy.findByTestId('deploy-button');
  }

  findCreateProjectButton() {
    return cy.findByRole('button', { name: 'Create project' });
  }

  clickDeployModelButtonWithRetry() {
    this.findDeployModelButton().click();
    // If modal doesn't appear, retry once
    cy.get('body').then(($body) => {
      if ($body.find('[role="dialog"]:visible').length === 0) {
        this.findDeployModelButton().click();
      }
    });
    return this;
  }

  findNoProjectSelectedTooltip() {
    return cy.findByTestId('deploy-model-tooltip');
  }

  findGoToProjectButton() {
    return cy.findByTestId('empty-state-action-button');
  }

  findSingleServingModelButton() {
    return cy.findByTestId('kserve-select-button');
  }

  selectSingleServingModelButtonIfExists() {
    this.shouldBeEmpty();
    cy.findByTestId('empty-state-title').should('be.visible');
    cy.get('body').then(($body) => {
      if ($body.find('[data-testid="kserve-select-button"]').length > 0) {
        this.findSingleServingModelButton().should('be.visible').click();
      }
    });
  }

  private findModelsTable() {
    return cy.findByTestId('deployments-table');
  }

  getModelRow(name: string) {
    return this.findModelsTable().find(`[data-label=Name]`).contains(name).parents('tr');
  }

  getDeploymentRow(name: string) {
    return new InferenceServiceRow(() => this.getModelRow(name));
  }

  findRows() {
    return this.findModelsTable().find('[data-label=Name]').parents('tr');
  }

  getModelMetricLink(name: string) {
    return this.findModelsTable().findByTestId(`metrics-link-${name}`);
  }

  findStatusTooltip() {
    return cy.findByTestId('status-tooltip');
  }

  findEmptyResults() {
    return cy.findByTestId('dashboard-empty-table-state');
  }

  findSortButton(name: string) {
    return this.findModelsTable().find('thead').findByRole('button', { name });
  }

  getTableToolbar() {
    return new ModelServingToolbar(() => cy.findByTestId('model-serving-table-toolbar'));
  }

  findServingRuntime(name: string) {
    return this.findModelsTable().find(`[data-label=Serving runtime]`).contains(name);
  }

  findTokenCopyButton(index: number) {
    if (index === 0) {
      return cy.findAllByTestId('token-secret').findAllByRole('button').eq(0);
    }
    return cy.findAllByTestId('token-secret').eq(index).findAllByRole('button').eq(0);
  }

  findMaaSPublishedPostDeployAlert() {
    return cy.findByTestId('maas-published-post-deploy-alert');
  }
}

class ServingRuntimeGroup extends Contextual<HTMLElement> {}

class ServingModal extends Modal {
  findServingRuntimeTemplateSearchSelector() {
    return this.find().findByTestId('serving-runtime-template-selection-toggle');
  }

  findServingRuntimeTemplateSearchInput() {
    return cy.findByTestId('serving-runtime-template-selection-search').find('input');
  }

  findGlobalScopedTemplateOption(name: string) {
    return this.getGlobalScopedServingRuntime()
      .find()
      .findByRole('menuitem', { name: new RegExp(name), hidden: true });
  }

  findProjectScopedTemplateOption(name: string) {
    return this.getProjectScopedServingRuntime()
      .find()
      .findByRole('menuitem', { name: new RegExp(name), hidden: true });
  }

  getGlobalServingRuntimesLabel() {
    return cy.get('body').contains('Global serving runtimes');
  }

  getProjectScopedServingRuntimesLabel() {
    return cy.get('body').contains('Project-scoped serving runtimes');
  }

  findProjectScopedLabel() {
    return this.findServingRuntimeTemplateSearchSelector()
      .parent()
      .findByTestId('project-scoped-label');
  }

  findGlobalScopedLabel() {
    return this.findServingRuntimeTemplateSearchSelector()
      .parent()
      .findByTestId('global-scoped-label');
  }

  getProjectScopedServingRuntime() {
    return new ServingRuntimeGroup(() => cy.findByTestId('project-scoped-serving-runtimes'));
  }

  getGlobalScopedServingRuntime() {
    return new ServingRuntimeGroup(() => cy.findByTestId('global-scoped-serving-runtimes'));
  }

  findServingRuntimeVersionLabel() {
    return cy.findByTestId('serving-runtime-version-label');
  }
}

class DeleteModelServingModal extends DeleteModal {
  constructor() {
    super('Delete model deployment?');
  }

  findPVCCheckbox() {
    return this.find().findByTestId('nim-delete-pvc-checkbox');
  }

  findPVCDependentsLoadingAlert() {
    return this.find().findByTestId('nim-delete-pvc-dependents-loading');
  }

  findPVCDependentsAlert() {
    return this.find().findByTestId('nim-delete-pvc-dependents-alert');
  }

  findPVCDependentItems() {
    return this.find().findAllByTestId('nim-delete-pvc-dependent-item');
  }
}

class InferenceServiceModal extends ServingModal {
  k8sNameDescription = new K8sNameDescriptionField('inference-service');

  constructor(private edit = false) {
    super(`${edit ? 'Edit' : 'Deploy'} model`);
  }

  findConnectionType(name: string | RegExp) {
    return this.findExistingConnectionSelect()
      .findByRole('button', { name: 'Typeahead menu toggle' })
      .findSelectOption(name);
  }

  findSubmitButton() {
    return this.findFooter().findByTestId('modal-submit-button');
  }

  findModelNameInput() {
    return this.k8sNameDescription.findDisplayNameInput();
  }

  findSpinner() {
    return this.find().findByTestId('spinner');
  }

  findServingRuntimeSelect() {
    return this.find().findByTestId('inference-service-model-selection');
  }

  findModelFrameworkSelect() {
    return this.find().findByTestId('inference-service-framework-selection');
  }

  findOpenVinoIROpSet1() {
    return this.find().findByTestId('openvino_ir - opset1');
  }

  findOpenVinoIROpSet13() {
    return this.find().findByTestId('openvino_ir - opset13');
  }

  findOpenVinoOnnx() {
    return this.find().findByTestId('onnx - 1');
  }

  findDeploymentModeSelect() {
    return this.find().findByTestId('deployment-mode-select');
  }

  findDeployedModelRouteCheckbox() {
    return this.find().findByTestId('alt-form-checkbox-route');
  }

  findTokenAuthenticationCheckbox() {
    return this.find().findByTestId('alt-form-checkbox-auth');
  }

  findExistingUriOption() {
    return this.find().findByTestId('existing-uri-radio');
  }

  findNewConnectionOption() {
    return this.find().findByTestId('new-connection-radio');
  }

  findExistingPVCConnectionOption() {
    return this.find().findByTestId('pvc-serving-radio');
  }

  findExistingConnectionOption() {
    return this.find().findByTestId('existing-connection-radio');
  }

  findExternalRouteError() {
    return this.find().findByTestId('external-route-no-token-alert');
  }

  findServiceAccountNameInput() {
    return this.find().findByTestId('service-account-form-name');
  }

  findServiceAccountIndex(index: number) {
    return this.find().findAllByTestId('service-account-form-name').eq(index);
  }

  findAddServiceAccountButton() {
    return this.find().findByTestId('add-service-account-button');
  }

  findExistingConnectionSelect() {
    return this.find().findByTestId('typeahead-menu-toggle');
  }

  findExistingConnectionSelectValueField() {
    return this.findExistingConnectionSelect().findByRole('combobox', {
      name: 'Type to filter',
    });
  }

  findPVCSelect() {
    return this.find().findByTestId('pvc-connection-selector');
  }

  findHardProfileSelection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('hardware-profile-select');
  }

  selectProfile(name: string): void {
    this.findHardProfileSelection().click();
    cy.findByRole('option', { name }).click();
  }

  selectPotentiallyDisabledProfile(profileDisplayName: string, profileName?: string): void {
    const dropdown = this.findHardProfileSelection();

    dropdown.then(($el) => {
      if ($el.prop('disabled')) {
        // If disabled, verify it contains the base profile name
        // Use the shorter profileName if provided, otherwise use profileDisplayName
        const nameToCheck = profileName || profileDisplayName;
        cy.wrap($el).contains(nameToCheck).should('exist');
        cy.log(`Dropdown is disabled with value: ${nameToCheck}`);
      } else {
        dropdown.click();
        if (profileName) {
          cy.findByTestId(profileName).click();
        } else {
          cy.findByRole('option', { name: profileDisplayName }).click();
        }
      }
    });
  }

  findModelURITextBox() {
    return this.find().findByTestId('model-uri');
  }

  selectConnectionType(name: string) {
    this.findExistingConnectionSelect().click();
    cy.findByRole('option', { name, hidden: true }).click();
  }

  selectExistingConnectionSelectOptionByResourceName() {
    this.find().findByText('Test Secret').click();
  }

  findConnectionNameInput() {
    return this.find().findByTestId('connection-name-desc-name');
  }

  findConnectionFieldInput(envVar: string) {
    return this.find().findByTestId(`field ${envVar}`);
  }

  verifyPullSecretCheckbox() {
    return this.find()
      .get('.pf-v6-c-menu')
      .contains('Pull secret')
      .parent()
      .find('input[type="checkbox"]')
      .should('be.checked');
  }

  findOCIModelURI() {
    return this.find().findByTestId('model-uri');
  }

  findLocationNameInput() {
    return this.find().findByTestId('field Name');
  }

  findLocationAccessKeyInput() {
    return this.find().findByTestId('field AWS_ACCESS_KEY_ID');
  }

  findLocationSecretKeyInput() {
    return this.find().findByTestId('field AWS_SECRET_ACCESS_KEY');
  }

  findLocationEndpointInput() {
    return this.find().findByTestId('field AWS_S3_ENDPOINT');
  }

  findLocationBucketInput() {
    return this.find().findByTestId('field AWS_S3_BUCKET');
  }

  findBaseURL() {
    return this.find().findByTestId('field OCI_HOST');
  }

  findLocationRegionInput() {
    return this.find().findByTestId('field AWS_DEFAULT_REGION');
  }

  findLocationPathInput() {
    return this.find().findByTestId('folder-path');
  }

  findUriLocationPathInput() {
    return this.find().findByTestId('field URI');
  }

  findLocationPathInputError() {
    return this.find().findByTestId('folder-path-error');
  }

  findPVCPathPrefix() {
    return cy.findByTestId('pvc-path-prefix');
  }

  findConfigurationParamsSection() {
    return this.find().findByTestId('configuration-params');
  }

  findServingRuntimeArgumentsSectionInput() {
    return this.find().findByTestId('serving-runtime-arguments-input');
  }

  findServingRuntimeEnvVarsSectionAddButton() {
    return this.find().findByTestId('add-environment-variable');
  }

  findServingRuntimeEnvVarsName(key: string) {
    return this.find().findByTestId(`serving-runtime-environment-variables-input-name ${key}`);
  }

  findServingRuntimeEnvVarsValue(value: string) {
    return this.find().findByTestId(`serving-runtime-environment-variables-input-value ${value}`);
  }

  findCreatedModel(name: string) {
    return this.find().findByTestId(`metrics-link-${name}`);
  }
}

class ServingRuntimeModal extends ServingModal {
  k8sNameDescription = new K8sNameDescriptionField('serving-runtime');

  constructor(private edit = false) {
    super(`${edit ? 'Edit' : 'Add'} model server`);
  }

  findSubmitButton() {
    return this.findFooter().findByTestId('modal-submit-button');
  }

  findModelServerSizeValue() {
    return this.find().findByLabelText('Model server size');
  }

  findServingRuntimeTemplateHelptext() {
    return this.find().findByTestId('serving-runtime-template-helptext');
  }

  findPredefinedArgsButton() {
    return this.find().findByTestId('view-predefined-args-button');
  }

  findPredefinedArgsList() {
    return cy.findByTestId('predefined-args-list');
  }

  findPredefinedArgsTooltip() {
    return cy.findByTestId('predefined-args-tooltip');
  }

  findPredefinedVarsButton() {
    return this.find().findByTestId('view-predefined-vars-button');
  }

  findPredefinedVarsList() {
    return cy.findByTestId('predefined-vars-list');
  }

  findPredefinedVarsTooltip() {
    return cy.findByTestId('predefined-vars-tooltip');
  }

  findAuthenticationSection() {
    return this.find().findByTestId('auth-section');
  }

  findModelRouteCheckbox() {
    return this.find().findByTestId('alt-form-checkbox-route');
  }

  findAuthenticationCheckbox() {
    return this.find().findByTestId('alt-form-checkbox-auth');
  }

  findExternalRouteError() {
    return this.find().findByTestId('external-route-no-token-alert');
  }

  findServiceAccountNameInput() {
    return this.find().findByTestId('service-account-form-name');
  }

  findModelServerName() {
    return this.find().findByTestId('serving-runtime-name');
  }

  findModelServerSizeSelect() {
    return this.find().findByTestId('model-server-size-selection');
  }

  findDeployedModelRouteCheckbox() {
    return this.find().findByTestId('alt-form-checkbox-route');
  }

  findTokenAuthenticationCheckbox() {
    return this.find().findByTestId('alt-form-checkbox-auth');
  }

  findModelServerReplicasMinusButton() {
    return this.find()
      .findByTestId('model-server-replicas')
      .findByRole('button', { name: 'Minus' });
  }

  findModelServerReplicasPlusButton() {
    return this.find().findByTestId('model-server-replicas').findByRole('button', { name: 'Plus' });
  }
}

// Expect KServeModal to inherit both modal classes.

// @ts-expect-error multiple inheritance hack
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
interface KServeModal extends ServingRuntimeModal, InferenceServiceModal {}
// @ts-expect-error multiple inheritance hack
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
class KServeModal extends InferenceServiceModal {
  constructor(private edit = false) {
    super(edit);
  }

  findMinReplicasInput() {
    return this.find().findByTestId('min-replicas').find('input');
  }

  findMaxReplicasInput() {
    return this.find().findByTestId('max-replicas').find('input');
  }

  findMinReplicasPlusButton() {
    return this.find().findByTestId('min-replicas').findByRole('button', { name: 'Plus' });
  }

  findMinReplicasMinusButton() {
    return this.find().findByTestId('min-replicas').findByRole('button', { name: 'Minus' });
  }

  findMaxReplicasPlusButton() {
    return this.find().findByTestId('max-replicas').findByRole('button', { name: 'Plus' });
  }

  findMaxReplicasMinusButton() {
    return this.find().findByTestId('max-replicas').findByRole('button', { name: 'Minus' });
  }

  findMaxReplicasErrorMessage() {
    return this.find().contains(
      'Maximum replicas must be greater than or equal to minimum replicas',
    );
  }

  findMinReplicasErrorMessage() {
    return this.find().contains('Minimum replicas must be less than or equal to maximum replicas');
  }

  findCPURequestedCheckbox() {
    return this.find().findByTestId('cpu-requested-checkbox');
  }

  findCPULimitCheckbox() {
    return this.find().findByTestId('cpu-limit-checkbox');
  }

  findMemoryRequestedCheckbox() {
    return this.find().findByTestId('memory-requested-checkbox');
  }

  findMemoryLimitCheckbox() {
    return this.find().findByTestId('memory-limit-checkbox');
  }

  findCPURequestedInput() {
    return this.find().findByTestId('cpu-requested-input').find('input');
  }

  findCPURequestedButton(type: 'Plus' | 'Minus') {
    return this.find().findByTestId('cpu-requested-input').findByRole('button', { name: type });
  }

  findCPULimitInput() {
    return this.find().findByTestId('cpu-limit-input').find('input');
  }

  findCPULimitButton(type: 'Plus' | 'Minus') {
    return this.find().findByTestId('cpu-limit-input').findByRole('button', { name: type });
  }

  findMemoryRequestedInput() {
    return this.find().findByTestId('memory-requested-input').find('input');
  }

  findMemoryRequestedButton(type: 'Plus' | 'Minus') {
    return this.find().findByTestId('memory-requested-input').findByRole('button', { name: type });
  }

  findMemoryLimitInput() {
    return this.find().findByTestId('memory-limit-input').find('input');
  }

  findMemoryLimitButton(type: 'Plus' | 'Minus') {
    return this.find().findByTestId('memory-limit-input').findByRole('button', { name: type });
  }

  findPVCConnectionOption() {
    return this.find().findByTestId('pvc-serving-radio');
  }
}
mixin(KServeModal, [ServingRuntimeModal, InferenceServiceModal]);

class ModelServingRow extends TableRow {
  shouldHaveServingRuntime(servingRuntime: string) {
    this.find().find('[data-label="Deployment resource"]').contains(servingRuntime);
    return this;
  }

  shouldHaveTokens(enabled: boolean) {
    this.find()
      .find('[data-label="Tokens"]')
      .contains('Tokens disabled')
      .should(enabled ? 'not.exist' : 'exist');
    return this;
  }

  findExpansion() {
    return this.find().siblings();
  }

  findInternalServiceButton() {
    return this.find().findByTestId('internal-service-button');
  }

  findInternalServicePopover() {
    return cy.findByTestId('internal-service-popover');
  }

  findExternalServiceButton() {
    return this.find().findByTestId('internal-external-service-button');
  }

  findExternalServicePopover() {
    return cy.findByTestId('external-service-popover');
  }

  findAPIProtocol() {
    return this.find().find(`[data-label="API protocol"]`);
  }

  findServingRuntime() {
    return this.find().find(`[data-label="Deployment resource"]`);
  }

  findServiceRuntime() {
    return this.findServingRuntime();
  }

  findLastDeployed() {
    return this.find().find(`[data-label="Last deployed"]`);
  }

  findStatusSubtitle() {
    return this.find().findByTestId('deployment-status-subtitle');
  }

  findConfirmStopModal() {
    return cy.findByTestId('stop-model-modal');
  }

  findConfirmStopModalButton() {
    return this.findConfirmStopModal().findByTestId('stop-model-button');
  }

  findConfirmStopModalCheckbox() {
    return this.findConfirmStopModal().findByTestId('dont-show-again-checkbox');
  }

  findModelResourceNameButton() {
    return this.find().findByTestId('resource-name-icon-button');
  }

  findModelResourceNameText() {
    // Popover body is rendered outside the table row.
    return cy.findByTestId('resource-name-text');
  }

  findModelResourceNameCopyButton() {
    return this.findModelResourceNameText().find('button[aria-label="Copy"]');
  }

  findModelResourceKindText() {
    return cy.findByTestId('resource-kind-text');
  }
}

class KServeRow extends ModelServingRow {
  findToggleButton(platform?: string) {
    return this.find()
      .findByTestId(`${platform || 'kserve'}-model-row-item`)
      .find('button');
  }

  findDescriptionListItem(itemName: string) {
    return this.find().next('tr').find(`dt:contains("${itemName}")`);
  }

  findHardwareProfileDRADetails() {
    return this.findExpansion().findByTestId('hardware-profile-dra-details');
  }

  findHardwareProfileDRATemplate() {
    return this.findHardwareProfileDRADetails().findByTestId('hardware-profile-dra-template');
  }

  findProjectScopedLabel() {
    return this.find().findByTestId('project-scoped-label');
  }

  findStateActionToggle() {
    return this.find().findByTestId('state-action-toggle');
  }

  findStatusLabel(label?: string, timeout?: number) {
    if (label) {
      return this.find()
        .findByTestId('model-status-text', { timeout })
        .should('include.text', label);
    }
    return this.find().findByTestId('model-status-text', { timeout });
  }
}

class InferenceServiceRow extends ModelServingRow {
  findServingRuntimeVersionLabel() {
    return this.find().findByTestId('serving-runtime-version-label');
  }

  findServingRuntimeVersionStatusLabel() {
    return this.find().findByTestId('serving-runtime-version-status-label');
  }

  findStatusTooltip() {
    return this.find()
      .findByTestId('model-status-text')
      .click()
      .then(() => {
        cy.findByTestId('model-status-tooltip');
      });
  }

  findStatusTooltipValue(msg: string) {
    this.findStatusTooltip()
      .invoke('text')
      .should('contain', msg)
      .then(() => {
        this.findStatusTooltip().find('button').click();
      });
  }

  findLastDeployedTimestamp() {
    return this.find().findByTestId('last-deployed-timestamp');
  }

  findProject() {
    return this.find().find(`[data-label=Project]`);
  }

  findStatusLabel(label: string) {
    return this.find().findByTestId('model-status-text').should('include.text', label);
  }

  findCapabilitiesCell() {
    return this.find().find('[data-label="Capabilities"]');
  }

  findCapabilitiesGroup() {
    return this.findCapabilitiesCell().findByTestId('deployment-capabilities');
  }

  findCapabilityLabels() {
    return this.findCapabilitiesCell().findAllByTestId('deployment-capability-label');
  }

  findCapabilityOverflowLabel() {
    return this.findCapabilitiesCell().findByTestId('capability-overflow-label');
  }

  findHardwareProfileColumn() {
    return this.find().findByTestId('hardware-profile-table-column');
  }

  findHardwareProfileDeletedLabel() {
    return this.findHardwareProfileColumn().findByTestId('hardware-profile-status-deleted');
  }

  findHardwareProfileDisabledLabel() {
    return this.findHardwareProfileColumn().findByTestId('hardware-profile-status-disabled');
  }

  findHardwareProfileUpdatedLabel() {
    return this.findHardwareProfileColumn().findByTestId('hardware-profile-status-updated');
  }

  findHardwareProfileDeletedPopover() {
    return {
      title: () => cy.findByTestId('hardware-profile-status-deleted-popover-title'),
      body: () => cy.findByTestId('hardware-profile-status-deleted-popover-body'),
    };
  }

  findHardwareProfileDisabledPopover() {
    return {
      title: () => cy.findByTestId('hardware-profile-status-disabled-popover-title'),
      body: () => cy.findByTestId('hardware-profile-status-disabled-popover-body'),
    };
  }

  findHardwareProfileUpdatedPopover() {
    return {
      title: () => cy.findByTestId('hardware-profile-status-updated-popover-title'),
      body: () => cy.findByTestId('hardware-profile-status-updated-popover-body'),
    };
  }

  findHardwareProfileErrorIcon() {
    return this.find().findByTestId('hardware-profile-column-error-icon');
  }

  findHardwareProfileErrorPopover() {
    return cy.findByTestId('hardware-profile-column-error-popover');
  }
}

class ModelServingSection {
  visit(project: string) {
    cy.visitWithLogin(`/projects/${project}?section=model-server`);
    cy.findByTestId(`section-model-server`);
    cy.testA11y();
  }

  find() {
    return cy.findByTestId('section-model-server');
  }

  findKServeTable() {
    return this.findDeploymentsTable();
  }

  findModelServerDeployedName(name: string) {
    return this.find().findByTestId('deployed-model-name').contains(name);
  }

  findModelMetricsLink(name: string) {
    return this.find().findByTestId(`metrics-link-${name}`);
  }

  findModelServer() {
    return this.find().findByTestId('model-server-name');
  }

  findHardwareSection() {
    return this.find().findByTestId('hardware-section');
  }

  findAcceleratorSection() {
    return this.find().findByTestId('accelerator-section');
  }

  findStatusTooltip() {
    return this.find().findByTestId('model-status-text');
  }

  findKServeTableHeaderButton(name: string) {
    return this.findDeploymentsTableHeaderButton(name);
  }

  findInternalExternalServiceButton() {
    return this.find().findByTestId('internal-external-service-button');
  }

  findExternalServicePopoverTable() {
    return cy.findByTestId('external-service-popover');
  }

  getKServeRow(name: string) {
    return new KServeRow(() =>
      this.findDeploymentsTable().find('[data-label=Name]').contains(name).parents('tr'),
    );
  }

  findDeployModelButton() {
    return this.find().findByTestId('deploy-button');
  }

  findAddModelServerButton() {
    return this.find().findByTestId('add-server-button');
  }

  findDeploymentsTable() {
    return cy.get('body').then(($body) => {
      if ($body.find('[data-testid="section-model-server"]').length > 0) {
        return cy.findByTestId('section-model-server').findByTestId('deployments-table');
      }
      return cy.findByTestId('deployments-table');
    });
  }

  findDeploymentsTableHeaderButton(name: string) {
    return this.findDeploymentsTable().find('thead').findByRole('button', { name });
  }

  getDeploymentRow(name: string) {
    return new InferenceServiceRow(() =>
      this.findDeploymentsTable()
        .find('tbody')
        .find('[data-label="Name"]')
        .contains(name)
        .closest('tr'),
    );
  }
}

class ModelServingWizard extends Wizard {
  nim = new NIMWizardFields();

  yaml = new DeploymentWizardYaml();

  constructor(private edit = false) {
    super('Deploy a model', edit ? 'Update deployment' : 'Deploy model');
  }

  visit() {
    cy.visitWithLogin(`/ai-hub/models/deployments/deploy`);
  }

  /**
   * Open the deploy wizard with React Router location state that sets
   * `requiresHuggingFaceApiKey: true` (same flag catalog private/gated deploy
   * prefill uses). Needed because the HF API key field is not shown for a
   * blank URI wizard without that initialData flag.
   *
   * Does not pre-select a project (avoids races while ProjectsContext loads);
   * callers select the project on the Preconfigure step.
   *
   * Uses createBrowserRouter's `usr` history-state shape (React Router 7).
   */
  visitRequiringHuggingFaceApiKey(returnRoute = '/ai-hub/models/deployments/') {
    const routeState = {
      initialData: {
        requiresHuggingFaceApiKey: true,
      },
      returnRoute,
      cancelReturnRoute: returnRoute,
    };

    cy.visit('/ai-hub/models/deployments/deploy', {
      onBeforeLoad(win) {
        win.history.replaceState(
          {
            usr: routeState,
            key: 'hf-api-key-e2e',
            idx: 0,
          },
          '',
          '/ai-hub/models/deployments/deploy',
        );
      },
    });

    cy.location('pathname').should('include', '/ai-hub/models/deployments/deploy');
  }

  findSpinner() {
    return cy.findByTestId('spinner');
  }

  findPreconfigureStep() {
    return this.findStep('preconfigure-step');
  }

  findPreconfigureProjectSelector() {
    return cy.findByTestId('project-selector-toggle');
  }

  findPreconfigureProjectSelectorOption(name: string) {
    return cy.findByTestId('project-selector-menuList').findByRole('menuitem', { name });
  }

  findValidatedArgumentsSection() {
    return this.findValidatedConfigurationSection('args');
  }

  findValidatedConfigurationSection(forField: string) {
    return cy.findByTestId(`validated-configuration-section-${forField}`);
  }

  findValidatedConfigurationOption(optionSlug: string) {
    return cy.findByTestId(`validated-configuration-option-${optionSlug}`);
  }

  findValidatedConfigurationOptionCheckbox(optionSlug: string) {
    return cy.findByTestId(`validated-configuration-option-checkbox-${optionSlug}`);
  }

  findValidatedConfigurationViewArguments(optionSlug: string) {
    return cy.findByTestId(`validated-configuration-view-arguments-${optionSlug}`);
  }

  findValidatedConfigurationArgumentsPopoverContent(optionSlug: string) {
    return cy.findByTestId(`validated-configuration-arguments-popover-content-${optionSlug}`);
  }

  findModelSourceStep() {
    return this.findStep('source-model-step');
  }

  findModelDeploymentStep() {
    return this.findStep('model-deployment-step');
  }

  findAdvancedOptionsStep() {
    return this.findStep('advanced-options-step');
  }

  findReviewStep() {
    return this.findStep('summary-step');
  }

  findModelTypeSelect() {
    return cy.findByTestId('model-type-select');
  }

  findModelTypeSelectOption(name: string) {
    return this.findModelTypeSelect().then(($el) => {
      if ($el.attr('aria-expanded') === 'false') {
        cy.wrap($el).click();
      }
      return cy.findByRole('option', { name }).scrollIntoView();
    });
  }

  selectModelTypeOption(name: string) {
    // Cypress misidentifies the clickable menu above the wizard footer as clipped.
    return this.findModelTypeSelectOption(name).click({ force: true });
  }

  findModelDeploymentProjectSelector() {
    return cy.findByTestId('project-selector-toggle');
  }

  findModelDeploymentProjectSelectorOption(name: string) {
    return cy.findByTestId('project-selector-menuList').findByRole('menuitem', { name });
  }

  findModelDeploymentNameInput() {
    return cy.findByTestId('model-deployment-name');
  }

  findModelDeploymentDescriptionInput() {
    return cy.findByTestId('model-deployment-description');
  }

  findResourceNameButton() {
    return cy.findByTestId('model-deployment-editResourceLink');
  }

  findResourceNameInput() {
    return cy.findByTestId('model-deployment-resourceName');
  }

  getGeneratedResourceName(): Cypress.Chainable<string> {
    return this.findResourceNameInput()
      .should('be.visible')
      .invoke('val')
      .then((value) => {
        const resourceName = value?.toString();
        if (!resourceName) {
          throw new Error('Model resource name was not generated');
        }
        return resourceName;
      });
  }

  findModelFormatSelect() {
    return cy.findByTestId('model-framework-select');
  }

  openModelFormatSelect() {
    this.findModelFormatSelect().then(($el) => {
      if ($el.attr('aria-expanded') === 'false') {
        cy.wrap($el).click();
      }
    });
  }

  findModelFormatSelectOption(name: string) {
    return this.findModelFormatSelect().findSelectOption(name);
  }

  /** Selects the auto-select radio (works for both serving runtimes and model deployment configs). */
  findModelServerAutoSelectRadio() {
    return cy.findByTestId('model-server-auto-select-radio');
  }

  /** Returns the suggested option shown in the auto-select radio body after a matching hardware profile is selected. */
  findModelServerAutoSelectSuggestion() {
    return cy.findByTestId('model-server-auto-select-suggestion');
  }

  findServingRuntimeTemplateSearchSelector() {
    return cy.findByTestId('serving-runtime-template-selection-toggle');
  }

  findServingRuntimeTemplateSelectionSearchInputBox() {
    return cy.findByTestId('serving-runtime-template-selection-search');
  }

  /** Selects the manual-select radio (works for both serving runtimes and model deployment configs). */
  findModelServerManualSelectRadio() {
    return cy.findByTestId('model-server-manual-select-radio');
  }

  findFirstServingRuntimeTemplateOption() {
    // Open the menu
    this.findServingRuntimeTemplateSearchSelector().click();
    // Grab the first runtime whose testid starts with "servingRuntime"
    return cy
      .findByTestId('global-scoped-serving-runtimes')
      .find('[data-testid^="servingRuntime"]')
      .first();
  }

  /**
   * If the deployment method exposes a modelServer field (e.g. "legacy"),
   * selects manual mode and picks the first available serving runtime template.
   * For deployment methods that handle server selection internally
   * (e.g. vLLM simple), this is a no-op.
   */
  selectServingRuntimeIfAvailable() {
    cy.get('body').then(($body) => {
      if ($body.find('[data-testid="model-server-manual-select-radio"]').length > 0) {
        this.findModelServerManualSelectRadio().click();
        this.findFirstServingRuntimeTemplateOption().should('exist').click();
      }
    });
  }

  selectServingRuntimeOption(name: string, scope: 'global' | 'project' = 'global') {
    this.findModelServerAutoSelectRadio().then(($radio) => {
      if ($radio.is(':checked')) {
        // Auto-select the best runtime for my model based on model type, model format, and hardware profile
        this.findModelServerAutoSelectSuggestion().should('contain.text', name);
      } else {
        // Select from a list of serving runtimes, including custom ones
        this.findServingRuntimeTemplateSearchSelector().click();
        // Duplicate display names can match multiple menu items; pick the first for E2E stability
        this.findServingRuntimeTemplateSelectionSearchInputBox().type(name);
        cy.findByTestId(`${scope}-scoped-serving-runtimes`)
          .find('[data-testid^="servingRuntime"]')
          .first()
          .click();
      }
    });
  }

  selectDeploymentType(name: string) {
    cy.findByText(name).click();
  }

  findServingRuntimeTemplateSearchInput() {
    return cy.findByTestId('serving-runtime-template-selection-search').find('input');
  }

  findGlobalScopedTemplateOption(name: string) {
    return this.getGlobalScopedServingRuntime()
      .find()
      .findByRole('menuitem', { name: new RegExp(name), hidden: true });
  }

  findProjectScopedTemplateOption(name: string) {
    return this.getProjectScopedServingRuntime()
      .find()
      .findByRole('menuitem', { name: new RegExp(name), hidden: true });
  }

  getGlobalServingRuntimesLabel() {
    return cy.get('body').contains('Global serving runtimes');
  }

  getProjectScopedServingRuntimesLabel() {
    return cy.get('body').contains('Project-scoped serving runtimes');
  }

  selectGlobalScopedTemplateOption(name: string) {
    return this.findGlobalScopedTemplateOption(name).should('exist').click({ force: true });
  }

  findProjectScopedLabel() {
    return cy.findByTestId('project-scoped-serving-runtime-template-label');
  }

  findGlobalScopedLabel() {
    return cy.findByTestId('global-scoped-serving-runtime-template-label');
  }

  getProjectScopedServingRuntime() {
    return new ServingRuntimeGroup(() => cy.findByTestId('project-scoped-serving-runtimes'));
  }

  getGlobalScopedServingRuntime() {
    return new ServingRuntimeGroup(() => cy.findByTestId('global-scoped-serving-runtimes'));
  }

  findServingRuntimeVersionLabel() {
    return cy.findByTestId('serving-runtime-version-label');
  }

  findModelLocationSelect() {
    return cy.findByTestId('model-location-select');
  }

  findModelLocationSelectOption(name: string) {
    return this.findModelLocationSelect().findSelectOption(name);
  }

  /** Select a location and its built-in connection type when a configuration choice is needed. */
  selectModelLocationOption(name: string) {
    const builtInTypes: Partial<Record<string, OOTBConnectionTypes>> = {
      [ModelLocationSelectOption.URI]: OOTBConnectionTypes.uri,
      [ModelLocationSelectOption.S3]: OOTBConnectionTypes.s3,
      [ModelLocationSelectOption.OCI]: OOTBConnectionTypes.oci,
    };

    this.findModelLocationSelectOption(name).click();
    return cy.document().then((document) => {
      const connectionType = builtInTypes[name];
      if (connectionType && queryByTestId(document.body, 'custom-type-select')) {
        this.findCustomModelLocationSelectOption(connectionType).click();
      }
    });
  }

  findCustomModelLocationSelect() {
    return cy.findByTestId('custom-type-select');
  }

  findCustomModelLocationSelectOption(name: string) {
    return this.findCustomModelLocationSelect().findSelectOption(name);
  }

  /**
   * Asserts a custom S3 connection type is absent when the custom-type dropdown is present.
   * The dropdown is omitted when only one S3-compatible type remains.
   */
  shouldNotHaveCustomModelLocationOptionIfSelectExists(name: string) {
    cy.get('body').then(($body) => {
      if ($body.find('[data-testid="custom-type-select"]').length > 0) {
        this.findCustomModelLocationSelectOption(name).should('not.exist');
      }
    });
  }

  findLocationPathInput() {
    return cy.findByTestId('folder-path');
  }

  findPVCPathPrefix() {
    return cy.findByTestId('pvc-path-prefix');
  }

  findPVCSelectValue() {
    return cy.findByTestId('pvc-connection-selector').findByRole('combobox');
  }

  findLocationAccessKeyInput() {
    return cy.findByTestId('field AWS_ACCESS_KEY_ID');
  }

  findLocationSecretKeyInput() {
    return cy.findByTestId('field AWS_SECRET_ACCESS_KEY');
  }

  findLocationEndpointInput() {
    return cy.findByTestId('field AWS_S3_ENDPOINT');
  }

  findLocationBucketInput() {
    return cy.findByTestId('field AWS_S3_BUCKET');
  }

  findLocationRegionInput() {
    return cy.findByTestId('field AWS_DEFAULT_REGION');
  }

  findOCIModelURI() {
    return cy.findByTestId('model-uri');
  }

  findUrilocationInput() {
    return cy.findByTestId('field URI');
  }

  findUrilocationInputError() {
    return cy.findByTestId('uri-form-field-helper-text');
  }

  findExistingConnectionSelect() {
    return cy.findByTestId('typeahead-menu-toggle');
  }

  findExistingConnectionValue() {
    return this.findExistingConnectionSelect().findByRole('combobox');
  }

  findExistingConnectionSelectOption(name: string) {
    cy.findByRole('listbox');
    return cy.findByText(name);
  }

  findSaveConnectionCheckbox() {
    return cy.findByTestId('save-connection-checkbox');
  }

  findSaveConnectionInput() {
    return cy.findByTestId('save-connection-name-desc-name');
  }

  findPrefillAlert() {
    return cy.findByTestId('prefill-alert');
  }

  findHfApiKeyField() {
    return cy.findByTestId('hf-api-key-field');
  }

  findHfApiKeyInput() {
    return cy.findByTestId('hf-api-key-input');
  }

  findHfGatedAccessAlert() {
    return cy.findByTestId('hf-gated-access-alert');
  }

  findHfApiKeyConfiguredHelper() {
    return cy.findByTestId('hf-api-key-configured-helper');
  }

  findHardProfileSelection(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('hardware-profile-select');
  }

  selectProfile(name: string): void {
    this.findHardProfileSelection().click();
    cy.findByRole('option', { name }).click();
  }

  selectPotentiallyDisabledProfile(
    profileDisplayName: string,
    profileResourceName = profileDisplayName,
  ): void {
    const dropdown = this.findHardProfileSelection();

    dropdown.then(($el) => {
      if ($el.prop('disabled')) {
        cy.wrap($el).contains(profileDisplayName).should('exist');
        cy.log(`Dropdown is disabled with value: ${profileDisplayName}`);
      } else {
        dropdown.click();
        cy.findByTestId(profileResourceName).click();
      }
    });
  }

  findExternalRouteCheckbox() {
    return cy.findByTestId('model-access-checkbox');
  }

  findAuthenticationSection() {
    return cy.findByTestId('auth-section');
  }

  findTokenAuthenticationCheckbox() {
    return cy.findByTestId('token-authentication-checkbox');
  }

  findTokenWarningAlert() {
    return cy.findByText(
      'Making models available by external routes without requiring authorization can lead to security vulnerabilities.',
    );
  }

  findSecretNameInput() {
    return cy.findByTestId('service-account-form-name');
  }

  findAddSecretButton() {
    return cy.findByTestId('add-service-account-button');
  }

  findAllSecretNameInputs() {
    return cy.findAllByTestId('service-account-form-name');
  }

  findSecretNameByIndex(index: number) {
    return this.findAllSecretNameInputs().eq(index);
  }

  findSecretNameAlert() {
    return cy.findByText('Duplicates are invalid');
  }

  findAllRemoveSecretButtons() {
    return cy.findAllByTestId('remove-service-account-button');
  }

  findRemoveSecretByIndex(index: number) {
    return this.findAllRemoveSecretButtons().eq(index);
  }

  findNumReplicasInput() {
    return cy.findByTestId('num-replicas');
  }

  findNumReplicasInputField() {
    return cy.findByTestId('num-replicas').find('input');
  }

  findNumReplicasMinusButton() {
    return cy.findByTestId('num-replicas').findByRole('button', { name: 'Minus' });
  }

  findNumReplicasPlusButton() {
    return cy.findByTestId('num-replicas').findByRole('button', { name: 'Plus' });
  }

  findRuntimeArgsTextBox() {
    return cy.findByTestId('runtime-args-textarea');
  }

  findEnvVariablesCheckbox() {
    return cy.findByTestId('env-vars-checkbox');
  }

  findAddVariableButton() {
    return cy.findByTestId('add-environment-variable');
  }

  findAddVariable() {
    return cy.findByText('Add variable');
  }

  findEnvVariableName(key: string) {
    return cy.findByTestId(`env-var-name-${key}`);
  }

  findEnvVariableValue(value: string) {
    return cy.findByTestId(`env-var-value-${value}`);
  }

  findSaveAiAssetCheckbox() {
    return cy.findByTestId('save-as-ai-asset-checkbox');
  }

  findUseCaseInput() {
    return cy.findByTestId('use-case-input');
  }

  findModelCapabilitiesField() {
    return cy.findByTestId('model-capabilities-field');
  }

  findAddCapabilityButton() {
    return cy.findByTestId('add-capability-btn');
  }

  findWellKnownCapabilityOption(capability: string) {
    return cy.findByTestId(`well-known-capability-${capability}`);
  }

  findCustomCapabilityInput() {
    return cy.findByTestId('custom-capability-input');
  }

  findAddCustomCapabilityButton() {
    return cy.findByTestId('add-custom-capability-btn');
  }

  findCapabilityLabel(capability: string) {
    return cy.findByTestId(`capability-label-${capability}`);
  }

  openAddCapabilityDropdown() {
    this.findAddCapabilityButton().click();
    return this;
  }

  selectWellKnownCapability(capability: string) {
    this.openAddCapabilityDropdown();
    this.findWellKnownCapabilityOption(capability).click();
    return this;
  }

  addCustomCapability(capability: string) {
    this.openAddCapabilityDropdown();
    this.findCustomCapabilityInput().type(capability);
    this.findAddCustomCapabilityButton().click();
    return this;
  }

  findCustomCapabilityError() {
    return cy.findByTestId('custom-capability-error');
  }

  removeCapability(capability: string) {
    this.findCapabilityLabel(capability).findByLabelText(`Close ${capability}`).click();
    return this;
  }

  navigateGenerativeLegacyToAdvancedOptions() {
    this.findModelTypeSelectOption('Generative AI model (Example, LLM)').click();
    this.findModelLocationSelectOption('Existing connection').click();
    this.findExistingConnectionSelect().click();
    this.findExistingConnectionSelectOption('Test URI Secret').click();
    this.findNextButton().click();
    this.findModelDeploymentNameInput().type('test-model');
    this.selectDeploymentMethodByKey('legacy');
    this.findServingRuntimeTemplateSearchSelector().click();
    this.selectGlobalScopedTemplateOption('vLLM NVIDIA');
    this.findNextButton().click();
    return this;
  }

  findCPURequestedInput() {
    return cy.findByTestId('cpu-requests-input').find('input');
  }

  findCPURequestedButton(type: 'Plus' | 'Minus') {
    return cy.findByTestId('cpu-requests-input').findByRole('button', { name: type });
  }

  findCPULimitInput() {
    return cy.findByTestId('cpu-limits-input').find('input');
  }

  findCPULimitButton(type: 'Plus' | 'Minus') {
    return cy.findByTestId('cpu-limits-input').findByRole('button', { name: type });
  }

  findMemoryRequestedInput() {
    return cy.findByTestId('memory-requests-input').find('input');
  }

  findMemoryRequestedButton(type: 'Plus' | 'Minus') {
    return cy.findByTestId('memory-requests-input').findByRole('button', { name: type });
  }

  findMemoryLimitInput() {
    return cy.findByTestId('memory-limits-input').find('input');
  }

  findMemoryLimitButton(type: 'Plus' | 'Minus') {
    return cy.findByTestId('memory-limits-input').findByRole('button', { name: type });
  }

  findErrorMessageAlert() {
    return cy.findByTestId('error-message-alert');
  }

  findUpdateDeploymentButton() {
    return cy.findByRole('button', { name: 'Update deployment' });
  }

  findCancelButton() {
    return cy.findByRole('button', { name: 'Cancel' });
  }

  findDiscardButton() {
    return cy.findByRole('button', { name: 'Discard' });
  }

  findExitDeploymentDiscardButton() {
    return cy.findByTestId('exit-deployment-discard-button');
  }

  findGatewaySelect() {
    return cy.findByTestId('gateway-select');
  }

  getGatewaySelectOptionTestId(name: string) {
    return `select-multi-typeahead-${name.replace(/[^a-zA-Z0-9]+/g, '-')}`;
  }

  openGatewaySelect() {
    this.findGatewaySelect().within(() => {
      cy.get('[role="combobox"]').then(($input) => {
        if ($input.attr('aria-expanded') !== 'true') {
          cy.wrap($input).click();
        }
      });
    });
    return this.findGatewaySelect();
  }

  /**
   * Opens the MultiSelection gateway menu if needed, then returns the option.
   * Uses MultiSelection option test ids because:
   * - aria-expanded lives on the inner combobox (not the toggle testid)
   * - with hasCheckbox, items use role=menuitem rather than option
   */
  findGatewaySelectOption(name: string) {
    this.openGatewaySelect();
    return cy.findByTestId(this.getGatewaySelectOptionTestId(name));
  }

  findGatewaySelectRemoveChip(name: string) {
    return cy.findByLabelText(`Remove ${name}`);
  }

  /** MenuToggle is a div with pf-m-disabled, not a native disabled control. */
  assertGatewaySelectDisabled() {
    return this.findGatewaySelect().should('have.class', 'pf-m-disabled');
  }

  assertGatewaySelectEnabled() {
    return this.findGatewaySelect().should('not.have.class', 'pf-m-disabled');
  }

  findGatewaySelectTooltip() {
    return cy.findByTestId('gateway-select-tooltip-wrapper');
  }

  findDeploymentStrategySection() {
    return cy.findByTestId('deployment-strategy-section');
  }

  findDeploymentStrategyRollingOption() {
    return this.findDeploymentStrategySection().findByTestId('deployment-strategy-rolling');
  }

  findDeploymentStrategyRecreateOption() {
    return this.findDeploymentStrategySection().findByTestId('deployment-strategy-recreate');
  }

  findHardwareProfileSelect() {
    return cy.findByTestId('hardware-profile-select');
  }

  findHardwareProfileOption(name: string) {
    return cy.findByTestId(name);
  }

  findCustomizeResourcesButton() {
    return cy.findByTestId('hardware-profile-customize').findByRole('button');
  }

  findGlobalScopedServingRuntimes() {
    return cy.findByTestId('global-scoped-serving-runtimes');
  }

  findServingRuntimeOption(runtimeName: string) {
    // Escape regex special characters to match literal text
    const escapedName = runtimeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Search for the runtime by display name within menu items (more flexible than testid)
    return this.findGlobalScopedServingRuntimes().findByRole('menuitem', {
      name: new RegExp(escapedName, 'i'),
    });
  }

  findDeployButton() {
    return this.findFooter().findByTestId('wizard-submit-button');
  }

  selectProfileContaining(name: string): void {
    this.findHardwareProfileSelect().click();
    cy.findByRole('option', {
      name: (content) => content.includes(name),
    }).click();
  }

  findReviewStepModelDetailsSection() {
    return cy.findByTestId('review-step-model-details');
  }

  findReviewStepModelDeploymentSection() {
    return cy.findByTestId('review-step-model-deployment');
  }

  findReviewHuggingFaceApiKey() {
    return cy.findByTestId('review-item-huggingFaceApiKey');
  }

  findReviewHuggingFaceApiKeyValue() {
    return cy.findByTestId('review-item-huggingFaceApiKey-value');
  }

  findReviewTokenSecrets() {
    return cy.findByTestId('review-item-tokenAuthentication-serviceAccounts');
  }

  findReviewTokenSecretsValue() {
    return cy.findByTestId('review-item-tokenAuthentication-serviceAccounts-value');
  }

  findDeploymentMethodRadio(key: DeploymentMethodKey) {
    return cy.findByTestId(`deployment-method-${key}`);
  }

  findDeploymentMethodSelectOption(key: DeploymentMethodKey) {
    return this.findDeploymentMethodRadio(key);
  }

  selectDeploymentMethodByKey(key: DeploymentMethodKey) {
    this.findDeploymentMethodRadio(key).click();
  }

  findTopologyTypeSelect() {
    return cy.findByTestId('topology-type-select');
  }

  selectTopologyType(topologyTypeTestId: string) {
    this.findTopologyTypeSelect().click();
    cy.findByTestId(topologyTypeTestId).click();
  }

  findCustomTopologyConfigSelect() {
    return cy.findByTestId('custom-topology-config-select');
  }

  selectTopologyConfig(configOptionTestId: string) {
    this.findCustomTopologyConfigSelect().click();
    cy.findByTestId(configOptionTestId).click();
  }

  findRoutingConfigSelect() {
    return cy.findByTestId('routing-config-select');
  }

  findRoutingConfigOption(configName: string) {
    return cy.findByTestId(`routing-config-option-${configName}`);
  }

  /**
   * If the deployment method dropdown is present and nothing is selected yet,
   * picks the first available option.
   */
  selectFirstAvailableDeploymentMethod() {
    cy.get('body').then(($body) => {
      const radios = $body.find('[data-testid^="deployment-method-"]');
      if (radios.length > 0) {
        cy.wrap(radios.first()).click();
      }
    });
  }

  navigateToAdvancedSettings() {
    this.findModelDeploymentNameInput().type('test-model');
    this.selectDeploymentMethodByKey('llm-inference-service-llmd');
    cy.findByTestId('hardware-profile-select').should('contain.text', 'Small');
    this.findNextButton().should('be.enabled').click();
  }
}

export const modelServingGlobal = new ModelServingGlobal();

export const inferenceServiceActions = {
  findEditInferenceServiceAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('edit-inference-service-action');
  },
  findDeleteInferenceServiceAction(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('delete-inference-service-action');
  },
};
export const inferenceServiceModal = new InferenceServiceModal();
export const inferenceServiceModalEdit = new InferenceServiceModal(true);
export const modelServingSection = new ModelServingSection();
export const createServingRuntimeModal = new ServingRuntimeModal(false);
export const editServingRuntimeModal = new ServingRuntimeModal(true);
export const kserveModal = new KServeModal();
export const kserveModalEdit = new KServeModal(true);
export const modelServingWizard = new ModelServingWizard(false);
export const modelServingWizardEdit = new ModelServingWizard(true);
export const deleteModelServingModal = new DeleteModelServingModal();
