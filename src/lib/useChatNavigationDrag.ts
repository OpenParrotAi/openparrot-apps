import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

export interface ChatDragSource {
  chatId: string;
  groupKey: string;
  revision: number;
}

type ChatDrop = { groupKey: string; chatId: string; placement: 'before' | 'after' } | { groupKey: string; chatId?: never; placement?: never };

interface ChatDrag extends ChatDragSource {
  scope: string;
  handle: HTMLButtonElement;
  pointerId: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  moved: boolean;
}

export function useChatNavigationDrag(enabled: boolean, scope: string, onDrop: (source: ChatDragSource, target: ChatDrop) => void) {
  const sidebar = useRef<HTMLElement>(null);
  const drag = useRef<ChatDrag | null>(null);
  const [pointerActive, setPointerActive] = useState(false);
  const [preview, setPreview] = useState<{ sourceId: string; target?: ChatDrop }>();
  const setSidebar = useCallback((element: HTMLElement | null) => { sidebar.current = element; }, []);

  const targetAt = useCallback((current: ChatDrag): ChatDrop | undefined => {
    const element = document.elementFromPoint(current.x, current.y);
    const sourceRow = current.handle.closest<HTMLElement>('[data-chat-drag-id]');
    const container = sidebar.current;
    if (!element || !container?.contains(element) || !container.contains(sourceRow)) return;
    const row = element.closest<HTMLElement>('[data-chat-drag-id]');
    const targetId = row?.dataset.chatDragId;
    if (row && targetId && targetId !== current.chatId && row.dataset.chatGroupKey === current.groupKey) {
      const { top, height } = row.getBoundingClientRect();
      return { groupKey: current.groupKey, chatId: targetId, placement: current.y < top + height / 2 ? 'before' : 'after' };
    }
    const groupKey = element.closest<HTMLElement>('[data-chat-drop-group]')?.dataset.chatDropGroup;
    if (groupKey && groupKey !== current.groupKey && sourceRow?.hasAttribute('data-project-movable')) return { groupKey };
  }, []);

  const updatePreview = useCallback((current: ChatDrag) => {
    const target = targetAt(current);
    setPreview((previous) => previous?.sourceId === current.chatId && previous.target?.groupKey === target?.groupKey
      && previous.target?.chatId === target?.chatId && previous.target?.placement === target?.placement
      ? previous : { sourceId: current.chatId, target });
  }, [targetAt]);

  const finish = useCallback(() => {
    const current = drag.current;
    drag.current = null;
    setPointerActive(false);
    setPreview(undefined);
    if (current?.handle.hasPointerCapture(current.pointerId)) current.handle.releasePointerCapture(current.pointerId);
  }, []);

  useEffect(() => {
    if (!pointerActive) return;
    let frame = 0;
    const scroll = () => {
      const current = drag.current;
      const container = sidebar.current;
      if (current?.moved && container) {
        const { left, right, top, bottom } = container.getBoundingClientRect();
        if (current.x >= left && current.x <= right && current.y >= top && current.y <= bottom) {
          const speed = current.y < top + 32 ? -12 : current.y > bottom - 32 ? 12 : 0;
          if (speed) {
            container.scrollTop += speed;
            updatePreview(current);
          }
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      finish();
    };
    window.addEventListener('keydown', cancelOnEscape);
    window.addEventListener('blur', finish);
    frame = requestAnimationFrame(scroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', cancelOnEscape);
      window.removeEventListener('blur', finish);
    };
  }, [pointerActive, finish, updatePreview]);

  useEffect(() => {
    if (!enabled) return;
    return () => { if (drag.current?.scope === scope) finish(); };
  }, [enabled, scope, finish]);

  const updatePointer = (event: PointerEvent) => {
    const current = drag.current;
    if (!enabled || !current || current.scope !== scope || event.pointerId !== current.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    current.moved ||= Math.hypot(current.x - current.startX, current.y - current.startY) >= 6;
    return current;
  };

  return {
    setSidebar,
    preview,
    start(event: PointerEvent<HTMLButtonElement>, source: ChatDragSource) {
      if (!enabled || drag.current || event.button !== 0) return;
      const { currentTarget: handle, pointerId, clientX: x, clientY: y } = event;
      handle.setPointerCapture(pointerId);
      drag.current = { ...source, scope, handle, pointerId, x, y, startX: x, startY: y, moved: false };
      setPointerActive(true);
    },
    onPointerMove(event: PointerEvent) {
      const current = updatePointer(event);
      if (current?.moved) updatePreview(current);
    },
    onPointerUp(event: PointerEvent) {
      const current = updatePointer(event);
      if (!current) return;
      const target = current.moved ? targetAt(current) : undefined;
      finish();
      if (target) onDrop(current, target);
    },
    onPointerCancel(event: PointerEvent) {
      if (event.pointerId === drag.current?.pointerId) finish();
    },
  };
}
