import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import {
  Dropdown,
  DropdownItem,
  DropdownList,
  ExpandableSection,
  MenuToggle,
} from '@patternfly/react-core';
import '@testing-library/jest-dom';
import ContentModal, { ButtonAction } from '../ContentModal';
import { useModalMenuContext } from '../ModalMenuContext';

const MenuContextProbe: React.FC = () => {
  const menuContext = useModalMenuContext();
  const [targetId, setTargetId] = React.useState('');
  React.useLayoutEffect(() => {
    setTargetId(menuContext?.getMenuAppendTo().id ?? '');
  }, [menuContext]);
  return <span data-testid="menu-target">{targetId}</span>;
};

const ModalDropdown: React.FC = () => {
  const [isOpen, setIsOpen] = React.useState(true);
  const menuContext = useModalMenuContext();
  return (
    <Dropdown
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      popperProps={{ appendTo: menuContext?.getMenuAppendTo }}
      toggle={(toggleRef) => (
        <MenuToggle ref={toggleRef} isExpanded={isOpen} data-testid="menu-toggle">
          Options
        </MenuToggle>
      )}
    >
      <DropdownList>
        <DropdownItem>Option</DropdownItem>
      </DropdownList>
    </Dropdown>
  );
};

describe('ContentModal', () => {
  const mockOnClose = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    mockOnClose.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should render a button without a variant as primary (default)', () => {
    const buttonActions: ButtonAction[] = [
      {
        label: 'No Variant Button',
        onClick: jest.fn(),
        // variant is intentionally not specified
        dataTestId: 'no-variant-button',
      },
    ];

    render(
      <ContentModal
        onClose={mockOnClose}
        title="Test Modal"
        contents={<div>Test content</div>}
        buttonActions={buttonActions}
      />,
    );

    const button = screen.getByTestId('no-variant-button');
    expect(button).toBeInTheDocument();
    expect(button).toHaveTextContent('No Variant Button');
    // PatternFly Button defaults to 'primary' variant when none is specified
    expect(button).toHaveClass('pf-m-primary');
  });

  it('should render buttons with explicit variants correctly', () => {
    const buttonActions: ButtonAction[] = [
      {
        label: 'Primary Button',
        onClick: jest.fn(),
        variant: 'primary',
        dataTestId: 'primary-button',
      },
      {
        label: 'Secondary Button',
        onClick: jest.fn(),
        variant: 'secondary',
        dataTestId: 'secondary-button',
      },
      {
        label: 'Link Button',
        onClick: jest.fn(),
        variant: 'link',
        dataTestId: 'link-button',
      },
      {
        label: 'Danger Button',
        onClick: jest.fn(),
        variant: 'danger',
        dataTestId: 'danger-button',
      },
    ];

    render(
      <ContentModal
        onClose={mockOnClose}
        title="Test Modal"
        contents={<div>Test content</div>}
        buttonActions={buttonActions}
      />,
    );

    expect(screen.getByTestId('primary-button')).toHaveClass('pf-m-primary');
    expect(screen.getByTestId('secondary-button')).toHaveClass('pf-m-secondary');
    expect(screen.getByTestId('link-button')).toHaveClass('pf-m-link');
    expect(screen.getByTestId('danger-button')).toHaveClass('pf-m-danger');
  });

  it('should render with string title', () => {
    render(
      <ContentModal
        onClose={mockOnClose}
        title="String Title"
        contents={<div>Test content</div>}
      />,
    );

    expect(screen.getByText('String Title')).toBeInTheDocument();
  });

  it('should render with ReactNode title', () => {
    render(
      <ContentModal
        onClose={mockOnClose}
        title={<span data-testid="custom-title">Custom Title Node</span>}
        contents={<div>Test content</div>}
      />,
    );

    expect(screen.getByTestId('custom-title')).toBeInTheDocument();
    expect(screen.getByText('Custom Title Node')).toBeInTheDocument();
  });

  it('should render description when provided', () => {
    render(
      <ContentModal
        onClose={mockOnClose}
        title="Test Modal"
        description="This is a description"
        contents={<div>Test content</div>}
      />,
    );

    expect(screen.getByText('This is a description')).toBeInTheDocument();
  });

  it.each([
    ['content', <div key="content">Test content</div>, true],
    ['null', null, false],
    ['undefined', undefined, false],
  ])(
    'should render the modal body only when contents are provided (%s)',
    (_, contents, hasBody) => {
      render(
        <ContentModal
          onClose={mockOnClose}
          title="Test Modal"
          bodyLabel="Modal body"
          contents={contents}
          buttonActions={[{ label: 'Close', onClick: jest.fn(), dataTestId: 'close-button' }]}
        />,
      );

      expect(screen.getByText('Test Modal')).toBeInTheDocument();
      expect(screen.getByTestId('close-button')).toBeInTheDocument();
      if (hasBody) {
        expect(screen.getByLabelText('Modal body')).toBeInTheDocument();
      } else {
        expect(screen.queryByLabelText('Modal body')).not.toBeInTheDocument();
      }
    },
  );

  it('should render titleIconVariant when provided', () => {
    render(
      <ContentModal
        onClose={mockOnClose}
        title="Warning Modal"
        titleIconVariant="warning"
        contents={<div>Test content</div>}
      />,
    );

    // The warning icon should be rendered in the modal header
    const header = screen.getByTestId('generic-modal-header');
    expect(header).toBeInTheDocument();
  });

  it('should wrap long titles when wrapTitle is set', () => {
    const longTitle = 'Remove Red Hat OpenShift AI administrator group?';
    render(
      <ContentModal
        onClose={mockOnClose}
        title={longTitle}
        titleIconVariant="warning"
        wrapTitle
        variant="small"
        contents={<div>Test content</div>}
      />,
    );

    expect(screen.getByTestId('content-modal')).toHaveClass('odh-content-modal--wrap-title');
    expect(screen.getByText(longTitle)).toBeInTheDocument();
  });

  it('should open by default and render no dialog when isOpen is false', () => {
    const { rerender } = render(
      <ContentModal title="Test Modal" onClose={mockOnClose} isOpen={false} />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    rerender(<ContentModal title="Test Modal" onClose={mockOnClose} />);
    expect(screen.getByRole('dialog', { name: 'Test Modal' })).toBeInTheDocument();
  });

  it('should render children in the modal body, with contents taking precedence', () => {
    const { rerender } = render(
      <ContentModal title="Test Modal" onClose={mockOnClose} bodyLabel="Modal body">
        Child content
      </ContentModal>,
    );
    expect(screen.getByLabelText('Modal body')).toHaveTextContent('Child content');
    expect(screen.getByLabelText('Modal body')).toHaveClass('odh-modal__content-height');

    rerender(
      <ContentModal
        title="Test Modal"
        onClose={mockOnClose}
        bodyLabel="Modal body"
        contents="Contents prop"
      >
        Child content
      </ContentModal>,
    );
    expect(screen.getByLabelText('Modal body')).toHaveTextContent('Contents prop');
    expect(screen.queryByText('Child content')).not.toBeInTheDocument();
  });

  it('should provide the focus-trap element containing the dialog as the menu target', () => {
    render(
      <ContentModal title="Test Modal" onClose={mockOnClose}>
        <MenuContextProbe />
      </ContentModal>,
    );
    const id = screen.getByTestId('menu-target').textContent;
    expect(id).toBeTruthy();
    expect(document.getElementById(id)).toContainElement(screen.getByRole('dialog'));
  });

  it('should return undefined menu context outside ContentModal', () => {
    const { result } = renderHook(useModalMenuContext);
    expect(result.current).toBeUndefined();
  });

  it.each(['default', 'typeahead'] as const)(
    'should leave the modal open on Escape with an expanded %s menu toggle',
    (variant) => {
      const { rerender } = render(
        <ContentModal title="Test Modal" onClose={mockOnClose}>
          <MenuToggle variant={variant} isExpanded>
            Options
          </MenuToggle>
        </ContentModal>,
      );
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(mockOnClose).not.toHaveBeenCalled();

      rerender(
        <ContentModal title="Test Modal" onClose={mockOnClose}>
          <MenuToggle variant={variant} isExpanded={false}>
            Options
          </MenuToggle>
        </ContentModal>,
      );
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    },
  );

  it('should close an actual dropdown on the first Escape and the modal on the second', () => {
    render(
      <ContentModal title="Test Modal" onClose={mockOnClose}>
        <ModalDropdown />
      </ContentModal>,
    );
    const toggle = screen.getByTestId('menu-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(mockOnClose).not.toHaveBeenCalled();

    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('should close on Escape when an expanded section is not a menu', () => {
    render(
      <ContentModal title="Test Modal" onClose={mockOnClose}>
        <ExpandableSection isExpanded toggleText="Details">
          Expanded content
        </ExpandableSection>
      </ContentModal>,
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('should replace default Escape behavior with the caller handler', () => {
    const onEscapePress = jest.fn();
    render(<ContentModal title="Test Modal" onClose={mockOnClose} onEscapePress={onEscapePress} />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onEscapePress).toHaveBeenCalledTimes(1);
    expect(onEscapePress).toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
    expect(mockOnClose).not.toHaveBeenCalled();
  });

  it('should pass elementToFocus through to PatternFly', () => {
    render(
      <ContentModal title="Test Modal" onClose={mockOnClose} elementToFocus="#initial-focus">
        <button id="initial-focus" type="button">
          Focus me
        </button>
      </ContentModal>,
    );
    act(() => jest.runOnlyPendingTimers());
    expect(screen.getByRole('button', { name: 'Focus me' })).toHaveFocus();
  });

  it('should render the submit-cancel footer with shared actions and error feedback', () => {
    const onSubmit = jest.fn();
    render(
      <ContentModal
        title="Test Modal"
        onClose={mockOnClose}
        footerVariant="submit-cancel"
        submitCancelProps={{ submitLabel: 'Save', onSubmit, onCancel: mockOnClose }}
        error={new Error('Save failed')}
        alertTitle="Unable to save"
        alertLinks={<a href="/help">Help</a>}
        buttonActions={[{ label: 'Unused action', onClick: jest.fn() }]}
      />,
    );
    fireEvent.click(screen.getByTestId('modal-submit-button'));
    fireEvent.click(screen.getByTestId('modal-cancel-button'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(mockOnClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('error-message-alert')).toHaveTextContent('Save failed');
    expect(screen.getByTestId('error-message-alert')).toHaveTextContent('Unable to save');
    expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/help');
    expect(screen.queryByRole('button', { name: 'Unused action' })).not.toBeInTheDocument();
  });

  it('should omit actions and error feedback with the none footer variant', () => {
    render(
      <ContentModal
        title="Test Modal"
        onClose={mockOnClose}
        footerVariant="none"
        error="Hidden error"
        buttonActions={[{ label: 'Unused action', onClick: jest.fn() }]}
      />,
    );
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByTestId('error-message-alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unused action' })).not.toBeInTheDocument();
  });

  it('should render custom footer content', () => {
    render(
      <ContentModal
        title="Test Modal"
        onClose={mockOnClose}
        footerVariant="custom"
        footer={
          <button type="button" onClick={mockOnClose}>
            Done
          </button>
        }
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it.each(['submit-cancel', 'custom'] as const)(
    'should omit the %s footer when its configuration is absent',
    (footerVariant) => {
      render(
        <ContentModal title="Test Modal" onClose={mockOnClose} footerVariant={footerVariant} />,
      );
      expect(screen.queryByTestId('modal-submit-button')).not.toBeInTheDocument();
      expect(screen.getAllByRole('button')).toHaveLength(1); // Header close button only.
    },
  );
});
