import { useLayoutEffect, useRef, useState } from 'react';
import { tacticsOptions } from '../game/catalog.js';
import { PARRY_PREPARE_MS } from '../game/enemyAttackTimeline.js';
import { enemyDamageImpacts } from '../game/engine.js';

const PARRY_WINDOW_MS = 520;
const REDUCED_PARRY_WINDOW_MS = 850;
const UPGRADE_WINDOW_MS = 200;

export function ParryTiming({ rank, reducedMotion, onPhase, onResult, onCancel, showSkip = true }) {
  const windowMs = (reducedMotion ? REDUCED_PARRY_WINDOW_MS : PARRY_WINDOW_MS) + (rank === 2 ? UPGRADE_WINDOW_MS : 0);
  const [ready, setReady] = useState(false);
  const button = useRef(null);
  const deadline = useRef(Infinity);
  const resolved = useRef(false);
  const callbacks = useRef({ onPhase, onResult, onCancel });
  callbacks.current = { onPhase, onResult, onCancel };

  const finish = (result) => {
    if (resolved.current) return;
    resolved.current = true;
    if (result === 'cancel' || document.hidden) callbacks.current.onCancel();
    else callbacks.current.onResult(result);
  };

  useLayoutEffect(() => {
    if (document.hidden) {
      finish('cancel');
      return undefined;
    }
    button.current.focus({ preventScroll: true });
    callbacks.current.onPhase('preparing');
    const cue = setTimeout(() => {
      setReady(true);
      callbacks.current.onPhase('ready');
    }, PARRY_PREPARE_MS);
    const cancelOnHide = () => { if (document.hidden) finish('cancel'); };
    document.addEventListener('visibilitychange', cancelOnHide);
    return () => {
      clearTimeout(cue);
      document.removeEventListener('visibilitychange', cancelOnHide);
    };
  }, []);

  useLayoutEffect(() => {
    if (!ready) return undefined;
    let expiry;
    let frame = requestAnimationFrame(() => {
      // Allow the cue to paint before consuming the input window.
      frame = requestAnimationFrame(() => {
        deadline.current = performance.now() + windowMs;
        expiry = setTimeout(() => finish('late'), windowMs);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(expiry);
    };
  }, [ready, windowMs]);

  const attempt = () => finish(!ready ? 'early' : performance.now() < deadline.current ? 'success' : 'late');

  return <div className="battle-parry-controls" data-keyboard-group>
    <button ref={button} type="button" className={`game-primary parry-button${ready ? ' is-ready' : ''}`}
      onClick={attempt} onKeyDown={(event) => {
        if (![' ', 'Enter'].includes(event.key) || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        if (!event.repeat) attempt();
      }}>
      <span>패링</span><kbd aria-hidden="true">Space</kbd>
    </button>
    <span className="parry-status sr-only" role="status">{ready ? '지금 패링!' : '패링 신호를 기다리세요.'}</span>
    {showSkip && <button type="button" className="game-secondary" onClick={() => finish('skip')}>넘기기</button>}
  </div>;
}

export default function BattleReactionDock({ battle, intent, reducedMotion, onParryPhase, onResolve, onCancel }) {
  const [tactics, setTactics] = useState(null);
  const guardButton = useRef(null);
  const chooseTactics = Boolean(battle.tactics && !tactics);
  useLayoutEffect(() => { if (chooseTactics) guardButton.current.focus({ preventScroll: true }); }, [chooseTactics]);

  const select = (option) => {
    if (battle.parry) setTactics(option);
    else onResolve({ tactics: option });
  };
  const { block, draw } = tacticsOptions(battle.tactics);
  const incoming = (addedBlock) => enemyDamageImpacts(intent, battle.block + addedBlock).reduce((sum, hit) => sum + hit, 0);

  return <section className={chooseTactics ? 'battle-reaction-panel' : 'battle-parry-dock'} aria-label="전투 개입" onKeyDown={(event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  }}>
    {chooseTactics ? <>
      <div className="reaction-heading"><h3>전술 전환</h3><span>{intent.label}</span></div>
      <div className="reaction-actions" data-keyboard-group>
        <button ref={guardButton} type="button" className="game-secondary" onClick={() => select('guard')}>
          <strong>수비 · 방어 +{block}</strong><small>예상 피해 {incoming(block)}</small>
        </button>
        <button type="button" className="game-secondary" onClick={() => select('draw')}>
          <strong>공세 · 다음 턴 +{draw}장</strong><small>예상 피해 {incoming(0)}</small>
        </button>
      </div>
      {battle.parry ? <small className="reaction-hint">패링에 성공하면 피해가 더 줄어요.</small> : null}
    </> : <ParryTiming rank={battle.parry} reducedMotion={reducedMotion} onPhase={onParryPhase}
      onResult={(outcome) => onResolve({ tactics, outcome })} onCancel={onCancel} />}
  </section>;
}
