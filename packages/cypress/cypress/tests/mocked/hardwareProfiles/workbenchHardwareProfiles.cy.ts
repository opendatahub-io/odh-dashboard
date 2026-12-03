import {
  mockGlobalScopedHardwareProfiles,
  mockHardwareProfile,
  mockProjectScopedHardwareProfiles,
} from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockRouteK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockRouteK8sResource';
import { mockSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mock403ErrorWithDetails } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { mockNotebookK8sResource, mockStorageClassList } from '@odh-dashboard/internal/__mocks__';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockLocalQueueK8sResource } from '@odh-dashboard/internal/__mocks__/mockLocalQueueK8sResource';
import { mockPVCK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPVCK8sResource';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { mockResourceClaimTemplate } from '@odh-dashboard/k8s-core/__mocks__/mockResourceClaimTemplate';
import { mockImageStreamK8sResource } from '@odh-dashboard/internal/__mocks__/mockImageStreamK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import type { NotebookKind, PodKind } from '@odh-dashboard/k8s-core';
import {
  IdentifierResourceType,
  SchedulingType,
  TolerationEffect,
  TolerationOperator,
} from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  LocalQueueModel,
  SecretModel,
  PodModel,
  ResourceClaimTemplateModel,
} from '@odh-dashboard/k8s-core/api/models';
import { asProductAdminUser } from '../../../utils/mockUsers';
import { projectDetails } from '../../../pages/projects';
import { workbenchPage, editSpawnerPage, createSpawnerPage } from '../../../pages/workbench';
import { hardwareProfileSection } from '../../../pages/components/HardwareProfileSection';

import {
  HardwareProfileModel,
  ImageStreamModel,
  NotebookModel,
  PVCModel,
  ProjectModel,
  RouteModel,
  StorageClassModel,
} from '../../../utils/models';

type HandlersProps = {
  isEmpty?: boolean;
  mockPodList?: PodKind[];
  disableProjectScoped?: boolean;
  hardwareProfileDRA?: boolean;
};

const initIntercepts = ({
  isEmpty = false,
  mockPodList = [mockPodK8sResource({})],
  disableProjectScoped = true,
  hardwareProfileDRA = false,
}: HandlersProps = {}) => {
  asProductAdminUser();

  // Mock hardware profiles
  cy.interceptK8sList(
    { model: HardwareProfileModel, ns: 'opendatahub' },
    mockK8sResourceList(mockGlobalScopedHardwareProfiles),
  ).as('hardwareProfiles');

  cy.interceptK8sList(
    { model: HardwareProfileModel, ns: 'test-project' },
    mockK8sResourceList(mockProjectScopedHardwareProfiles),
  ).as('hardwareProfiles');

  // Mock standard resources similar to workbench.cy.ts
  cy.interceptK8sList(StorageClassModel, mockStorageClassList());
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Managed' },
      },
    }),
  );
  cy.interceptOdh(
    'GET /api/config',
    mockDashboardConfig({
      disableProjectScoped,
      hardwareProfileDRA,
    }),
  );
  cy.interceptK8sList(ProjectModel, mockK8sResourceList([mockProjectK8sResource({})]));
  cy.interceptK8s(ProjectModel, mockProjectK8sResource({}));
  cy.interceptK8sList(PodModel, mockK8sResourceList(mockPodList));
  cy.interceptK8sList(
    ImageStreamModel,
    mockK8sResourceList([
      mockImageStreamK8sResource({
        namespace: 'opendatahub',
      }),
    ]),
  );
  cy.interceptK8s(RouteModel, mockRouteK8sResource({ notebookName: 'test-notebook' }));
  cy.interceptK8sList(
    {
      model: NotebookModel,
      ns: 'test-project',
    },
    mockK8sResourceList(
      isEmpty
        ? []
        : [
            mockNotebookK8sResource({
              displayName: 'Test Notebook',
            }),
          ],
    ),
  );
  cy.interceptK8sList(SecretModel, mockK8sResourceList([mockSecretK8sResource({})]));
  cy.interceptK8sList(
    PVCModel,
    mockK8sResourceList([mockPVCK8sResource({ name: 'test-storage-1' })]),
  );
};

