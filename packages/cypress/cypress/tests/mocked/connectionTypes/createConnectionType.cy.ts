import {
  mockConnectionTypeConfigMap,
  mockConnectionTypeConfigMapObj,
} from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { toConnectionTypeConfigMap } from '@odh-dashboard/k8s-core';
import type { ConnectionTypeField } from '@odh-dashboard/k8s-core';
import { asProductAdminUser } from '../../../utils/mockUsers';
import { createConnectionTypePage } from '../../../pages/connectionTypes';

describe('create', () => {
  beforeEach(() => {
    asProductAdminUser();

    cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
    cy.interceptOdh('GET /api/connection-types', [
      mockConnectionTypeConfigMap({
        displayName: 'URI - v1',
        name: 'uri-v1',
        category: ['existing-category'],
        fields: [
          {
            type: 'uri',
            name: 'URI field test',
            envVar: 'URI',
            required: true,
            properties: {},
          },
        ],
      }),
    ]);
  });

  it('Can create connection type', () => {
    const categorySection = createConnectionTypePage.getCategorySection();
    createConnectionTypePage.visitCreatePage();

    createConnectionTypePage.findConnectionTypeName().should('exist');
    createConnectionTypePage.findConnectionTypeDesc().should('exist');
    createConnectionTypePage.findConnectionTypeEnableCheckbox().should('exist');
    createConnectionTypePage.findConnectionTypePreviewToggle().should('exist');

    createConnectionTypePage.findConnectionTypeName().should('have.value', '');
    createConnectionTypePage.findSubmitButton().should('be.disabled');

    createConnectionTypePage.findConnectionTypeName().type('hello');
    categorySection.findCategoryTable();
    categorySection.findMultiGroupSelectButton('existing-category').should('exist');
    categorySection.findMultiGroupSelectButton('Object-storage').click();
    createConnectionTypePage.findSubmitButton().should('be.enabled');

    categorySection.findMultiGroupInput().type('Database');
    categorySection.findMultiGroupSelectButton('Database').click();

    categorySection.findMultiGroupInput().type('New category');

    categorySection.findMultiGroupSelectButton('New-category').click();
    categorySection.findChipItem('New category').should('exist');
    categorySection.findMultiGroupInput().type('{esc}');

    createConnectionTypePage
      .findModelServingCompatibleTypeDropdown()
      .findDropdownItem('URI')
      .click();
    createConnectionTypePage.findCompatibleModelServingTypesAlert().should('exist');
    createConnectionTypePage.getFieldsTableRow(0).findSectionHeading().should('exist');
    createConnectionTypePage
      .getFieldsTableRow(1)
      .findName()
      .should('contain.text', 'URI field test');

    createConnectionTypePage.findSubmitButton().should('be.enabled');
  });

  it('Shows creation error message when creation fails', () => {
    cy.interceptOdh('POST /api/connection-types', {
      success: false,
      error: 'returned error message',
    });
    const categorySection = createConnectionTypePage.getCategorySection();
    createConnectionTypePage.visitCreatePage();

    createConnectionTypePage.findConnectionTypeName().should('have.value', '');
    createConnectionTypePage.findSubmitButton().should('be.disabled');

    createConnectionTypePage.findConnectionTypeName().type('hello');
    categorySection.findCategoryTable();
    categorySection.findMultiGroupSelectButton('Object-storage').click();
    createConnectionTypePage.findSubmitButton().should('be.enabled').click();

    createConnectionTypePage.findFooterError().should('contain.text', 'returned error message');
  });

  it('Shows user-friendly error message when connection type name already exists', () => {
    cy.interceptOdh('POST /api/connection-types', {
      success: false,
      error: 'Unable to add connection type: configmaps "existing-name" already exists.',
    });
    const categorySection = createConnectionTypePage.getCategorySection();
    createConnectionTypePage.visitCreatePage();

    createConnectionTypePage.findConnectionTypeName().type('existing-name');
    categorySection.findCategoryTable();
    categorySection.findMultiGroupSelectButton('Object-storage').click();
    createConnectionTypePage.findSubmitButton().should('be.enabled').click();

    createConnectionTypePage
      .findFooterError()
      .should(
        'contain.text',
        'A connection type with this name already exists. Please choose a different name.',
      );
    createConnectionTypePage.findFooterError().should('not.contain.text', 'configmaps');
  });

  it('portals the model serving template menu outside the form scroll region', () => {
    cy.viewport(1280, 400);
    cy.interceptOdh('GET /api/connection-types', [
      mockConnectionTypeConfigMap({
        displayName: 'URI - v1',
        name: 'uri-v1',
        fields: [{ type: 'uri', name: 'URI field', envVar: 'URI', required: true, properties: {} }],
      }),
      mockConnectionTypeConfigMap({
        displayName: 'S3',
        name: 's3',
        fields: [
          {
            type: 'short-text',
            name: 'Access key',
            envVar: 'AWS_ACCESS_KEY_ID',
            required: true,
            properties: {},
          },
        ],
      }),
      mockConnectionTypeConfigMap({
        displayName: 'OCI - v1',
        name: 'oci-v1',
        fields: [
          {
            type: 'short-text',
            name: 'Registry host',
            envVar: 'OCI_HOST',
            required: true,
            properties: {},
          },
        ],
      }),
    ]);
    createConnectionTypePage.visitCreatePage();

    // Pin the template toggle near the bottom of the short scroll region, as when the Fields
    // section sits midway down a short form, so the menu has to open across the boundary.
    cy.get('.pf-v6-c-page__main-section.pf-m-overflow-scroll').then(($scroll) => {
      createConnectionTypePage.findModelServingCompatibleTypeDropdown().then(($toggle) => {
        const scroll = $scroll[0];
        scroll.scrollTop = 0;
        const regionBottom = scroll.getBoundingClientRect().bottom;
        const toggleBottomAtTop = $toggle[0].getBoundingClientRect().bottom;
        scroll.scrollTop = Math.max(0, toggleBottomAtTop - (regionBottom - 40));
      });
    });
    createConnectionTypePage
      .findModelServingCompatibleTypeDropdown()
      .click({ scrollBehavior: false });

    createConnectionTypePage
      .findModelServingCompatibleTypeDropdown()
      .findDropdownItem('OCI compliant registry')
      .should('be.visible')
      .and(($el) => {
        expect($el.closest('.pf-m-overflow-scroll')).to.have.length(
          0,
          'template menu is portaled outside the form scroll region',
        );
      });
  });

  it('redirect from v2 to v3 route', () => {
    cy.visitWithLogin('/connectionTypes/create');
    cy.findAllByText('Create connection type').should('exist');
    cy.url().should('include', '/settings/environment-setup/connection-types/create');
  });
});

