import type { CSSProperties } from 'react';

const CONFETTI_PIECES = [
  { tx: '-110px', ty: '-75px', rot: '-42deg', color: '#C2412B', shape: 'circle' },
  { tx: '-75px', ty: '-105px', rot: '28deg', color: '#F4C462', shape: 'rect' },
  { tx: '-35px', ty: '-115px', rot: '-65deg', color: '#27796A', shape: 'diamond' },
  { tx: '15px', ty: '-120px', rot: '50deg', color: '#5BA4CF', shape: 'rect' },
  { tx: '65px', ty: '-105px', rot: '-30deg', color: '#F59E8B', shape: 'circle' },
  { tx: '108px', ty: '-72px', rot: '64deg', color: '#F4C462', shape: 'diamond' },
  { tx: '-120px', ty: '-15px', rot: '35deg', color: '#27796A', shape: 'rect' },
  { tx: '118px', ty: '-18px', rot: '-52deg', color: '#C2412B', shape: 'rect' },
  { tx: '-88px', ty: '28px', rot: '-25deg', color: '#5BA4CF', shape: 'circle' },
  { tx: '90px', ty: '24px', rot: '48deg', color: '#F59E8B', shape: 'diamond' },
  { tx: '-42px', ty: '-68px', rot: '18deg', color: '#BAE6FD', shape: 'circle' },
  { tx: '48px', ty: '-66px', rot: '-18deg', color: '#B7E7DB', shape: 'circle' },
] as const;

export function ConfettiBurst({ active }: { active: boolean }) {
  if (!active) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden z-20"
    >
      {CONFETTI_PIECES.map((p, idx) => {
        const style = {
          '--tx': p.tx,
          '--ty': p.ty,
          '--rot': p.rot,
          backgroundColor: p.color,
          animationDelay: `${(idx % 4) * 35}ms`,
        } as CSSProperties;

        const sizeCls =
          p.shape === 'circle'
            ? 'h-2.5 w-2.5 rounded-full'
            : p.shape === 'diamond'
              ? 'h-2.5 w-2.5 rounded-[2px] rotate-45'
              : 'h-2 w-3.5 rounded-[2px]';

        return <span key={idx} style={style} className={`confetti-piece ${sizeCls}`} />;
      })}
    </div>
  );
}
