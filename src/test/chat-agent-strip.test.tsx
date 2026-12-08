import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatAgentStrip } from '../components/ChatAgentStrip';
import { getLocalization, setLocalization } from '../localization/store';

vi.mock('../components/AgentAvatar', () => ({ AgentAvatar: () => <span /> }));

const agents = ['Alpha', 'Beta', 'Gamma'].map((displayName) => ({ agentId: displayName.toLowerCase(), displayName }));
let animate: FrameRequestCallback;
beforeEach(() => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId: number;
    constructor(type: string, options: PointerEventInit = {}) { super(type, options); this.pointerId = options.pointerId ?? 1; }
  });
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { animate = callback; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); setLocalization({ ...getLocalization(), language: 'en' }); });

function setup(reorderDisabled = false) {
  const onMove = vi.fn();
  const onSelect = vi.fn();
  const view = render(<MantineProvider><ChatAgentStrip agents={agents} selectedId="alpha" reorderDisabled={reorderDisabled} onSelect={onSelect} onMove={onMove} /></MantineProvider>);
  const strip = screen.getByRole('group', { name: 'Select agent' });
  const bounds = (left: number, width: number) => ({ left, right: left + width, top: 0, bottom: 50, width, height: 50, x: left, y: 0, toJSON() {} });
  vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(bounds(0, 300));
  strip.querySelectorAll<HTMLElement>('[data-agent-id]').forEach((chip, index) => {
    vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue(bounds(index * 100, 100));
  });
  const handle = screen.getByRole('button', { name: 'Move Alpha' });
  Object.assign(handle, { setPointerCapture: vi.fn() });
  return { ...view, onMove, onSelect, handle, strip };
}

describe('chat agent handles', () => {
  it('keeps selection available while waiting for the saved order', () => {
    const { handle, onMove, onSelect } = setup(true);
    expect(handle).toBeDisabled();
    fireEvent.keyDown(handle, { key: 'ArrowRight', altKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Select Beta' }));
    expect(onMove).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('beta');
  });

  it.each(['mouse', 'touch'])('moves using %s pointer events without selecting an agent', (pointerType) => {
    const { handle, onMove, onSelect, strip } = setup();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 50, clientY: 25, pointerType });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 150, clientY: 25 });
    expect(strip.querySelector('[data-agent-id="beta"]')).toHaveAttribute('data-drop', 'after');
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMove).toHaveBeenCalledExactlyOnceWith('alpha', 'beta');
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Moved Alpha to position 2 of 3.');
    expect(screen.getByRole('button', { name: 'Select Alpha' })).toHaveAttribute('aria-pressed', 'true');
  });

  it.each(['escape', 'cancel', 'capture', 'blur'])('discards a move on %s', (reason) => {
    const { handle, onMove } = setup();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 50, clientY: 25 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 150, clientY: 25 });
    if (reason === 'escape') fireEvent.keyDown(window, { key: 'Escape' });
    if (reason === 'cancel') fireEvent.pointerCancel(window, { pointerId: 1 });
    if (reason === 'capture') fireEvent.lostPointerCapture(handle, { pointerId: 1 });
    if (reason === 'blur') fireEvent.blur(window);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMove).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Agent move cancelled.');
  });

  it('ignores short gestures, other pointers, and drops outside the strip', () => {
    const { handle, onMove } = setup();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 50, clientY: 25 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 150, clientY: 25 });
    fireEvent.pointerUp(window, { pointerId: 2 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 53, clientY: 25 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.pointerDown(handle, { pointerId: 3, button: 0, clientX: 50, clientY: 25 });
    fireEvent.pointerMove(window, { pointerId: 3, clientX: 150, clientY: 100 });
    fireEvent.pointerUp(window, { pointerId: 3 });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('scrolls at the edge while dragging and stops on unmount', () => {
    const { handle, strip, unmount, onMove } = setup();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 50, clientY: 25 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 290, clientY: 25 });
    act(() => animate(0));
    expect(strip.scrollLeft).toBeGreaterThan(0);
    unmount();
    expect(cancelAnimationFrame).toHaveBeenCalled();
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('supports bounded keyboard moves and normal selection, with localized instructions', () => {
    const { handle, onMove, onSelect } = setup();
    fireEvent.keyDown(handle, { key: 'ArrowLeft', altKey: true });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.keyDown(handle, { key: 'ArrowRight', altKey: true });
    expect(onMove).toHaveBeenCalledExactlyOnceWith('alpha', 'beta');
    fireEvent.click(screen.getByRole('button', { name: 'Select Gamma' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('gamma');
    act(() => setLocalization({ ...getLocalization(), language: 'de' }));
    expect(screen.getByRole('button', { name: 'Alpha verschieben' })).toHaveAccessibleDescription(/Alt\+Links/);
  });
});
