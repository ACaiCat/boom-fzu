import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { MathUtils } from 'three';
import {
  Camera, CheckCircle2, ChevronDown, ChevronUp, Clock, Crosshair, Home,
  Info, Joystick, ListChecks, MapPin, Moon, Pause, Play, RotateCcw,
  Sun, Sunrise, Volume2, VolumeX,
} from 'lucide-react';
import { CATEGORY_LABELS, WEAPONS, WEAPON_ORDER } from '../game/constants';
import type {
  CameraMode, FloatingScoreItem, HitFeedbackEvent, HudSnapshot, WeaponId, ZoneSelection,
} from '../game/types';

interface HudOverlayProps {
  hud: HudSnapshot;
  hitPulse: Pick<HitFeedbackEvent, 'id' | 'kind'> | null;
  killStack: HitFeedbackEvent[];
  killBannerVisible: boolean;
  drawerOpen: boolean;
  drawerMode: 'full' | 'peek';
  lastDestroyedId: string | null;
  onToggleDrawer: () => void;
  onCloseDrawer: () => void;
  floatingScores: FloatingScoreItem[];
  onSelectWeapon: (weapon: WeaponId) => void;
  onSetCameraMode: (mode: CameraMode) => void;
  onSelectZone: (zone: ZoneSelection) => void;
  onCycleTimeOfDay: () => void;
  onRebuild: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onReturnMenu: () => void;
  onFocusLandmark: (id: string) => void;
  onTriggerFire: () => void;
  onVirtualControl: (patch: { turn?: number; throttle?: number; altitude?: number }) => void;
  onClearVirtualControls: () => void;
  onOpenCredits: () => void;
}

function WeaponSketch({ id }: { id: WeaponId }) {
  const bunny = (
    <>
      <path d="M9 10C2 3 6 0 12 8Q16 7 20 8C25 0 30 3 23 10Q28 14 26 21C25 32 6 32 6 21Q4 14 9 10Z" fill="var(--paper)" />
      <path d="M6 17q3 2 5 0 4 3 7 0 5 2 8 0Q27 29 16 29T6 17Z" fill="var(--red)" />
      <path d="M7 20q9 3 18 0M12 13v.6m8-.6v.6m-6 2 2-2 2 2" />
      <path d="M10 25q6 2 12 0" stroke="var(--paper)" />
    </>
  );
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" fill="none" stroke="var(--ink)"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {id === 'cluster' ? (
        <>
          <path d="M16 18l-1-8M6 20Q1 13 9 16Q16 12 23 16Q31 12 26 20C30 32 3 34 6 20Z" fill="var(--paper)" />
          <path d="M11 21v1m10-1v1m-7 2 2-2 2 2" />
          <path d="M15 5C8 0 6 6 11 8 5 11 11 16 15 10 20 16 24 10 19 8 25 3 18 0 15 5Z" fill="var(--red)" strokeWidth="1.3" />
        </>
      ) : id === 'carpet' ? (
        [0, 1, 2].map(i => <g key={i} transform={`translate(${i * 8 - 2} ${i === 1 ? 10 : 2}) scale(.63)`}>{bunny}</g>)
      ) : (
        <>
          {bunny}
          {id === 'bunker' && <path d="M6 16C-12 25 26 29 30 17Q31 14 26 14M3 8v5m-2-3h4m22 15v5m-2-3h5"
            stroke="var(--yellow)" strokeWidth="2.6" />}
        </>
      )}
    </svg>
  );
}

function HitMarker({ kind }: Pick<HitFeedbackEvent, 'kind'>) {
  const kill = kind === 'kill';
  return (
    <svg className={`bfv-hit ${kind}`} viewBox="0 0 80 80" fill="none" aria-hidden="true">
      {[0, 90, 180, 270].map(angle => (
        <g key={angle} transform={`rotate(${angle} 40 40)`}>
          <path d="M32 32 14 14" stroke={kill ? 'var(--paper)' : 'var(--ink)'} strokeWidth={kill ? 9 : 6} />
          <path d="M32 32 14 14" stroke={kill ? 'var(--red)' : 'var(--paper)'} strokeWidth={kill ? 6 : 3} />
          {kill && <path d="M24 30 9 15" stroke="var(--red)" strokeWidth="3" />}
        </g>
      ))}
    </svg>
  );
}

