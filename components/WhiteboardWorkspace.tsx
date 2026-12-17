'use client';

import React, { useState, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import '@excalidraw/excalidraw/index.css';
import {
  Sparkles,
  Square,
  ArrowRight,
  StickyNote,
  Loader2,
  Wand2,
  Undo2,
  X,
} from 'lucide-react';
import type { BoardRepairSpec } from '@/lib/db';

const Excalidraw = dynamic(
  () => import('@excalidraw/excalidraw').then((mod) => mod.Excalidraw),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex items-center justify-center bg-[#0E0E11] text-ivory-muted text-sm font-mono">
        Loading Excalidraw Canvas...
      </div>
    ),
  }
);

export function serializeExcalidrawElements(elements: readonly any[]): string {
  if (!elements || elements.length === 0) return '';
  const active = elements.filter((e) => !e.isDeleted);
  if (active.length === 0) return '';

  const textItems = active
    .filter((e) => e.type === 'text' && e.text?.trim())
    .map((e) => `"${e.text.trim()}"`);

  const shapes = active.filter((e) => ['rectangle', 'ellipse', 'diamond'].includes(e.type)).length;
  const arrows = active.filter((e) => e.type === 'arrow' || e.type === 'line').length;
  const freedraw = active.filter((e) => e.type === 'freedraw').length;

  const parts: string[] = [];
  parts.push(`Shapes: ${shapes}, Arrows/Links: ${arrows}, Freehand strokes: ${freedraw}`);
  if (textItems.length > 0) {
    parts.push(`Labels on board: ${textItems.slice(0, 20).join(', ')}`);
  }
  return parts.join(' | ');
}

interface WhiteboardWorkspaceProps {
  onCheckBoard: (payload: { diagramSummary: string; imageBase64?: string }) => Promise<void>;
  checking?: boolean;
  accentLabel?: string;
  pendingRepair?: BoardRepairSpec | null;
  onDismissRepair?: () => void;
  onRequestRepair?: (payload: {
    diagramSummary: string;
    imageBase64?: string;
  }) => Promise<BoardRepairSpec | null>;
  repairing?: boolean;
}