describe('Workbench Hardware Profiles', () => {
  const projectName = 'test-project';

  it('should display hardware profile selection in workbench creation without setting a feature flag', () => {
    initIntercepts();
    // debugger;
    // Navigate to workbench creation
    projectDetails.visit(projectName);
    projectDetails.findSectionTab('workbenches').click();
    workbenchPage.findCreateButton().click();

    // wait for hardware profile select to be loaded in
    cy.wait('@hardwareProfiles');

    // Verify hardware profile section exists
    hardwareProfileSection.findSelect().should('exist');

    // Verify available profiles
    hardwareProfileSection.selectProfile(
      'Small Profile CPU: Default = 1 Cores, Max = 2 Cores; Memory: Default = 2 GiB, Max = 4 GiB',
    );
    hardwareProfileSection.selectProfile(
      'Large Profile CPU: Default = 4 Cores, Max = 8 Cores; Memory: Default = 8 GiB, Max = 16 GiB',
    );
  });

  it('should display and select project-scoped hardware and global-scoped hardware profiles while creating a workbench', () => {
    initIntercepts({ disableProjectScoped: false });

    cy.interceptK8sList(
      {
        model: NotebookModel,
        ns: 'test-project',
      },
      mockK8sResourceList([
        mockNotebookK8sResource({
          hardwareProfileName: 'large-profile-1',
          displayName: 'Test Notebook',
        }),
      ]),
    );

    // Navigate to workbench creation
    projectDetails.visit(projectName);
    projectDetails.findSectionTab('workbenches').click();
    workbenchPage.findCreateButton().click();

    // wait for hardware profile select to be loaded in
    cy.wait('@hardwareProfiles');

    // Verify hardware profile section exists
    hardwareProfileSection.findHardwareProfileSearchSelector().should('exist');
    hardwareProfileSection.findHardwareProfileSearchSelector().click();

    // Verify both groups are initially visible
    cy.contains('Project-scoped hardware profiles').should('be.visible');
    cy.contains('Global-scoped hardware profiles').scrollIntoView();
    cy.contains('Global-scoped hardware profiles').should('be.visible');

    // Search for a value that exists in Project-scoped hardware profiles but not in Global-scoped hardware profiles
    hardwareProfileSection
      .findHardwareProfileSearchInput()
      .should('be.visible')
      .type('Large Profile-1');

    // Wait for and verify the groups are visible
    cy.contains('Large Profile-1').should('be.visible');
    hardwareProfileSection.getGlobalHardwareProfileLabel().should('not.exist');

    //Search for a value that doesn't exist in either Global-scoped hardware profiles or Project-scoped hardware profiles
    hardwareProfileSection
      .findHardwareProfileSearchInput()
      .should('be.visible')
      .clear()
      .type('sample');

    // Wait for and verify that no results are found
    cy.contains('No results found').should('be.visible');
    hardwareProfileSection.getGlobalHardwareProfileLabel().should('not.exist');
    hardwareProfileSection.getProjectScopedHardwareProfileLabel().should('not.exist');
    hardwareProfileSection.findHardwareProfileSearchInput().should('be.visible').clear();
  });

  it('should display hardware profile selection in workbench creation when both hardware profile and project-scoped feature flag is enabled', () => {
    initIntercepts({ disableProjectScoped: false });

    // Navigate to workbench creation
    projectDetails.visit(projectName);
    projectDetails.findSectionTab('workbenches').click();
    workbenchPage.findCreateButton().click();

    // wait for hardware profile select to be loaded in
    cy.wait('@hardwareProfiles');

    // Verify hardware profile section exists
    hardwareProfileSection.findHardwareProfileSearchSelector().should('exist');
    hardwareProfileSection.findHardwareProfileSearchSelector().click();

    // verify available project-scoped hardware profile
    const projectScopedHardwareProfile = hardwareProfileSection.getProjectScopedHardwareProfile();
    projectScopedHardwareProfile
      .find()
      .findByRole('menuitem', {
        name: 'Small Profile CPU: Default = 1 Cores, Max = 2 Cores; Memory: Default = 2 GiB, Max = 4 GiB',
        hidden: true,
      })
      .click();
    hardwareProfileSection.findProjectScopedLabel().should('exist');

    // verify available global-scoped hardware profile
    hardwareProfileSection.findHardwareProfileSearchSelector().click();
    const globalScopedHardwareProfile = hardwareProfileSection.getGlobalScopedHardwareProfile();
    globalScopedHardwareProfile
      .find()
      .findByRole('menuitem', {
        name: 'Small Profile CPU: Default = 1 Cores, Max = 2 Cores; Memory: Default = 2 GiB, Max = 4 GiB',
        hidden: true,
      })
      .click();
    hardwareProfileSection.findGlobalScopedLabel().should('exist');
  });

  it('should have project scoped label on table row', () => {
    initIntercepts({ disableProjectScoped: false });

    // Mock notebook with hardware profile annotation
    cy.interceptK8sList(
      {
        model: NotebookModel,
        ns: 'test-project',
      },
      mockK8sResourceList([
        mockNotebookK8sResource({
          hardwareProfileName: 'large-profile-1',
          displayName: 'Test Notebook',
          hardwareProfileNamespace: 'test-project',
        }),
      ]),
    );

    // Mock the individual hardware profile resource fetch
    cy.interceptK8s(
      {
        model: HardwareProfileModel,
        ns: 'test-project',
        name: 'large-profile-1',
      },
      mockHardwareProfile({
        name: 'large-profile-1',
        displayName: 'Large Profile-1',
        namespace: 'test-project',
      }),
    );

    projectDetails.visit(projectName);
    projectDetails.findSectionTab('workbenches').click();
    workbenchPage
      .getNotebookRow('Test Notebook')
      .find()
      .findByText('Large Profile-1')
      .should('exist');
    workbenchPage.getNotebookRow('Test Notebook').findProjectScopedLabel().should('exist');
  });

  it('should validate hardware profile customization within limits', () => {
    initIntercepts();
    // Navigate to workbench creation
    projectDetails.visit(projectName);
    projectDetails.findSectionTab('workbenches').click();
    workbenchPage.findCreateButton().click();

    // Select profile and open customization
    hardwareProfileSection.selectProfile(
      'Large Profile CPU: Default = 4 Cores, Max = 8 Cores; Memory: Default = 8 GiB, Max = 16 GiB',
    );
    hardwareProfileSection.expandCustomizeSection();

    // Test CPU validation
    hardwareProfileSection.verifyResourceValidation(
      'cpu-requests',
      '3',
      'Must be at least 4 Cores',
    );
    hardwareProfileSection.verifyResourceValidation('cpu-requests', '', 'CPU must be provided');
    hardwareProfileSection.verifyResourceValidation('cpu-requests', '9', 'Must not exceed 8 Cores');
    hardwareProfileSection.verifyResourceValidation('cpu-requests', '6');
    hardwareProfileSection.verifyResourceValidation(
      'cpu-limits',
      '5',
      'Limit must be greater than or equal to request',
    );

    // Test Memory validation
    hardwareProfileSection.verifyResourceValidation(
      'memory-requests',
      '1',
      'Must be at least 8 GiB',
    );
    hardwareProfileSection.verifyResourceValidation(
      'memory-requests',
      '',
      'Memory must be provided',
    );
    hardwareProfileSection.verifyResourceValidation(
      'memory-requests',
      '17',
      'Must not exceed 16 GiB',
    );
  });

  it('should display Local queue and Cluster queue in View details popover when Kueue is enabled', () => {
    const queueProfile = mockHardwareProfile({
      name: 'queue-profile',
      displayName: 'Queue Profile',
      schedulingType: SchedulingType.QUEUE,
      localQueueName: 'test-queue',
      identifiers: [
        {
          displayName: 'CPU',
          identifier: 'cpu',
          minCount: '1',
          maxCount: '2',
          defaultCount: '1',
          resourceType: IdentifierResourceType.CPU,
        },
        {
          displayName: 'Memory',
          identifier: 'memory',
          minCount: '2Gi',
          maxCount: '4Gi',
          defaultCount: '2Gi',
          resourceType: IdentifierResourceType.MEMORY,
        },
      ],
    });
    const globalProfilesWithQueue = [...mockGlobalScopedHardwareProfiles, queueProfile];

    asProductAdminUser();
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'opendatahub' },
      mockK8sResourceList(globalProfilesWithQueue),
    ).as('hardwareProfiles');
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'test-project' },
      mockK8sResourceList(mockProjectScopedHardwareProfiles),
    );
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({ disableKueue: false, disableProjectScoped: true }),
    );
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: {
          [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Managed' },
          [DataScienceStackComponent.KUEUE]: { managementState: 'Managed' },
        },
      }),
    );
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList([mockProjectK8sResource({ enableKueue: true })]),
    );
    cy.interceptK8s(ProjectModel, mockProjectK8sResource({ enableKueue: true }));
    cy.interceptK8sList(
      { model: LocalQueueModel, ns: 'test-project' },
      mockK8sResourceList([
        mockLocalQueueK8sResource({ name: 'test-queue', namespace: 'test-project' }),
      ]),
    );
    cy.interceptK8sList(StorageClassModel, mockStorageClassList());
    cy.interceptK8sList(PodModel, mockK8sResourceList([mockPodK8sResource({})]));
    cy.interceptK8sList(
      ImageStreamModel,
      mockK8sResourceList([mockImageStreamK8sResource({ namespace: 'opendatahub' })]),
    );
    cy.interceptK8s(RouteModel, mockRouteK8sResource({ notebookName: 'test-notebook' }));
    cy.interceptK8sList(
      { model: NotebookModel, ns: 'test-project' },
      mockK8sResourceList([mockNotebookK8sResource({ displayName: 'Test Notebook' })]),
    );
    cy.interceptK8sList(SecretModel, mockK8sResourceList([mockSecretK8sResource({})]));
    cy.interceptK8sList(
      PVCModel,
      mockK8sResourceList([mockPVCK8sResource({ name: 'test-storage-1' })]),
    );

    projectDetails.visit(projectName);
    projectDetails.findSectionTab('workbenches').click();
    workbenchPage.findCreateButton().click();

    cy.wait('@hardwareProfiles');
    hardwareProfileSection.findSelect().should('exist').and('contain', 'Queue Profile');
    hardwareProfileSection.findDetailsPopover().click();
    hardwareProfileSection
      .findDetails()
      .should('be.visible')
      .within(() => {
        cy.contains('Local queue').should('be.visible');
        cy.contains('test-queue').should('be.visible');
        cy.contains('Cluster queue').should('be.visible');
        cy.contains('test-cluster-queue').should('be.visible');
      });
  });

  describe('Local queue label in workbench table column popover', () => {
    beforeEach(() => {
      asProductAdminUser();
      cy.interceptOdh(
        'GET /api/config',
        mockDashboardConfig({ disableKueue: false, disableProjectScoped: true }),
      );
      cy.interceptOdh(
        'GET /api/dsc/status',
        mockDscStatus({
          components: {
            [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Managed' },
            [DataScienceStackComponent.KUEUE]: { managementState: 'Managed' },
          },
        }),
      );
      cy.interceptK8sList(
        ProjectModel,
        mockK8sResourceList([mockProjectK8sResource({ enableKueue: true })]),
      );
      cy.interceptK8s(ProjectModel, mockProjectK8sResource({ enableKueue: true }));
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'test-project' },
        mockK8sResourceList(mockProjectScopedHardwareProfiles),
      );
      cy.interceptK8sList(StorageClassModel, mockStorageClassList());
      cy.interceptK8sList(PodModel, mockK8sResourceList([mockPodK8sResource({})]));
      cy.interceptK8sList(
        ImageStreamModel,
        mockK8sResourceList([mockImageStreamK8sResource({ namespace: 'opendatahub' })]),
      );
      cy.interceptK8s(RouteModel, mockRouteK8sResource({ notebookName: 'test-notebook' }));
      cy.interceptK8sList(SecretModel, mockK8sResourceList([mockSecretK8sResource({})]));
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-storage-1' })]),
      );
    });

    it('should show "Local queue" in table column popover for GitOps-managed notebook with direct queue label', () => {
      const notebookWithDirectQueue = mockNotebookK8sResource({
        displayName: 'Test Notebook',
        opts: {
          metadata: {
            labels: {
              'kueue.x-k8s.io/queue-name': 'direct-queue',
            },
          },
        },
      });

      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList(mockGlobalScopedHardwareProfiles),
      );
      cy.interceptK8sList(
        { model: LocalQueueModel, ns: 'test-project' },
        mockK8sResourceList([
          mockLocalQueueK8sResource({ name: 'direct-queue', namespace: 'test-project' }),
        ]),
      );
      cy.interceptK8sList(
        { model: NotebookModel, ns: 'test-project' },
        mockK8sResourceList([notebookWithDirectQueue]),
      );

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();

      hardwareProfileSection.findDetailsPopover().should('exist').click();
      hardwareProfileSection
        .findDetails()
        .should('be.visible')
        .within(() => {
          cy.contains('Local queue').should('be.visible');
          cy.contains('direct-queue').should('be.visible');
        });
    });
  });

  describe('Edit Workbench Hardware Profiles', () => {
    it('should auto-select hardware profile from annotations', () => {
      initIntercepts();
      // Mock notebook with hardware profile annotation
      cy.interceptK8sList(
        {
          model: NotebookModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'small-profile',
            hardwareProfileNamespace: 'test-project',
            displayName: 'Test Notebook',
          }),
        ]),
      );

      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      hardwareProfileSection.findSelect().should('contain.text', 'Small Profile');
    });

    it('should auto-select project-scoped hardware profile from annotations', () => {
      initIntercepts({
        disableProjectScoped: false,
      });

      // Mock notebook with hardware profile annotation
      cy.interceptK8sList(
        {
          model: NotebookModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'large-profile-1',
            displayName: 'Test Notebook',
            hardwareProfileNamespace: 'test-project',
          }),
        ]),
      );

      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      hardwareProfileSection
        .findHardwareProfileSearchSelector()
        .should('contain.text', 'Large Profile-1');
      hardwareProfileSection.findProjectScopedLabel().should('exist');
    });

    it('should auto-select disabled hardware profile from annotations and show disabled state', () => {
      initIntercepts();
      // Mock disabled hardware profile
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({
            name: 'small-profile',
            displayName: 'Small Profile',
            annotations: { 'opendatahub.io/disabled': 'true' },
            identifiers: [
              {
                displayName: 'CPU',
                identifier: 'cpu',
                minCount: '1',
                maxCount: '2',
                defaultCount: '1',
              },
              {
                displayName: 'Memory',
                identifier: 'memory',
                minCount: '2Gi',
                maxCount: '4Gi',
                defaultCount: '2Gi',
              },
            ],
          }),
        ]),
      );

      // Mock notebook with disabled hardware profile annotation
      cy.interceptK8sList(
        NotebookModel,
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'small-profile',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );

      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      editSpawnerPage.findAlertMessage().should('not.exist');
      hardwareProfileSection.findSelect().should('contain.text', 'Small Profile (disabled)');
    });

    it('should auto-select matching hardware profile when resources match', () => {
      initIntercepts();
      // Mock notebook with matching resources but no hardware profile annotation
      cy.interceptK8sList(
        NotebookModel,
        mockK8sResourceList([
          mockNotebookK8sResource({
            opts: {
              metadata: {
                name: 'test-notebook',
                annotations: {
                  'openshift.io/display-name': 'Test Notebook',
                },
              },
              spec: {
                template: {
                  spec: {
                    containers: [
                      {
                        name: 'test-notebook',
                        resources: {
                          requests: {
                            cpu: '1',
                            memory: '2Gi',
                          },
                          limits: {
                            cpu: '1',
                            memory: '2Gi',
                          },
                        },
                      },
                    ],
                    tolerations: [],
                    nodeSelector: {},
                  },
                },
              },
            },
          }),
        ]),
      );

      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      editSpawnerPage.findAlertMessage().should('not.exist');
      hardwareProfileSection.findSelect().should('contain.text', 'Small Profile');
      hardwareProfileSection.findSelect().click();
      cy.findByRole('option', { name: 'Use existing settings' }).should('not.exist');
    });

    const unmatchedResources = {
      requests: { cpu: '10', memory: '6Gi' },
      limits: { cpu: '10', memory: '6Gi' },
    };
    const unmatchedTolerations = [
      {
        key: 'some-new-key',
        operator: TolerationOperator.EXISTS,
        effect: TolerationEffect.NO_SCHEDULE,
      },
    ];
    const unmatchedNodeSelector = { 'some-label': 'some-value' };

    // Notebook with resources that match no profile and no hardware profile annotation.
    // Submitting with the default envFrom would need secret intercepts, so submit tests pass none.
    const initUnmatchedResourcesIntercepts = (
      envFrom?: Parameters<typeof mockNotebookK8sResource>[0]['envFrom'],
    ) => {
      initIntercepts();
      cy.interceptK8sList(
        NotebookModel,
        mockK8sResourceList([
          mockNotebookK8sResource({
            envFrom,
            resources: unmatchedResources,
            opts: {
              spec: {
                template: {
                  spec: { tolerations: unmatchedTolerations, nodeSelector: unmatchedNodeSelector },
                },
              },
            },
          }),
        ]),
      );
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );
    };

    const submitAndVerifyExistingSettingsKept = () => {
      cy.interceptK8s('PUT', NotebookModel, mockNotebookK8sResource({})).as('editWorkbenchDryRun');
      cy.interceptK8s('PATCH', NotebookModel, mockNotebookK8sResource({})).as('editWorkbench');

      editSpawnerPage.findSubmitButton().click();

      const verifyExistingSettingsKept = (body: NotebookKind) => {
        const { containers, tolerations, nodeSelector } = body.spec.template.spec;
        expect(containers[0].name).to.equal('test-notebook');
        expect(containers[0].resources).to.deep.equal(unmatchedResources);
        expect(tolerations).to.deep.equal(unmatchedTolerations);
        expect(nodeSelector).to.deep.equal(unmatchedNodeSelector);
      };
      cy.wait('@editWorkbenchDryRun').then((interception) => {
        verifyExistingSettingsKept(interception.request.body);
      });
      cy.wait('@editWorkbench').then((interception) => {
        verifyExistingSettingsKept(interception.request.body);
      });
    };

    it('should auto-select "Use existing settings" when resources do not match any profile', () => {
      initUnmatchedResourcesIntercepts();

      editSpawnerPage.visit('test-notebook');
      editSpawnerPage.findAlertMessage().should('not.exist');
      hardwareProfileSection.findSelect().should('contain.text', 'Use existing settings');
    });

    it('should keep the existing resources, tolerations and nodeSelector when saving with "Use existing settings"', () => {
      initUnmatchedResourcesIntercepts([]);

      editSpawnerPage.visit('test-notebook');
      hardwareProfileSection.findSelect().should('contain.text', 'Use existing settings');

      submitAndVerifyExistingSettingsKept();
    });

    it('should keep the existing settings after switching to a profile and back', () => {
      initUnmatchedResourcesIntercepts([]);

      editSpawnerPage.visit('test-notebook');
      hardwareProfileSection.findSelect().should('contain.text', 'Use existing settings');
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.findProfileOption(/Small Profile/).click();
      hardwareProfileSection.findSelect().should('contain.text', 'Small Profile');
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.findProfileOption(/Use existing settings/).click();
      hardwareProfileSection.findSelect().should('contain.text', 'Use existing settings');

      submitAndVerifyExistingSettingsKept();
    });

    it('should show an assigned DRA hardware profile as selected with the customization section', () => {
      initIntercepts({ hardwareProfileDRA: true });
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          ...mockGlobalScopedHardwareProfiles,
          mockHardwareProfile({
            name: 'dra-profile',
            displayName: 'DRA Profile',
            dra: { resourceClaimTemplateName: 'single-gpu' },
            annotations: {
              'opendatahub.io/resource-claim-description': 'Requests one GPU for the workload.',
            },
          }),
        ]),
      );
      cy.interceptK8sList(
        NotebookModel,
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'dra-profile',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      hardwareProfileSection.findSelect().should('contain.text', 'DRA Profile');
      hardwareProfileSection.findSelect().should('be.enabled');
      hardwareProfileSection.findCustomizeSection().should('exist');

      hardwareProfileSection.findDetailsPopover().click();
      hardwareProfileSection
        .findDRADetails()
        .should('contain.text', 'Claim template')
        .and('contain.text', 'Tech Preview');
      hardwareProfileSection.findDRATemplate().should('have.text', 'single-gpu');
      hardwareProfileSection
        .findDRADetails()
        .should('not.contain.text', 'Requests one GPU for the workload.');
      cy.testA11y();

      hardwareProfileSection.findDRAResourceNameButton().click();
      hardwareProfileSection
        .findDRAResourceDescription()
        .should('contain.text', 'Requests one GPU for the workload.');
    });
  });

  describe('Hardware Profile Dropdown Ordering', () => {
    beforeEach(() => {
      initIntercepts();
      // Common config for all dropdown ordering tests - remove notebook sizes
      cy.interceptOdh(
        'GET /api/config',
        mockDashboardConfig({
          disableProjectScoped: true,
          notebookSizes: [], // Remove notebook sizes to test only hardware profiles
          hardwareProfileOrder: [], // Will be overridden by individual tests if needed
        }),
      );
    });

    it('should display dropdown options in alphabetical order when no hardwareProfileOrder is configured', () => {
      // Set hardware profiles for this test
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          ...mockGlobalScopedHardwareProfiles,
          mockHardwareProfile({ name: 'zebra-profile', displayName: 'Zebra Profile' }),
          mockHardwareProfile({ name: 'alpha-profile', displayName: 'Alpha Profile' }),
          mockHardwareProfile({ name: 'beta-profile', displayName: 'Beta Profile' }),
        ]),
      );

      // Navigate to workbench creation
      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');

      // Debug: Check if hardware profile section exists
      hardwareProfileSection
        .findSelect()
        .should('exist')
        .then(($el) => {
          cy.log('Hardware profile dropdown exists:', $el.length > 0);
        });

      hardwareProfileSection.findSelect().click();

      // Debug: Log all profile names to see what's actually in the dropdown
      cy.findAllByRole('option').then(($options) => {
        const profileNames = [...$options].map((el) => el.textContent);
        cy.log('Actual profiles in dropdown:', profileNames.join(', '));
      });

      // Verify alphabetical order with only hardware profiles (notebook sizes disabled)
      const expectedOrder = [
        'Alpha Profile',
        'Beta Profile',
        'Large Profile',
        'Small Profile',
        'Zebra Profile',
      ];

      // Verify total count first
      cy.findAllByRole('option').should('have.length', expectedOrder.length);

      // Then verify each position contains expected text
      expectedOrder.forEach((profileName, index) => {
        cy.findAllByRole('option').eq(index).should('contain', profileName);
      });
    });

    it('should display dropdown options in custom order when hardwareProfileOrder is configured', () => {
      // Override with custom hardware profile order
      cy.interceptOdh(
        'GET /api/config',
        mockDashboardConfig({
          disableProjectScoped: true,
          hardwareProfileOrder: ['zebra-profile', 'alpha-profile', 'beta-profile'],
          notebookSizes: [],
        }),
      );

      // Override with just the profiles needed for this test
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({ name: 'alpha-profile', displayName: 'Alpha Profile' }),
          mockHardwareProfile({ name: 'beta-profile', displayName: 'Beta Profile' }),
          mockHardwareProfile({ name: 'zebra-profile', displayName: 'Zebra Profile' }),
        ]),
      );

      // Navigate to workbench creation
      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');

      hardwareProfileSection.findSelect().click();

      // Verify custom order
      const expectedOrder = ['Zebra Profile', 'Alpha Profile', 'Beta Profile'];
      expectedOrder.forEach((profileName, index) => {
        cy.findAllByRole('option').eq(index).should('contain', profileName);
      });
    });

    it('should handle partial ordering by appending unlisted profiles alphabetically', () => {
      // Override with partial ordering
      cy.interceptOdh(
        'GET /api/config',
        mockDashboardConfig({
          disableProjectScoped: true,
          hardwareProfileOrder: ['beta-profile'], // Only beta specified
          notebookSizes: [],
        }),
      );

      // Override with additional profiles for this test
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          ...mockGlobalScopedHardwareProfiles,
          mockHardwareProfile({ name: 'alpha-profile', displayName: 'Alpha Profile' }),
          mockHardwareProfile({ name: 'beta-profile', displayName: 'Beta Profile' }),
          mockHardwareProfile({ name: 'zebra-profile', displayName: 'Zebra Profile' }),
          mockHardwareProfile({ name: 'delta-profile', displayName: 'Delta Profile' }),
        ]),
      );

      // Navigate to workbench creation
      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');

      hardwareProfileSection.findSelect().click();

      // Verify beta comes first (from order), then others alphabetically
      const expectedOrder = [
        'Beta Profile', // From hardwareProfileOrder
        'Alpha Profile', // Alphabetical
        'Delta Profile', // Alphabetical
        'Large Profile', // Alphabetical
        'Small Profile', // Alphabetical
        'Zebra Profile', // Alphabetical
      ];
      expectedOrder.forEach((profileName, index) => {
        cy.findAllByRole('option').eq(index).should('contain', profileName);
      });
    });

    it('should maintain custom order consistency during search filtering', () => {
      // Override with specific order for alpha profiles - enable project-scoped for search functionality
      cy.interceptOdh(
        'GET /api/config',
        mockDashboardConfig({
          disableProjectScoped: false, // Enable to get search input
          hardwareProfileOrder: [
            'gamma-profile',
            'alpha-two-profile',
            'beta-profile',
            'alpha-one-profile',
          ],
          notebookSizes: [],
        }),
      );

      // Override with specific profiles for this test
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({ name: 'alpha-one-profile', displayName: 'Alpha One Profile' }),
          mockHardwareProfile({ name: 'alpha-two-profile', displayName: 'Alpha Two Profile' }),
          mockHardwareProfile({ name: 'beta-profile', displayName: 'Beta Profile' }),
          mockHardwareProfile({ name: 'gamma-profile', displayName: 'Gamma Profile' }),
        ]),
      );

      // Navigate to workbench creation
      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');

      // Open the searchable dropdown (used when project-scoped is enabled)
      hardwareProfileSection.findHardwareProfileSearchSelector().click();

      // Type search filter using helper function
      hardwareProfileSection.findHardwareProfileSearchInput().type('alpha');

      // Verify alpha profiles maintain custom order (Alpha Two before Alpha One)
      // After filtering, options are within menuitem roles in the dropdown
      cy.findAllByRole('menuitem').should('have.length', 2);
      cy.findAllByRole('menuitem').eq(0).should('contain', 'Alpha Two Profile');
      cy.findAllByRole('menuitem').eq(1).should('contain', 'Alpha One Profile');
    });

    it('should ignore deleted profiles in hardwareProfileOrder configuration', () => {
      // Override with deleted profile in order
      cy.interceptOdh(
        'GET /api/config',
        mockDashboardConfig({
          disableProjectScoped: true,
          hardwareProfileOrder: ['gamma-profile', 'deleted-profile', 'alpha-profile'],
          notebookSizes: [],
        }),
      );

      // Override with limited profiles (deleted-profile not included)
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({ name: 'alpha-profile', displayName: 'Alpha Profile' }),
          mockHardwareProfile({ name: 'gamma-profile', displayName: 'Gamma Profile' }),
          // Note: deleted-profile is not included
        ]),
      );

      // Navigate to workbench creation
      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');

      hardwareProfileSection.findSelect().click();

      // Verify only existing profiles are shown in correct order
      const expectedOrder = ['Gamma Profile', 'Alpha Profile'];
      expectedOrder.forEach((profileName, index) => {
        cy.findAllByRole('option').eq(index).should('contain', profileName);
      });
    });
  });

  describe('Hardware profiles column state labels in the workbenches table', () => {
    it('should show "Deleted" label when hardware profile is deleted', () => {
      initIntercepts({});

      // Mock notebook with hardware profile annotation
      cy.interceptK8sList(
        {
          model: NotebookModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'deleted-profile',
            displayName: 'Test Notebook',
          }),
        ]),
      );

      // Mock the hardware profile as deleted (404 error)
      cy.interceptK8s(
        {
          model: HardwareProfileModel,
          ns: 'opendatahub',
          name: 'deleted-profile',
        },
        {
          statusCode: 404,
          body: {
            kind: 'Status',
            apiVersion: 'v1',
            code: 404,
            message: 'hardwareprofiles.infrastructure.opendatahub.io "deleted-profile" not found',
            reason: 'NotFound',
            status: 'Failure',
          },
        },
      );

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();

      // Verify "Deleted" label appears in hardware profile column
      workbenchPage
        .getNotebookRow('Test Notebook')
        .findHardwareProfileColumn()
        .should('contain', 'Deleted');

      // Verify "Deleted" popover shows correct message
      workbenchPage.getNotebookRow('Test Notebook').findHardwareProfileDeletedLabel().click();
      workbenchPage
        .getNotebookRow('Test Notebook')
        .findHardwareProfileDeletedPopover()
        .title()
        .should('be.visible');
      workbenchPage
        .getNotebookRow('Test Notebook')
        .findHardwareProfileDeletedPopover()
        .body()
        .should('be.visible');
    });

    it('should show "Disabled" label when hardware profile is disabled', () => {
      initIntercepts({});

      // Mock notebook with hardware profile annotation
      cy.interceptK8sList(
        {
          model: NotebookModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'disabled-profile',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );

      // Mock disabled hardware profile
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({
            name: 'disabled-profile',
            displayName: 'Disabled Profile',
            annotations: {
              'opendatahub.io/disabled': 'true',
            },
            identifiers: [
              {
                displayName: 'CPU',
                identifier: 'cpu',
                minCount: '1',
                maxCount: '2',
                defaultCount: '1',
              },
              {
                displayName: 'Memory',
                identifier: 'memory',
                minCount: '2Gi',
                maxCount: '4Gi',
                defaultCount: '2Gi',
              },
            ],
          }),
        ]),
      );

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();

      // Verify "Disabled" label appears in hardware profile column
      workbenchPage
        .getNotebookRow('Test Notebook')
        .findHardwareProfileColumn()
        .should('contain', 'Disabled');

      // Verify "Disabled" popover shows correct message
      workbenchPage.getNotebookRow('Test Notebook').findHardwareProfileDisabledLabel().click();
      cy.findByTestId('hardware-profile-status-disabled-popover-title').should('be.visible');
      cy.findByTestId('hardware-profile-status-disabled-popover-body').should('be.visible');
    });

    it('should show "Updated" label when hardware profile spec has changed', () => {
      initIntercepts({});

      // Mock notebook with hardware profile annotation and spec snapshot
      cy.interceptK8sList(
        {
          model: NotebookModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'updated-profile',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
            opts: {
              metadata: {
                annotations: {
                  'opendatahub.io/hardware-profile-name': 'updated-profile',
                  'opendatahub.io/hardware-profile-namespace': 'opendatahub',
                  'opendatahub.io/hardware-profile-resource-version': '104110942',
                },
              },
            },
          }),
        ]),
      );

      // Mock hardware profile with different spec (updated)
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({
            name: 'updated-profile',
            displayName: 'Updated Profile',
            annotations: {
              'opendatahub.io/disabled': 'false',
            },
            identifiers: [
              {
                displayName: 'CPU',
                identifier: 'cpu',
                minCount: '2',
                maxCount: '4',
                defaultCount: '2',
              },
              {
                displayName: 'Memory',
                identifier: 'memory',
                minCount: '4Gi',
                maxCount: '8Gi',
                defaultCount: '4Gi',
              },
            ],
            resourceVersion: '104110943',
          }),
        ]),
      );

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();

      // Verify "Updated" label appears in hardware profile column
      workbenchPage
        .getNotebookRow('Test Notebook')
        .findHardwareProfileColumn()
        .should('contain', 'Updated');

      // Verify "Updated" popover shows correct message
      workbenchPage.getNotebookRow('Test Notebook').findHardwareProfileUpdatedLabel().click();
      cy.findByTestId('hardware-profile-status-updated-popover-title').should('be.visible');
      cy.findByTestId('hardware-profile-status-updated-popover-body').should('be.visible');
    });

    it('should show binding state labels for running workbenches', () => {
      initIntercepts({});

      // Mock running notebook with deleted hardware profile
      cy.interceptK8sList(
        {
          model: NotebookModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'deleted-profile',
            displayName: 'Running Notebook',
            opts: {
              metadata: {
                annotations: {
                  'opendatahub.io/hardware-profile-name': 'deleted-profile',
                  // No stop annotation = running
                },
              },
            },
          }),
        ]),
      );

      // Mock the hardware profile as deleted (404 error)
      cy.interceptK8s(
        {
          model: HardwareProfileModel,
          ns: 'opendatahub',
          name: 'deleted-profile',
        },
        {
          statusCode: 404,
          body: {
            kind: 'Status',
            apiVersion: 'v1',
            code: 404,
            message: 'hardwareprofiles.infrastructure.opendatahub.io "deleted-profile" not found',
            reason: 'NotFound',
            status: 'Failure',
          },
        },
      );

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();

      // Verify "Deleted" label appears
      workbenchPage
        .getNotebookRow('Running Notebook')
        .findHardwareProfileDeletedLabel()
        .should('exist');

      // Verify popover mentions running workbench
      workbenchPage.getNotebookRow('Running Notebook').findHardwareProfileDeletedLabel().click();
      cy.findByTestId('hardware-profile-status-deleted-popover-body').should('be.visible');
    });

    it('should show error icon with popover when hardware profile fails to load (non-404 error)', () => {
      initIntercepts({});

      cy.interceptK8sList(
        {
          model: NotebookModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'error-profile',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );

      // Mock the hardware profile with a 403 error (forbidden)
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        {
          statusCode: 403,
          body: mock403ErrorWithDetails({}),
        },
      );

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();

      // Verify error icon appears
      const notebookRow = workbenchPage.getNotebookRow('Test Notebook');
      const errorIcon = notebookRow.findHardwareProfileErrorIcon();
      errorIcon.should('exist');
      errorIcon.trigger('mouseenter');
      const errorPopoverTitle = notebookRow.findHardwareProfileErrorPopover();
      errorPopoverTitle.should('be.visible');
    });
  });

  describe('Kueue — HP dropdown info and spawner LQ warning', () => {
    const kueueProject = mockProjectK8sResource({ enableKueue: true });
    const kueueProfile = mockHardwareProfile({
      name: 'kueue-profile',
      displayName: 'Kueue Profile',
      schedulingType: SchedulingType.QUEUE,
      localQueueName: 'my-local-queue',
      identifiers: [
        {
          displayName: 'CPU',
          identifier: 'cpu',
          minCount: '1',
          maxCount: '2',
          defaultCount: '1',
          resourceType: IdentifierResourceType.CPU,
        },
        {
          displayName: 'Memory',
          identifier: 'memory',
          minCount: '2Gi',
          maxCount: '4Gi',
          defaultCount: '2Gi',
          resourceType: IdentifierResourceType.MEMORY,
        },
      ],
    });

    const setupKueueIntercepts = ({ localQueueExists = true } = {}) => {
      asProductAdminUser();
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([kueueProfile]),
      ).as('hardwareProfiles');
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'test-project' },
        mockK8sResourceList([]),
      );
      cy.interceptOdh(
        'GET /api/config',
        mockDashboardConfig({ disableKueue: false, disableProjectScoped: true }),
      );
      cy.interceptOdh(
        'GET /api/dsc/status',
        mockDscStatus({
          components: {
            [DataScienceStackComponent.WORKBENCHES]: { managementState: 'Managed' },
            [DataScienceStackComponent.KUEUE]: { managementState: 'Managed' },
          },
        }),
      );
      cy.interceptK8sList(ProjectModel, mockK8sResourceList([kueueProject]));
      cy.interceptK8s(ProjectModel, kueueProject);
      cy.interceptK8sList(
        { model: LocalQueueModel, ns: 'test-project' },
        mockK8sResourceList(
          localQueueExists
            ? [mockLocalQueueK8sResource({ name: 'my-local-queue', namespace: 'test-project' })]
            : [],
        ),
      ).as('getLocalQueues');
      cy.interceptK8sList(StorageClassModel, mockStorageClassList());
      cy.interceptK8sList(PodModel, mockK8sResourceList([mockPodK8sResource({})]));
      cy.interceptK8sList(
        ImageStreamModel,
        mockK8sResourceList([mockImageStreamK8sResource({ namespace: 'opendatahub' })]),
      );
      cy.interceptK8s(RouteModel, mockRouteK8sResource({ notebookName: 'test-notebook' }));
      cy.interceptK8sList({ model: NotebookModel, ns: 'test-project' }, mockK8sResourceList([]));
      cy.interceptK8sList(SecretModel, mockK8sResourceList([mockSecretK8sResource({})]));
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-storage-1' })]),
      );
    };

    it('shows Kueue filtering info message below HP dropdown', () => {
      setupKueueIntercepts();
      projectDetails.visit('test-project');
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');

      hardwareProfileSection
        .findKueueFilteringInfo()
        .should('be.visible')
        .and(
          'contain.text',
          'This project uses the local queue workload allocation strategy. Only hardware profiles with a local queue are available in the dropdown.',
        );
    });

    it('hides Kueue profile from dropdown when its local queue does not exist in the project', () => {
      setupKueueIntercepts({ localQueueExists: false });
      projectDetails.visit('test-project');
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');
      cy.wait('@getLocalQueues');

      // Missing LQ → profile filtered out in create mode; no auto-selection, no warning banner.
      hardwareProfileSection.findKueueFilteringInfo().should('be.visible');
      createSpawnerPage.findLocalQueueMissingWarning().should('not.exist');
    });

    it('shows warning icon next to HP dropdown when local queue is missing (edit mode)', () => {
      cy.viewport(1280, 600);
      setupKueueIntercepts({ localQueueExists: false });
      // In edit mode the pre-selected profile is preserved even if its LQ is absent, so the
      // warning icon and banner both appear.
      cy.interceptK8sList(
        { model: NotebookModel, ns: 'test-project' },
        mockK8sResourceList([
          mockNotebookK8sResource({
            displayName: 'Test Notebook',
            hardwareProfileName: 'kueue-profile',
            hardwareProfileNamespace: 'opendatahub',
          }),
        ]),
      );
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      cy.wait('@hardwareProfiles');
      cy.wait('@getLocalQueues');

      editSpawnerPage.findLocalQueueMissingIcon().scrollIntoView().should('be.visible').click();
      editSpawnerPage
        .findLocalQueueMissingPopoverBody()
        .should('be.visible')
        .then(($body) => {
          expect($body.closest('#workbench-spawner-page')).to.have.length(0);
        });
    });

    it('does not show LQ warning when the referenced local queue exists', () => {
      setupKueueIntercepts({ localQueueExists: true });
      projectDetails.visit('test-project');
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');
      cy.wait('@getLocalQueues');

      createSpawnerPage.findLocalQueueMissingWarning().should('not.exist');
    });
  });

  describe('DRA claim template in the expanded workbench row', () => {
    const draProfile = mockHardwareProfile({
      name: 'dra-profile',
      displayName: 'DRA Profile',
      dra: { resourceClaimTemplateName: 'single-mig-partition' },
      annotations: {
        'opendatahub.io/resource-claim-description':
          'Requests one partitioned GPU device for the workload.',
      },
    });

    const initDRAIntercepts = (hardwareProfileName: string, hardwareProfileDRA = true) => {
      initIntercepts({ hardwareProfileDRA });
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([...mockGlobalScopedHardwareProfiles, draProfile]),
      );
      cy.interceptK8sList(
        { model: NotebookModel, ns: 'test-project' },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName,
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );
      cy.intercept({ pathname: /\/apis\/resource\.k8s\.io\// }, { statusCode: 404, body: {} }).as(
        'resourceClaimRequest',
      );
    };

    it('should show the claim template and description of the bound DRA hardware profile', () => {
      initDRAIntercepts('dra-profile');

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      const notebookRow = workbenchPage.getNotebookRow('Test Notebook');
      notebookRow.findExpansionButton().click();

      notebookRow
        .findHardwareProfileDRADetails()
        .should('contain.text', 'Claim template')
        .and('contain.text', 'Tech Preview')
        .and('not.contain.text', 'Device requests');
      notebookRow.findHardwareProfileDRATemplate().should('have.text', 'single-mig-partition');
      notebookRow
        .findHardwareProfileDRADetails()
        .should('not.contain.text', 'Requests one partitioned GPU device for the workload.');
      notebookRow
        .findLimitsDetails()
        .should('contain.text', 'Requests')
        .and('contain.text', 'Claim template');

      notebookRow.findHardwareProfileDRAResourceNameButton().click();
      hardwareProfileSection
        .findDRAResourceDescription()
        .should('contain.text', 'Requests one partitioned GPU device for the workload.');
      cy.testA11y();
      cy.get('@resourceClaimRequest.all').should('have.length', 0);
    });

    it('should not show the claim template of the bound DRA hardware profile when DRA hardware profiles are disabled', () => {
      initDRAIntercepts('dra-profile', false);

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      const notebookRow = workbenchPage.getNotebookRow('Test Notebook');
      notebookRow.findHardwareProfileColumn().should('contain.text', 'DRA Profile');
      notebookRow.findExpansionButton().click();

      notebookRow.findLimitsDetails().should('contain.text', 'Limits');
      notebookRow.findHardwareProfileDRADetails().should('not.exist');
      notebookRow.findLimitsDetails().should('not.contain.text', 'Claim template');
      notebookRow.findLimitsDetails().should('not.contain.text', 'Tech Preview');
      cy.testA11y();
      cy.get('@resourceClaimRequest.all').should('have.length', 0);
    });

    it('should not show DRA details for a non-DRA hardware profile', () => {
      initDRAIntercepts('small-profile');

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      const notebookRow = workbenchPage.getNotebookRow('Test Notebook');
      notebookRow.findExpansionButton().click();

      notebookRow.findLimitsDetails().should('contain.text', 'Limits');
      notebookRow.findHardwareProfileDRADetails().should('not.exist');
      cy.get('@resourceClaimRequest.all').should('have.length', 0);
    });
  });

  describe('DRA hardware profiles whose claim template is missing from the project', () => {
    const missingTemplateText =
      'The claim template single-mig-partition does not exist in this project. Ask your administrator to create it, or select a different hardware profile.';

    const initClaimTemplateIntercepts = () => {
      initIntercepts({ hardwareProfileDRA: true });
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          ...mockGlobalScopedHardwareProfiles,
          mockHardwareProfile({
            name: 'dra-missing-template',
            displayName: 'DRA Missing Template',
            dra: { resourceClaimTemplateName: 'single-mig-partition' },
          }),
          mockHardwareProfile({
            name: 'dra-existing-template',
            displayName: 'DRA Existing Template',
            dra: { resourceClaimTemplateName: 'single-gpu' },
          }),
        ]),
      ).as('hardwareProfiles');
      cy.interceptK8sList(
        { model: ResourceClaimTemplateModel, ns: 'test-project' },
        mockK8sResourceList([mockResourceClaimTemplate({ name: 'single-gpu' })]),
      ).as('resourceClaimTemplates');
    };

    it('should disable a DRA hardware profile whose claim template does not exist in the project', () => {
      initClaimTemplateIntercepts();

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');
      cy.wait('@resourceClaimTemplates');

      hardwareProfileSection.findSelect().click();
      hardwareProfileSection
        .findProfileOption(/DRA Missing Template/)
        .should('have.attr', 'aria-disabled', 'true')
        .and('contain.text', 'Claim template: single-mig-partition');
      hardwareProfileSection
        .findProfileOptionClaimTemplateMissingIcon(/DRA Missing Template/)
        .should('exist');
      hardwareProfileSection.findProfileOption(/DRA Missing Template/).trigger('mouseenter');
      hardwareProfileSection.findTooltip().should('contain.text', missingTemplateText);
      hardwareProfileSection.findProfileOption(/DRA Missing Template/).trigger('mouseleave');
      hardwareProfileSection.findTooltip().should('not.exist');

      hardwareProfileSection
        .findProfileOption(/DRA Existing Template/)
        .should('not.have.attr', 'aria-disabled');
      hardwareProfileSection
        .findProfileOptionClaimTemplateMissingIcon(/DRA Existing Template/)
        .should('not.exist');
      hardwareProfileSection.selectProfileContaining('DRA Existing Template');
      hardwareProfileSection.findSelect().should('contain.text', 'DRA Existing Template');
      cy.testA11y();
    });

    it('should block creating a workbench with a newly selected DRA hardware profile once its claim template is removed', () => {
      initClaimTemplateIntercepts();

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');
      cy.wait('@resourceClaimTemplates');

      createSpawnerPage.k8sNameDescription.findDisplayNameInput().fill('test-workbench');
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.selectProfileContaining('DRA Existing Template');
      hardwareProfileSection.findClaimTemplateMissingError().should('not.exist');
      createSpawnerPage.findSubmitButton().should('be.enabled');

      cy.wsK8s(
        'DELETED',
        ResourceClaimTemplateModel,
        mockResourceClaimTemplate({ name: 'single-gpu' }),
      );

      hardwareProfileSection
        .findClaimTemplateMissingError()
        .should(
          'contain.text',
          'The claim template single-gpu does not exist in this project. Ask your administrator to create it, or select a different hardware profile.',
        );
      createSpawnerPage.findSubmitButton().should('be.disabled');
      cy.testA11y();

      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.selectProfileContaining('Small Profile');
      hardwareProfileSection.findClaimTemplateMissingError().should('not.exist');
      createSpawnerPage.findSubmitButton().should('be.enabled');
    });

    it('should keep the assigned DRA hardware profile selected with a warning when its claim template is missing', () => {
      initClaimTemplateIntercepts();
      cy.interceptK8sList(
        { model: NotebookModel, ns: 'test-project' },
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'dra-missing-template',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      cy.wait('@resourceClaimTemplates');

      hardwareProfileSection.findSelect().should('contain.text', 'DRA Missing Template');
      cy.testA11y();
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection
        .findProfileOption(/DRA Missing Template/)
        .should('not.have.attr', 'aria-disabled');
      hardwareProfileSection
        .findProfileOptionClaimTemplateMissingIcon(/DRA Missing Template/)
        .should('exist');
      hardwareProfileSection.findProfileOption(/DRA Missing Template/).trigger('mouseenter');
      hardwareProfileSection.findTooltip().should('contain.text', missingTemplateText);
    });
  });

  describe('DRA hardware profiles when DRA hardware profile selection is disabled', () => {
    it('should not offer DRA hardware profiles and should lock an assigned DRA hardware profile', () => {
      initIntercepts();
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          ...mockGlobalScopedHardwareProfiles,
          mockHardwareProfile({
            name: 'dra-profile',
            displayName: 'DRA Profile',
            dra: { resourceClaimTemplateName: 'single-gpu' },
          }),
        ]),
      ).as('hardwareProfiles');
      cy.interceptK8sList(
        { model: ResourceClaimTemplateModel, ns: 'test-project' },
        mockK8sResourceList([mockResourceClaimTemplate({ name: 'single-gpu' })]),
      );

      projectDetails.visit(projectName);
      projectDetails.findSectionTab('workbenches').click();
      workbenchPage.findCreateButton().click();
      cy.wait('@hardwareProfiles');

      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.findProfileOption(/Small Profile/).should('exist');
      hardwareProfileSection.findProfileOption(/DRA Profile/).should('not.exist');
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.findProfileList().should('not.exist');
      cy.testA11y();

      cy.interceptK8sList(
        NotebookModel,
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'dra-profile',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      hardwareProfileSection.findSelect().should('contain.text', 'DRA Profile');
      hardwareProfileSection.findDRALockedMessage().should('exist');
      hardwareProfileSection.findCustomizeSection().should('not.exist');
      cy.testA11y();
    });

    it('should not show the claim template of an assigned DRA hardware profile', () => {
      initIntercepts();
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          ...mockGlobalScopedHardwareProfiles,
          mockHardwareProfile({
            name: 'dra-profile',
            displayName: 'DRA Profile',
            dra: { resourceClaimTemplateName: 'single-gpu' },
          }),
        ]),
      );
      cy.interceptK8sList(
        NotebookModel,
        mockK8sResourceList([
          mockNotebookK8sResource({
            hardwareProfileName: 'dra-profile',
            hardwareProfileNamespace: 'opendatahub',
            displayName: 'Test Notebook',
          }),
        ]),
      );
      cy.interceptK8sList(
        PVCModel,
        mockK8sResourceList([mockPVCK8sResource({ name: 'test-notebook' })]),
      );

      editSpawnerPage.visit('test-notebook');
      hardwareProfileSection.findSelect().should('contain.text', 'DRA Profile');
      hardwareProfileSection.findSection().should('not.contain.text', 'Claim template');

      hardwareProfileSection.findDetailsPopover().click();
      hardwareProfileSection.findDetails().should('exist');
      hardwareProfileSection.findDRADetails().should('not.exist');
      hardwareProfileSection.findDetails().should('not.contain.text', 'Claim template');
      hardwareProfileSection.findDetails().should('not.contain.text', 'Tech Preview');
      hardwareProfileSection.findDetailsPopover().click();
      hardwareProfileSection.findDetails().should('not.exist');

      hardwareProfileSection.findSelect().click();
      hardwareProfileSection
        .findProfileOption(/DRA Profile/)
        .should('not.contain.text', 'Claim template');
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.findProfileList().should('not.exist');
      cy.testA11y();
    });
  });
});
