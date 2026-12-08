import { useLayoutEffect, type RefObject } from 'react';

/** Measure intrinsic action widths, independent of the currently wrapped layout. */
export function useMobileHeaderLayout(headerRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const header = headerRef.current;
    const shell = header?.closest<HTMLElement>('.mobile-shell');
    const layout = header?.querySelector<HTMLElement>('.mobile-shell-header-layout');
    const title = header?.querySelector<HTMLElement>('.mobile-shell-page-title > span');
    const slot = header?.querySelector<HTMLElement>('.mobile-page-header-actions-slot');
    const globalActions = header?.querySelector<HTMLElement>('.mobile-shell-header-actions');
    if (!header || !shell || !layout || !title || !slot || !globalActions) return;

    let frame = 0;
    const measure = () => {
      const actions = slot.querySelector<HTMLElement>('.mobile-page-header-actions');
      const items = actions ? Array.from(actions.children).filter((item): item is HTMLElement =>
        item instanceof HTMLElement && getComputedStyle(item).display !== 'none') : [];
      const actionGap = actions ? parseFloat(getComputedStyle(actions).columnGap) || 0 : 0;
      const actionsWidth = items.reduce((width, item) => width + item.getBoundingClientRect().width, 0)
        + Math.max(0, items.length - 1) * actionGap;
      const style = getComputedStyle(layout);
      const available = layout.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      const needed = title.getBoundingClientRect().width + globalActions.getBoundingClientRect().width
        + actionsWidth + 2 * (parseFloat(style.columnGap) || 0);
      const wrapped = items.length > 0 && needed > available + 0.5;
      header.dataset.actionsWrapped = String(wrapped);
      // This variable is only consumed by content offsets, never the header's
      // own height, so measuring it cannot cause a height feedback loop.
      shell.style.setProperty('--mobile-header-height', `${header.getBoundingClientRect().height}px`);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const resizeObserver = new ResizeObserver(schedule);
    const observe = () => {
      resizeObserver.disconnect();
      for (const element of [header, layout, title, globalActions, slot, ...slot.querySelectorAll('*')]) {
        resizeObserver.observe(element);
      }
      measure();
    };
    // Portaled actions change on navigation, file selection and async loading.
    const mutationObserver = new MutationObserver(observe);
    mutationObserver.observe(slot, { childList: true, subtree: true, characterData: true });
    mutationObserver.observe(title, { childList: true, subtree: true, characterData: true });
    document.fonts.addEventListener('loadingdone', schedule);
    observe();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      document.fonts.removeEventListener('loadingdone', schedule);
      delete header.dataset.actionsWrapped;
      shell.style.removeProperty('--mobile-header-height');
    };
  }, [headerRef]);
}
