import { useLocalization } from '../localization/store';
import { t } from '../localization/translate';
import { Card, Text } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { providerDisplayName } from '../lib/providers';
import { Link } from 'react-router-dom';
import { AgentAvatar } from '../components/AgentAvatar';
import type { Agent } from '../types';

interface Node { id: string; agent: Agent; x: number; y: number }
interface Edge { key: string; source: string; target: string }
interface Offset { x: number; y: number }
interface Drag { id: string; pointerId: number; clientX: number; clientY: number; dragged: boolean }

const NODE_RADIUS = 66;
const PADDING = 138;
const MIN_WIDTH = 560;
const MIN_HEIGHT = 640;
const DRAG_THRESHOLD = 5;

const nameOf = (agent: Agent) => agent.displayName || agent.name || agent.agentId;
const typeOf = (agent: Agent) => agent.kind === 'BackofficeAgent' ? t("Backoffice Agent") : t("User Agent");
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function graphOf(agents: Agent[]) {
  const ids = new Set(agents.map((agent) => agent.agentId));
  const edges: Edge[] = [];
  for (const agent of agents) {
    const seen = new Set<string>();
    for (const target of agent.delegationAllowlist ?? []) {
      if (target !== agent.agentId && ids.has(target) && !seen.has(target)) {
        seen.add(target);
        edges.push({ key: `${agent.agentId}::${target}`, source: agent.agentId, target });
      }
    }
  }
  return edges;
}

export function selectNetworkOrchestrator(agents: Agent[], edges: Edge[]) {
  if (!agents.length) return null;
  const outgoing = new Map(agents.map((agent) => [agent.agentId, 0]));
  const degree = new Map(agents.map((agent) => [agent.agentId, 0]));
  for (const edge of edges) {
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1);
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  return [...agents].sort((left, right) =>
    (outgoing.get(right.agentId) ?? 0) - (outgoing.get(left.agentId) ?? 0)
    || Number(right.kind === 'UserAgent') - Number(left.kind === 'UserAgent')
    || (degree.get(right.agentId) ?? 0) - (degree.get(left.agentId) ?? 0)
    || nameOf(left).localeCompare(nameOf(right))
    || left.agentId.localeCompare(right.agentId),
  )[0]?.agentId ?? null;
}

function layoutOf(agents: Agent[], width: number, height: number, centerId: string | null): Node[] {
  if (!centerId) return [];
  const sorted = [...agents].sort((left, right) => nameOf(left).localeCompare(nameOf(right)) || left.agentId.localeCompare(right.agentId));
  const center = sorted.find((agent) => agent.agentId === centerId)!;
  const surrounding = sorted.filter((agent) => agent.agentId !== centerId);
  const nodes: Node[] = [{ id: centerId, agent: center, x: width / 2, y: height / 2 }];
  surrounding.forEach((agent, index) => {
    const ring = Math.floor(index / 8);
    const ringStart = ring * 8;
    const ringCount = Math.min(8, surrounding.length - ringStart);
    const angle = -Math.PI / 2 + (Math.PI * 2 * (index % 8)) / Math.max(ringCount, 1) + ring * 0.2;
    const maxRadius = Math.max(0, Math.min(width / 2 - PADDING, height / 2 - PADDING));
    const radius = Math.min(Math.max(220, Math.min(width, height) * 0.3) + ring * 160, maxRadius);
    nodes.push({ id: agent.agentId, agent, x: width / 2 + Math.cos(angle) * radius, y: height / 2 + Math.sin(angle) * radius });
  });
  return nodes;
}

function edgeLine(source: Node, target: Node) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const distance = Math.max(Math.hypot(dx, dy), 1);
  return {
    x1: source.x + dx / distance * NODE_RADIUS,
    y1: source.y + dy / distance * NODE_RADIUS,
    x2: target.x - dx / distance * NODE_RADIUS,
    y2: target.y - dy / distance * NODE_RADIUS,
  };
}

