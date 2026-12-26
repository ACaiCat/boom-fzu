import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { CreditsModal } from './components/CreditsModal';
import { LoadingScreen } from './components/LoadingScreen';
import { ResultModal } from './components/ResultModal';
import { StartOverlay } from './components/StartOverlay';
import { DEFAULT_BOUNDS, TIME_ATTACK_DURATION } from './game/constants';
import type { GameEngine } from './game/GameEngine';
import type {
  CameraMode,
  FloatingScoreItem,
  GameMode,
  HitFeedbackEvent,
  HudSnapshot,
  LoadingProgress,
  WeaponId,
  ZoneSelection,
} from './game/types';

const loadHud = () => import('./components/HudOverlay');
const HudOverlay = lazy(async () => ({ default: (await loadHud()).HudOverlay }));

const INITIAL_HUD: HudSnapshot = {
  status: 'loading',
  mode: 'time-attack',
  cameraMode: 'pilot',
  timeOfDay: 'day',
  activeZone: 'center',
  zoneLoading: false,
  loadingZone: null,
  zoneLoadProgress: 0,
  zones: [],
  muted: false,
  score: 0,
  highScore: 0,
  isNewRecord: false,
  combo: 1,
  comboTimer: 0,
  maxCombo: 1,
  timeRemaining: TIME_ATTACK_DURATION,
  bombsDropped: 0,
  destroyedCount: 0,
  totalLandmarks: 0,
  selectedWeapon: 'standard',
  cooldowns: { standard: 0, cluster: 0, bunker: 0, carpet: 0 },
  altitude: 132,
  speed: 98,
  headingDeg: 0,
  fps: 60,
  drawCalls: 0,
  triangles: 0,
  aircraftX: 0,
  aircraftZ: 0,
  targetLandmarkId: null,
  bounds: DEFAULT_BOUNDS,
  landmarks: [],
  killFeed: [],
};

