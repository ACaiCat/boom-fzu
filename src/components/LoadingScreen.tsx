import { AlertTriangle, RotateCw } from 'lucide-react';
import type { LoadingProgress } from '../game/types';

interface LoadingScreenProps {
  progress: LoadingProgress;
  error: string | null;
}

export function LoadingScreen({ progress, error }: LoadingScreenProps) {
  const percent = Math.max(0, Math.min(100, Math.round(progress.percent)));
  return (
    <div className="sheet-layer paper safe-padding">
      <section className="sketch-box taped note w-full max-w-md">
        <h1 className="hand-title">BOOM <span className="red">FZU</span></h1>
        {error ? (
          <div role="alert" className="mt-6 space-y-4">
            <h2 className="flex items-center gap-2 red font-bold">
              <AlertTriangle size={20} strokeWidth={2.2} /> 校园加载失败
            </h2>
            <p className="break-all text-sm">{error}</p>
            <button className="sketch-btn primary" onClick={() => window.location.reload()}>
              <RotateCw size={18} strokeWidth={2.2} /> 重新加载
            </button>
          </div>
        ) : (
          <div role="progressbar" aria-label="校园加载进度" aria-valuenow={percent}>
            <div className="flight-track">
              <div style={{ width: percent + '%' }}>
                <svg viewBox="0 0 62 44" fill="var(--paper)" stroke="var(--blue)" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 12 58 3 34 40 22 24Z" />
                  <path d="M22 24 58 3 27 29 20 36Z" fill="var(--yellow)" />
                  <path d="m4 24 9-1M2 30l8-1" />
                </svg>
              </div>
            </div>
            <div className="flex items-baseline justify-between gap-2 text-sm font-bold">
              {progress.stage}<strong className="blue text-xl">{percent}%</strong>
            </div>
            <p className="pencil text-xs mt-1">{progress.detail}</p>
          </div>
        )}
        <p className="mt-6 text-xs pencil">
          校园模型来自 <a href="https://github.com/LYFshota/FZU-Campus-3D" target="_blank" rel="noreferrer">LYFshota/FZU-Campus-3D</a>
        </p>
      </section>
    </div>
  );
}
