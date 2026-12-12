import { useCallback, useEffect, useRef, useState } from 'react';
import { createCombatAudio } from '../game/combatAudio.js';
import { useGraphics } from './GraphicsContext.jsx';
import { CombatPlayback, combatMotionMode } from '../game/three/playback.js';
import { LOW_HEALTH } from '../game/three/cameraDirector.js';
import SceneView from './SceneView.jsx';
import GameIcon from './ui/GameIcon.jsx';

export default function CombatScene({
  enemy, effect, playerDead = false, cue, motionPreference, onBusy, onReady, onError, onImpact, onController,
  playerIndicators, enemyIndicators, playerUnderbar, enemyUnderbar, cameraView, studying = false, playerHealth = 1, parryPhase, parryCue,
}) {
  const latest = useRef(null);
  latest.current = { onBusy, onImpact };
  const timers = useRef(new Set());
  const scene = useRef(null);
  const overlay = useRef(null);
  const parryMarker = useRef(null);
  const overheads = useRef({});
  const underbars = useRef({});
  const bounds = useRef({ width: 0, height: 0, bottomSafe: 0, player: {}, enemy: {}, playerUnder: {}, enemyUnder: {} });
  const anchors = useRef(null);
  const applied = useRef({ player: null, enemy: null, playerUnder: null, enemyUnder: null });
  const positionIndicators = useCallback((points, force = false) => {
    anchors.current = points;
    const box = bounds.current;
    if (!points || !box.width || !box.height) return;
    const renderer = points.renderer;
    const mark = parryMarker.current;
    if (mark && points.enemy?.visible !== false && points.enemy) {
      const head = points.enemy;
      const x = Math.min(box.width - 49, Math.max(49, head.x * box.width + 42));
      const y = Math.min(box.height - 34, Math.max(34, head.y * box.height + 32));
      const transform = `translate3d(${x.toFixed(0)}px, ${y.toFixed(0)}px, 0) translate(-50%, -50%)`;
      if (mark.style.transform !== transform) {
        mark.style.transform = transform;
        mark.dataset.anchored = 'true';
      }
    }
    const safeBottom = Math.max(0, Math.min(box.height * 0.48, box.bottomSafe || 0));
    for (const side of ['player', 'enemy']) {
      const point = points[side];
      if (!point) continue;
      const visible = point.visible !== false;

      const node = overheads.current[side], size = box[side];
      if (node && size) {
        const x = Math.max(size.width / 2 + 8, Math.min(box.width - size.width / 2 - 8, point.x * box.width));
        const maxTop = Math.max(size.height + 10, box.height - safeBottom - 16);
        const y = Math.max(size.height + 8, Math.min(maxTop, point.y * box.height));
        const prev = applied.current[side];
        if (force || !prev || prev.visible !== visible || prev.renderer !== renderer
          || Math.abs(prev.x - x) >= 0.4 || Math.abs(prev.y - y) >= 0.4) {
          applied.current[side] = { x, y, visible, renderer };
          node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
          node.style.visibility = visible ? 'visible' : 'hidden';
          node.dataset.renderer = renderer;
        }
      }

      const underKey = side === 'player' ? 'playerUnder' : 'enemyUnder';
      const uNode = underbars.current[side], uSize = box[underKey];
      if (uNode && uSize) {
        const fx = (point.footX ?? point.x) * box.width;
        const fy = (point.footY ?? Math.min(0.84, point.y + 0.28)) * box.height;
        const ux = Math.max(uSize.width / 2 + 10, Math.min(box.width - uSize.width / 2 - 10, fx));
        const maxY = Math.max(48, box.height - safeBottom - uSize.height - 8);
        const uy = Math.max(48, Math.min(maxY, fy + 10));
        const prevU = applied.current[underKey];
        if (force || !prevU || prevU.visible !== visible || prevU.renderer !== renderer
          || Math.abs(prevU.x - ux) >= 0.4 || Math.abs(prevU.y - uy) >= 0.4) {
          applied.current[underKey] = { x: ux, y: uy, visible, renderer };
          uNode.style.transform = `translate3d(${ux.toFixed(1)}px, ${uy.toFixed(1)}px, 0) translate(-50%, 0)`;
          uNode.style.visibility = visible ? 'visible' : 'hidden';
          uNode.dataset.renderer = renderer;
        }
      }
    }
  }, []);
  useEffect(() => {
    const measure = () => {
      const host = overlay.current, player = overheads.current.player, enemy = overheads.current.enemy;
      if (!host || !player || !enemy) return;
      const pUnder = underbars.current.player, eUnder = underbars.current.enemy;
      const bottomSafe = parseFloat(getComputedStyle(host).getPropertyValue('--underbar-bottom-safe')) || 0;
      bounds.current = {
        width: host.clientWidth, height: host.clientHeight, bottomSafe,
        player: { width: player.offsetWidth, height: player.offsetHeight },
        enemy: { width: enemy.offsetWidth, height: enemy.offsetHeight },
        playerUnder: pUnder ? { width: pUnder.offsetWidth, height: pUnder.offsetHeight } : { width: 0, height: 0 },
        enemyUnder: eUnder ? { width: eUnder.offsetWidth, height: eUnder.offsetHeight } : { width: 0, height: 0 },
      };
      positionIndicators(anchors.current, true);
    };
    const observer = new ResizeObserver(measure);
    [overlay.current, ...Object.values(overheads.current), ...Object.values(underbars.current)].filter(Boolean).forEach(node => observer.observe(node));
    measure();
    return () => observer.disconnect();
  }, [positionIndicators, studying, Boolean(parryPhase)]);
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [systemReduced, setSystemReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const mode = combatMotionMode(motionPreference, systemReduced);
  const { combatSound = 'on', combatVolume = 60 } = useGraphics();
  const [audio] = useState(createCombatAudio);

  function showResult(result) {
    const canvas = overlay.current?.querySelector('canvas[data-renderer="three"]');
    const box = overlay.current?.getBoundingClientRect();
    if (canvas && box && scene.current?.project) {
      const point = scene.current.project([result.target === 'player' ? -2.15 : 2.2, 1.38, .3]);
      result.left = Math.min(90, Math.max(10, (point.x - box.left) / box.width * 100));
      result.top = Math.min(80, Math.max(14, (point.y - box.top) / box.height * 100));
    }
    setResults((list) => [...list, result]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setResults((list) => list.filter(({ id }) => id !== result.id));
    }, 950);
    timers.current.add(timer);
  }

  const [playback] = useState(() => new CombatPlayback({
    initialEffectId: effect.id,
    onBusy: (value, effectId) => {
      setBusy(value);
      latest.current.onBusy?.(value, effectId);
    },
    onStart: audio.start,
    onFrame: audio.frame,
    onImpact: (index, target, hit, current) => {
      audio.impact(hit, current);
      latest.current.onImpact?.(index, target, hit);
      if (hit.amount > 0 || hit.blocked) showResult({ ...hit, id: `${hit.effectId}-${index}`, label: hit.blocked ? '방어' : hit.amount });
    },
    onMoment: (current) => {
      audio.moment(current);
      const { effect, plan } = current;
      if (effect.amount > 0) {
        showResult({
          id: `${effect.id}-moment`, index: 0, target: plan.role === 'curse' ? 'enemy' : 'player',
          label: `+${effect.amount}`,
        });
      }
    },
  }));

  useEffect(() => {
    audio.configure(combatSound === 'on', combatVolume);
    const unlock = () => {
      audio.unlock();
      audio.configure(combatSound === 'on', combatVolume);
    };
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, [audio, combatSound, combatVolume]);

  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setSystemReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    playback.disposed = false;
    return () => {
      playback.dispose();
      audio.dispose();
      for (const timer of timers.current) clearTimeout(timer);
      timers.current.clear();
    };
  }, [audio, playback]);

  useEffect(() => {
    if (playback.active && playback.active.mode !== mode && mode !== 'full') playback.finish();
    playback.start(effect, {
      monsterType: enemy.type,
      lethal: enemy.hp <= 0,
      playerDead,
      cue,
    }, failed ? 'instant' : mode);
  }, [playback, effect, enemy.type, enemy.hp, playerDead, cue, mode, failed]);

  function fail() {
    setFailed(true);
    playback.finish();
    onError?.();
  }

  const state = { enemy, playerDead };
  return <div ref={overlay} className={`combat-scene effect-${effect.kind}`} data-motion={mode}>
    <SceneView mode="battle" state={state} playback={playback} playbackBusy={busy} onAnchors={positionIndicators} cameraView={cameraView}
      studying={studying} parryPhase={parryPhase} parryCue={parryCue} danger={!playerDead && playerHealth <= LOW_HEALTH}
      callbacks={{ onReady }} motionPreference={motionPreference} onController={(controller) => {
        scene.current = controller;
        onController?.(controller);
      }}
      onFailure={fail} />
    {parryPhase && <div ref={parryMarker} className={`battle-parry-marker is-${parryPhase}`} aria-hidden="true">
      <span className="parry-emblem"><GameIcon name="strike" /></span>
      <span>{parryPhase === 'ready' ? '지금!' : '패링 준비'}</span>
    </div>}
    <div className={`combat-overheads${busy ? ' is-busy' : ''}`}>
      <div ref={node => { overheads.current.player = node; }} className="combat-overhead is-player">{playerIndicators}</div>
      <div ref={node => { overheads.current.enemy = node; }} className="combat-overhead is-enemy">{enemyIndicators}</div>
    </div>
    {(playerUnderbar || enemyUnderbar) && <div className={`combat-underbars${busy ? ' is-busy' : ''}`}>
      <div ref={node => { underbars.current.player = node; }} className="combat-underbar is-player">{playerUnderbar}</div>
      <div ref={node => { underbars.current.enemy = node; }} className="combat-underbar is-enemy">{enemyUnderbar}</div>
    </div>}
    {results.map((result) => <span key={result.id}
      className={`combat-hit-number${result.target === 'player' ? ' is-player' : ''}${result.heavy ? ' is-heavy' : ''}${result.blocked ? ' is-blocked' : ''}`}
      style={{ left: result.left === undefined ? undefined : `${result.left}%`, top: result.top === undefined ? undefined : `${result.top}%`, '--hit-x': `${(result.index % 2 ? 1 : -1) * (result.index ? 28 : 0)}px`, '--hit-y': `${-result.index * 18}px` }}
      aria-hidden="true">{result.label}</span>)}
    <span className="scene-vignette" aria-hidden="true" />
  </div>;
}
