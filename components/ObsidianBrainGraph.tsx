'use client';

import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize2,
  Minimize2,
  Compass,
  Zap,
  Link2,
  X,
  CheckCircle2,
  AlertCircle,
  Circle,
} from 'lucide-react';
import type { GraphEdge, GraphNode, GraphNodeStatus, KnowledgeGraph, StudyMode } from '@/lib/db';

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

type FilterMode = 'all' | 'cross-note' | GraphNodeStatus;

interface ObsidianBrainGraphProps {
  graph?: KnowledgeGraph;
  onVerifyNode: (node: GraphNode, mode: StudyMode) => void;
  compact?: boolean;
}

const STATUS_STYLE: Record<
  GraphNodeStatus,
  { color: string; glow: string; label: string; badgeClass: string }
> = {
  verified: {
    color: '#34D399',
    glow: 'rgba(52, 211, 153, 0.28)',
    label: 'Verified',
    badgeClass: 'bg-status-emerald/15 border-status-emerald/35 text-status-emerald',
  },
  unverified: {
    color: '#8A8780',
    glow: 'rgba(138, 135, 128, 0.16)',
    label: 'Unverified',
    badgeClass: 'bg-white/5 border-white/15 text-ivory-muted',
  },
  broken: {
    color: '#FB7185',
    glow: 'rgba(251, 113, 133, 0.34)',
    label: 'Broken Link',
    badgeClass: 'bg-status-rose/15 border-status-rose/40 text-status-rose',
  },
};