export function AgentNetworkDiagram({ agents }: { agents: Agent[] }) {
  useLocalization();
  const { ref: measureRef, width: measuredWidth } = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const suppressClick = useRef<string | null>(null);
  const animationRef = useRef<number | null>(null);
  const offsetsRef = useRef<Record<string, Offset>>({});
  const [offsets, setOffsets] = useState<Record<string, Offset>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{ id: string; left: number; top: number } | null>(null);
  const sorted = useMemo(() => [...agents].sort((a, b) => nameOf(a).localeCompare(nameOf(b))), [agents]);
  const edges = useMemo(() => graphOf(sorted), [sorted]);
  const centerId = useMemo(() => selectNetworkOrchestrator(sorted, edges), [edges, sorted]);
  const width = Math.max(MIN_WIDTH, Math.round(measuredWidth) || 0);
  const height = clamp(Math.max(MIN_HEIGHT, Math.ceil(sorted.length / 5) * 500), MIN_HEIGHT, 1720);
  const homeNodes = useMemo(() => layoutOf(sorted, width, height, centerId), [centerId, height, sorted, width]);
  const displayedNodes = useMemo(() => homeNodes.map((node) => {
    const offset = offsets[node.id] ?? { x: 0, y: 0 };
    return { ...node, x: node.x + offset.x, y: node.y + offset.y };
  }), [homeNodes, offsets]);
  const nodesById = useMemo(() => new Map(displayedNodes.map((node) => [node.id, node])), [displayedNodes]);

  const applyOffsets = useCallback((next: Record<string, Offset>) => {
    offsetsRef.current = next;
    setOffsets(next);
  }, []);

  useEffect(() => {
    applyOffsets({});
    dragRef.current = null;
    setDragging(null);
  }, [applyOffsets, homeNodes]);

  useEffect(() => () => {
    if (animationRef.current != null) cancelAnimationFrame(animationRef.current);
  }, []);

  const setCanvas = useCallback((element: HTMLDivElement | null) => {
    canvasRef.current = element;
    measureRef(element);
  }, [measureRef]);

  function springHome(id: string, initial: Offset) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      applyOffsets({});
      return;
    }
    let position = { ...initial };
    let velocity = { x: 0, y: 0 };
    let previous = 0;
    const frame = (time: number) => {
      const delta = previous ? Math.min((time - previous) / 1000, 0.032) : 1 / 60;
      previous = time;
      velocity = { x: velocity.x + (-180 * position.x - 24 * velocity.x) * delta, y: velocity.y + (-180 * position.y - 24 * velocity.y) * delta };
      position = { x: position.x + velocity.x * delta, y: position.y + velocity.y * delta };
      if (Math.hypot(position.x, position.y) < 0.25 && Math.hypot(velocity.x, velocity.y) < 0.25) {
        animationRef.current = null;
        applyOffsets({});
        return;
      }
      applyOffsets({ [id]: position });
      animationRef.current = requestAnimationFrame(frame);
    };
    animationRef.current = requestAnimationFrame(frame);
  }

  function pointerDown(event: PointerEvent<HTMLAnchorElement>, id: string) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (animationRef.current != null) cancelAnimationFrame(animationRef.current);
    applyOffsets({});
    suppressClick.current = null;
    dragRef.current = { id, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, dragged: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function pointerMove(event: PointerEvent<HTMLAnchorElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.clientX;
    const dy = event.clientY - drag.clientY;
    if (!drag.dragged && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
    drag.dragged = true;
    setDragging(drag.id);
    event.preventDefault();
    const home = homeNodes.find((node) => node.id === drag.id);
    const bounds = canvasRef.current?.getBoundingClientRect();
    if (!home || !bounds) return;
    const scaleX = bounds.width ? width / bounds.width : 1;
    const scaleY = bounds.height ? height / bounds.height : 1;
    const nextX = clamp(home.x + dx * scaleX, PADDING, width - PADDING);
    const nextY = clamp(home.y + dy * scaleY, PADDING, height - PADDING);
    applyOffsets({ [drag.id]: { x: nextX - home.x, y: nextY - home.y } });
  }

  function pointerEnd(event: PointerEvent<HTMLAnchorElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(null);
    if (!drag.dragged) return;
    suppressClick.current = drag.id;
    springHome(drag.id, offsetsRef.current[drag.id] ?? { x: 0, y: 0 });
  }

  function showTooltip(id: string, element: HTMLElement) {
    const bounds = element.getBoundingClientRect();
    setTooltip({ id, left: clamp(bounds.left + bounds.width / 2, 120, window.innerWidth - 120), top: bounds.top - 10 });
  }

  if (!sorted.length) return <Card className="glass-panel empty-state"><Text fw={700}>{t("No agents to visualize")}</Text><Text c="dimmed">{t("Create agents to populate the network diagram.")}</Text></Card>;

  return <div ref={setCanvas} className="agent-network-diagram" data-testid="agent-network-diagram" style={{ height, minHeight: height }}>
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="agent-network-diagram__canvas" aria-hidden="true">
      {edges.map((edge) => {
        const source = nodesById.get(edge.source);
        const target = nodesById.get(edge.target);
        if (!source || !target) return null;
        return <line key={edge.key} data-edge-key={edge.key} {...edgeLine(source, target)} className="agent-network-diagram__line"/>;
      })}
    </svg>
    {displayedNodes.map((node) => {
      const label = `${nameOf(node.agent)}, ${typeOf(node.agent)}, ${node.agent.provider ? providerDisplayName(String(node.agent.provider)) : t("No provider")}, ${node.agent.model ?? t("No model")}`;
      return <Link key={node.id} to={`/agents/${encodeURIComponent(node.id)}`} className={`agent-network-node${dragging === node.id ? ' is-dragging' : ''}`}
        style={{ left: `${node.x / width * 100}%`, top: `${node.y / height * 100}%` }} aria-label={label} data-agent-id={node.id}
        data-orchestrator={node.id === centerId ? 'true' : undefined} draggable={false}
        onPointerDown={(event) => pointerDown(event, node.id)} onPointerMove={(event) => pointerMove(event)} onPointerUp={pointerEnd} onPointerCancel={pointerEnd}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => { if (suppressClick.current === node.id) { event.preventDefault(); event.stopPropagation(); suppressClick.current = null; } }}
        onMouseEnter={(event) => showTooltip(node.id, event.currentTarget)} onMouseLeave={() => setTooltip(null)}
        onFocus={(event) => showTooltip(node.id, event.currentTarget)} onBlur={() => setTooltip(null)}>
        <span className="agent-network-node__bubble"><AgentAvatar agent={node.agent} size={114} className="agent-network-node__avatar"/></span>
      </Link>;
    })}
    {tooltip ? createPortal((() => {
      const node = displayedNodes.find((item) => item.id === tooltip.id);
      return node ? <div role="tooltip" className="agent-network-tooltip" style={{ left: tooltip.left, top: tooltip.top }}>
        <strong>{nameOf(node.agent)}</strong><span><b>{t("Type")}</b>{typeOf(node.agent)}</span><span><b>{t("Provider")}</b>{node.agent.provider ? providerDisplayName(String(node.agent.provider)) : '—'}</span><span><b>{t("Model")}</b>{node.agent.model ?? '—'}</span>
      </div> : null;
    })(), document.body) : null}
  </div>;
}
