import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import UnderlinedTruncateButton from '../UnderlinedTruncateButton';

describe('UnderlinedTruncateButton', () => {
  it('should show the full bold subtitle on keyboard focus when truncated', async () => {
    const content = 'Waiting for resources in test-queue';
    render(<UnderlinedTruncateButton content={content} boldText="test-queue" />);

    const button = screen.getByRole('button', { name: content });
    const outerText = button.querySelector('span[style*="-webkit-box"]');
    const innerText = outerText?.firstElementChild;
    expect(outerText).toBeInTheDocument();
    expect(innerText).toBeInTheDocument();
    expect(screen.getByText('test-queue').tagName).toBe('STRONG');

    Object.defineProperty(outerText, 'offsetHeight', { value: 16 });
    Object.defineProperty(innerText, 'offsetHeight', { value: 32 });
    fireEvent.focus(button);

    expect(await screen.findByRole('tooltip')).toHaveTextContent(content);
    expect(button).toHaveAttribute('aria-describedby');
  });
});