export default function WhiteboardWorkspace({
  onCheckBoard,
  checking = false,
  accentLabel = 'Check',
  pendingRepair = null,
  onDismissRepair,
  onRequestRepair,
  repairing = false,
}: WhiteboardWorkspaceProps) {
  const [excalidrawAPI, setExcalidrawAPI] = useState<any>(null);
  const [elementsCount, setElementsCount] = useState(0);
  const [hasMiloSketch, setHasMiloSketch] = useState(false);
  const miloInjectedIdsRef = useRef<Set<string>>(new Set());

  const captureBoardPayload = useCallback(async () => {
    if (!excalidrawAPI) return { diagramSummary: '', imageBase64: undefined };
    const elements = excalidrawAPI.getSceneElements() || [];
    const diagramSummary = serializeExcalidrawElements(elements);

    let imageBase64: string | undefined;
    try {
      const activeEls = elements.filter((e: any) => !e.isDeleted);
      if (activeEls.length > 0) {
        const { exportToBlob } = await import('@excalidraw/excalidraw');
        const blob = await exportToBlob({
          elements: activeEls,
          appState: {
            ...excalidrawAPI.getAppState(),
            exportWithDarkMode: true,
            exportBackground: true,
            viewBackgroundColor: '#0E0E11',
          },
          files: excalidrawAPI.getFiles(),
          maxWidthOrHeight: 1024,
        });

        imageBase64 = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(blob);
        });
      }
    } catch (err) {
      console.warn('[WhiteboardWorkspace] PNG export warning:', err);
    }

    return { diagramSummary, imageBase64 };
  }, [excalidrawAPI]);

  const injectRepairIntoCanvas = useCallback(
    (repair: BoardRepairSpec) => {
      if (!excalidrawAPI || !repair || !repair.nodes?.length) return;

      const currentAll = excalidrawAPI.getSceneElements() || [];
      // Replace any previous Milo repair cleanly so board stays uncluttered
      const baseElements = currentAll.filter(
        (el: any) => !el.isDeleted && !miloInjectedIdsRef.current.has(el.id)
      );

      // Compute bounding box of student's existing drawing so Milo draws beside it without overlap
      let originX = 100;
      let originY = 120;
      if (baseElements.length > 0) {
        let maxX = -Infinity;
        let minY = Infinity;
        for (const el of baseElements) {
          const x2 = (el.x || 0) + (el.width || 120);
          if (x2 > maxX) maxX = x2;
          if ((el.y || 0) < minY) minY = el.y || 0;
        }
        originX = Math.max(120, maxX + 90);
        originY = Math.max(90, minY);
      }

      const now = Date.now();
      const toneStroke: Record<string, string> = {
        amber: '#F59E0B',
        emerald: '#34D399',
        rose: '#FB7185',
      };
      const toneBg: Record<string, string> = {
        amber: '#2a1f0b',
        emerald: '#0c271f',
        rose: '#2d121a',
      };

      const boxW = 185;
      const boxH = 74;
      const gapX = 68;
      const created: any[] = [];
      const newIds = new Set<string>();

      const totalW =
        repair.nodes.length * boxW + Math.max(0, repair.nodes.length - 1) * gapX + 48;
      const frameH = boxH + 92;

      // Dashed frame around Milo's repair
      const frameId = `milo_frame_${now}`;
      newIds.add(frameId);
      created.push({
        type: 'rectangle',
        version: 2,
        versionNonce: now,
        isDeleted: false,
        id: frameId,
        fillStyle: 'solid',
        strokeWidth: 1,
        strokeStyle: 'dashed',
        roughness: 1,
        opacity: 85,
        angle: 0,
        x: originX - 24,
        y: originY - 46,
        strokeColor: '#F59E0B',
        backgroundColor: 'transparent',
        width: totalW,
        height: frameH,
        seed: 101,
        groupIds: [],
        frameId: null,
        roundness: { type: 3 },
        boundElements: [],
        updated: now,
        link: null,
        locked: false,
      });

      const titleId = `milo_title_${now}`;
      const headerLabel = `✦ Milo's Visual Repair: ${repair.summary}`;
      newIds.add(titleId);
      created.push({
        type: 'text',
        version: 2,
        versionNonce: now + 1,
        isDeleted: false,
        id: titleId,
        fillStyle: 'solid',
        strokeWidth: 1,
        strokeStyle: 'solid',
        roughness: 0,
        opacity: 100,
        angle: 0,
        x: originX - 10,
        y: originY - 34,
        strokeColor: '#F59E0B',
        backgroundColor: 'transparent',
        width: Math.min(totalW - 20, headerLabel.length * 8.2),
        height: 20,
        seed: 102,
        groupIds: [],
        frameId: null,
        roundness: null,
        boundElements: [],
        updated: now,
        link: null,
        locked: false,
        text: headerLabel,
        fontSize: 14,
        fontFamily: 3,
        textAlign: 'left',
        verticalAlign: 'top',
        containerId: null,
        originalText: headerLabel,
        lineHeight: 1.2,
      });

      const nodePositions = new Map<string, { x: number; y: number }>();

      repair.nodes.forEach((node, idx) => {
        const bx = originX + idx * (boxW + gapX);
        const by = originY + 8;
        nodePositions.set(node.id, { x: bx, y: by });

        const rectId = `milo_box_${now}_${idx}`;
        const txtId = `milo_txt_${now}_${idx}`;
        newIds.add(rectId);
        newIds.add(txtId);

        created.push({
          type: 'rectangle',
          version: 2,
          versionNonce: now + 10 + idx,
          isDeleted: false,
          id: rectId,
          fillStyle: 'solid',
          strokeWidth: 2,
          strokeStyle: 'solid',
          roughness: 1,
          opacity: 100,
          angle: 0,
          x: bx,
          y: by,
          strokeColor: toneStroke[node.tone] || '#F59E0B',
          backgroundColor: toneBg[node.tone] || '#1A1A1F',
          width: boxW,
          height: boxH,
          seed: 200 + idx,
          groupIds: [],
          frameId: null,
          roundness: { type: 3 },
          boundElements: [],
          updated: now,
          link: null,
          locked: false,
        });

        const fullLabel = node.sublabel ? `${node.label}\n(${node.sublabel})` : node.label;
        created.push({
          type: 'text',
          version: 2,
          versionNonce: now + 40 + idx,
          isDeleted: false,
          id: txtId,
          fillStyle: 'solid',
          strokeWidth: 1,
          strokeStyle: 'solid',
          roughness: 0,
          opacity: 100,
          angle: 0,
          x: bx + 12,
          y: by + (node.sublabel ? 15 : 26),
          strokeColor: '#F4F2EC',
          backgroundColor: 'transparent',
          width: boxW - 24,
          height: 44,
          seed: 300 + idx,
          groupIds: [],
          frameId: null,
          roundness: null,
          boundElements: [],
          updated: now,
          link: null,
          locked: false,
          text: fullLabel,
          fontSize: 15,
          fontFamily: 1,
          textAlign: 'center',
          verticalAlign: 'middle',
          containerId: null,
          originalText: fullLabel,
          lineHeight: 1.25,
        });
      });

      repair.edges.forEach((edge, idx) => {
        const fromPos = nodePositions.get(edge.from);
        const toPos = nodePositions.get(edge.to);
        if (!fromPos || !toPos) return;

        const startX = fromPos.x + boxW + 4;
        const startY = fromPos.y + boxH / 2;
        const endX = toPos.x - 4;
        const endY = toPos.y + boxH / 2;

        const arrowId = `milo_arr_${now}_${idx}`;
        newIds.add(arrowId);
        created.push({
          type: 'arrow',
          version: 2,
          versionNonce: now + 80 + idx,
          isDeleted: false,
          id: arrowId,
          fillStyle: 'solid',
          strokeWidth: 2,
          strokeStyle: 'solid',
          roughness: 1,
          opacity: 100,
          angle: 0,
          x: startX,
          y: startY,
          strokeColor: '#F59E0B',
          backgroundColor: 'transparent',
          width: Math.abs(endX - startX),
          height: Math.abs(endY - startY),
          seed: 400 + idx,
          groupIds: [],
          frameId: null,
          roundness: { type: 2 },
          boundElements: [],
          updated: now,
          link: null,
          locked: false,
          points: [
            [0, 0],
            [endX - startX, endY - startY],
          ],
          lastCommittedPoint: null,
          startBinding: null,
          endBinding: null,
          startArrowhead: null,
          endArrowhead: 'arrow',
        });

        if (edge.label) {
          const lblId = `milo_elbl_${now}_${idx}`;
          newIds.add(lblId);
          created.push({
            type: 'text',
            version: 2,
            versionNonce: now + 110 + idx,
            isDeleted: false,
            id: lblId,
            fillStyle: 'solid',
            strokeWidth: 1,
            strokeStyle: 'solid',
            roughness: 0,
            opacity: 100,
            angle: 0,
            x: (startX + endX) / 2 - 32,
            y: (startY + endY) / 2 - 22,
            strokeColor: '#FBBF24',
            backgroundColor: 'transparent',
            width: 64,
            height: 16,
            seed: 500 + idx,
            groupIds: [],
            frameId: null,
            roundness: null,
            boundElements: [],
            updated: now,
            link: null,
            locked: false,
            text: edge.label,
            fontSize: 12,
            fontFamily: 3,
            textAlign: 'center',
            verticalAlign: 'middle',
            containerId: null,
            originalText: edge.label,
            lineHeight: 1.2,
          });
        }
      });

      miloInjectedIdsRef.current = newIds;
      const updated = [...baseElements, ...created];
      excalidrawAPI.updateScene({ elements: updated });
      setElementsCount(updated.length);
      setHasMiloSketch(true);
      onDismissRepair?.();

      if (typeof excalidrawAPI.scrollToContent === 'function') {
        try {
          excalidrawAPI.scrollToContent(created, { fitToContent: true, animate: true });
        } catch {
          // ignore if Excalidraw viewport hasn't settled
        }
      }
    },
    [excalidrawAPI, onDismissRepair]
  );

  const handleUndoMiloSketch = () => {
    if (!excalidrawAPI) return;
    const current = excalidrawAPI.getSceneElements() || [];
    const cleaned = current.filter((el: any) => !miloInjectedIdsRef.current.has(el.id));
    miloInjectedIdsRef.current.clear();
    excalidrawAPI.updateScene({ elements: cleaned });
    setElementsCount(cleaned.filter((e: any) => !e.isDeleted).length);
    setHasMiloSketch(false);
  };

  const addQuickShape = (label: string, color: string) => {
    if (!excalidrawAPI) return;
    const current = excalidrawAPI.getSceneElements() || [];
    const offsetX = 120 + (current.length % 4) * 180;
    const offsetY = 120 + Math.floor(current.length / 4) * 120;
    const now = Date.now();

    const rect = {
      type: 'rectangle',
      version: 2,
      versionNonce: now,
      isDeleted: false,
      id: `box_${now}_${Math.random().toString(36).slice(2, 6)}`,
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      opacity: 100,
      angle: 0,
      x: offsetX,
      y: offsetY,
      strokeColor: color,
      backgroundColor: 'transparent',
      width: 155,
      height: 68,
      seed: Math.floor(Math.random() * 100000),
      groupIds: [],
      frameId: null,
      roundness: { type: 3 },
      boundElements: [],
      updated: now,
      link: null,
      locked: false,
    };

    const text = {
      type: 'text',
      version: 2,
      versionNonce: now + 1,
      isDeleted: false,
      id: `txt_${now}_${Math.random().toString(36).slice(2, 6)}`,
      fillStyle: 'solid',
      strokeWidth: 1,
      strokeStyle: 'solid',
      roughness: 1,
      opacity: 100,
      angle: 0,
      x: offsetX + 18,
      y: offsetY + 24,
      strokeColor: '#F4F2EC',
      backgroundColor: 'transparent',
      width: 120,
      height: 20,
      seed: Math.floor(Math.random() * 100000),
      groupIds: [],
      frameId: null,
      roundness: null,
      boundElements: [],
      updated: now,
      link: null,
      locked: false,
      text: label,
      fontSize: 16,
      fontFamily: 1,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: null,
      originalText: label,
      lineHeight: 1.25,
    };

    const updated = [...current, rect, text];
    excalidrawAPI.updateScene({ elements: updated });
    setElementsCount(updated.filter((e: any) => !e.isDeleted).length);
  };

  const addQuickArrow = () => {
    if (!excalidrawAPI) return;
    const current = excalidrawAPI.getSceneElements() || [];
    const now = Date.now();
    const arrow = {
      type: 'arrow',
      version: 2,
      versionNonce: now,
      isDeleted: false,
      id: `arr_${now}_${Math.random().toString(36).slice(2, 6)}`,
      fillStyle: 'solid',
      strokeWidth: 2,
      strokeStyle: 'solid',
      roughness: 1,
      opacity: 100,
      angle: 0,
      x: 220 + (current.length % 3) * 60,
      y: 220,
      strokeColor: '#F59E0B',
      backgroundColor: 'transparent',
      width: 110,
      height: 0,
      seed: Math.floor(Math.random() * 100000),
      groupIds: [],
      frameId: null,
      roundness: { type: 2 },
      boundElements: [],
      updated: now,
      link: null,
      locked: false,
      points: [
        [0, 0],
        [110, 0],
      ],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: 'arrow',
    };
    const updated = [...current, arrow];
    excalidrawAPI.updateScene({ elements: updated });
    setElementsCount(updated.filter((e: any) => !e.isDeleted).length);
  };

  const handleCheckBoard = useCallback(async () => {
    if (!excalidrawAPI || checking) return;
    const payload = await captureBoardPayload();
    await onCheckBoard(payload);
  }, [excalidrawAPI, checking, captureBoardPayload, onCheckBoard]);

  const handleMiloShowMissingLink = useCallback(async () => {
    if (pendingRepair) {
      injectRepairIntoCanvas(pendingRepair);
      return;
    }
    if (!onRequestRepair || repairing) return;
    const payload = await captureBoardPayload();
    const repair = await onRequestRepair(payload);
    if (repair) {
      injectRepairIntoCanvas(repair);
    }
  }, [pendingRepair, injectRepairIntoCanvas, onRequestRepair, repairing, captureBoardPayload]);

  return (
    <div className="w-full h-full flex flex-col rounded-2xl border border-hairline bg-[#0E0E11] overflow-hidden excalidraw-obsidian">
      {/* Compact Study Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-obsidian-card border-b border-hairline shrink-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => addQuickShape('Concept', '#F59E0B')}
            className="px-2.5 py-1 rounded-lg bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs text-ivory flex items-center gap-1.5 transition"
          >
            <Square className="w-3 h-3 text-amber-warm" />
            Box
          </button>
          <button
            type="button"
            onClick={addQuickArrow}
            className="px-2.5 py-1 rounded-lg bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs text-ivory flex items-center gap-1.5 transition"
          >
            <ArrowRight className="w-3 h-3 text-amber-warm" />
            Arrow
          </button>
          <button
            type="button"
            onClick={() => addQuickShape('Key Insight', '#34D399')}
            className="px-2.5 py-1 rounded-lg bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs text-ivory flex items-center gap-1.5 transition"
          >
            <StickyNote className="w-3 h-3 text-status-emerald" />
            Callout
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {hasMiloSketch && (
            <button
              type="button"
              onClick={handleUndoMiloSketch}
              className="px-2.5 py-1.5 rounded-xl bg-obsidian-elevated hover:bg-obsidian-hover border border-hairline text-xs text-ivory-muted hover:text-ivory flex items-center gap-1.5 transition"
              title="Remove Milo's drawn repair"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Undo
            </button>
          )}

          {onRequestRepair && (
            <button
              type="button"
              onClick={handleMiloShowMissingLink}
              disabled={repairing || checking}
              className="px-3 py-1.5 rounded-xl bg-obsidian-elevated hover:bg-amber-warm/15 border border-amber-warm/40 text-amber-warm font-medium text-xs flex items-center gap-1.5 transition disabled:opacity-60"
            >
              {repairing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Drawing...
                </>
              ) : (
                <>
                  <Wand2 className="w-3.5 h-3.5" />
                  Draw Fix
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleCheckBoard}
            disabled={checking || repairing}
            className="px-3.5 py-1.5 rounded-xl bg-amber-warm hover:bg-amber-deep disabled:opacity-60 text-obsidian font-semibold text-xs flex items-center gap-1.5 transition shadow-sm"
          >
            {checking ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Checking...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                {accentLabel}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Pending Visual Repair Prompt Banner */}
      {pendingRepair && (
        <div className="px-4 py-2 bg-amber-warm/10 border-b border-amber-warm/30 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-ivory min-w-0">
            <Wand2 className="w-3.5 h-3.5 text-amber-warm shrink-0" />
            <span className="truncate">
              Milo spotted a gap: <strong className="text-amber-warm">{pendingRepair.summary}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => injectRepairIntoCanvas(pendingRepair)}
              className="px-3 py-1 rounded-lg bg-amber-warm hover:bg-amber-deep text-obsidian font-semibold text-[11px] transition"
            >
              Draw It On My Board
            </button>
            <button
              type="button"
              onClick={onDismissRepair}
              className="p-1 rounded hover:bg-white/5 text-ivory-muted"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Excalidraw Canvas */}
      <div className="flex-1 min-h-[340px] relative">
        <Excalidraw
          excalidrawAPI={(api: any) => setExcalidrawAPI(api)}
          theme="dark"
          onChange={(els: readonly any[]) => {
            const count = els.filter((e) => !e.isDeleted).length;
            if (count !== elementsCount) setElementsCount(count);
          }}
          UIOptions={{
            canvasActions: {
              loadScene: false,
              export: false,
              saveAsImage: false,
            },
          }}
        />
      </div>
    </div>
  );
}