export default function ObsidianBrainGraph({
  graph,
  onVerifyNode,
  compact = false,
}: ObsidianBrainGraphProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [filter, setFilter] = useState<FilterMode>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const isMini = compact && !isFullscreen;
  const isMiniRef = useRef(isMini);
  useEffect(() => {
    isMiniRef.current = isMini;
    camRef.current = { x: 0, y: 0, zoom: isMini ? 0.52 : 1 };
  }, [isMini]);

  const nodesRef = useRef<SimNode[]>([]);
  const edgesRef = useRef<GraphEdge[]>([]);
  const camRef = useRef<{ x: number; y: number; zoom: number }>({
    x: 0,
    y: 0,
    zoom: compact ? 0.52 : 1,
  });
  const dragRef = useRef<{
    type: 'none' | 'node' | 'pan';
    nodeId?: string;
    startX: number;
    startY: number;
    camStartX: number;
    camStartY: number;
    moved: boolean;
  }>({ type: 'none', startX: 0, startY: 0, camStartX: 0, camStartY: 0, moved: false });

  const filterRef = useRef<FilterMode>(filter);
  const selectedRef = useRef<string | null>(selectedNodeId);
  const hoveredRef = useRef<string | null>(hoveredNodeId);

  useEffect(() => {
    filterRef.current = filter;
  }, [filter]);
  useEffect(() => {
    selectedRef.current = selectedNodeId;
  }, [selectedNodeId]);
  useEffect(() => {
    hoveredRef.current = hoveredNodeId;
  }, [hoveredNodeId]);

  const counts = useMemo(() => {
    const nodes = graph?.nodes || [];
    const edges = graph?.edges || [];
    return {
      total: nodes.length,
      verified: nodes.filter((n) => n.status === 'verified').length,
      unverified: nodes.filter((n) => n.status === 'unverified').length,
      broken: nodes.filter((n) => n.status === 'broken').length,
      crossBridges: edges.filter((e) => e.isCrossNote).length,
    };
  }, [graph]);

  // Seed node positions grouped neatly by note cluster
  useEffect(() => {
    const rawNodes = graph?.nodes || [];
    const rawEdges = graph?.edges || [];
    const prevPos = new Map(nodesRef.current.map((n) => [n.id, { x: n.x, y: n.y }]));

    const noteGroups = Array.from(new Set(rawNodes.map((n) => n.noteId)));
    const groupAngleMap = new Map<string, number>();
    noteGroups.forEach((nid, idx) => {
      groupAngleMap.set(nid, (idx / Math.max(1, noteGroups.length)) * Math.PI * 2);
    });

    nodesRef.current = rawNodes.map((n, idx) => {
      const existing = prevPos.get(n.id);
      if (existing) {
        return { ...n, x: existing.x, y: existing.y, vx: 0, vy: 0 };
      }
      const gAngle = groupAngleMap.get(n.noteId) ?? 0;
      const clusterRadius = noteGroups.length > 1 ? 115 : 0;
      const localAngle = ((idx * 2.39996) % (Math.PI * 2));
      const localRadius = 48 + (idx % 3) * 26;
      return {
        ...n,
        x: Math.cos(gAngle) * clusterRadius + Math.cos(localAngle) * localRadius,
        y: Math.sin(gAngle) * clusterRadius + Math.sin(localAngle) * localRadius,
        vx: 0,
        vy: 0,
      };
    });
    edgesRef.current = rawEdges;
    if (selectedNodeId && !rawNodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
  }, [graph, selectedNodeId]);

  const screenToWorld = useCallback((sx: number, sy: number, width: number, height: number) => {
    const cam = camRef.current;
    return {
      x: (sx - width / 2 - cam.x) / cam.zoom,
      y: (sy - height / 2 - cam.y) / cam.zoom,
    };
  }, []);

  // Force simulation + Canvas renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let rafId = 0;
    let time = 0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(160, Math.floor(rect.width * dpr));
      canvas.height = Math.max(120, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    };
    resize();
    window.addEventListener('resize', resize);

    const step = () => {
      time += 0.03;
      const nodes = nodesRef.current;
      const edges = edgesRef.current;
      const activeFilter = filterRef.current;
      const selId = selectedRef.current;
      const hovId = hoveredRef.current;
      const focusId = hovId || selId;

      // 1. Physics forces
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        // Gentle pull toward center
        a.vx += -a.x * 0.0028;
        a.vy += -a.y * 0.0028;

        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = dx * dx + dy * dy + 1;
          const dist = Math.sqrt(distSq);
          const repulsion = 3600 / distSq;
          const fx = (dx / dist) * repulsion;
          const fy = (dy / dist) * repulsion;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      for (const e of edges) {
        const s = nodeMap.get(e.source);
        const t = nodeMap.get(e.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const targetLen = e.isCrossNote ? 165 : 105;
        const force = (dist - targetLen) * 0.014;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        s.vx += fx;
        s.vy += fy;
        t.vx -= fx;
        t.vy -= fy;
      }

      for (const n of nodes) {
        if (dragRef.current.type === 'node' && dragRef.current.nodeId === n.id) continue;
        n.vx *= 0.84;
        n.vy *= 0.84;
        n.x += n.vx;
        n.y += n.vy;
      }

      // 2. Render
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.width / dpr;
        const h = canvas.height / dpr;
        const cam = camRef.current;

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.fillStyle = '#0E0E11';
        ctx.fillRect(0, 0, w, h);

        // Subtle Obsidian dot grid
        const gridStep = 28 * cam.zoom;
        if (gridStep > 10) {
          const offsetX = ((w / 2 + cam.x) % gridStep + gridStep) % gridStep;
          const offsetY = ((h / 2 + cam.y) % gridStep + gridStep) % gridStep;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
          for (let gx = offsetX; gx < w; gx += gridStep) {
            for (let gy = offsetY; gy < h; gy += gridStep) {
              ctx.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
            }
          }
        }

        ctx.translate(w / 2 + cam.x, h / 2 + cam.y);
        ctx.scale(cam.zoom, cam.zoom);

        // Neighbor lookup for focus highlighting
        const neighborIds = new Set<string>();
        if (focusId) {
          neighborIds.add(focusId);
          for (const e of edges) {
            if (e.source === focusId) neighborIds.add(e.target);
            if (e.target === focusId) neighborIds.add(e.source);
          }
        }

        const isNodeVisible = (n: SimNode) => {
          if (activeFilter === 'all') return true;
          if (activeFilter === 'cross-note') {
            return edges.some((e) => e.isCrossNote && (e.source === n.id || e.target === n.id));
          }
          return n.status === activeFilter;
        };

        // Draw edges
        for (const e of edges) {
          const s = nodeMap.get(e.source);
          const t = nodeMap.get(e.target);
          if (!s || !t) continue;
          if (activeFilter === 'cross-note' && !e.isCrossNote) continue;

          const relatedToFocus = !focusId || e.source === focusId || e.target === focusId;
          const dimmed = !relatedToFocus || (!isNodeVisible(s) && !isNodeVisible(t));

          ctx.save();
          ctx.beginPath();
          if (e.isCrossNote) {
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = dimmed
              ? 'rgba(245, 158, 11, 0.14)'
              : 'rgba(245, 158, 11, 0.72)';
            ctx.lineWidth = relatedToFocus && focusId ? 2.2 : 1.5;
          } else {
            ctx.strokeStyle = dimmed
              ? 'rgba(255, 255, 255, 0.05)'
              : 'rgba(255, 255, 255, 0.18)';
            ctx.lineWidth = relatedToFocus && focusId ? 1.6 : 1.1;
          }
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(t.x, t.y);
          ctx.stroke();

          // Cross-note bridge pill label when hovered/selected or cross-note filter
          if (e.isCrossNote && e.label && (!dimmed && (focusId ? relatedToFocus : activeFilter === 'cross-note'))) {
            const mx = (s.x + t.x) / 2;
            const my = (s.y + t.y) / 2;
            ctx.setLineDash([]);
            ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
            const textW = ctx.measureText(e.label).width;
            ctx.fillStyle = 'rgba(19, 19, 22, 0.92)';
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(mx - textW / 2 - 6, my - 9, textW + 12, 18, 6);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#F59E0B';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(e.label, mx, my);
          }
          ctx.restore();
        }

        // Draw nodes
        for (const n of nodes) {
          const st = STATUS_STYLE[n.status] || STATUS_STYLE.unverified;
          const visible = isNodeVisible(n);
          const isFocused = n.id === focusId;
          const isNeighbor = !focusId || neighborIds.has(n.id);
          const alpha = !visible ? 0.16 : isNeighbor ? 1 : 0.25;

          const baseRadius = n.status === 'broken' ? 10 : n.status === 'verified' ? 9.5 : 8;
          const radius = isFocused ? baseRadius + 2.5 : baseRadius;

          ctx.save();
          ctx.globalAlpha = alpha;

          // Pulsing halo for broken links or glow for verified
          if (n.status === 'broken' && visible) {
            const pulse = 1 + Math.sin(time * 2.2) * 0.25;
            ctx.beginPath();
            ctx.arc(n.x, n.y, radius * 1.9 * pulse, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(251, 113, 133, 0.18)';
            ctx.fill();
          } else if (n.status === 'verified' || isFocused) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, radius * 1.8, 0, Math.PI * 2);
            ctx.fillStyle = st.glow;
            ctx.fill();
          }

          // Outer ring if selected
          if (n.id === selId) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, radius + 4, 0, Math.PI * 2);
            ctx.strokeStyle = '#F59E0B';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }

          // Node circle
          ctx.beginPath();
          ctx.arc(n.x, n.y, radius, 0, Math.PI * 2);
          ctx.fillStyle = st.color;
          ctx.fill();
          ctx.strokeStyle = '#0E0E11';
          ctx.lineWidth = 2;
          ctx.stroke();

          // Label below node (in mini card, only show on hover to keep constellation super clean)
          if (!isMiniRef.current || isFocused) {
            const label = n.label.length > 26 ? `${n.label.slice(0, 24)}…` : n.label;
            ctx.font = isFocused
              ? '600 11.5px system-ui, -apple-system, sans-serif'
              : '500 10.5px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle = isFocused ? '#F4F2EC' : '#C9C5BC';
            ctx.fillText(label, n.x, n.y + radius + 6);
          }

          ctx.restore();
        }

        ctx.restore();
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [isFullscreen]);

  const findHitNode = (clientX: number, clientY: number): SimNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const world = screenToWorld(clientX - rect.left, clientY - rect.top, rect.width, rect.height);
    for (let i = nodesRef.current.length - 1; i >= 0; i--) {
      const n = nodesRef.current[i];
      const dx = world.x - n.x;
      const dy = world.y - n.y;
      if (dx * dx + dy * dy <= 256) {
        return n;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const hit = findHitNode(e.clientX, e.clientY);
    if (hit) {
      dragRef.current = {
        type: 'node',
        nodeId: hit.id,
        startX: e.clientX,
        startY: e.clientY,
        camStartX: camRef.current.x,
        camStartY: camRef.current.y,
        moved: false,
      };
    } else {
      dragRef.current = {
        type: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        camStartX: camRef.current.x,
        camStartY: camRef.current.y,
        moved: false,
      };
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const d = dragRef.current;

    if (d.type === 'node' && d.nodeId) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) d.moved = true;
      const rect = canvas.getBoundingClientRect();
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
      const node = nodesRef.current.find((n) => n.id === d.nodeId);
      if (node) {
        node.x = world.x;
        node.y = world.y;
        node.vx = 0;
        node.vy = 0;
      }
      return;
    }

    if (d.type === 'pan') {
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.hypot(dx, dy) > 4) d.moved = true;
      camRef.current.x = d.camStartX + dx;
      camRef.current.y = d.camStartY + dy;
      return;
    }

    const hit = findHitNode(e.clientX, e.clientY);
    setHoveredNodeId(hit ? hit.id : null);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d.moved) {
      if (d.type === 'node' && d.nodeId) {
        if (isMiniRef.current) {
          setIsFullscreen(true);
          setSelectedNodeId(d.nodeId);
        } else {
          setSelectedNodeId((prev) => (prev === d.nodeId ? null : d.nodeId!));
        }
      } else if (d.type === 'pan') {
        setSelectedNodeId(null);
      }
    }
    dragRef.current = { type: 'none', startX: 0, startY: 0, camStartX: 0, camStartY: 0, moved: false };
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    camRef.current.zoom = Math.max(0.45, Math.min(2.4, camRef.current.zoom * factor));
  };

  const selectedNode = useMemo(
    () => (graph?.nodes || []).find((n) => n.id === selectedNodeId) || null,
    [graph, selectedNodeId]
  );

  const selectedConnections = useMemo(() => {
    if (!selectedNode || !graph) return [];
    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    return graph.edges
      .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
      .map((e) => {
        const otherId = e.source === selectedNode.id ? e.target : e.source;
        return {
          edge: e,
          other: nodeMap.get(otherId),
        };
      })
      .filter((x) => Boolean(x.other));
  }, [selectedNode, graph]);

  const filterPills: Array<{ id: FilterMode; label: string; count?: number }> = [
    { id: 'all', label: 'All Nodes', count: counts.total },
    { id: 'cross-note', label: 'Cross-Note Bridges', count: counts.crossBridges },
    { id: 'broken', label: 'Broken', count: counts.broken },
    { id: 'unverified', label: 'Unverified', count: counts.unverified },
    { id: 'verified', label: 'Verified', count: counts.verified },
  ];

  const graphBody = (
    <div
      className={
        isFullscreen
          ? 'w-full h-full max-w-6xl obsidian-card rounded-3xl flex flex-col overflow-hidden shadow-2xl'
          : isMini
          ? 'group relative w-full h-full min-h-[148px] obsidian-card rounded-2xl flex flex-col overflow-hidden'
          : 'obsidian-card rounded-3xl flex flex-col overflow-hidden'
      }
    >
      {/* Top Graph Header & Filters (only in full/expanded view, never in compact card) */}
      {!isMini && (
        <div className="px-5 py-3.5 border-b border-hairline bg-obsidian-card flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-[11px] uppercase tracking-widest text-amber-warm">
              Obsidian Brain Map
            </span>
            <span className="text-ivory-dim">·</span>
            <div className="flex items-center gap-3 text-[11px] font-mono text-ivory-muted">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-status-emerald" /> {counts.verified} verified
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#8A8780]" /> {counts.unverified} unverified
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-status-rose" /> {counts.broken} broken
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {filterPills.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setFilter(p.id)}
                className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border transition ${
                  filter === p.id
                    ? 'bg-amber-warm/15 border-amber-warm/45 text-amber-warm'
                    : 'bg-obsidian border-hairline text-ivory-muted hover:text-ivory'
                }`}
              >
                {p.label}
                {typeof p.count === 'number' ? ` (${p.count})` : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Interactive Canvas Area */}
      <div
        ref={containerRef}
        className={`relative w-full bg-[#0E0E11] ${
          isFullscreen ? 'flex-1' : isMini ? 'flex-1 min-h-[148px]' : 'h-[360px]'
        }`}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onWheel={handleWheel}
          className="w-full h-full block cursor-grab active:cursor-grabbing"
        />

        {/* Controls: Hover-only Reload + Maximize in compact mode; full zoom/reset/close in expanded mode */}
        {isMini ? (
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1 bg-obsidian-card/90 border border-hairline rounded-xl p-1 backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity duration-200">
            <button
              type="button"
              onClick={() => {
                camRef.current = { x: 0, y: 0, zoom: 0.52 };
              }}
              className="p-1.5 rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory"
              title="Reset view"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen(true)}
              className="p-1.5 rounded-lg hover:bg-white/5 text-ivory-muted hover:text-amber-warm"
              title="Expand Brain Map"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="absolute top-3 right-3 flex items-center gap-1 bg-obsidian-card/90 border border-hairline rounded-xl p-1 backdrop-blur-sm">
            <button
              type="button"
              onClick={() => (camRef.current.zoom = Math.min(2.4, camRef.current.zoom * 1.18))}
              className="p-1.5 rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory"
              title="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => (camRef.current.zoom = Math.max(0.45, camRef.current.zoom * 0.85))}
              className="p-1.5 rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory"
              title="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                camRef.current = { x: 0, y: 0, zoom: 1 };
              }}
              className="p-1.5 rounded-lg hover:bg-white/5 text-ivory-muted hover:text-ivory"
              title="Reset view"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-white/10 mx-0.5" />
            <button
              type="button"
              onClick={() => setIsFullscreen(false)}
              className="p-1.5 rounded-lg hover:bg-white/5 text-ivory-muted hover:text-amber-warm"
              title="Close expanded view"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Selected Node Inspector Card (only in expanded view) */}
        {!isMini && selectedNode && (
          <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-96 rounded-2xl bg-obsidian-card/95 border border-hairline p-4 backdrop-blur-md shadow-2xl space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                      STATUS_STYLE[selectedNode.status].badgeClass
                    }`}
                  >
                    {selectedNode.status === 'verified' ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : selectedNode.status === 'broken' ? (
                      <AlertCircle className="w-3 h-3" />
                    ) : (
                      <Circle className="w-3 h-3" />
                    )}
                    {STATUS_STYLE[selectedNode.status].label}
                  </span>
                  <span className="font-mono text-[10px] text-ivory-dim truncate max-w-[160px]">
                    {selectedNode.noteTitle}
                  </span>
                </div>
                <h3 className="font-serif text-xl text-ivory leading-tight">
                  {selectedNode.label}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="p-1 rounded-lg hover:bg-white/5 text-ivory-dim hover:text-ivory"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedNode.reason && (
              <p className="text-xs text-status-rose bg-status-rose/10 border border-status-rose/25 rounded-xl px-3 py-2 leading-relaxed">
                {selectedNode.reason}
              </p>
            )}

            {selectedConnections.length > 0 && (
              <div className="space-y-1">
                <div className="font-mono text-[10px] uppercase tracking-widest text-ivory-dim">
                  Connected Concepts ({selectedConnections.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedConnections.slice(0, 4).map(({ edge, other }) => (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => setSelectedNodeId(other!.id)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono border transition ${
                        edge.isCrossNote
                          ? 'bg-amber-warm/10 border-amber-warm/30 text-amber-warm hover:bg-amber-warm/20'
                          : 'bg-obsidian border-hairline text-ivory-muted hover:text-ivory'
                      }`}
                    >
                      {edge.isCrossNote && <Link2 className="w-2.5 h-2.5" />}
                      <span className="truncate max-w-[140px]">{other!.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onVerifyNode(selectedNode, 'deep-dive')}
                className="flex-1 px-3 py-2 rounded-xl bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Compass className="w-3.5 h-3.5" />
                Verify Node (Deep Dive)
              </button>
              <button
                type="button"
                onClick={() => onVerifyNode(selectedNode, 'quick-drill')}
                className="px-3 py-2 rounded-xl bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-ivory text-xs font-medium flex items-center gap-1.5 transition"
              >
                <Zap className="w-3.5 h-3.5 text-amber-warm" />
                Quick Drill
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (isFullscreen) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm p-4 sm:p-8 flex items-center justify-center"
        onClick={() => setIsFullscreen(false)}
      >
        <div className="w-full h-full max-w-6xl" onClick={(e) => e.stopPropagation()}>
          {graphBody}
        </div>
      </div>
    );
  }

  return graphBody;
}
