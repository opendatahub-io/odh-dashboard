import React from 'react';
import {
  CodeBlock,
  CodeBlockAction,
  CodeBlockCode,
  ClipboardCopyButton,
  Panel,
  PanelMain,
  PanelMainBody,
} from '@patternfly/react-core';

type CodeBlockComponentProps = {
  children: string;
  /** What to show for the code. The copy button still copies the text itself. */
  renderCode?: (code: string) => React.ReactNode;
  /** Called after clipboard write succeeds. */
  onCopy?: () => void;
  /** When set, wraps only the code in a scrollable panel; copy actions stay fixed above it. */
  maxHeight?: string;
  scrollTestId?: string;
  codeTestId?: string;
  copyTestId?: string;
};

const CodeBlockComponent: React.FC<CodeBlockComponentProps> = ({
  children,
  renderCode,
  onCopy,
  maxHeight,
  scrollTestId,
  codeTestId,
  copyTestId,
}) => {
  const [copied, setCopied] = React.useState(false);
  const id = React.useId();

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      onCopy?.();
    } catch {
      // clipboard write failed — don't show success
    }
  }, [children, onCopy]);

  const actions = (
    <CodeBlockAction>
      <ClipboardCopyButton
        id={`copy-${id}`}
        data-testid={copyTestId}
        aria-label="Copy to clipboard"
        onClick={handleCopy}
        onTooltipHidden={() => setCopied(false)}
        exitDelay={copied ? 1500 : 600}
        variant="plain"
      >
        {copied ? 'Successfully copied to clipboard!' : 'Copy to clipboard'}
      </ClipboardCopyButton>
    </CodeBlockAction>
  );

  const code = <CodeBlockCode>{renderCode ? renderCode(children) : children}</CodeBlockCode>;

  return (
    <CodeBlock actions={actions}>
      {maxHeight ? (
        <Panel isScrollable>
          <PanelMain maxHeight={maxHeight} tabIndex={0} data-testid={scrollTestId}>
            <PanelMainBody data-testid={codeTestId}>{code}</PanelMainBody>
          </PanelMain>
        </Panel>
      ) : (
        code
      )}
    </CodeBlock>
  );
};

export default CodeBlockComponent;