function DestroyedSeal({ event, isLatest }: { event: HitFeedbackEvent; isLatest: boolean }) {
  return (
    <svg className={`bfv-seal ${isLatest ? 'bfv-seal-new' : ''}`} viewBox="0 0 64 64" fill="none" stroke="var(--red)"
      strokeLinejoin="round" strokeLinecap="round" aria-label={event.label}>
      <path d="M31 5C-3 6-5 59 32 59S68 4 31 5Z" strokeWidth="3" fill="var(--paper)" />
      <path d="M15 15C26 2 57 8 56 31M54 41C48 57 20 63 10 43M9 38Q6 28 11 22" strokeWidth="1.6" />
      <path d="M14 46l2-6 4 1V21l11-4-2 10 5 3-7 8 4 8ZM35 45l-3-6 7-9-5-5 3-10 9 4-3 13 6 4-2 9Z" fill="var(--red)" />
      <path d="M24 24v3m0 5v2m16-14-1 4m5 14-1 3" stroke="var(--paper)" strokeWidth="2.6" />
      <path d="M16 48l31-1M22 51h14M14 28l2 4-4 2Zm34-4 4 3-3 3ZM18 17l-3-3m17-1 1-3m17 8 3-2" strokeWidth="2" />
      {(event.isCore || event.combo >= 3) && <circle cx="32" cy="32" r="30" stroke="var(--yellow)" strokeWidth="3" />}
    </svg>
  );
}

function KillStack({ events, visible }: { events: HitFeedbackEvent[]; visible: boolean }) {
  const latest = events.at(-1);
  if (!latest) return null;
  return (
    <div className={`bfv-stack ${visible ? 'visible' : ''}`} aria-hidden={!visible}>
      <div className="bfv-seals">
        {events.map((event, idx) => (
          <DestroyedSeal key={event.id} event={event} isLatest={idx === events.length - 1} />
        ))}
      </div>
      <div className="bfv-strip sketch-box" role="status">
        <span className="bfv-name">{latest.label}</span>
        <span className="bfv-pts">
          <b>+{latest.score}</b>
          {latest.combo > 1 && <em>×{latest.combo}</em>}
        </span>
      </div>
    </div>
  );
}

const CAMERAS = { pilot: '战机', bombardier: '瞄准镜', tactical: '战术' };
const icon = { size: 19, strokeWidth: 2.2 };

