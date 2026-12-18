# Modal Patterns

## Choose The Right Surface

| Surface                       | Use When                                                                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ContentModal`                | A focused task needs the shared accessible header, body, and standard actions or a custom footer. Prefer this for ordinary forms, confirmations, and informational dialogs.          |
| Bespoke status/progress modal | A specialized lifecycle, progress layout, or dismissal policy cannot be expressed by the shared shell. Keep the exception narrow; do not turn an ordinary form into a bespoke modal. |
| Extension-provided modal      | An extension cannot access the shared shell through its import boundary. Keep its modal bespoke; otherwise prefer `ContentModal` within the extension.                               |
| PatternFly `Wizard`           | A bounded task has multiple dependent steps with forward/back navigation. Choose its presentation to fit the workflow rather than accumulating screens inside an ordinary modal.     |
| Full-page route               | Work needs a deep link, browser navigation, substantial space, or a long-lived editing session.                                                                                      |

Do not migrate callers, raw PatternFly modals, styles, or configuration just to adopt these patterns.

## Compose Content And Footers

Import the shared shell:

```tsx
import ContentModal from '@odh-dashboard/ui-core/components/ContentModal';
```

- `isOpen` defaults to `true`; conditionally mount the modal or pass controlled visibility.
  `isOpen={false}` unmounts the PatternFly modal, following the project's conditional-rendering pattern.
- `contents` is optional. The body uses `contents ?? children` inside the **same `ModalBody`**;
  children supply body content, not a replacement `ModalBody`. Do not nest another `ModalBody`.
- Choose one `footerVariant`. `actions` is the default and uses `buttonActions`.
- `submitCancelProps` has type
  `Omit<DashboardModalFooterProps, 'error' | 'alertTitle' | 'alertLinks'>`.
  Pass `error`, `alertTitle`, and `alertLinks` at the `ContentModal` top level instead.
- Standard error rendering is provided by `actions` and `submit-cancel`. With `none` or
  `custom`, render any feedback explicitly in your body or custom footer.

The following JSX examples assume caller-owned handlers and state.

### Actions (default)

Omit `footerVariant` to retain the default action list:

```tsx
<ContentModal
  title="Review settings"
  onClose={onClose}
  contents={<p>Check the settings before continuing.</p>}
  buttonActions={[
    { label: 'Continue', onClick: onContinue, variant: 'primary' },
    { label: 'Cancel', onClick: onClose, variant: 'link' },
  ]}
/>
```

### Submit and cancel

Use the shared submit/cancel footer for form submission, loading, and validation state:

```tsx
<ContentModal
  title="Save settings"
  onClose={onClose}
  footerVariant="submit-cancel"
  submitCancelProps={{
    submitLabel: 'Save',
    onSubmit: onSave,
    onCancel: onClose,
    isSubmitDisabled: !isValid,
    isSubmitLoading: isSaving,
  }}
  error={saveError}
  alertTitle="Could not save settings"
  alertLinks={<a href="/support">Get help</a>}
>
  <SettingsForm />
</ContentModal>
```

### No footer

Use `none` when the body is informational and no footer actions are needed:

```tsx
<ContentModal title="Details" onClose={onClose} footerVariant="none">
  <p>Read-only information about this resource.</p>
</ContentModal>
```

### Custom footer

Provide footer **content**, not another `ModalFooter`. Import `Button` from
`@patternfly/react-core` for this example:

```tsx
<ContentModal
  title="Review changes"
  onClose={onClose}
  footerVariant="custom"
  footer={<Button onClick={onClose}>Done reviewing</Button>}
>
  <ChangeSummary />
</ContentModal>
```

## Keep Menus Inside The Focus Trap

`ContentModal` always creates a unique `focusTrapId` with React `useId` and passes it to
PatternFly; menu support is not opt-in. The exported `ModalMenuContext` and
`useModalMenuContext` come from `@odh-dashboard/ui-core/components/ModalMenuContext`.
`useModalMenuContext()?.getMenuAppendTo()` returns an `HTMLElement` when context exists:
its target is the focus-trap element containing the dialog, not just the body. Before
that element mounts, the callback falls back to `document.body`.

**Existing shared menu wrappers are not yet wired to this context.** Their eventual
integration should prefer the context callback and retain
`resolveSelectPopperAppendTo(anchorRef.current)` from
`@odh-dashboard/ui-core/utilities` as the fallback outside `ContentModal`. Evaluate the
target in an `appendTo` callback, rather than capturing a pre-mount element.

This hypothetical custom wrapper demonstrates the pattern without migrating any existing
wrapper. Its dropdown content is portaled into the containing `ContentModal` focus trap:

```tsx
import * as React from 'react';
import { Dropdown, DropdownItem, DropdownList, MenuToggle } from '@patternfly/react-core';
import ContentModal from '@odh-dashboard/ui-core/components/ContentModal';
import { useModalMenuContext } from '@odh-dashboard/ui-core/components/ModalMenuContext';
import { resolveSelectPopperAppendTo } from '@odh-dashboard/ui-core/utilities';

const ExampleMenu = () => {
  const [isOpen, setIsOpen] = React.useState(false);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const modalMenu = useModalMenuContext();
  return (
    <div ref={anchorRef}>
      <Dropdown
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        onSelect={() => setIsOpen(false)}
        popperProps={{
          appendTo: () =>
            modalMenu?.getMenuAppendTo() ?? resolveSelectPopperAppendTo(anchorRef.current),
        }}
        toggle={(toggleRef) => (
          <MenuToggle ref={toggleRef} isExpanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
            Options
          </MenuToggle>
        )}
      >
        <DropdownList>
          <DropdownItem key="inspect">Inspect</DropdownItem>
        </DropdownList>
      </Dropdown>
    </div>
  );
};

const ExampleModal = ({ onClose }: { onClose: () => void }) => (
  <ContentModal title="Choose an option" onClose={onClose} footerVariant="none">
    <ExampleMenu />
  </ContentModal>
);
```

## Preserve Escape Behavior

By default, Escape defers to an open PatternFly `MenuToggle` inside the focus trap,
including expanded controls nested within a typeahead or split toggle. The menu's own
Escape handler closes the menu; `ContentModal` does not close it on the menu's behalf.
Without an open menu, Escape calls `onClose`.

A custom `onEscapePress` **replaces** this default behavior; it does not augment it.
If overriding Escape, preserve appropriate menu dismissal and modal dismissal yourself.
