import * as React from 'react';
import { CodeEditor, CodeEditorProps } from '@patternfly/react-code-editor';

import './DashboardCodeEditor.scss';
import { useThemeContext } from '#~/app/ThemeContext';
import { ensureMonacoEnvironment } from '#~/concepts/dashboard/codeEditor/ensureMonacoEnvironment';

ensureMonacoEnvironment();

type DashboardCodeEditorProps = Omit<CodeEditorProps, 'ref'> & {
  testId?: string;
  codeEditorHeight?: string;
  hasDefaultWrapperStyles?: boolean;
};

const DashboardCodeEditor: React.FC<Partial<DashboardCodeEditorProps>> = ({
  // 38px is the code editor toolbar height+border
  // calculate the div height to avoid container scrolling
  height = 'calc(100% - 38px)',
  codeEditorHeight = '400px',
  hasDefaultWrapperStyles = true,
  ...props
}) => {
  const { theme } = useThemeContext();
  return (
    <div
      data-testid={props.testId}
      style={hasDefaultWrapperStyles ? { height, padding: '14px' } : undefined}
    >
      <CodeEditor
        height={codeEditorHeight}
        className="odh-dashboard__code-editor"
        isDarkTheme={theme === 'dark'}
        {...props}
      />
    </div>
  );
};

export default DashboardCodeEditor;