function formatTime(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  return [Math.floor(s / 60), s % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function Reticle() {
  return (
    <svg className="reticle" viewBox="0 0 220 220" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M105 26C-2 30 1 191 109 194S231 22 103 26" />
      <path d="M46 53C95-4 198 30 196 111Q192 179 131 192M66 185Q10 148 30 78" strokeWidth="1" />
      <path d="M113 75C65 69 62 144 110 145S157 74 108 74" stroke="var(--red)" />
      {[0, 90, 180, 270].map(angle => (
        <path key={angle} transform={`rotate(${angle} 110 110)`}
          d="M109 5l2 51M94 28l2 11M126 27l-3 9M109 92l1 12M50 49l11 10" />
      ))}
      <circle cx="110" cy="110" r="3" fill="var(--red)" stroke="none" />
    </svg>
  );
}

function Compass({ hud }: { hud: HudSnapshot }) {
  const { minX, maxX, minZ, maxZ } = hud.bounds;
  const mapAxis = (value: number, min: number, max: number) =>
    MathUtils.clamp(MathUtils.mapLinear(value, min, Math.max(min + 1, max), 17, 103), 10, 110);
  const x = (v: number) => mapAxis(v, minX, maxX);
  const y = (v: number) => mapAxis(v, minZ, maxZ);

  return (
    <figure className="compass sketch-box">
      <svg viewBox="0 0 120 120" stroke="currentColor" fill="none" aria-label="校园罗盘">
        <path d="M61 8C-10 6-10 111 59 112S129 7 58 8" strokeWidth="1.7" />
        <path d="M37 10C-17 35 9 122 70 114S129 1 54 6" />
        <path d="M60 12v105M2 61l115-2M21 21l78 78m0-78L21 99" stroke="var(--blue)" strokeDasharray="3 4" />
        <circle cx="60" cy="60" r="29" opacity=".35" />
        <text x="55" y="12" fill="currentColor" stroke="var(--paper)" strokeWidth="3" paintOrder="stroke" fontSize="11">北</text>
        {hud.landmarks.map(lm => (
          <g key={lm.id} transform={`translate(${x(lm.center[0])} ${y(lm.center[2])})`}>
            {hud.targetLandmarkId === lm.id && !lm.destroyed && <circle r="6" stroke="var(--red)" strokeWidth="2" />}
            {lm.destroyed ? <path d="M-2-2l4 4m0-4-4 4" stroke="var(--green)" />
              : <circle r="2.6" fill={lm.hp < lm.maxHp ? 'var(--red)' : 'currentColor'} />}
          </g>
        ))}
        <path transform={`translate(${x(hud.aircraftX)} ${y(hud.aircraftZ)}) rotate(${hud.headingDeg})`}
          d="M0-9 6 6 0 3-6 6Z" fill="var(--blue)" stroke="var(--paper)" strokeWidth="1.4" />
      </svg>
      <figcaption>航向 {hud.headingDeg}°</figcaption>
    </figure>
  );
}

function FlightControls({ onVirtualControl, onClearVirtualControls }: Pick<HudOverlayProps,
  'onVirtualControl' | 'onClearVirtualControls'>) {
  const stick = useRef<number | null>(null);
  const lift = useRef<number | null>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const [altitude, setAltitude] = useState(0);

  useEffect(() => {
    function reset() {
      stick.current = lift.current = null;
      if (knob.current) knob.current.style.transform = '';
      setAltitude(0);
      onClearVirtualControls();
    }
    window.addEventListener('blur', reset);
    window.addEventListener('resize', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('resize', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [onClearVirtualControls]);

  function steer(e: PointerEvent<HTMLDivElement>) {
    if (stick.current !== e.pointerId) return;
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - left - width / 2;
    const dy = e.clientY - top - height / 2;
    const radius = width * 0.33;
    const scale = Math.max(radius, Math.hypot(dx, dy));
    const x = dx / scale;
    const y = dy / scale;
    if (knob.current) knob.current.style.transform = `translate(${x * radius}px, ${y * radius}px)`;
    onVirtualControl({ turn: -x, throttle: -y });
  }

  function releaseStick(e: PointerEvent<HTMLDivElement>) {
    if (stick.current !== e.pointerId) return;
    stick.current = null;
    if (knob.current) knob.current.style.transform = '';
    onVirtualControl({ turn: 0, throttle: 0 });
  }

  function releaseLift(e: PointerEvent<HTMLButtonElement>) {
    if (lift.current !== e.pointerId) return;
    lift.current = null;
    setAltitude(0);
    onVirtualControl({ altitude: 0 });
  }

  return (
    <>
      <div className="joystick touch-none" role="group" aria-label="飞行摇杆"
        onPointerDown={e => {
          if (stick.current !== null || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          stick.current = e.pointerId;
          steer(e);
        }}
        onPointerMove={steer} onPointerUp={releaseStick} onPointerCancel={releaseStick}
        onLostPointerCapture={releaseStick}>
        <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M60 5C-12 5-15 113 58 115S138 4 59 5M54 15l6-5 6 5M54 105l6 5 6-5M15 54l-5 6 5 6M105 54l5 6-5 6" />
          <path d="M60 20v80M20 60h80" strokeDasharray="4 4" stroke="var(--blue)" />
          <circle cx="60" cy="60" r="36" strokeDasharray="2 5" />
        </svg>
        <span ref={knob} />
      </div>
      <div className="lift">
        {[1, -1].map(direction => {
          const Arrow = direction > 0 ? ChevronUp : ChevronDown;
          return (
            <button key={direction} className="sketch-btn touch-none" aria-pressed={altitude === direction}
              onPointerDown={e => {
                if (lift.current !== null || e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                lift.current = e.pointerId;
                setAltitude(direction);
                onVirtualControl({ altitude: direction });
              }}
              onPointerMove={e => {
                // Touch capture suppresses pointerleave while a finger slides off the key.
                if (e.pointerId !== lift.current) return;
                const box = e.currentTarget.getBoundingClientRect();
                if (e.clientX < box.left || e.clientX > box.right ||
                    e.clientY < box.top || e.clientY > box.bottom) releaseLift(e);
              }}
              onPointerUp={releaseLift} onPointerCancel={releaseLift}
              onPointerLeave={releaseLift} onLostPointerCapture={releaseLift}>
              <Arrow {...icon} />{direction > 0 ? '爬升' : '下降'}
            </button>
          );
        })}
      </div>
    </>
  );
}

function prefersTouch() {
  return window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;
}

export function HudOverlay(props: HudOverlayProps) {
  const {
    hud, drawerOpen, drawerMode, lastDestroyedId, onToggleDrawer, onCloseDrawer,
    floatingScores, onSelectWeapon, onSetCameraMode, onSelectZone, onCycleTimeOfDay, onRebuild,
    onToggleMute, onTogglePause, onReturnMenu, onFocusLandmark, onTriggerFire, onOpenCredits,
    onVirtualControl, onClearVirtualControls,
  } = props;
  const loadPct = Math.round(hud.zoneLoadProgress * 100);
  const [automatic, setAutomatic] = useState(prefersTouch);
  const visibleLandmarks = (() => {
    if (drawerMode !== 'peek') return hud.landmarks;
    const recent = lastDestroyedId ? hud.landmarks.find(lm => lm.id === lastDestroyedId) : undefined;
    if (automatic) {
      const picked: typeof hud.landmarks = [];
      const add = (lm: (typeof hud.landmarks)[number] | undefined) => {
        if (lm && !picked.some(item => item.id === lm.id)) picked.push(lm);
      };
      add(recent);
      if (picked.length < 2) {
        add(hud.landmarks.find(lm => lm.destroyed && !picked.some(item => item.id === lm.id)));
      }
      if (picked.length < 2) {
        add(hud.landmarks.find(lm => !picked.some(item => item.id === lm.id)));
      }
      add(hud.landmarks.find(lm => !lm.destroyed && !picked.some(item => item.id === lm.id)));
      return picked;
    }
    const topThree = hud.landmarks.slice(0, 3);
    return recent ? [recent, ...topThree.filter(lm => lm.id !== recent.id)] : topThree;
  })();
  const [manual, setManual] = useState<boolean>();
  const touch = manual ?? automatic;
  const tactical = hud.cameraMode === 'tactical';
  const flying = touch && !tactical && hud.status === 'playing';
  const TimeIcon = hud.timeOfDay === 'day' ? Sun : hud.timeOfDay === 'sunset' ? Sunrise : Moon;
  const SoundIcon = hud.muted ? VolumeX : Volume2;
  const timed = hud.mode === 'time-attack';

  useEffect(() => {
    const coarse = window.matchMedia('(pointer: coarse)');
    const update = () => setAutomatic(prefersTouch());
    window.addEventListener('resize', update);
    coarse.addEventListener('change', update);
    return () => {
      window.removeEventListener('resize', update);
      coarse.removeEventListener('change', update);
    };
  }, []);

  // The matching keyed controls remount centered when the camera or zone changes.
  useEffect(() => () => onClearVirtualControls(),
    [onClearVirtualControls, hud.cameraMode, hud.activeZone, hud.status, touch]);

  const tools = (
    <>
      <button title="切换昼夜" aria-label="切换昼夜" onClick={onCycleTimeOfDay}><TimeIcon {...icon} /></button>
      <button title="重置校园 (R)" aria-label="重置校园" onClick={onRebuild}><RotateCcw {...icon} /></button>
      <button title="静音 (M)" aria-label="静音" aria-pressed={hud.muted} onClick={onToggleMute}><SoundIcon {...icon} /></button>
      <button title="模型来源与致谢" aria-label="模型来源与致谢" onClick={onOpenCredits}><Info {...icon} /></button>
    </>
  );

  if (hud.status === 'paused') {
    return (
      <div className="sheet-layer safe-padding" role="dialog" aria-modal="true" aria-label="已暂停">
        <section className="sketch-box note taped w-full max-w-xs text-center">
          <h2 className="hand-title"><span className="marker">已暂停</span></h2>
          <div className="pause-tools">{tools}</div>
          <button className="sketch-btn primary w-full" onClick={onTogglePause}>
            <Play {...icon} /> 继续游戏
          </button>
          <button className="sketch-btn mt-3 w-full" onClick={onReturnMenu}>
            <Home {...icon} /> 返回主菜单
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className={`hud safe-inset pointer-events-none ${flying ? 'flying' : ''} ${tactical ? 'tactical' : ''}`}>
      {hud.cameraMode === 'bombardier' && <Reticle />}
      {props.hitPulse && <HitMarker key={props.hitPulse.id} kind={props.hitPulse.kind} />}
      <KillStack events={props.killStack} visible={props.killBannerVisible} />
      {floatingScores.map(item => (
        <div key={item.id} className={`pop-score ${item.accent}`} style={{ left: item.x, top: item.y }}>
          {item.text}<small className="block">{item.subtext}</small>
        </div>
      ))}

      <div className="hud-head">
        <div className="sketch-box scorecard">
          <strong>{hud.score.toLocaleString()} 分</strong>
          {hud.combo > 1 && <b className="red">×{hud.combo}</b>}
          <span>摧毁 {hud.destroyedCount}/{hud.totalLandmarks}</span>
          <i style={{ width: 100 * hud.destroyedCount / Math.max(1, hud.totalLandmarks) + '%' }} />
        </div>
        <div className={`sketch-pill timer ${timed && hud.timeRemaining <= 15 ? 'red' : ''}`}>
          <Clock {...icon} /> {timed ? formatTime(hud.timeRemaining) : '自由模式'}
        </div>
        <nav className="toolbar sketch-box" aria-label="飞行工具栏">
          {hud.zones.length > 0 && (
            <label className={`zone-picker ${hud.zoneLoading ? 'loading' : ''}`}>
              {hud.zoneLoading && <i className="zone-progress" style={{ width: `${Math.max(4, loadPct)}%` }} aria-hidden="true" />}
              <MapPin {...icon} />
              <select aria-label="切换区域" aria-busy={hud.zoneLoading} value={hud.zoneLoading ? '' : hud.activeZone}
                onChange={e => onSelectZone(e.target.value as ZoneSelection)}>
                {hud.zoneLoading && <option disabled value="">加载中 {loadPct}%</option>}
                {hud.zones.map(zone => <option value={zone.id} key={zone.id}>{zone.name}</option>)}
                <option value="all">全校模式</option>
              </select>
            </label>
          )}
          <label className="camera-select">
            <Camera {...icon} />
            <select aria-label="切换视角" value={hud.cameraMode}
              onChange={e => onSetCameraMode(e.target.value as CameraMode)}>
              {Object.entries(CAMERAS).map(([mode, name]) => <option key={mode} value={mode}>{name}</option>)}
            </select>
          </label>
          <div className="camera-tabs">
            {Object.entries(CAMERAS).map(([mode, name]) => (
              <button key={mode} aria-pressed={mode === hud.cameraMode}
                onClick={() => onSetCameraMode(mode as CameraMode)}>{name}</button>
            ))}
          </div>
          <button aria-pressed={touch} title="切换虚拟摇杆" aria-label="切换虚拟摇杆"
            onClick={() => setManual(!touch)}><Joystick {...icon} /></button>
          <button title="地标清单" aria-label="地标清单" aria-expanded={drawerOpen}
            onClick={onToggleDrawer}><ListChecks {...icon} /></button>
          <div className="more-tools">{tools}</div>
          <button title="暂停 (Esc)" aria-label="暂停" onClick={onTogglePause}><Pause {...icon} /></button>
        </nav>
      </div>

      <div className="feed">
        {hud.zoneLoading && <span>正在加载区域… {loadPct}%</span>}
        {hud.killFeed.filter(ev => ev.kind !== 'destroy').map(ev => (
          <span key={ev.id} className={ev.kind === 'clear' ? 'green' : 'red'}>
            {ev.label} {ev.score > 0 && '+' + ev.score}
          </span>
        ))}
      </div>
      <aside className={`drawer sketch-box ${drawerOpen ? 'open' : ''} ${drawerMode === 'peek' ? 'peek' : ''}`}
        aria-hidden={!drawerOpen}>
        <header>
          <span>校园地标</span>
          <small>{hud.destroyedCount}/{hud.totalLandmarks}</small>
        </header>
        <div className="overflow-y-auto">
          {visibleLandmarks.map(lm => (
            <button key={lm.id}
              className={`landmark ${lm.id === lastDestroyedId && lm.destroyed ? 'landmark-recent' : ''}`}
              aria-pressed={hud.targetLandmarkId === lm.id}
              onClick={() => {
                onFocusLandmark(lm.id);
                if (prefersTouch()) onCloseDrawer();
              }}>
              <span className={lm.destroyed ? 'line-through green' : 'truncate'}>{lm.name}</span>
              {lm.destroyed ? <CheckCircle2 {...icon} className="green" /> : (
                <>
                  <small>{CATEGORY_LABELS[lm.category] ?? '地标'}</small>
                  <meter min={0} max={lm.maxHp} value={lm.hp} aria-label="耐久度" />
                </>
              )}
            </button>
          ))}
        </div>
      </aside>

      {!tactical && <Compass hud={hud} />}
      <div className="weapons sketch-box">
        {tactical && <div className="hint sketch-pill">
          {touch ? '单指旋转 · 双指缩放 · 点击投弹' : 'WASD 移动视角 · 左键拖转 · 右键平移 · 滚轮缩放 · 单击投弹'}
        </div>}
        {WEAPON_ORDER.map(id => {
          const weapon = WEAPONS[id];
          const cd = hud.cooldowns[id];
          return (
            <button key={id} aria-pressed={hud.selectedWeapon === id} onClick={() => onSelectWeapon(id)}
              title={weapon.name + ' · ' + weapon.description}>
              {cd > 0 && <i style={{ height: Math.min(100, cd / weapon.cooldown * 100) + '%' }} />}
              <kbd>{weapon.hotkey}</kbd>
              {cd > 0 ? <strong className="red">{cd.toFixed(1)}s</strong> : <WeaponSketch id={id} />}
              <span>{weapon.shortName}</span>
            </button>
          );
        })}
      </div>
      {!tactical && (
        <>
          <div className="telemetry sketch-pill">
            <span className={hud.fps >= 45 ? 'green' : ''}>{hud.fps} 帧</span>
            <span>高度 {hud.altitude} m</span><span>速度 {hud.speed}</span>
          </div>
          {flying && <FlightControls key={hud.cameraMode + hud.activeZone}
            onVirtualControl={onVirtualControl} onClearVirtualControls={onClearVirtualControls} />}
          <button className="sketch-btn primary fire touch-none"
            onPointerDown={event => {
              // A second finger may not produce a click while steering.
              if (event.button === 0) onTriggerFire();
            }}
            onClick={event => { if (event.detail === 0) onTriggerFire(); }}>
            <Crosshair {...icon} />投弹
          </button>
        </>
      )}
    </div>
  );
}
