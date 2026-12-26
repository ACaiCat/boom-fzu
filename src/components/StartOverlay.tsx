import { BookOpen, Check, Clock, Info, Loader2, MapPin, Plane, Trophy } from 'lucide-react';
import { TIME_ATTACK_DURATION } from '../game/constants';
import type { GameMode, ZoneMeta, ZoneSelection } from '../game/types';

interface StartOverlayProps {
  highScore: number;
  totalLandmarks: number;
  zones: ZoneMeta[];
  activeZone: ZoneSelection;
  zoneLoading: boolean;
  loadingZone: ZoneSelection | null;
  zoneLoadProgress: number;
  onSelectZone: (zone: ZoneSelection) => void;
  onStart: (mode: GameMode) => void;
  onOpenCredits: () => void;
}

function CoverTitle() {
  return (
    <h1 aria-label="BOOM FZU">
      <svg viewBox="0 0 400 100" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 86Q146 75 265 85L39 91" stroke="var(--yellow)" strokeWidth="7" />
        <g transform="translate(11 16) rotate(-3 190 30) skewX(-7)" stroke="currentColor" strokeWidth="12">
          <path d="M9 61 7 4C43-5 51 20 14 29 58 23 51 65 9 60" />
          <path d="M75 3C46 4 42 67 73 62 99 60 104 1 75 3ZM129 2C103 0 94 63 124 60S154-1 129 2Z" />
          <path d="m160 62 6-58 21 40 21-42 5 59" />
          <path stroke="var(--red)" d="M246 64 249 6 285 4M249 32l24-2M298 7l36-2-38 56 39-2M351 6c-4 28-8 58 14 56 21-2 18-31 20-58" />
        </g>
        <path stroke="var(--red)" strokeWidth="2.5" d="M252 85q54-9 138-9l-66 6M224 12l6 9m6-17-1 13m15-10-8 10" />
      </svg>
    </h1>
  );
}

function CampusSketch() {
  return (
    <svg viewBox="0 0 440 268" className="campus" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <defs>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(27)">
          <path d="M1 0v6" strokeWidth="1" />
        </pattern>
        <g id="tree">
          <path fill="#b4c89a" d="M3 1Q-14 7-13-6q-14-8-2-18-9-5 2-12-2-15 11-14 7-14 13 1 14 2 8 15 14 6 5 17Q32-3 14-5 17 2 3 1Z" />
          <path d="M4 16 3-34M4-14l10-11M4-7-6-22M-16-5l6 3-2-5 7 4 1-5M8-37l5-6m0 6 5-4M-4-42l-6 7" />
        </g>
        <g id="wing">
          <path fill="var(--paper)" d="M0 128 143 92v106L0 204Z" />
          <path fill="#e4a58a" d="m-4 123 149-40-2 11L0 133ZM0 185l140-13v7L1 191Z" />
          <path d="M-3 137 143 103M0 153l141-28M1 160l141-25M0 179l140-17M3 198l142-10" />
          {Array.from({ length: 9 }, (_, i) => (
            <g key={i} transform={`translate(${7 + i * 15} ${138 - i * 3.5}) skewY(-12) scale(1 ${1 + i * 0.083})`}>
              <path fill="url(#hatch)" d="M0 0h9v13H0zM0 21h9v13H0z" />
              <path d="M4 1v11m1 10v12" />
            </g>
          ))}
        </g>
      </defs>
      <circle cx="111" cy="99" r="54" fill="var(--yellow)" opacity=".77" stroke="none" />
      <g stroke="var(--blue)" strokeWidth="1.3">
        <path d="M5 138 40 98l12 2 17-15 26 26 27-6 35 25 20-18 53-3 26-24 24 9 35-32 45 42 19-12 24 26 9 1 21 20" />
        <path d="m31 143 55-42 8 6 29-20 48 32m94-1 20-14 16 3 12-20 8 8 12-12 54 44 14-6 31 24M12 75h50m-39-5q3-8 13-7 4-16 17-6 13-2 14 10h22M341 53h73m-60-5q8-10 12-5 7-19 24-2l10 4" />
        <path strokeDasharray="5 5" d="M97 27C120 4 178 1 163 26c-16 25-51-17 70-4Q271 28 296 9" />
        <path fill="var(--paper)" strokeWidth="2.4" d="m281 6 48-5-24 28-7-11Zm17 12 31-17-27 22-6 6Z" />
      </g>
      <path d="m41 30 7 4 9-7m2 13 7 3 6-6m300 35 9 4 5-6" />
      <path opacity=".45" strokeWidth="1" d="M19 126 355 37M94 53l330 80M190 36l-3 187M245 28l2 188M8 209l418-3M18 204l379 9" />
      <use href="#wing" transform="translate(45 0)" />
      <use href="#wing" transform="translate(395 0) scale(-1 1)" />
      <path fill="var(--paper)" d="M157 205V106l35-8V59h54v39l34 8v99Z" />
      <path fill="#e4a58a" d="m180 59 16-9 9-12 15-4 14 4 8 12 16 8-6 6h-67ZM146 108l20-15 26-7v12ZM246 85l23 9 21 14-44-10Z" />
      <path d="m189 55 58-1m-40-13h25m-13-7 1-11m-27 44h52m-52 31 53-1M149 111l44-9 53 1 40 8m-136 3 133 1M155 125h126m-126 43 126 1M155 177l124-1" />
      <circle cx="219" cy="82" r="12" />
      <path d="M219 73v10l7 2M199 73v18m41-18v19" />
      {[163, 183, 203, 224, 244, 264].map(x => (
        <path key={x} transform={`translate(${x} 129)`} fill="url(#hatch)" d="M0 0h10v35H0zM5 0v34M0 16h10M0 52h10v22H0Z" />
      ))}
      <path fill="var(--paper)" d="M158 200h120l26 19-174 1Z" />
      <path d="m155 205 130-1m-140 6h145m-150 5 156-1M149 223l-50 31m185-30 57 32M186 221l-19 19m86-19 14 24M37 235l80-2m174-4 89 2M179 248l61-1m-23 7h48" />
      {[24, 57, 93, 125, 310, 346, 383, 407].map((x,i) => (
        <use key={x} href="#tree" transform={`translate(${x} ${201 + i % 3 * 3}) scale(${i % 2 ? 1.1 : .82})`} />
      ))}
      <path d="M7 217q40-8 106 1l-64 4m370-6-92 3 73 4M25 229l45-2m281 15 37 1" />
    </svg>
  );
}

