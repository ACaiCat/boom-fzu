import { Home, Plane, RotateCcw, Trophy } from 'lucide-react';
import type { GameMode, HudSnapshot } from '../game/types';

interface ResultModalProps {
  hud: HudSnapshot;
  onRestart: (mode: GameMode) => void;
  onMenu: () => void;
}

function getRank({ destroyedCount, totalLandmarks, score }: HudSnapshot) {
  const ratio = totalLandmarks > 0 ? destroyedCount / totalLandmarks : 0;
  if (ratio >= 0.85 || score >= 28000) return '甲';
  if (ratio >= 0.6 || score >= 16000) return '乙';
  if (ratio >= 0.35 || score >= 8000) return '丙';
  return '丁';
}

export function ResultModal({ hud, onRestart, onMenu }: ResultModalProps) {
  return (
    <div className="sheet-layer safe-padding" role="dialog" aria-modal="true" aria-label="飞行成绩">
      <section className="sketch-box taped note w-full max-w-md">
        <div className="rank" aria-label={'评级' + getRank(hud)}>{getRank(hud)}</div>
        <h2 className="hand-title">飞行成绩</h2>
        <div className="flex items-center gap-2 mt-6 flex-wrap">
          <span>总分</span>
          <strong className="text-4xl marker">{hud.score.toLocaleString()}</strong>
          {hud.isNewRecord && <span className="flex gap-1 red font-bold"><Trophy size={20} strokeWidth={2.2} />新纪录</span>}
        </div>
        <dl className="stats">
          <div><dt>摧毁地标</dt><dd>{hud.destroyedCount}/{hud.totalLandmarks}</dd></div>
          <div><dt>投弹数量</dt><dd>{hud.bombsDropped}</dd></div>
          <div><dt>最高连击</dt><dd>×{hud.maxCombo}</dd></div>
        </dl>
        <div className="grid grid-cols-2 gap-3">
          <button className="sketch-btn primary col-span-2" onClick={() => onRestart('time-attack')}>
            <RotateCcw size={18} strokeWidth={2.2} /> 再来一局限时挑战
          </button>
          <button className="sketch-btn" onClick={() => onRestart('free-play')}>
            <Plane size={18} strokeWidth={2.2} /> 自由模式
          </button>
          <button className="sketch-btn" onClick={onMenu}>
            <Home size={18} strokeWidth={2.2} /> 主菜单
          </button>
        </div>
      </section>
    </div>
  );
}
