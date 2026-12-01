import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Popover } from './Popover.js';

// W28-04: a <details> menu that also closes on a click outside and on Escape.
describe('Popover', () => {
  it('opens from its button and closes on a click outside', () => {
    render(
      <div>
        <button type="button">outside</button>
        <Popover label="More" testId="m">
          <a href="#x">inside</a>
        </Popover>
      </div>,
    );
    const details = screen.getByTestId('m') as HTMLDetailsElement;
    details.open = true;
    fireEvent.pointerDown(screen.getByText('inside'));
    expect(details.open).toBe(true);
    fireEvent.pointerDown(screen.getByText('outside'));
    expect(details.open).toBe(false);
  });

  it('closes on Escape and hands focus back to its button', () => {
    render(
      <Popover label="More" testId="m">
        <a href="#x">inside</a>
      </Popover>,
    );
    const details = screen.getByTestId('m') as HTMLDetailsElement;
    details.open = true;
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('m-button'));
  });
});