describe('duplicate', () => {
  const existing = mockConnectionTypeConfigMapObj({ name: 'existing' });

  beforeEach(() => {
    asProductAdminUser();

    cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
    cy.interceptOdh(
      'GET /api/connection-types/:name',
      { path: { name: 'existing' } },
      mockConnectionTypeConfigMap({ name: 'existing' }),
    );
  });

  it('Prefill details from existing connection', () => {
    createConnectionTypePage.visitDuplicatePage('existing');

    createConnectionTypePage.findSubmitButton().should('be.enabled');
    createConnectionTypePage
      .findConnectionTypeName()
      .should(
        'have.value',
        `Copy of ${
          existing.metadata.annotations?.['openshift.io/display-name'] || existing.metadata.name
        }`,
      );
    createConnectionTypePage
      .findConnectionTypeDesc()
      .should('have.value', existing.metadata.annotations?.['openshift.io/description']);
    createConnectionTypePage.findConnectionTypeEnableCheckbox().should('be.checked');
  });

  it('Prefill fields table from existing connection', () => {
    createConnectionTypePage.visitDuplicatePage('existing');

    createConnectionTypePage
      .findAllFieldsTableRows()
      .should('have.length', existing.data?.fields?.length);

    // Row 0 - Section
    const row0 = createConnectionTypePage.getFieldsTableRow(0);
    row0.findName().should('contain.text', 'Short text');
    row0.findSectionHeading().should('exist');

    // Row 1 - Short text field
    const row1 = createConnectionTypePage.getFieldsTableRow(1);
    row1.findName().should('contain.text', 'Short text 1');
    row1.findType().should('have.text', 'Text - Short');
    row1.findDefault().should('have.text', '-');
    row1.findRequired().should('not.be.checked');

    // Row 2 - Short text field
    const row2 = createConnectionTypePage.getFieldsTableRow(2);
    row2.findName().should('contain.text', 'Short text 2');
    row2.findType().should('have.text', 'Text - Short');
    row2.findDefault().should('have.text', 'This is the default value');
    row2.findRequired().should('be.checked');
  });

  it('redirect from v2 to v3 route', () => {
    cy.visitWithLogin('/connectionTypes/duplicate/existing');
    cy.findAllByText('Create connection type').should('exist');
    cy.url().should('include', '/settings/environment-setup/connection-types/duplicate/existing');
  });
});

