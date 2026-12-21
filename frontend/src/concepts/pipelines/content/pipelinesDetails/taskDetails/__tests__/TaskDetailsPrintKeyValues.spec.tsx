import React from 'react';
import { render, screen } from '@testing-library/react';
import styles from '@patternfly/react-styles/css/components/Truncate/truncate';
import TaskDetailsPrintKeyValues from '#~/concepts/pipelines/content/pipelinesDetails/taskDetails/TaskDetailsPrintKeyValues';

describe('TaskDetailsPrintKeyValues', () => {
  it('should truncate labels while preserving their full text and values', () => {
    const items = [
      { label: 'retrieval_embedding_model_name_override', value: 'x' },
      { label: 'top_k', value: '5' },
    ];

    render(<TaskDetailsPrintKeyValues items={items} />);

    items.forEach(({ label, value }) => {
      const term = screen.getByText(label);
      expect(term).toBeInTheDocument();
      expect(term.parentElement).toHaveClass(styles.truncate);
      expect(screen.getByTestId(`${label}-item`)).toHaveTextContent(value);
    });
  });
});
