import { useCallback, useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { Group, Text, UnstyledButton, VisuallyHidden } from '@mantine/core';
import { IconGripVertical } from '@tabler/icons-react';
import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { idOf, labelOf, type Agent } from '../types';
import { AgentAvatar } from './AgentAvatar';

interface Props {
  agents: Agent[];
  selectedId: string;
  reorderDisabled?: boolean;
  onSelect(id: string): void;
  onMove(sourceId: string, targetId: string): void;
}

interface Drag {
  sourceId: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  targetId: string;
}

export function ChatAgentStrip({ agents, selectedId, reorderDisabled = false, onSelect, onMove }: Props) {
  useLocalization();
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [announcement, setAnnouncement] = useState<{ agent: string; position: number; count: number } | 'cancelled' | null>(null);
  const helpId = useId();

  const announceMove = useCallback((source: string, target: string) => {
    const agent = agents.find((item) => idOf(item, 'agentId', 'id') === source);
    const position = agents.findIndex((item) => idOf(item, 'agentId', 'id') === target) + 1;
    setAnnouncement({ agent: labelOf(agent ?? {}, 'Agent'), position, count: agents.length });
  }, [agents]);

  useEffect(() => {
    if (!sourceId) return;
    let frame = 0;
    const finish = (commit: boolean) => {
      const current = drag.current;
      drag.current = null;
      setSourceId('');
      setTargetId('');
      if (commit && current?.moved && current.targetId && current.targetId !== current.sourceId) {
        onMove(current.sourceId, current.targetId);
        announceMove(current.sourceId, current.targetId);
      } else if (current?.moved) setAnnouncement('cancelled');
    };
    const updateTarget = () => {
      const current = drag.current;
      const element = strip.current;
      if (!current || !element || !current.moved) return;
      const bounds = element.getBoundingClientRect();
      let target = '';
      if (current.y >= bounds.top && current.y <= bounds.bottom && current.x >= bounds.left && current.x <= bounds.right) {
        let distance = Infinity;
        for (const chip of element.querySelectorAll<HTMLElement>('[data-agent-id]')) {
          const rect = chip.getBoundingClientRect();
          const nextDistance = Math.abs(current.x - (rect.left + rect.width / 2));
          if (nextDistance < distance) { distance = nextDistance; target = chip.dataset.agentId ?? ''; }
        }
      }
      current.targetId = target;
      setTargetId(target);
    };
    const move = (event: globalThis.PointerEvent) => {
      const current = drag.current;
      if (!current || event.pointerId !== current.pointerId) return;
      current.x = event.clientX;
      current.y = event.clientY;
      current.moved ||= Math.hypot(current.x - current.startX, current.y - current.startY) >= 6;
      updateTarget();
    };
    const scroll = () => {
      const current = drag.current;
      const element = strip.current;
      if (current?.moved && element) {
        const bounds = element.getBoundingClientRect();
        if (current.y >= bounds.top && current.y <= bounds.bottom && current.x >= bounds.left - 32 && current.x <= bounds.right + 32) {
          const speed = current.x < bounds.left + 32 ? -12 : current.x > bounds.right - 32 ? 12 : 0;
          if (speed) { element.scrollLeft += speed; updateTarget(); }
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    const up = (event: globalThis.PointerEvent) => { if (event.pointerId === drag.current?.pointerId) finish(true); };
    const cancel = (event: globalThis.PointerEvent) => { if (event.pointerId === drag.current?.pointerId) finish(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); finish(false); } };
    const blur = () => finish(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', blur);
    frame = requestAnimationFrame(scroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', blur);
    };
  }, [sourceId, onMove, announceMove]);

  const start = (event: PointerEvent<HTMLButtonElement>, id: string) => {
    if (reorderDisabled || event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { sourceId: id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, moved: false, targetId: id };
    setSourceId(id);
  };
  const sourceIndex = agents.findIndex((agent) => idOf(agent, 'agentId', 'id') === sourceId);
  return <>
    <VisuallyHidden id={helpId}>{t('Drag to reorder agents, or use Alt+Left and Alt+Right on a handle.')}</VisuallyHidden>
    <div ref={strip} className={`chat-agent-strip${sourceId ? ' is-reordering' : ''}`} role="group" aria-label={t('Select agent')}>
      <Group gap="sm" wrap="nowrap">{agents.map((agent, index) => {
        const id = idOf(agent, 'agentId', 'id') ?? '';
        const name = labelOf(agent, 'Agent');
        const selected = id === selectedId;
        return <div key={id} className="chat-agent-item" data-agent-id={id} data-dragging={sourceId === id || undefined}
          data-drop={targetId === id && sourceId !== id ? (sourceIndex < index ? 'after' : 'before') : undefined}>
          <UnstyledButton className="chat-agent-chip" data-selected={selected || undefined} aria-pressed={selected}
            aria-label={t('Select {arg0}', { arg0: name })} onClick={() => onSelect(id)}>
            <Group gap="xs" wrap="nowrap"><AgentAvatar agent={agent} size={26} /><Text size="sm" fw={selected ? 700 : 500}>{name}</Text></Group>
          </UnstyledButton>
          <UnstyledButton className="chat-agent-handle" aria-label={t('Move {arg0}', { arg0: name })} aria-describedby={helpId}
            disabled={reorderDisabled}
            title={t('Drag to reorder agents, or use Alt+Left and Alt+Right on a handle.')} onPointerDown={(event) => start(event, id)}
            onLostPointerCapture={() => { if (drag.current) { drag.current = null; setSourceId(''); setTargetId(''); setAnnouncement('cancelled'); } }}
            onKeyDown={(event) => {
              if (reorderDisabled || !event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || sourceId) return;
              event.preventDefault();
              const target = agents[index + (event.key === 'ArrowLeft' ? -1 : 1)];
              if (!target) return;
              const targetId = idOf(target, 'agentId', 'id') ?? '';
              onMove(id, targetId);
              announceMove(id, targetId);
            }}><IconGripVertical size={16} aria-hidden="true" /></UnstyledButton>
        </div>;
      })}</Group>
    </div>
    <VisuallyHidden role="status" aria-live="polite">{announcement === 'cancelled' ? t('Agent move cancelled.') : announcement ? t('Moved {agent} to position {position} of {count}.', announcement) : ''}</VisuallyHidden>
  </>;
}
