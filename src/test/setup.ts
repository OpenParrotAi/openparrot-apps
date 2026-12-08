import '@testing-library/jest-dom/vitest';

// Node also exposes Web Storage; tests must use the isolated jsdom origin.
const domWindow = (globalThis as typeof globalThis & { jsdom: { window: Window } }).jsdom.window;
for (const name of ['localStorage', 'sessionStorage'] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: domWindow[name] });
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, writable: true });
Object.defineProperty(Element.prototype, 'scrollIntoView', { value: () => undefined, writable: true });
Object.defineProperty(Element.prototype, 'scrollTo', { value: () => undefined, writable: true });
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({ matches: false, media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }),
});
Object.defineProperty(document, 'fonts', { value: { addEventListener: () => undefined, removeEventListener: () => undefined }, configurable: true });
Object.defineProperty(Range.prototype, 'getClientRects', { value: () => [], writable: true });
Object.defineProperty(Range.prototype, 'getBoundingClientRect', { value: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON: () => ({}) }), writable: true });
