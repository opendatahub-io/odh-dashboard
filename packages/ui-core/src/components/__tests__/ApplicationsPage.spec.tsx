import * as React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import ApplicationsPage from '../ApplicationsPage';

describe('ApplicationsPage', () => {
  it('renders loaded content in a labelled scroll region with a sibling footer', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded
        empty={false}
        footer={<button type="button">Create</button>}
        scrollableContentId="resource-form"
        scrollableContentAriaLabel="Resource configuration"
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    const content = screen.getByRole('region', { name: 'Resource configuration' });
    const footer = screen.getByRole('contentinfo');

    expect(content).toHaveAttribute('id', 'resource-form');
    expect(content).toContainElement(screen.getByText('Form fields'));
    expect(footer).toContainElement(screen.getByRole('button', { name: 'Create' }));
    expect(content.compareDocumentPosition(footer)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('uses the default label for footer-backed content', () => {
    render(
      <ApplicationsPage loaded empty={false} footer={<div>Actions</div>}>
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByRole('region', { name: 'Form content' })).toBeInTheDocument();
  });

  it('suppresses the footer while content is loading', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded={false}
        empty={false}
        footer={<button type="button">Create</button>}
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('loading-empty-state')).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('suppresses the footer for empty content', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded
        empty
        footer={<button type="button">Create</button>}
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByText('No Components Found')).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('suppresses the footer on load errors', () => {
    render(
      <ApplicationsPage
        title="Create resource"
        loaded
        empty={false}
        loadError={new Error('boom')}
        footer={<button type="button">Create</button>}
      >
        <div>Form fields</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('error-empty-state')).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('should render subtitle when provided', () => {
    render(
      <ApplicationsPage title="Governance resource" subtitle="Subscription" loaded empty={false}>
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('app-page-subtitle')).toBeInTheDocument();
    expect(screen.getByTestId('app-page-subtitle')).toHaveTextContent('Subscription');
    expect(screen.getByTestId('app-page-title')).toHaveTextContent('Governance resource');
  });

  it('should not render subtitle when absent', () => {
    render(
      <ApplicationsPage title="Governance resource" loaded empty={false}>
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.queryByTestId('app-page-subtitle')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-page-title')).toBeInTheDocument();
  });

  it('should render subtitle together with subtext and description', () => {
    render(
      <ApplicationsPage
        title="Details page"
        subtitle="Authorization policy"
        subtext={<span>Subtext content</span>}
        description={<span>Description content</span>}
        loaded
        empty={false}
      >
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('app-page-subtitle')).toHaveTextContent('Authorization policy');
    expect(screen.getByText('Subtext content')).toBeInTheDocument();
    expect(screen.getByTestId('app-page-description')).toHaveTextContent('Description content');
  });

  it('should hide header when noHeader is true even with subtitle and sticky', () => {
    render(
      <ApplicationsPage
        title="Hidden header"
        subtitle="Subscription"
        isHeaderSticky
        noHeader
        loaded
        empty={false}
      >
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.queryByTestId('app-page-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('app-page-title')).not.toBeInTheDocument();
    expect(screen.queryByTestId('app-page-subtitle')).not.toBeInTheDocument();
  });

  it('should hide title when noTitle is true but still show subtitle', () => {
    render(
      <ApplicationsPage title="Hidden title" subtitle="Subscription" noTitle loaded empty={false}>
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.queryByTestId('app-page-title')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-page-subtitle')).toHaveTextContent('Subscription');
    expect(screen.getByTestId('app-page-header')).toBeInTheDocument();
  });

  it('should render header inside a sticky PageGroup when isHeaderSticky is true', () => {
    const { container } = render(
      <ApplicationsPage
        title="Sticky header"
        subtitle="Subscription"
        isHeaderSticky
        loaded
        empty={false}
      >
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('app-page-header')).toBeInTheDocument();
    expect(screen.getByTestId('app-page-subtitle')).toBeInTheDocument();
    // PageGroup renders a section with PF page group classes; verify sticky variant is present
    const pageGroup = container.querySelector('.pf-v6-c-page__main-group');
    expect(pageGroup).toBeInTheDocument();
    expect(pageGroup).toHaveClass('pf-m-sticky-top');
    // isFilled false prevents the header from expanding into spare vertical space
    expect(pageGroup).not.toHaveClass('pf-m-fill');
  });

  it('should render header inside a non-sticky FlexItem when isHeaderSticky is false', () => {
    const { container } = render(
      <ApplicationsPage title="Non-sticky header" subtitle="Subscription" loaded empty={false}>
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('app-page-header')).toBeInTheDocument();
    const pageGroup = container.querySelector('.pf-v6-c-page__main-group');
    expect(pageGroup).not.toBeInTheDocument();
  });

  it('should not apply sticky behavior when noHeader is true', () => {
    const { container } = render(
      <ApplicationsPage
        title="No header"
        subtitle="Subscription"
        isHeaderSticky
        noHeader
        loaded
        empty={false}
      >
        <div>Body</div>
      </ApplicationsPage>,
    );

    expect(screen.queryByTestId('app-page-header')).not.toBeInTheDocument();
    const pageGroup = container.querySelector('.pf-v6-c-page__main-group');
    expect(pageGroup).not.toBeInTheDocument();
  });

  it('should render sticky header with subtitle for governance details pages', () => {
    render(
      <ApplicationsPage
        title="Premium Team Subscription"
        subtitle="Subscription"
        isHeaderSticky
        loaded
        empty={false}
      >
        <div>Subscription details content</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('app-page-title')).toHaveTextContent('Premium Team Subscription');
    expect(screen.getByTestId('app-page-subtitle')).toHaveTextContent('Subscription');
    expect(screen.getByText('Subscription details content')).toBeInTheDocument();
  });

  it('should render sticky header with authorization policy subtitle', () => {
    render(
      <ApplicationsPage
        title="Premium Team Policy"
        subtitle="Authorization policy"
        isHeaderSticky
        loaded
        empty={false}
      >
        <div>Policy details content</div>
      </ApplicationsPage>,
    );

    expect(screen.getByTestId('app-page-title')).toHaveTextContent('Premium Team Policy');
    expect(screen.getByTestId('app-page-subtitle')).toHaveTextContent('Authorization policy');
  });
});
