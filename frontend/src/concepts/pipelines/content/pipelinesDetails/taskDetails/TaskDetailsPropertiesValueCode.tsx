import * as React from 'react';
import { MaxHeightCodeEditor } from '#~/components/MaxHeightCodeEditor';

const TaskDetailsPropertiesValueCode: React.FC<
  Pick<React.ComponentProps<typeof MaxHeightCodeEditor>, 'code'>
> = ({ code }) => (
  <MaxHeightCodeEditor
    isReadOnly
    code={code}
    maxHeight={300}
    data-testid="task-value-code-editor"
  />
);

export default TaskDetailsPropertiesValueCode;
