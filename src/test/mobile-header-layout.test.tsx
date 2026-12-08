import { useRef, useState } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMobileHeaderLayout } from '../mobile/useMobileHeaderLayout';
import { MobilePageHeaderActions, MobilePageHeaderScope } from '../mobile/MobilePageHeader';

let availableWidth = 640;
let headerHeight = 60;
let titleWidth = 150;
const observers = new Set<ResizeObserverCallback>();
const originalResizeObserver = globalThis.ResizeObserver;

function Header({ actions = 3 }: { actions?: number }) {
  const ref = useRef<HTMLElement>(null);
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  useMobileHeaderLayout(ref);
  return <MantineProvider><div className="mobile-shell" data-testid="shell">
    <header ref={ref} data-testid="header"><div className="mobile-shell-header-layout" style={{ columnGap: 8, paddingInline: 16 }}>
      <h1 className="mobile-shell-page-title"><span>Personal Vault</span></h1>
      <div ref={setTarget} className="mobile-page-header-actions-slot" />
      <div className="mobile-shell-header-actions"><button>Notifications</button><button>Profile</button></div>
    </div></header>
    <MobilePageHeaderScope active actionsTarget={target}><MobilePageHeaderActions>
      {Array.from({ length: actions }, (_, i) => <button key={i} data-action>Action {i + 1}</button>)}
    </MobilePageHeaderActions></MobilePageHeaderScope>
  </div></MantineProvider>;
}

function resize() {
  act(() => { for (const callback of observers) callback([], {} as ResizeObserver); });
}

beforeEach(() => {
  availableWidth = 640;
  headerHeight = 60;
  titleWidth = 150;
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) { observers.add(callback); }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mobile-shell-header-layout') ? availableWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.matches('.mobile-shell-page-title > span') ? titleWidth
      : this.matches('.mobile-shell-header-actions') ? 78 : this.hasAttribute('data-action') ? 38 : 0;
    const height = this.tagName === 'HEADER' ? headerHeight : 34;
    return { width, height, top: 0, left: 0, bottom: height, right: width, x: 0, y: 0, toJSON: () => ({}) };
  });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); globalThis.ResizeObserver = originalResizeObserver; observers.clear(); });

describe('mobile header layout', () => {
  it('wraps and unwraps on resize without remounting or losing focused actions', async () => {
    render(<Header />);
    const header = screen.getByTestId('header');
    await waitFor(() => expect(header).toHaveAttribute('data-actions-wrapped', 'false'));
    const action = screen.getByRole('button', { name: 'Action 1' });
    act(() => action.focus());
    availableWidth = 320;
    headerHeight = 104;
    resize();
    await waitFor(() => expect(header).toHaveAttribute('data-actions-wrapped', 'true'));
    expect(screen.getByTestId('shell').style.getPropertyValue('--mobile-header-height')).toBe('104px');
    expect(action).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Action 1' })).toBe(action);
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    availableWidth = 768;
    headerHeight = 68;
    resize();
    await waitFor(() => expect(header).toHaveAttribute('data-actions-wrapped', 'false'));
    expect(screen.getByTestId('shell').style.getPropertyValue('--mobile-header-height')).toBe('68px');
    expect(action).toHaveFocus();
  });

  it('remeasures portaled file actions and removes the extra row on pages without actions', async () => {
    availableWidth = 390;
    const view = render(<Header actions={1} />);
    await waitFor(() => expect(screen.getByTestId('header')).toHaveAttribute('data-actions-wrapped', 'false'));
    view.rerender(<Header actions={5} />);
    await waitFor(() => expect(screen.getByTestId('header')).toHaveAttribute('data-actions-wrapped', 'true'));
    expect(screen.getAllByRole('button', { name: /Action/ })).toHaveLength(5);
    view.rerender(<Header actions={0} />);
    await waitFor(() => expect(screen.getByTestId('header')).toHaveAttribute('data-actions-wrapped', 'false'));
  });

  it('remeasures when fonts change the title width', async () => {
    availableWidth = 390;
    render(<Header actions={1} />);
    await waitFor(() => expect(screen.getByTestId('header')).toHaveAttribute('data-actions-wrapped', 'false'));
    titleWidth = 260;
    resize();
    await waitFor(() => expect(screen.getByTestId('header')).toHaveAttribute('data-actions-wrapped', 'true'));
  });
});