export function StartOverlay({
  highScore, totalLandmarks, zones, activeZone, zoneLoading, loadingZone, zoneLoadProgress,
  onSelectZone, onStart, onOpenCredits,
}: StartOverlayProps) {
  const loadPct = Math.round(zoneLoadProgress * 100);
  const areas = [...zones, {
    id: 'all' as const, name: '全校模式', landmarkCount: totalLandmarks,
    bytes: zones.reduce((sum, zone) => sum + zone.bytes, 0),
  }];

  return (
    <main className="sheet-layer safe-padding start">
      <div className="book sketch-box">
        <div className="cover">
          <CoverTitle />
          <CampusSketch />
        </div>
        <div className="binding" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => <i key={i} />)}
        </div>
        <section className="setup">
          <header className="flex items-center justify-between gap-2">
            <h2 className="hand-title marker">选择飞行区域</h2>
            {zoneLoading ? <span className="blue inline-flex gap-1 items-center"><Loader2 strokeWidth={2.2} size={16} className="animate-spin" />加载中 {loadPct}%</span>
              : <span className="inline-flex gap-1 items-center pencil"><Trophy size={16} strokeWidth={2.2} />最高分 {highScore.toLocaleString()}</span>}
          </header>
          <div className="areas">
            {areas.map(area => {
              const isLoadingThis = zoneLoading && loadingZone === area.id;
              return (
                <button key={area.id} className={`sketch-btn zone-btn ${isLoadingThis ? 'loading' : ''}`}
                  aria-pressed={activeZone === area.id} aria-busy={isLoadingThis}
                  onClick={() => onSelectZone(area.id)}>
                  {isLoadingThis && <i className="zone-progress" style={{ width: `${Math.max(4, loadPct)}%` }} aria-hidden="true" />}
                  <span className="flex gap-1.5 items-center">
                    {isLoadingThis ? <Loader2 size={16} strokeWidth={2.2} className="animate-spin blue" />
                      : activeZone === area.id ? <Check size={17} strokeWidth={2.2} /> : <MapPin size={16} strokeWidth={2.2} />}
                    {area.name}
                  </span>
                  <small>
                    {isLoadingThis
                      ? `${loadPct}% · ${(area.bytes / 1048576).toFixed(1)} MB`
                      : `${area.landmarkCount} 个地标 · ${(area.bytes / 1048576).toFixed(1)} MB`}
                  </small>
                </button>
              );
            })}
          </div>
          <div className="actions">
            <button className="sketch-btn primary" disabled={zoneLoading} onClick={() => onStart('time-attack')}>
              <Clock size={19} strokeWidth={2.2} /> 限时挑战 <small>{TIME_ATTACK_DURATION} 秒</small>
            </button>
            <button className="sketch-btn" disabled={zoneLoading} onClick={() => onStart('free-play')}>
              <Plane size={19} strokeWidth={2.2} /> 自由模式
            </button>
          </div>
          <div className="key-notes">
            <span><kbd>WASD</kbd> 转向变速</span><span><kbd>Q / E</kbd> 升降</span>
            <span><kbd>空格</kbd> 投弹</span><span><kbd>1–4 / V</kbd> 武器 / 视角</span>
            <span className="col-span-2"><b className="blue">战术视角</b> · 方向键也可移动，Q / E 拉远、拉近<br /><span className="text-balance block">WASD 移动视角 / 左键拖转 / 右键平移 / 滚轮缩放 / 单击投弹</span></span>
          </div>
          <p className="touch-notes">左手摇杆转向、变速，右手升降、投弹<br />战术视角 单指旋转 · 双指缩放 · 点击投弹</p>
          <footer className="flex justify-between items-center pencil">
            <button onClick={onOpenCredits}><Info size={16} strokeWidth={2.2} />模型来源与致谢</button>
            <a href="https://github.com/LYFshota/FZU-Campus-3D" target="_blank" rel="noreferrer">
              <BookOpen size={16} strokeWidth={2.2} />FZU-Campus-3D
            </a>
          </footer>
        </section>
      </div>
    </main>
  );
}
