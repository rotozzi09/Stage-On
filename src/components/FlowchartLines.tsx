import React, { useEffect, useState, useCallback } from 'react';
import { ChannelState } from '../types';

const CHANNEL_LINE_COLORS: Record<string, string> = {
  ch1: '#3b82f6',
  ch2: '#f97316',
  ch3: '#a855f7',
  ch4: '#eab308',
  ch5: '#06d6f0',
  ch6: '#ec4899',
  ch7: '#ef4444',
  ch8: '#14d493',
};

const MASTER_LINE_COLOR = '#14d493';

interface MeasuredNode {
  id: string;
  x: number;
  y: number;
  power: boolean;
  color: string;
}

interface FlowchartLinesProps {
  channels: ChannelState[];
  showSidebar: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  masterActive?: boolean;
}

interface Geometry {
  width: number;
  height: number;
  origin: { x: number; y: number };
  busY: number;
  nodes: MeasuredNode[];
}

export const FlowchartLines: React.FC<FlowchartLinesProps> = React.memo(({
  channels,
  showSidebar,
  containerRef,
  masterActive = true,
}) => {
  const [geom, setGeom] = useState<Geometry | null>(null);

  const powerSignature = channels
    .map((ch) => `${ch.id}:${ch.power ? 1 : 0}`)
    .join(',');

  const measure = useCallback(() => {
    const originEl = document.querySelector('[data-logo-origin="true"]');
    if (!originEl) return;

    const originRect = originEl.getBoundingClientRect();
    const ox = Math.round(originRect.left + originRect.width / 2);
    const oy = Math.round(originRect.bottom - 1);

    const nodes: MeasuredNode[] = [];
    let minTop = Infinity;

    const entries = powerSignature ? powerSignature.split(',') : [];
    entries.forEach((entry) => {
      const [id, pStr] = entry.split(':');
      const cardEl = document.querySelector(`[data-channel-card="${id}"]`);
      if (!cardEl) return;
      const rect = cardEl.getBoundingClientRect();
      if (rect.top < minTop) minTop = rect.top;
      nodes.push({
        id,
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + 1),
        power: pStr === '1' && masterActive,
        color: CHANNEL_LINE_COLORS[id] || '#22d3ee',
      });
    });

    const masterCardEl = document.querySelector('[data-channel-card="master"]');
    if (masterCardEl) {
      const rect = masterCardEl.getBoundingClientRect();
      if (rect.top < minTop) minTop = rect.top;
      nodes.push({
        id: 'master',
        x: Math.round(rect.left + rect.width / 2),
        y: Math.round(rect.top + 1),
        power: masterActive,
        color: MASTER_LINE_COLOR,
      });
    }

    if (nodes.length === 0 || !Number.isFinite(minTop)) return;

    const busY = Math.round(oy + Math.max(8, (minTop - oy) * 0.56));
    const width = window.innerWidth;
    const height = window.innerHeight;

    setGeom((prev) => {
      if (
        prev &&
        prev.width === width &&
        prev.height === height &&
        prev.origin.x === ox &&
        prev.origin.y === oy &&
        prev.busY === busY &&
        prev.nodes.length === nodes.length &&
        prev.nodes.every((p, idx) => {
          const n = nodes[idx];
          return (
            p.id === n.id &&
            p.x === n.x &&
            p.y === n.y &&
            p.power === n.power &&
            p.color === n.color
          );
        })
      ) {
        return prev;
      }

      return {
        width,
        height,
        origin: { x: ox, y: oy },
        busY,
        nodes,
      };
    });
  }, [powerSignature, masterActive]);

  useEffect(() => {
    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    };

    scheduleMeasure();
    const timeoutId = window.setTimeout(scheduleMeasure, 80);

    window.addEventListener('resize', scheduleMeasure);
    const scroller = containerRef.current;
    scroller?.addEventListener('scroll', scheduleMeasure, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleMeasure);
      ro.observe(document.body);
      if (scroller) ro.observe(scroller);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      clearTimeout(timeoutId);
      window.removeEventListener('resize', scheduleMeasure);
      scroller?.removeEventListener('scroll', scheduleMeasure);
      ro?.disconnect();
    };
  }, [measure, showSidebar, containerRef]);

  if (!geom || geom.nodes.length === 0) return null;

  const { origin, busY, nodes } = geom;
  const anyActive = nodes.some((n) => n.power);

  const buildBranchPath = (targetX: number, targetY: number) => {
    const dx = targetX - origin.x;
    const dir = dx >= 0 ? 1 : -1;
    const maxR = Math.min(
      8,
      Math.abs(busY - origin.y) * 0.5,
      Math.abs(targetY - busY) * 0.5,
      Math.abs(dx) * 0.5
    );

    if (Math.abs(dx) < 2) {
      return `M ${origin.x} ${origin.y} L ${targetX} ${targetY}`;
    }

    const r = Math.max(0, maxR);
    return [
      `M ${origin.x} ${origin.y}`,
      `L ${origin.x} ${busY - r}`,
      `Q ${origin.x} ${busY} ${origin.x + dir * r} ${busY}`,
      `L ${targetX - dir * r} ${busY}`,
      `Q ${targetX} ${busY} ${targetX} ${busY + r}`,
      `L ${targetX} ${targetY}`,
    ].join(' ');
  };

  return (
    <svg
      width={geom.width}
      height={geom.height}
      viewBox={`0 0 ${geom.width} ${geom.height}`}
      className="fixed inset-0 pointer-events-none z-20"
      aria-hidden="true"
    >
      {/* Subtle dim guide rail so disconnected channels still hint the bus route */}
      {nodes.map((node) => (
        <path
          key={`guide-${node.id}`}
          d={buildBranchPath(node.x, node.y)}
          fill="none"
          stroke="rgba(148, 163, 184, 0.1)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      ))}

      {/* Individual glowing channel lines that extend when ON and retract when OFF (zero-blur dual-stroke) */}
      {nodes.map((node) => {
        const d = buildBranchPath(node.x, node.y);
        return (
          <g key={`branch-${node.id}`}>
            <path
              d={d}
              pathLength={1}
              fill="none"
              stroke={node.color}
              strokeWidth="4.6"
              strokeLinecap="round"
              style={{
                strokeDasharray: 1,
                strokeDashoffset: node.power ? 0 : 1,
                opacity: node.power ? 0.2 : 0,
                transition:
                  'stroke-dashoffset 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 360ms ease',
              }}
            />
            <path
              d={d}
              pathLength={1}
              fill="none"
              stroke={node.color}
              strokeWidth="1.65"
              strokeLinecap="round"
              style={{
                strokeDasharray: 1,
                strokeDashoffset: node.power ? 0 : 1,
                opacity: node.power ? 0.9 : 0.08,
                transition:
                  'stroke-dashoffset 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 360ms ease',
              }}
            />

            {/* Terminal connection node halo & core at top center of each channel card */}
            <circle
              cx={node.x}
              cy={node.y}
              r={node.power ? 5.6 : 0}
              fill={node.color}
              style={{
                opacity: node.power ? 0.24 : 0,
                transition: 'opacity 260ms ease, r 260ms ease',
                transitionDelay: node.power ? '280ms' : '0ms',
              }}
            />
            <circle
              cx={node.x}
              cy={node.y}
              r={node.power ? 2.8 : 1.5}
              fill={node.color}
              style={{
                opacity: node.power ? 1 : 0,
                transition: 'opacity 260ms ease, r 260ms ease',
                transitionDelay: node.power ? '280ms' : '0ms',
              }}
            />
          </g>
        );
      })}

      {/* Origin glowing dot directly under the piano keys icon */}
      <circle
        cx={origin.x}
        cy={origin.y}
        r={anyActive ? 6.2 : 0}
        fill="#38bdf8"
        style={{ opacity: anyActive ? 0.26 : 0, transition: 'opacity 300ms ease, r 300ms ease' }}
      />
      <circle
        cx={origin.x}
        cy={origin.y}
        r={3}
        fill={anyActive ? '#38bdf8' : '#475569'}
        style={{ transition: 'fill 300ms ease' }}
      />
    </svg>
  );
}, (prev, next) => {
  if (prev.showSidebar !== next.showSidebar) return false;
  if (prev.masterActive !== next.masterActive) return false;
  if (prev.containerRef !== next.containerRef) return false;
  if (prev.channels.length !== next.channels.length) return false;
  for (let i = 0; i < prev.channels.length; i++) {
    if (
      prev.channels[i].id !== next.channels[i].id ||
      prev.channels[i].power !== next.channels[i].power
    ) {
      return false;
    }
  }
  return true;
});