export function App() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [loading, setLoading] = useState<LoadingProgress>({
    percent: 0,
    stage: '正在初始化三维引擎...',
  });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [floatingScores, setFloatingScores] = useState<FloatingScoreItem[]>([]);
  const [hitPulse, setHitPulse] = useState<Pick<HitFeedbackEvent, 'id' | 'kind'> | null>(null);
  const [killStack, setKillStack] = useState<HitFeedbackEvent[]>([]);
  const [killBannerVisible, setKillBannerVisible] = useState(false);
  const killBannerTimerRef = useRef<number | undefined>(undefined);
  const [drawer, setDrawer] = useState<{ open: boolean; mode: 'full' | 'peek' }>({ open: false, mode: 'full' });
  const [lastDestroyedId, setLastDestroyedId] = useState<string | null>(null);
  const missionPeekTimerRef = useRef<number | undefined>(undefined);
  const [creditsOpen, setCreditsOpen] = useState(false);

  const toggleDrawer = useCallback(() => {
    window.clearTimeout(missionPeekTimerRef.current);
    missionPeekTimerRef.current = undefined;
    setDrawer(prev => (prev.open ? { ...prev, open: false } : { open: true, mode: 'full' }));
  }, []);

  const closeDrawer = useCallback(() => {
    window.clearTimeout(missionPeekTimerRef.current);
    missionPeekTimerRef.current = undefined;
    setDrawer(prev => (prev.open ? { ...prev, open: false } : prev));
  }, []);

  const handleFloatingScore = useCallback((item: FloatingScoreItem) => {
    setFloatingScores((prev) => [...prev.slice(-10), item]);
    window.setTimeout(() => {
      setFloatingScores((prev) => prev.filter((x) => x.id !== item.id));
    }, 1100);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let disposed = false;
    let pulseTimer: number | undefined;
    let killing = false;
    function onHitFeedback(event: HitFeedbackEvent) {
      const { id, kind } = event;
      // A neighbouring hit from the same salvo must not erase a kill confirmation.
      if (disposed || (killing && kind === 'hit')) return;
      killing = kind === 'kill';
      setHitPulse({ id, kind });
      window.clearTimeout(pulseTimer);
      pulseTimer = window.setTimeout(() => {
        killing = false;
        setHitPulse(null);
      }, killing ? 360 : 180);
      if (killing) {
        setKillStack(prev => [...prev.slice(-4), event]);
        setKillBannerVisible(true);
        window.clearTimeout(killBannerTimerRef.current);
        killBannerTimerRef.current = window.setTimeout(() => {
          killBannerTimerRef.current = undefined;
          setKillBannerVisible(false);
        }, 3400);
        setLastDestroyedId(event.landmarkId ?? null);
        window.clearTimeout(missionPeekTimerRef.current);
        setDrawer(prev => (prev.open && prev.mode === 'full' ? prev : { open: true, mode: 'peek' }));
        missionPeekTimerRef.current = window.setTimeout(() => {
          missionPeekTimerRef.current = undefined;
          setDrawer(prev => (prev.mode === 'peek' ? { open: false, mode: 'peek' } : prev));
        }, 3000);
      }
    }

    // Load the model parser and controls in parallel, before starting the game clock.
    void Promise.all([
      import('./game/GameEngine'),
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      loadHud(),
    ]).then(([{ GameEngine }]) => {
      if (disposed) return;
      engineRef.current = new GameEngine(el, {
        onLoadingProgress: setLoading,
        onHudUpdate: snapshot => {
          if (disposed) return;
          if (snapshot.status === 'menu' || snapshot.status === 'gameover') {
            killing = false;
            window.clearTimeout(pulseTimer);
            window.clearTimeout(killBannerTimerRef.current);
            killBannerTimerRef.current = undefined;
            setHitPulse(null);
            setKillBannerVisible(false);
            setKillStack(prev => prev.length ? [] : prev);
            window.clearTimeout(missionPeekTimerRef.current);
            missionPeekTimerRef.current = undefined;
            setDrawer(prev => (prev.open ? { ...prev, open: false } : prev));
            setLastDestroyedId(null);
          } else if (snapshot.comboTimer === 0 && snapshot.combo <= 1) {
            setKillStack(prev => prev.length ? [] : prev);
            if (!killBannerTimerRef.current) setKillBannerVisible(false);
          }
          setHud(snapshot);
        },
        onHitFeedback,
        onFloatingScore: handleFloatingScore,
        onLoadError: setLoadError,
      });
    }).catch((error) => {
      if (!disposed) setLoadError(String(error));
    });

    return () => {
      disposed = true;
      window.clearTimeout(pulseTimer);
      window.clearTimeout(killBannerTimerRef.current);
      window.clearTimeout(missionPeekTimerRef.current);
      engineRef.current?.clearVirtualControls();
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [handleFloatingScore]);

  const clearControls = useCallback(() => engineRef.current?.clearVirtualControls(), []);
  const handleStart = (mode: GameMode) => engineRef.current?.startGame(mode);
  const handleSelectZone = (z: ZoneSelection) => void engineRef.current?.selectZone(z);
  const handleSelectWeapon = (w: WeaponId) => engineRef.current?.selectWeapon(w);
  const handleSetCameraMode = (m: CameraMode) => engineRef.current?.setCameraMode(m);
  const handleCycleTimeOfDay = () => engineRef.current?.cycleTimeOfDay();
  const handleRebuild = () => engineRef.current?.rebuildCampus();
  const handleToggleMute = () => engineRef.current?.toggleMute();
  const handleTogglePause = () =>
    engineRef.current?.setPaused(hud.status === 'playing');
  const handleReturnMenu = () => engineRef.current?.returnToMenu();
  const handleFocusLandmark = (id: string) => engineRef.current?.focusLandmark(id);
  const handleTriggerFire = () => engineRef.current?.triggerDropOrStrike();

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={containerRef} className="h-full w-full" />

      {hud.status === 'loading' && (
        <LoadingScreen progress={loading} error={loadError} />
      )}

      {hud.status === 'menu' && (
        <StartOverlay
          highScore={hud.highScore}
          totalLandmarks={hud.zones.reduce((sum, z) => sum + z.landmarkCount, 0) || hud.totalLandmarks}
          zones={hud.zones}
          activeZone={hud.activeZone}
          zoneLoading={hud.zoneLoading}
          loadingZone={hud.loadingZone}
          zoneLoadProgress={hud.zoneLoadProgress}
          onSelectZone={handleSelectZone}
          onStart={handleStart}
          onOpenCredits={() => setCreditsOpen(true)}
        />
      )}

      {(hud.status === 'playing' || hud.status === 'paused') && (
        <Suspense fallback={null}>
          <HudOverlay
            hud={hud}
            hitPulse={hitPulse}
            killStack={killStack}
            killBannerVisible={killBannerVisible}
            drawerOpen={drawer.open}
            drawerMode={drawer.mode}
            lastDestroyedId={lastDestroyedId}
            onToggleDrawer={toggleDrawer}
            onCloseDrawer={closeDrawer}
            floatingScores={floatingScores}
            onSelectWeapon={handleSelectWeapon}
            onSetCameraMode={handleSetCameraMode}
            onSelectZone={handleSelectZone}
            onCycleTimeOfDay={handleCycleTimeOfDay}
            onRebuild={handleRebuild}
            onToggleMute={handleToggleMute}
            onTogglePause={handleTogglePause}
            onReturnMenu={handleReturnMenu}
            onFocusLandmark={handleFocusLandmark}
            onTriggerFire={handleTriggerFire}
            onVirtualControl={(patch) => engineRef.current?.setVirtualControl(patch)}
            onClearVirtualControls={clearControls}
            onOpenCredits={() => {
              engineRef.current?.setPaused(true);
              setCreditsOpen(true);
            }}
          />
        </Suspense>
      )}

      {hud.status === 'gameover' && (
        <ResultModal
          hud={hud}
          onRestart={handleStart}
          onMenu={handleReturnMenu}
        />
      )}

      <CreditsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />
    </div>
  );
}

export default App;