describe('edit', () => {
  const existing = mockConnectionTypeConfigMapObj({
    name: 'existing',
    fields: [
      {
        type: 'section',
        name: 'header1',
      },
      {
        type: 'short-text',
        name: 'field1',
        envVar: 'short_text_1',
        required: false,
        properties: {},
      },
      {
        type: 'short-text',
        name: 'field2',
        envVar: 'short_text_2',
        required: true,
        properties: {},
      },
    ] as ConnectionTypeField[],
  });

  beforeEach(() => {
    asProductAdminUser();

    cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
  });

  it('should duplicate connection into create page', () => {
    cy.interceptOdh(
      'GET /api/connection-types/:name',
      { path: { name: 'existing' } },
      toConnectionTypeConfigMap(existing),
    );
    createConnectionTypePage.visitEditPage('existing');

    createConnectionTypePage.findConnectionTypeName().should('have.value', 'existing');
    createConnectionTypePage.findConnectionTypeDesc().fill('new description');
    createConnectionTypePage.findDuplicateConnectionTypeButton().click();

    cy.url().should('include', '/connection-types/duplicate/existing');

    createConnectionTypePage.findConnectionTypeName().should('have.value', 'Copy of existing');
    createConnectionTypePage.findConnectionTypeDesc().should('have.value', 'new description');
  });

  it('Drag and drop field rows in table', () => {
    cy.interceptOdh(
      'GET /api/connection-types/:name',
      { path: { name: 'existing' } },
      toConnectionTypeConfigMap(existing),
    );
    createConnectionTypePage.visitEditPage('existing');

    createConnectionTypePage.findSubmitButton().should('be.disabled');

    createConnectionTypePage.getFieldsTableRow(0).findName().should('contain.text', 'header1');
    createConnectionTypePage.getFieldsTableRow(1).findName().should('contain.text', 'field1');
    createConnectionTypePage.getFieldsTableRow(2).findName().should('contain.text', 'field2');

    createConnectionTypePage.getFieldsTableRow(0).dragToIndex(2);

    createConnectionTypePage.getFieldsTableRow(0).findName().should('contain.text', 'field1');
    createConnectionTypePage.getFieldsTableRow(1).findName().should('contain.text', 'field2');
    createConnectionTypePage.getFieldsTableRow(2).findName().should('contain.text', 'header1');

    createConnectionTypePage.getFieldsTableRow(1).dragToIndex(0);

    createConnectionTypePage.getFieldsTableRow(0).findName().should('contain.text', 'field2');
    createConnectionTypePage.getFieldsTableRow(1).findName().should('contain.text', 'field1');
    createConnectionTypePage.getFieldsTableRow(2).findName().should('contain.text', 'header1');

    createConnectionTypePage.findSubmitButton().should('be.enabled');
  });

  it('Move field to section modal', () => {
    cy.interceptOdh(
      'GET /api/connection-types/:name',
      { path: { name: 'existing' } },
      mockConnectionTypeConfigMap({
        fields: [
          {
            type: 'short-text',
            name: 'field1',
            envVar: 'short_text_1',
            properties: {},
          },
          {
            type: 'section',
            name: 'header1',
          },
          {
            type: 'short-text',
            name: 'field2',
            envVar: 'short_text_2',
            properties: {},
          },
          {
            type: 'section',
            name: 'header2',
          },
          {
            type: 'short-text',
            name: 'field3',
            envVar: 'short_text_3',
            properties: {},
          },
        ],
      }),
    );
    createConnectionTypePage.visitEditPage('existing');
    createConnectionTypePage.shouldHaveTableRowNames([
      'field1',
      'header1',
      'field2',
      'header2',
      'field3',
    ]);

    createConnectionTypePage
      .getFieldsTableRow(4)
      .findKebabAction('Move to section heading')
      .click();
    // move to default which is the first section
    cy.findByTestId('section-heading-select').should('be.disabled');
    cy.findByTestId('modal-submit-button').click();
    createConnectionTypePage.shouldHaveTableRowNames([
      'field1',
      'header1',
      'field3',
      'field2',
      'header2',
    ]);

    createConnectionTypePage
      .getFieldsTableRow(0)
      .findKebabAction('Move to section heading')
      .click();
    cy.findByTestId('section-heading-select').click();
    cy.findByTestId('section-heading-select').findSelectOption('header2').click();
    cy.findByTestId('modal-submit-button').click();
    createConnectionTypePage.shouldHaveTableRowNames([
      'header1',
      'field3',
      'field2',
      'header2',
      'field1',
    ]);
  });

  it('redirect from v2 to v3 route', () => {
    cy.interceptOdh(
      'GET /api/connection-types/:name',
      { path: { name: 'existing' } },
      toConnectionTypeConfigMap(existing),
    );
    cy.visitWithLogin('/connectionTypes/edit/existing');
    cy.findAllByText('Edit connection type').should('exist');
    cy.url().should('include', '/settings/environment-setup/connection-types/edit/existing');
  });
});
