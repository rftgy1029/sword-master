import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TIERS } from '../vocabulary.js';
import { CARDS, MONSTERS, NODE_TYPES, PARRY_ENERGY, RELICS, cardDetails, describeCard } from '../game/catalog.js';
import { CHALLENGE_RULES, enemyAttackCue, enemyDamageImpacts, enemyRage, intentFor, reachableNodes, resolveTurnReaction } from '../game/engine.js';
import { questionById, questionPool } from '../game/quiz.js';
import { cardRoleTone, liveCardEffects, previewCardPlay, summarizeCardEffect } from '../game/cardPreview.js';
import { schoolClearCount } from '../survey.js';
import { TierCrest } from './VocabularyDialog.jsx';
import CombatScene from './CombatScene.jsx';
import DungeonEntrance from './DungeonEntrance.jsx';
import BattleQuizDock from './BattleQuizDock.jsx';
import BattleReactionDock from './BattleReactionDock.jsx';
import BattleRecallDock from './BattleRecallDock.jsx';
import { TransitionVeil, useSceneTransition } from './SceneTransition.jsx';
import { useCardDeal } from './useCardDeal.js';
import { navigateTiers } from '../game/tierNavigation.js';
import { cardShortcutIndex, confirmShortcut, cancelShortcut } from '../game/combatShortcuts.js';
import StatusBadges from './StatusBadges.jsx';
import { CombatEnergy, CombatHealthBar, EnemyIntent } from './CombatIndicators.jsx';
import SceneView from './SceneView.jsx';
import { useGraphics } from './GraphicsContext.jsx';
import { preloadCombatAssets } from '../game/assetPreload.js';
import { createCombatAudio } from '../game/combatAudio.js';
import { cardArtUrl } from '../game/cardArt.js';
import GameIcon from './ui/GameIcon.jsx';
import FloatingTooltip, { useTooltipTrigger } from './ui/FloatingTooltip.jsx';
import RouteMap, { ROUTE_STATUS_TEXT, RouteLegend, RouteMiniMap, RouteOverview } from './RouteMap.jsx';
import { ROUTE_LOOK, routeMapState } from '../game/routeMap.js';
import { ADMIN_MODE, useAdmin } from '../admin/entry.js';
import './adventure.css';

const tierLabel = (id) => TIERS.find((t) => t.id === id)?.label;
const wordTotal = (questions) => new Set(questions.map((q) => q.wordId)).size;
const seed = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0];

export function navigateGameButtons(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented) return;
  const group = event.target.closest('[data-keyboard-group]');
  if (!group) return;
  const buttons = [...group.querySelectorAll('button:not(:disabled)')];
  if (!buttons.length) return;
  if (event.target === group) {
    const first = { ArrowDown: 0, ArrowRight: 0, Home: 0, ArrowUp: buttons.length - 1, ArrowLeft: buttons.length - 1, End: buttons.length - 1 }[event.key];
    if (first === undefined) return;
    event.preventDefault();
    buttons[first]?.focus();
    return;
  }
  if (!event.target.matches('button')) return;
  const index = buttons.indexOf(event.target);
  const next = { ArrowDown: (index + 1) % buttons.length, ArrowRight: (index + 1) % buttons.length,
    ArrowUp: (index - 1 + buttons.length) % buttons.length, ArrowLeft: (index - 1 + buttons.length) % buttons.length,
    Home: 0, End: buttons.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  buttons[next]?.focus();
}

export function Card({
  card,
  onClick,
  disabled,
  actionLabel,
  initialFocus = false,
  compact = false,
  hidden = false,
  shortcut,
  liveEffects = null,
  onPreviewStart,
  onPreviewEnd,
  style,
}) {
  const c = cardDetails(card);
  const role = cardRoleTone(card.type);
  const artSrc = cardArtUrl(card.type);
  const plainDesc = describeCard(card);
  const spokenDesc = liveEffects ? liveEffects.map((part) => part.text).join(', ') : plainDesc;
  return <button data-card-uid={card.uid} style={style}
    className={`game-card card-type-${card.type} role-${role} rarity-${c.rarity}${card.upgraded ? ' is-upgraded' : ''}${hidden ? ' is-dealing' : ''}`}
    disabled={disabled}
    onClick={onClick}
    onMouseEnter={onPreviewStart}
    onMouseMove={onPreviewStart}
    onMouseLeave={onPreviewEnd}
    onFocus={onPreviewStart}
    onBlur={onPreviewEnd}
    data-initial-focus={initialFocus ? '' : undefined}
    aria-label={`${shortcut ? `단축키 ${shortcut}, ` : ''}${c.name}${card.upgraded ? '+' : ''}, 에너지 ${c.cost}, ${spokenDesc}${actionLabel ? `, ${actionLabel}` : ''}`}>
    <span className="card-cost" title="필요 에너지">{c.cost}</span>
    {shortcut && <span className="card-shortcut" aria-hidden="true">{shortcut}</span>}
    <span className="card-banner">
      <i className="card-rarity-gem" aria-hidden="true" />
      <strong>{c.name}{card.upgraded && '+'}</strong>
    </span>
    <span className="card-frame" aria-hidden="true">
      <span className="card-art">
        {artSrc
          ? <img className="card-art-img" src={artSrc} alt="" draggable={false} decoding="async" />
          : <GameIcon name={card.type} />}
        <span className="card-art-vignette" />
      </span>
      <span className="card-kind-pill">{compact ? c.kind : `${c.rarity} · ${c.kind}`}</span>
    </span>
    <span className="card-description">
      {liveEffects ? liveEffects.map((part, i) => (
        <span key={`${part.text}-${i}`} className={`card-effect-part${part.boosted ? ' is-boosted' : ''}${part.muted ? ' is-muted' : ''}`}>
          {i > 0 && <i aria-hidden="true"> · </i>}{part.text}
        </span>
      )) : plainDesc}
    </span>
    {!compact && <span className="card-action">{actionLabel || '단어로 발동'}</span>}
  </button>;
}

function BattleRelicChip({ relic, onInspect }) {
  const r = RELICS[relic.id];
  const { open, setOpen, host, id, hostProps, buttonProps } = useTooltipTrigger(true);
  return <span {...hostProps} className="battle-relic-host">
    <button type="button" className={`battle-relic-chip${relic.level > 1 ? ' is-upgraded' : ''}`}
      aria-label={`${r.name} Lv.${relic.level}, ${r.describe(relic.level)}`}
      {...buttonProps}
      onClick={() => onInspect?.('relics')}>
      <span className="battle-relic-glyph" aria-hidden="true">{r.icon}</span>
      {relic.level > 1 && <em className="battle-relic-lv" aria-hidden="true">{relic.level}</em>}
    </button>
    {open && <FloatingTooltip anchor={host} id={id} onDismiss={() => setOpen(false)}>
      <strong>{r.name} Lv.{relic.level}</strong>
      <span>{r.describe(relic.level)}</span>
    </FloatingTooltip>}
  </span>;
}

const PILE_INFO = {
  draw: {
    className: 'draw-pile', label: '뽑기', title: '뽑을 카드 더미',
    lines: ['매 턴 시작에 여기서 카드 5장을 뽑아 손패로 가져와요.', '더미가 비면 버린 카드를 섞어 다시 채워요.'],
    hint: '클릭하면 내 덱 전체를 볼 수 있어요.',
  },
  discard: {
    className: 'discard-pile', label: '버림', title: '버린 카드 더미',
    lines: ['사용한 카드와 턴 종료 때 남은 손패가 여기에 쌓여요.', '뽑을 카드가 떨어지면 이 카드들을 섞어 뽑기 더미로 되돌려요.'],
    hint: '클릭하면 전투 기록을 볼 수 있어요.',
  },
};

function PileButton({ kind, count, exhaust = 0, onClick }) {
  const info = PILE_INFO[kind];
  const { open, setOpen, host, id, hostProps, buttonProps } = useTooltipTrigger(true);
  const label = kind === 'draw' ? `뽑을 카드 ${count}장` : `버린 카드 ${count}장, 소멸 ${exhaust}장`;
  return <span {...hostProps} className={`deck-pile-host is-${kind}`}>
    <button type="button" className={`deck-pile ${info.className}`} aria-label={label}
      {...buttonProps}
      onClick={(event) => { buttonProps.onClick(event); onClick?.(); }}>
      <span className="pile-stack" aria-hidden="true"><GameIcon name="deck" /></span>
      <strong className="pile-count">{count}</strong>
      <small className="pile-label">{info.label}</small>
    </button>
    {open && <FloatingTooltip anchor={host} id={id} className="pile-tooltip" onDismiss={() => setOpen(false)}>
      <strong>{info.title} · {count}장</strong>
      {info.lines.map((line) => <span key={line}>{line}</span>)}
      {kind === 'discard' && exhaust > 0 && <span>소멸된 카드 {exhaust}장은 이번 전투에서 다시 나오지 않아요.</span>}
      <em className="pile-tooltip-hint">{info.hint}</em>
    </FloatingTooltip>}
  </span>;
}

function Relic({ relic, children }) {
  const r = RELICS[relic.id];
  return <div className="relic-item"><span className="relic-icon" aria-hidden="true">{r.icon}</span><div>
    <h4>{r.name} <small>Lv.{relic.level}</small></h4><p>{r.describe(relic.level)}</p>{children}
  </div></div>;
}

function DungeonMap({ run, onSelect, onExpand, upgradeNotice, saveError, motionPreference = 'normal' }) {
  const section = useRef(null);
  const routes = reachableNodes(run);
  const reachable = new Set(routes.map((n) => n.id));
  const map = useMemo(() => routeMapState(run), [run]);
  const [destination, setDestination] = useState(null);
  const [highlight, setHighlight] = useState(null);
  // 3D 보드가 준비되면 방들의 화면 위치(anchors)를 받아 DOM 버튼을 그 위에 겹친다. 실패하면 평면 지도 그대로.
  const [boardReady, setBoardReady] = useState(false);
  const [anchors, setAnchors] = useState(null);
  const timer = useRef(null);
  const selecting = useRef(false);
  const board = useRef(null);
  const [viewFloor, setViewFloor] = useState(run.floor);
  useEffect(() => {
    const element = board.current;
    if (!boardReady || !element) return;
    const scrollTower = (event) => {
      if (event.ctrlKey || event.shiftKey || !event.deltaY || selecting.current) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      const floors = event.deltaY * unit / Math.max(120, element.clientHeight * .42);
      setViewFloor(previous => Math.max(-1, Math.min(map.floors - 1, previous - floors)));
    };
    element.addEventListener('wheel', scrollTower, { passive: false });
    return () => element.removeEventListener('wheel', scrollTower);
  }, [boardReady, map.floors]);
  const shortcut = useRef(null);
  useEffect(() => () => { clearTimeout(timer.current); cancelShortcut(shortcut); }, []);
  const choose = (node) => {
    if (selecting.current || !reachable.has(node.id)) return;
    selecting.current = true;
    setDestination(node);
    const still = motionPreference !== 'normal' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 3D 탑에서는 기사가 계단·사다리를 오르는 시간(CLIMB_MS)만큼 기다렸다가 이동한다.
    timer.current = setTimeout(() => onSelect(node.id), still ? 0 : boardReady ? 660 : 420);
  };
  const [touchPreview, setTouchPreview] = useState(null);
  const pick = (node, event) => {
    if (event.nativeEvent.pointerType === 'touch' && touchPreview !== node.id) {
      setTouchPreview(node.id);
      setHighlight(node.id);
      return;
    }
    choose(node);
  };
  // 전투 카드와 같은 방식: 숫자 키를 한 번 누르면 그 길을 고르고, 같은 키를 한 번 더 누르면 이동한다.
  useEffect(() => {
    const onKeyDown = (event) => {
      const index = cardShortcutIndex(event);
      const root = section.current;
      if (index === null || selecting.current || document.hidden || !root) return;
      const target = event.target;
      if (!(root.contains(target) || target === root.closest('dialog') || target === document.body)) return;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      const node = routes[index];
      const button = root.querySelectorAll('.map-route-options .map-route-option')[index];
      if (!node || !button) return;
      event.preventDefault();
      confirmShortcut(shortcut, `route:${node.id}`, button, () => choose(node));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });
  const preview = highlight ?? touchPreview;
  // 갈 수 있는 곳은 오른쪽 버튼이 이미 보여 주므로, 아래 안내 칸은 그 밖의 장소를 살펴볼 때만 바뀐다.
  const shown = map.nodes.find((node) => node.id === highlight && node.status !== 'reachable');
  const floorLabel = (floor) => floor < 0 ? '입구' : `${floor + 1}층`;
  return <section ref={section} className="dungeon-map living-map" aria-label="던전 경로">
    <div className="map-layout">
      <div ref={board} className="map-overview"><RouteMap map={map} routes={routes} highlight={preview} destination={destination}
        onHighlight={setHighlight} onChoose={pick} anchors={boardReady ? anchors : null}
        background={<SceneView mode="map" className={`route-board-scene${boardReady ? '' : ' is-pending'}`} routeMap={map} routeFocus={destination?.id ?? preview}
          routeViewFloor={viewFloor} routeDestination={destination} onAnchors={setAnchors} motionPreference={motionPreference}
          onLoaded={() => setBoardReady(true)} onFailure={() => { setBoardReady(false); setAnchors(null); }} />} /></div>
      <aside className="map-selection" aria-label="경로 선택">
        <div className="map-selection-head"><h4>어디로 갈까요?</h4>
          <span className="map-floor-chip">{`${floorLabel(run.floor + 1)} / 8층`}</span></div>
        {upgradeNotice && <div className="game-notice map-upgrade-notice" role="status">
          <strong>{CARDS[upgradeNotice.type].name} 1장 {saveError ? '강화 · 이번 접속에만 적용' : '강화 완료'}</strong>
          <span>{describeCard(upgradeNotice)} → {describeCard({ ...upgradeNotice, upgraded: true })}</span>
        </div>}
        <div className="map-route-options" data-keyboard-group style={{ '--route-count': Math.max(1, routes.length) }}>
          {routes.map((node, index) => <button key={node.id} data-node-id={node.id}
            className={`map-node map-route-option tone-${ROUTE_LOOK[node.type].tone}${highlight === node.id ? ' is-highlighted' : ''}${destination?.id === node.id ? ' is-destination' : ''}`}
            onFocus={() => setHighlight(node.id)} onMouseEnter={() => setHighlight(node.id)} onMouseLeave={() => setHighlight(null)}
            disabled={!!destination} onClick={(event) => pick(node, event)} data-initial-focus={index === 0 ? '' : undefined}
            aria-label={`${node.floor + 1}층 ${node.lane + 1}번 경로, ${NODE_TYPES[node.type].name}, ${NODE_TYPES[node.type].hint}, 숫자 키 ${index + 1}`}>
            <span className="route-option-tile" data-order={index + 1}><GameIcon name={ROUTE_LOOK[node.type].icon}/></span>
            <span className="route-option-text"><strong>{touchPreview === node.id ? '이동하기' : NODE_TYPES[node.type].name}</strong><small>{NODE_TYPES[node.type].hint}</small></span>
            <span className="route-option-word" aria-hidden="true">{ROUTE_LOOK[node.type].word}</span>
          </button>)}
        </div>
        <RouteMiniMap map={map} focus={destination?.id ?? preview} onExpand={onExpand} />
        <p className="map-place-summary" aria-live="polite">
          {shown ? <><b>{floorLabel(shown.floor)} {NODE_TYPES[shown.type].name}</b> · {ROUTE_STATUS_TEXT[shown.status]}<br/><span>{NODE_TYPES[shown.type].hint}</span></>
            : <><b>▸</b> 주황색 칸만 갈 수 있어요. 숫자 키를 두 번 눌러도 돼요.</>}
        </p>
        <RouteLegend />
      </aside>
    </div>
  </section>;
}

function Battle({ run, wordbooks, dispatch, motionPreference, shortcutConfirm = 'single', animateOpening, onOpeningDone, onInspect, onHeroHpChange }) {
  const admin = useAdmin();
  const infiniteEnergy = ADMIN_MODE && admin.cheats.infiniteEnergy;
  const skipQuiz = ADMIN_MODE && admin.cheats.skipQuiz;
  const invincible = ADMIN_MODE && admin.cheats.invincible;
  const showAnswerHint = ADMIN_MODE && admin.cheats.showAnswer;
  const section = useRef(null);
  const dealCanvas = useRef(null);
  const shortcut = useRef(null);
  const toastTimer = useRef(null);
  const recallSource = useRef(null);
  const wrongRevealTimer = useRef(null);
  const handledFeedbackKey = useRef(null);
  const autoAckedKey = useRef(null);
  const lastQuizCard = useRef(null);
  useEffect(() => () => {
    cancelShortcut(shortcut);
    clearTimeout(toastTimer.current);
    clearTimeout(wrongRevealTimer.current);
  }, []);
  const [skillBusy, setSkillBusy] = useState(false);
  const [visualStatus, setVisualStatus] = useState('loading');
  const loading = visualStatus === 'loading';
  const canAnimate = visualStatus === 'ready';
  const [fatalEffect, setFatalEffect] = useState(null);
  const fatalAction = useRef(null);
  const [reactionOpen, setReactionOpen] = useState(false);
  const [parryPhase, setParryPhase] = useState(null);
  const [reactionNote, setReactionNote] = useState(null);
  const attackCue = useRef(null);
  const fatalResolved = useRef(false);
  const fatal = !!fatalEffect;
  const [shownEnemyHP, setShownEnemyHP] = useState(run.battle.enemy.hp);
  const [shownPlayerHP, setShownPlayerHP] = useState(run.hp);
  const [shownBlock, setShownBlock] = useState(run.battle.block);
  const [shownIntent, setShownIntent] = useState(() => intentFor(run.battle.enemy));
  const [shownEnergy, setShownEnergy] = useState(run.battle.energy);
  const [hoveredCardUid, setHoveredCardUid] = useState(null);
  const [focusedCardUid, setFocusedCardUid] = useState(null);
  const [answerToast, setAnswerToast] = useState(null);
  const [wrongTimerDoneKey, setWrongTimerDoneKey] = useState(null);
  const transition = useSceneTransition();
  const b = run.battle;
  const graphics = useGraphics();
  useEffect(() => {
    if (!graphics.unavailable) preloadCombatAssets({ priorityType: b.enemy.type });
  }, [b.enemy.type, graphics.unavailable]);
  const pending = b.pending;
  const feedback = b.feedback;
  const inQuiz = Boolean(pending || feedback);
  const counterVictory = b.effect.parryCounter && b.enemy.hp === 0;
  const locked = inQuiz || reactionOpen || Boolean(b.recall || b.counterPending || counterVictory);
  const intent = intentFor(b.enemy);
  const parryCue = useMemo(() => reactionOpen && b.parry ? enemyAttackCue(b.enemy) : null, [reactionOpen, b.enemy, b.parry]);
  const combatEffect = fatalEffect ?? b.effect;
  const enemyActing = skillBusy && ['hurt', 'enemy'].includes(combatEffect.kind);
  const cue = attackCue.current?.id === combatEffect.id ? attackCue.current.cue : undefined;
  const selectedCard = pending && run.deck.find((c) => c.uid === pending.uid);
  if (selectedCard) {
    lastQuizCard.current = { card: selectedCard, summary: summarizeCardEffect(run, selectedCard) };
  }
  const fallbackCardType = !selectedCard && feedback
    ? Object.entries(CARDS).find(([, def]) => def.name === feedback.cardName)?.[0]
    : null;
  const quizCard = selectedCard ?? lastQuizCard.current?.card ?? (fallbackCardType ? { type: fallbackCardType, upgraded: false } : null);
  const quizCardSummary = selectedCard
    ? summarizeCardEffect(run, selectedCard)
    : lastQuizCard.current?.summary ?? '';
  const hand = useMemo(() => b.hand.map((uid) => run.deck.find((c) => c.uid === uid)), [b.hand, run.deck]);
  const playableCount = useMemo(() => hand.filter((card) => infiniteEnergy || CARDS[card.type].cost <= b.energy).length, [hand, b.energy, infiniteEnergy]);
  const deal = useCardDeal({ section, canvas: dealCanvas, cards: hand, turn: b.turn, drawCount: b.draw.length,
    suspended: locked || skillBusy || loading, animateOpening, recallSource,
    motionPreference: visualStatus === 'fallback' ? 'off' : motionPreference, onOpeningDone });
  const busy = loading || skillBusy || (!inQuiz && deal.busy) || fatal;
  const showRecall = b.recall && !busy && !inQuiz && b.enemy.hp > 0;
  // 카드 분배 연출만 진행 중일 때: 입력은 막되(playCard의 busy 검사) 카드가 흐리게 '사용 불가'로 보이지 않게 한다.
  const dealOnly = !inQuiz && deal.busy && !loading && !skillBusy && !fatal;

  useEffect(() => {
    if (locked || busy) {
      setHoveredCardUid(null);
      setFocusedCardUid(null);
    }
  }, [locked, busy]);

  const previewUid = hoveredCardUid ?? focusedCardUid;
  const previewCard = useMemo(() => {
    if (locked || busy || !previewUid) return null;
    const card = hand.find((item) => item.uid === previewUid);
    if (!card || (!infiniteEnergy && CARDS[card.type].cost > b.energy)) return null;
    return card;
  }, [locked, busy, previewUid, hand, b.energy, infiniteEnergy]);

  const cardPreview = useMemo(() => (
    previewCard ? previewCardPlay(run, previewCard, {
      enemyHp: shownEnemyHP,
      playerHp: shownPlayerHP,
      playerBlock: shownBlock,
    }) : null
  ), [run, previewCard, shownEnemyHP, shownPlayerHP, shownBlock]);

  useEffect(() => { if (!skillBusy) setShownEnemyHP(b.enemy.hp); }, [skillBusy, b.enemy.hp]);
  useEffect(() => { if (!skillBusy) setShownPlayerHP(fatal ? 0 : run.hp); }, [skillBusy, run.hp, fatal]);
  useEffect(() => { onHeroHpChange?.(shownPlayerHP); }, [shownPlayerHP, onHeroHpChange]);
  useEffect(() => { if (!skillBusy) setShownBlock(b.block); }, [skillBusy, b.block]);
  useEffect(() => { if (!skillBusy) setShownIntent(intentFor(b.enemy)); }, [skillBusy, b.enemy]);
  useEffect(() => { if (!enemyActing) setShownEnergy(b.energy); }, [enemyActing, b.energy]);
  useEffect(() => {
    if (!reactionNote) return undefined;
    const timer = setTimeout(() => setReactionNote(null), 1800);
    return () => clearTimeout(timer);
  }, [reactionNote]);

  const showToast = (toast, durationMs = 1900) => {
    const id = Date.now() + Math.random();
    setAnswerToast({ ...toast, id });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setAnswerToast((current) => (current?.id === id ? null : current));
    }, durationMs);
  };

  const feedbackKey = feedback ? `${b.effect.id}:${feedback.question.id}` : null;
  const reducedMotion = motionPreference === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wrongRevealMs = reducedMotion ? 700 : 1150;

  // 정답·오답 모두 전장 상단 슬림 토스트로 단어와 뜻을 한 번 더 각인한다.
  useEffect(() => {
    if (!feedback || !feedbackKey) return;
    if (handledFeedbackKey.current === feedbackKey) return;
    handledFeedbackKey.current = feedbackKey;
    const source = questionById(feedback.question.id, wordbooks);
    if (!source) return;
    if (feedback.correct) {
      showToast({
        tone: 'correct',
        badge: feedback.cardName,
        term: source.word.term,
        meaning: source.word.meaning,
      }, 1850);
    } else {
      showToast({
        tone: 'wrong',
        badge: '오답 복기',
        term: source.word.term,
        meaning: source.word.meaning,
      }, 2600);
    }
  }, [feedback, feedbackKey, wordbooks]);

  // 오답 시 1.15초 정답 하이라이트 후 자동 복귀(클릭/Enter/Space로 즉시 스킵 가능).
  useEffect(() => {
    clearTimeout(wrongRevealTimer.current);
    if (!feedback || feedback.correct || loading || !feedbackKey) return undefined;
    wrongRevealTimer.current = setTimeout(() => {
      setWrongTimerDoneKey(feedbackKey);
    }, wrongRevealMs);
    return () => clearTimeout(wrongRevealTimer.current);
  }, [feedback, feedbackKey, loading, wrongRevealMs]);

  const skipWrongReveal = () => {
    if (!feedback || feedback.correct || loading || !feedbackKey) return;
    clearTimeout(wrongRevealTimer.current);
    setWrongTimerDoneKey(feedbackKey);
  };

  // 연출(정답) 또는 1.15초 하이라이트(오답)가 끝나면 손패 또는 승리로 자동 복귀한다.
  useEffect(() => {
    if (!feedback || !feedbackKey || loading || skillBusy) return undefined;
    if (autoAckedKey.current === feedbackKey) return undefined;
    if (feedback.correct) {
      const delay = canAnimate ? (reducedMotion ? 90 : 180) : (reducedMotion ? 150 : 280);
      const timer = setTimeout(() => {
        autoAckedKey.current = feedbackKey;
        if (b.enemy.hp <= 0) transition(() => dispatch({ type: 'ACK' }));
        else dispatch({ type: 'ACK' });
      }, delay);
      return () => clearTimeout(timer);
    }
    if (wrongTimerDoneKey === feedbackKey) {
      autoAckedKey.current = feedbackKey;
      dispatch({ type: 'ACK' });
    }
    return undefined;
  }, [feedback, feedbackKey, loading, skillBusy, wrongTimerDoneKey, b.enemy.hp, canAnimate, reducedMotion, dispatch, transition]);

  useEffect(() => {
    if ((!b.counterPending && !counterVictory) || inQuiz || loading || skillBusy) return undefined;
    const action = { type: 'RESOLVE_PARRY_COUNTER', effectId: b.effect.id };
    const timer = setTimeout(() => {
      if (counterVictory) transition(() => dispatch(action));
      else if (dispatch(action)) {
        const amount = Math.min(b.enemy.hp, Math.max(0, b.counterPending - b.enemy.block));
        setReactionNote({ title: '패링 반격', detail: `피해 ${amount}`, positive: true });
        if (canAnimate) setSkillBusy(true);
      }
    }, reducedMotion ? 70 : 160);
    return () => clearTimeout(timer);
  }, [b.counterPending, b.effect.id, b.enemy.hp, b.enemy.block, counterVictory, inQuiz, loading, skillBusy, canAnimate, reducedMotion, dispatch, transition]);

  const pendingQuestionId = pending?.question?.id;
  useEffect(() => {
    if (busy || feedback) return;
    const active = document.activeElement;
    if (!active || ['BODY', 'DIALOG', 'H2'].includes(active.tagName) || active.disabled || active.closest('[inert]')) {
      section.current?.querySelector('[data-initial-focus]:not(:disabled):not([inert] *)')?.focus({ preventScroll: true });
    }
  }, [busy, locked, pendingQuestionId, feedback]);

  const playCard = (uid) => {
    if (busy || locked) return;
    if (skipQuiz) {
      if (dispatch({ type: 'ADMIN_SKIP_PLAY_CARD', uid }) && canAnimate) setSkillBusy(true);
      return;
    }
    if (dispatch({ type: 'SELECT_CARD', uid })) {
      clearTimeout(toastTimer.current);
      setAnswerToast(null);
    }
  };

  const handleAnswer = (answer) => {
    if (loading || fatal || !pending) return;
    if (dispatch({ type: 'ANSWER', id: pending.question.id, answer }) && canAnimate) setSkillBusy(true);
  };

  const handleAnswerRef = useRef(handleAnswer);
  handleAnswerRef.current = handleAnswer;
  useEffect(() => {
    if (!ADMIN_MODE) return undefined;
    return admin.registerBattleActions({
      answer: (choice) => handleAnswerRef.current(choice),
    });
  }, [admin]);

  useEffect(() => {
    if (!ADMIN_MODE || counterVictory || feedback || pending || loading || skillBusy || b.enemy.hp > 0) return undefined;
    const delay = canAnimate ? (reducedMotion ? 90 : 180) : (reducedMotion ? 150 : 280);
    const timer = setTimeout(() => {
      transition(() => dispatch({ type: 'ADMIN_FINISH_VICTORY' }));
    }, delay);
    return () => clearTimeout(timer);
  }, [feedback, pending, loading, skillBusy, b.enemy.hp, counterVictory, canAnimate, reducedMotion, dispatch, transition]);

  useEffect(() => {
    const onKeyDown = (event) => {
      const index = cardShortcutIndex(event, 5);
      if (index === null || busy || locked || document.hidden) return;
      const target = event.target;
      const root = section.current;
      if (!root || !(root.contains(target) || target === root.closest('dialog') || target === document.body)) return;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      const card = hand[index];
      if (!card || (!infiniteEnergy && CARDS[card.type].cost > b.energy)) return;
      event.preventDefault();
      const button = root.querySelectorAll('.card-hand .game-card')[index];
      confirmShortcut(shortcut, `card:${card.uid}`, button, () => playCard(card.uid), { mode: shortcutConfirm });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [busy, locked, hand, b.energy, dispatch, shortcutConfirm, infiniteEnergy, skipQuiz, canAnimate]);

  const resolveEndTurn = ({ tactics, outcome } = {}) => {
    const action = { type: 'END_TURN', turn: b.turn, tactics, parry: outcome === 'success' };
    const { parry, guard, draw, counterDamage } = resolveTurnReaction(b, intent, action);
    const parried = parry === 'success';
    const hits = intent.kind === 'attack' ? enemyDamageImpacts(intent,
      invincible ? intent.value * (intent.hits ?? 1) + 999 : b.block + guard, parried) : [];
    const amount = hits.reduce((total, hit) => total + hit, 0);
    const lethal = amount >= run.hp;
    const parryDetail = lethal ? '첫 타격 무효' : counterDamage ? '첫 타격 무효 · 반격 준비' : `첫 타격 무효 · 다음 턴 에너지 +${PARRY_ENERGY}`;
    const note = parried ? { title: '패링 성공', detail: parryDetail, positive: true }
      : outcome === 'early' ? { title: '패링 실패', detail: '신호보다 일찍 눌렀어요.' }
        : outcome === 'late' ? { title: '패링 실패', detail: '패링 시간이 지났어요.' }
          : guard ? { title: '수비 태세', detail: `이번 공격 방어 +${guard}`, positive: true }
            : draw ? { title: '공세 태세', detail: `다음 턴 카드 +${draw}장`, positive: true } : null;
    setReactionOpen(false);
    setParryPhase(null);
    setReactionNote(note);
    if (!canAnimate) { dispatch(action); return; }
    const id = b.effect.id + 1;
    if (intent.kind === 'attack') {
      attackCue.current = { id, cue: { ...enemyAttackCue(b.enemy, intent), prepared: parryPhase === 'ready' } };
      if (lethal) {
        fatalAction.current = action;
        setSkillBusy(true);
        setFatalEffect({ id, kind: 'hurt', amount, impacts: hits, ...(parried && { parried: true }) });
        return;
      }
    }
    if (dispatch(action)) setSkillBusy(true);
  };
  const endTurn = () => {
    if (busy || locked) return;
    if (intent.kind === 'attack' && (b.parry || b.tactics)) {
      setReactionNote(null);
      setReactionOpen(true);
    } else resolveEndTurn();
  };
  const recoverCard = (uid) => {
    recallSource.current = uid;
    if (dispatch({ type: 'RECOVER_CARD', effectId: b.effect.id, uid })) setAnswerToast(null);
    else recallSource.current = null;
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Enter' || event.repeat || event.isComposing || event.defaultPrevented ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || busy || locked || document.hidden) return;
      const target = event.target;
      const root = section.current;
      if (!root || !(root.contains(target) || target === root.closest('dialog') || target === document.body)) return;
      if (target instanceof Element) {
        if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
        const button = target.closest('button, summary, a');
        if (button && !button.matches('.card-hand .game-card, .end-turn')) return;
      }
      event.preventDefault();
      const endButton = root.querySelector('.end-turn');
      // 낼 수 있는 카드가 없거나 이미 턴 종료에 포커스가 있을 때만 1회 Enter로 바로 종료해 실수를 막는다.
      const endTurnMode = shortcutConfirm === 'single' && (playableCount === 0 || document.activeElement === endButton)
        ? 'single'
        : 'double';
      confirmShortcut(shortcut, 'end-turn', endButton, endTurn, { mode: endTurnMode });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  const enemyPreviewKind = cardPreview
    ? (cardPreview.lethal ? 'lethal' : cardPreview.hpDamage > 0 || cardPreview.rawDamage > 0 ? 'damage' : null)
    : null;
  const enemyPreviewLabel = cardPreview
    ? (cardPreview.lethal ? '처치!' : cardPreview.hpDamage > 0 ? `-${cardPreview.hpDamage}` : cardPreview.rawDamage > 0 ? `방어 -${Math.min(b.enemy.block, cardPreview.rawDamage)}` : '')
    : '';
  const playerPreviewKind = cardPreview && cardPreview.healGain > 0 ? 'heal' : null;
  const playerPreviewLabel = cardPreview && cardPreview.healGain > 0 ? `+${cardPreview.healGain}` : '';
  const stageStatus = (!inQuiz && deal.busy)
    ? '카드를 뽑는 중…'
    : enemyActing
      ? (combatEffect.kind === 'hurt' ? '적의 공격!' : '적이 행동하는 중…')
      : '';
  const rage = enemyRage(b.enemy);

  return <div className={`battle-host${loading ? ' is-loading' : ''}`}>
    {loading && <div className="battle-loading" role="status">
      <span className="battle-loading-ring" aria-hidden="true" />
      <span>전투를 불러오는 중…</span>
    </div>}
    <section ref={section} className={`battle-screen${busy ? ' is-animating' : ''}${inQuiz ? ' is-quizzing' : ''}`} aria-label="턴제 카드 전투" aria-busy={busy} inert={loading}>
      <div className="battle-stage">
        <div className="combat-hud is-slim">
          <section className="combatant-hud player-hud" aria-label="모험가 상태">
            <div className="combatant-heading"><h3>모험가</h3></div>
            <CombatHealthBar value={shownPlayerHP} max={run.maxHp} label="모험가 체력" motionPreference={motionPreference}
              block={shownBlock} previewBlockGain={cardPreview?.blockGain ?? 0}
              previewValue={cardPreview && cardPreview.healGain > 0 ? cardPreview.playerHpAfter : null}
              previewKind={playerPreviewKind} previewLabel={playerPreviewLabel} />
          </section>
          <span className={`battle-turn${rage ? ' is-enraged' : ''}`} aria-label={`${b.turn}턴${run.challenge ? `, 도전 전투${rage ? `, 격노로 타격당 피해 ${rage} 증가` : ''}` : ''}`}>
            {rage ? `격노 +${rage}` : run.challenge ? '도전' : 'TURN'} <strong>{String(b.turn).padStart(2, '0')}</strong>
          </span>
          <section className="combatant-hud enemy-hud" aria-label="적 상태">
            <div className="combatant-heading"><h3>{MONSTERS[b.enemy.type].name}</h3></div>
            <CombatHealthBar value={shownEnemyHP} max={b.enemy.maxHp} label="적 체력" motionPreference={motionPreference}
              block={b.enemy.block}
              previewValue={cardPreview && cardPreview.hpDamage > 0 ? cardPreview.enemyHpAfter : null}
              previewKind={enemyPreviewKind} previewLabel={enemyPreviewLabel} />
          </section>
        </div>

        <div className="battlefield">
          <CombatScene enemy={b.enemy} effect={combatEffect} playerDead={fatal} cue={cue} motionPreference={motionPreference}
            parryPhase={parryPhase} parryCue={parryCue}
            playerIndicators={shownPlayerHP > 0 && <>
              {cardPreview && cardPreview.heroBadges.length > 0 && <div className="hero-preview-pills" aria-hidden="true">
                {cardPreview.heroBadges.map((badge) => <span key={badge.text} className={`hero-preview-pill tone-${badge.kind}`}>{badge.text}</span>)}
              </div>}
              <StatusBadges battle={b} compact busy={skillBusy} />
            </>}
            enemyIndicators={shownEnemyHP > 0 && <>
              <EnemyIntent intent={shownIntent} acting={enemyActing}
                playerBlock={shownBlock} playerHp={shownPlayerHP} locked={false} preview={cardPreview} />
              <StatusBadges battle={b} enemy compact busy={skillBusy} />
            </>}
            studying={Boolean(pending)} playerHealth={shownPlayerHP / run.maxHp}
            onReady={() => setVisualStatus('ready')} onError={() => setVisualStatus('fallback')}
            onImpact={(_, target, hit) => {
              if (target === 'player') setShownPlayerHP((hp) => Math.max(fatal ? 0 : run.hp, hp - hit.amount));
              else setShownEnemyHP((hp) => Math.max(b.enemy.hp, hp - hit.amount));
            }}
            onBusy={(value, effectId) => {
              setSkillBusy(value);
              if (!value && fatalEffect?.id === effectId && !fatalResolved.current) {
                fatalResolved.current = true;
                transition(() => dispatch(fatalAction.current));
              }
            }} />

          {run.relics.length > 0 && <div className="battle-relic-bar" aria-label="보유 유물">
            {run.relics.map((relic) => <BattleRelicChip key={relic.id} relic={relic} onInspect={onInspect} />)}
          </div>}

          {!pending && answerToast && !reactionOpen && !showRecall && !reactionNote && <div key={answerToast.id} className={`battle-answer-toast is-${answerToast.tone ?? 'correct'}`} role="status" aria-live="polite">
            <span className="toast-check" aria-hidden="true">{answerToast.tone === 'wrong' ? '✕' : '✓'}</span>
            <strong lang="en">{answerToast.term}</strong>
            <span className="toast-sep" aria-hidden="true">=</span>
            <span className="toast-meaning">{answerToast.meaning}</span>
            {answerToast.badge && <small className="toast-card">{answerToast.badge}</small>}
          </div>}
          {reactionNote && <div className={`battle-reaction-result${reactionNote.positive ? ' is-positive' : ''}`} role="status">
            <strong>{reactionNote.title}</strong><span>{reactionNote.detail}</span>
          </div>}

          {visualStatus === 'fallback' && (shownIntent.interruptTarget || shownIntent.interruptRemaining || shownIntent.interrupted) &&
            <div className="battle-interrupt-fallback" role="status">{shownIntent.interrupted ? '강타 저지 · 공격 없음'
              : shownIntent.interruptTarget ? shownIntent.label : `강타 ${shownIntent.value} · 피해 ${shownIntent.interruptRemaining} 더 주면 저지`}</div>}
          {stageStatus && <div className="battle-stage-status" role="status">{stageStatus}</div>}
        </div>
      </div>

      {reactionOpen && <BattleReactionDock battle={b} intent={intent} reducedMotion={reducedMotion || motionPreference === 'reduced'}
        onParryPhase={setParryPhase} onResolve={resolveEndTurn} onCancel={() => {
        setReactionOpen(false);
        setParryPhase(null);
        if (!document.hidden) requestAnimationFrame(() => section.current?.querySelector('.end-turn')?.focus({ preventScroll: true }));
      }} />}
      {showRecall && <BattleRecallDock cards={[...b.discard].reverse().map((uid) => run.deck.find((card) => card.uid === uid))} onChoose={recoverCard} />}
      <div className={`battle-controls battle-dock${inQuiz ? ' is-quiz-mode' : ''}${reactionOpen || showRecall ? ' is-reaction-mode' : ''}`} inert={reactionOpen || Boolean(showRecall)}>
        <div className="dock-side dock-left">
          <CombatEnergy energy={shownEnergy} playable={playableCount}
            previewCost={infiniteEnergy ? 0 : (cardPreview?.cost ?? 0)}
            previewAfter={infiniteEnergy ? null : (cardPreview ? cardPreview.energyAfter : null)} />
          <PileButton kind="draw" count={b.draw.length + deal.inDeck.length} onClick={() => onInspect?.('deck')} />
        </div>

        {inQuiz ? (
          <BattleQuizDock
            question={pending?.question ?? feedback?.question}
            feedback={feedback}
            card={quizCard}
            cardName={selectedCard ? CARDS[selectedCard.type].name : (feedback?.cardName ?? '')}
            cardSummary={quizCardSummary}
            wordbooks={wordbooks}
            busy={loading || skillBusy || fatal}
            shortcutMode={shortcutConfirm}
            revealDuration={feedback && !feedback.correct ? wrongRevealMs : 0}
            showAnswerHint={showAnswerHint}
            onAnswer={handleAnswer}
            onSkipReveal={skipWrongReveal}
          />
        ) : (
          <div className={`card-hand${dealOnly ? ' is-dealing-hand' : ''}`} style={{ '--hand-count': hand.length }} tabIndex={-1}
            data-initial-focus={!inQuiz && playableCount > 0 ? '' : undefined}
            data-keyboard-group aria-label="손에 든 카드">
            {hand.map((card, index) => {
              const playable = infiniteEnergy || CARDS[card.type].cost <= b.energy;
              const offset = index - (hand.length - 1) / 2;
              return <Card key={card.uid} card={card} compact shortcut={index < 5 ? index + 1 : undefined}
                style={{ '--card-offset': offset }}
                liveEffects={liveCardEffects(run, card)}
                hidden={deal.hidden.includes(card.uid)} disabled={locked || (busy && !dealOnly) || !playable}
                onPreviewStart={(event) => {
                  if (event.type === 'focus') {
                    if (event.currentTarget.matches(':focus-visible')) setFocusedCardUid(card.uid);
                  } else {
                    const active = document.activeElement;
                    if (active instanceof HTMLElement && active !== event.currentTarget && active.matches('.card-hand .game-card')) {
                      active.blur();
                    }
                    setHoveredCardUid(card.uid);
                  }
                }}
                onPreviewEnd={(event) => {
                  if (event.type === 'blur') setFocusedCardUid((curr) => (curr === card.uid ? null : curr));
                  else setHoveredCardUid((curr) => (curr === card.uid ? null : curr));
                }}
                onClick={() => playCard(card.uid)} />;
            })}
            {!hand.length && <p className="empty-hand game-muted">손에 든 카드가 없어요. 턴을 종료해 새 카드를 뽑으세요.</p>}
          </div>
        )}

        <div className="dock-side dock-right">
          {b.exhaust.length > 0 && <button type="button" className="exhaust-pile" onClick={() => onInspect?.('log')}
            aria-label={`소멸 카드 ${b.exhaust.length}장`} title={`소멸된 카드 ${b.exhaust.length}장 (다음 전투에 복구)`}>
            <span aria-hidden="true">✦</span><strong>{b.exhaust.length}</strong>
          </button>}
          <button className={`game-primary end-turn${!locked && !busy && playableCount === 0 ? ' is-suggested' : ''}`}
            disabled={locked || busy}
            data-initial-focus={!inQuiz && !locked && playableCount === 0 ? '' : undefined}
            onClick={endTurn}><span>{intent.kind === 'attack' && (b.parry || b.tactics) ? '대응 · 턴 종료' : '턴 종료'}</span><kbd className="end-turn-key" aria-hidden="true">↵</kbd></button>
          <PileButton kind="discard" count={b.discard.length} exhaust={b.exhaust.length} onClick={() => onInspect?.('log')} />
        </div>
      </div>

      <div ref={dealCanvas} className="card-deal-canvas" aria-hidden="true" />
    </section>
  </div>;
}

function BattleLog({ battle }) {
  return <section className="combat-log" aria-label="전투 기록과 규칙">
    <h3>전투 기록 · 전투 규칙</h3>
    <p>뽑을 카드 {battle.draw.length} · 버린 카드 {battle.discard.length} · 소멸 {battle.exhaust.length}</p>
    <p>카드를 고른 뒤 영단어 문제를 맞히면 효과가 발동합니다. 소멸 카드는 다음 전투에서 돌아옵니다.</p>
    <ol>{battle.log.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ol>
  </section>;
}

function Reward({ run, dispatch }) {
  const graphics = useGraphics();
  const [picked, setPicked] = useState(null);
  const [relicBurst, setRelicBurst] = useState(false);
  const [readyPulse, setReadyPulse] = useState(false);
  const nextButton = useRef(null);
  const relicButton = useRef(null);
  const audio = useRef(null);
  const burstTimer = useRef(null);
  const readyTimer = useRef(null);
  const reward = run.reward;
  const hasCards = reward.cards.length > 0;
  const hasRelic = Boolean(reward.relic);
  const existingRelic = run.relics.find((r) => r.id === reward.relic);
  const relicLevel = reward.relicTaken ? (existingRelic?.level ?? 1) : (existingRelic ? 2 : 1);
  const canLeave = reward.cardTaken && reward.relicTaken;
  const wasReady = useRef(canLeave);
  const wasCardTaken = useRef(reward.cardTaken);

  useEffect(() => {
    const sound = createCombatAudio();
    audio.current = sound;
    return () => {
      clearTimeout(burstTimer.current);
      clearTimeout(readyTimer.current);
      sound.dispose();
      audio.current = null;
    };
  }, []);

  useEffect(() => {
    const soundOn = graphics.combatSound !== 'off';
    const volume = graphics.combatVolume ?? 60;
    audio.current?.configure(soundOn, volume);
    const unlock = () => {
      audio.current?.configure(soundOn, volume);
      audio.current?.unlock();
    };
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, [graphics.combatSound, graphics.combatVolume]);

  useEffect(() => {
    if (canLeave && !wasReady.current) {
      setReadyPulse(true);
      clearTimeout(readyTimer.current);
      readyTimer.current = setTimeout(() => setReadyPulse(false), 750);
      nextButton.current?.focus({ preventScroll: true });
    } else if (reward.cardTaken && !wasCardTaken.current && hasRelic && !reward.relicTaken) {
      relicButton.current?.focus({ preventScroll: true });
    }
    wasReady.current = canLeave;
    wasCardTaken.current = reward.cardTaken;
  }, [canLeave, reward.cardTaken, hasRelic, reward.relicTaken]);

  const playChime = (kind) => {
    audio.current?.configure(graphics.combatSound !== 'off', graphics.combatVolume ?? 60);
    audio.current?.unlock();
    audio.current?.reward(kind);
  };

  const takeCard = (type) => {
    if (dispatch({ type: 'TAKE_CARD', card: type })) {
      setPicked(type);
      playChime('claim');
    }
  };

  const takeRelic = () => {
    if (dispatch({ type: 'TAKE_RELIC' })) {
      setRelicBurst(true);
      clearTimeout(burstTimer.current);
      burstTimer.current = setTimeout(() => setRelicBurst(false), 650);
      playChime('relic');
    }
  };

  const statusText = canLeave
    ? (hasRelic && reward.relicTaken
      ? '✧ 유물의 힘이 용사에게 깃듭니다'
      : picked
        ? `${CARDS[picked].name} — 덱에 새겨졌습니다`
        : '보상 선택을 마쳤습니다. 다음 경로로 이동하세요.')
    : !reward.cardTaken && !reward.relicTaken
      ? '카드와 유물을 선택한 뒤 다음 경로로 이동할 수 있어요.'
      : !reward.cardTaken
        ? '카드를 선택하거나 건너뛴 뒤 다음 경로로 이동할 수 있어요.'
        : '유물을 획득한 뒤 다음 경로로 이동할 수 있어요.';

  return <section className={`reward-screen phase-layout${hasCards ? ' has-cards' : ''}${hasRelic ? ' has-relic' : ''}${!hasCards && hasRelic ? ' is-treasure' : ''}`}>
    <div className="phase-scroll"><div className="phase-content reward-stage">
      <div className="reward-hero">
        <div className="location-scene reward-scene">
          <SceneView mode="reward" />
          <span className="reward-scene-glow" aria-hidden="true" />
        </div>
        <div className="reward-hero-info">
          <div className="reward-title-row">
            <div className="reward-title-copy">
              <p className="game-eyebrow">SPOILS OF THE DUNGEON</p>
              <h3><span className="reward-emblem" aria-hidden="true">✦</span>{hasCards ? '전투 승리' : '보물 발견'}</h3>
            </div>
            <div className="reward-gold-pill" aria-label={`금화 ${reward.gold} 획득`}>
              <GameIcon name="coin" />
              <strong>+{reward.gold}</strong>
              <small>금화</small>
            </div>
          </div>
          {!hasRelic && <p className="reward-lead">금화 <strong className="gold-text">+{reward.gold}</strong>를 받았습니다. 덱을 완성할 카드를 고르세요.</p>}
          {hasRelic && <div className={`relic-reward${reward.relicTaken ? ' is-claimed' : ''}${relicBurst ? ' is-bursting' : ''}`}>
            <Relic relic={{ id: reward.relic, level: relicLevel }}>
              <button ref={relicButton}
                className={`reward-claim-btn ${reward.relicTaken ? 'game-secondary is-claimed' : 'game-primary'}`}
                disabled={reward.relicTaken}
                data-initial-focus={reward.cardTaken && !reward.relicTaken ? '' : undefined}
                onClick={takeRelic}>
                {reward.relicTaken ? '✓ 획득 완료' : existingRelic ? '유물 Lv.2로 강화' : '유물 획득'}</button>
            </Relic>
            {relicBurst && <span className="reward-sparks" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} style={{ '--spark': i }} />)}</span>}
          </div>}
        </div>
      </div>

      {hasCards && <div className="reward-cards-panel">
        <div className="reward-cards-head">
          <h4>{reward.cardTaken ? '카드 선택 완료' : '카드 한 장을 선택하세요'}</h4>
          {!reward.cardTaken && <button className="game-secondary reward-skip-btn" onClick={() => dispatch({ type: 'SKIP_CARD' })}>덱을 유지하고 카드 건너뛰기</button>}
        </div>
        <div className={`reward-cards${reward.cardTaken ? ' is-resolved' : ''}`} data-keyboard-group>
          {reward.cards.map((type, index) => {
            const isPicked = picked === type;
            return <div key={type} className={`reward-card-slot${isPicked ? ' is-picked' : reward.cardTaken ? ' is-dimmed' : ''}`} style={{ '--deal-index': index }}>
              <Card card={{ type }} disabled={reward.cardTaken}
                actionLabel={isPicked ? '✓ 덱에 추가됨' : '덱에 추가'}
                onClick={() => takeCard(type)}
                initialFocus={!reward.cardTaken && index === 0} />
              {isPicked && <span className="reward-sparks" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} style={{ '--spark': i }} />)}</span>}
            </div>;
          })}
        </div>
      </div>}
    </div></div>
    <div className={`phase-actions${canLeave ? ' is-ready' : ''}${readyPulse ? ' is-just-ready' : ''}`}><div className="phase-actions-content">
      <p key={statusText} className={`phase-action-status${canLeave ? ' is-ready' : ''}`} role="status" aria-live="polite">{statusText}</p>
      <button ref={nextButton} className="game-primary phase-next-action" disabled={!canLeave} data-initial-focus={canLeave ? '' : undefined}
        onClick={() => dispatch({ type: 'LEAVE_REWARD' })}>다음 경로로 <span aria-hidden="true">▸</span></button>
    </div></div>
  </section>;
}

function Services({ run, dispatch, onRestUpgrade }) {
  const rest = run.phase === 'rest';
  const [tab, setTab] = useState('cards');
  const [spark, setSpark] = useState(null);
  const pending = useRef(null);
  useEffect(() => () => clearTimeout(pending.current), []);
  const perform = (action) => {
    if (pending.current) return;
    if (rest && action.type === 'UPGRADE_CARD') onRestUpgrade(action);
    else if (rest) {
      setSpark({ id: Date.now(), kind: 'healing' });
      pending.current = setTimeout(() => { pending.current = null; dispatch(action); }, 300);
    } else if (dispatch(action)) setSpark({ id: Date.now(), kind: 'forging' });
  };
  const nextHp = Math.min(run.maxHp, run.hp + 24);
  const upgradableCount = run.deck.filter((card) => !card.upgraded).length;
  const burst = spark && <div key={spark.id} className={`service-burst ${spark.kind}`} role="status">
    {Array.from({ length: 18 }, (_, i) => <i key={i} style={{ '--spark': i }} />)}
    <span>{spark.kind === 'healing' ? '✚ 생명이 차오릅니다' : '✦ 새로운 힘이 새겨집니다'}</span>
  </div>;

  if (rest) {
    return <section className="service-screen rest-screen phase-layout">
      {burst}
      <div className="phase-scroll rest-scroll"><div className="phase-content rest-stage">
        <div className="rest-hearth-col">
          <div className="location-scene service-scene"><SceneView mode="rest" /></div>
          <div className="rest-hearth-copy">
            <p className="game-eyebrow">A MOMENT OF REST</p>
            <h3>돌불 쉼터</h3>
            <p className="service-lead">모닥불 앞에서 체력을 회복하거나, 카드 한 장을 무료로 강화할 수 있습니다.</p>
          </div>
          <button className="game-primary rest-action" data-initial-focus onClick={() => perform({ type: 'REST' })}>
            <span className="rest-action-title">♨ HP 24 회복</span>
            <small className="rest-action-meta">{run.hp} → {nextHp} / {run.maxHp}</small>
            <span className="rest-hp-bar" aria-hidden="true">
              <i className="rest-hp-gain" style={{ width: `${Math.round(nextHp / run.maxHp * 100)}%` }} />
              <b className="rest-hp-now" style={{ width: `${Math.round(run.hp / run.maxHp * 100)}%` }} />
            </span>
          </button>
        </div>
        <div className="rest-forge-col">
          <div className="service-panel-head">
            <h4>또는 카드 한 장 무료 강화</h4>
            <span className="service-panel-count">강화 가능 {upgradableCount}장</span>
          </div>
          <div className="upgrade-list service-list" data-keyboard-group>
            {run.deck.map((card) => <button key={card.uid} className="upgrade-item" disabled={card.upgraded}
              onClick={() => perform({ type: 'UPGRADE_CARD', uid: card.uid })}>
              <img className="upgrade-thumb" src={cardArtUrl(card.type)} alt="" aria-hidden="true" decoding="async" />
              <span className="upgrade-copy"><strong>{CARDS[card.type].name}{card.upgraded && '+'}</strong><small>{describeCard(card)}</small>
                {!card.upgraded && <small className="upgrade-preview">강화 후: {describeCard({ ...card, upgraded: true })}</small>}</span>
              <span className="upgrade-cost-tag">{card.upgraded ? '강화 완료' : '무료 강화'}</span>
            </button>)}
          </div>
        </div>
      </div></div>
    </section>;
  }

  return <section className="service-screen forge-screen phase-layout">
    {burst}
    <div className="phase-scroll forge-scroll"><div className="phase-content forge-stage">
      <div className="service-hero">
        <div className="location-scene service-scene"><SceneView mode="forge" /></div>
        <div className="service-hero-info">
          <div className="reward-title-row">
            <div className="reward-title-copy">
              <p className="game-eyebrow">DUNGEON FORGE</p>
              <h3>불씨 대장간</h3>
            </div>
            <div className="reward-gold-pill" aria-label={`보유 금화 ${run.gold}`}>
              <GameIcon name="coin" />
              <strong>{run.gold}</strong>
              <small>금화</small>
            </div>
          </div>
          <p className="service-lead">금화로 덱과 유물을 다듬으세요. 구입은 한 번, 강화는 금화가 허용하는 만큼 가능합니다.</p>
          <div className="service-tabs" data-keyboard-group role="group" aria-label="대장간 분류">
            {[['cards', '카드 강화 · 30'], ['relics', '유물 강화 · 45'], ['shop', '카드 구입 · 35']].map(([id, label], i) =>
              <button key={id} className="game-secondary" aria-pressed={tab === id} data-initial-focus={i === 0 ? '' : undefined} onClick={() => setTab(id)}>{label}</button>)}
          </div>
        </div>
      </div>
      <div className={`forge-panel is-tab-${tab}`}>
        {tab === 'cards' && <div className="upgrade-list service-list forge-grid" data-keyboard-group>
          {run.deck.map((card) => <button key={card.uid} className="upgrade-item" disabled={card.upgraded || run.gold < 30}
            onClick={() => perform({ type: 'UPGRADE_CARD', uid: card.uid })}>
            <img className="upgrade-thumb" src={cardArtUrl(card.type)} alt="" aria-hidden="true" decoding="async" />
            <span className="upgrade-copy"><strong>{CARDS[card.type].name}{card.upgraded && '+'}</strong><small>{describeCard(card)}</small>
              {!card.upgraded && <small className="upgrade-preview">강화 후: {describeCard({ ...card, upgraded: true })}</small>}</span>
            <span className="upgrade-cost-tag">{card.upgraded ? '강화 완료' : '30 금화'}</span>
          </button>)}
        </div>}
        {tab === 'relics' && <div className="upgrade-list service-list forge-relic-grid">
          {run.relics.map((relic) => <Relic key={relic.id} relic={relic}>
            {relic.level === 1 && <p className="upgrade-preview">강화 후: {RELICS[relic.id].describe(2)}</p>}
            <button className="game-secondary" disabled={relic.level === 2 || run.gold < 45} onClick={() => perform({ type: 'UPGRADE_RELIC', id: relic.id })}>{relic.level === 2 ? '최대 강화' : '45 금화 · Lv.2 강화'}</button>
          </Relic>)}
        </div>}
        {tab === 'shop' && <div className="reward-cards forge-shop-cards" data-keyboard-group>
          {run.service.stock.map((type) => <Card key={type} card={{ type }} actionLabel={run.service.bought ? '이번 방문 구입 완료' : '35 금화 · 구입'}
            disabled={run.service.bought || run.gold < 35} onClick={() => perform({ type: 'BUY_CARD', card: type })} />)}
        </div>}
      </div>
    </div></div>
    <div className="phase-actions is-ready"><div className="phase-actions-content">
      <p className="phase-action-status">보유 금화 <strong className="gold-text">◈ {run.gold}</strong> · 정비를 마쳤다면 다음 경로로 이동하세요.</p>
      <button className="game-primary phase-next-action" onClick={() => perform({ type: 'LEAVE_FORGE' })}>다음 경로로 <span aria-hidden="true">▸</span></button>
    </div></div>
  </section>;
}

function TierSelection({ progress, dispatch, onStarted, onTutorial }) {
  const transition = useSceneTransition();
  const selection = useRef(null);
  const startButton = useRef(null);
  const [tier, setTier] = useState('bronze');
  const [quizScope, setQuizScope] = useState('cumulative');
  const [challenge, setChallenge] = useState(false);
  const [advanceFocus, setAdvanceFocus] = useState(false);
  const scopeGroup = useRef(null);
  useLayoutEffect(() => {
    if (!advanceFocus) return;
    (scopeGroup.current?.querySelector(':checked') ?? startButton.current)?.focus();
    setAdvanceFocus(false);
  }, [advanceFocus]);
  const ongoing = progress.run && progress.run.phase !== 'result';
  const wordbooks = progress.wordbooks ?? [];
  const personal = wordbooks.some((book) => book.id === tier);
  const showScopes = !personal && tier !== 'bronze';
  const scope = showScopes ? quizScope : 'cumulative';
  const cumulativePool = questionPool(tier, wordbooks);
  const focusedPool = showScopes ? questionPool(tier, wordbooks, 'tier') : null;
  const pool = scope === 'tier' ? focusedPool : cumulativePool;
  const wordCount = wordTotal(pool);
  const selectedName = wordbooks.find((book) => book.id === tier)?.name ?? tierLabel(tier);
  const selectedClears = (personal ? progress.learning.bookClears : progress.learning.clears)?.[tier] ?? 0;

  const enter = () => transition(() => {
    if (dispatch({ type: 'START', tier, scope, challenge, seed: seed() })) onStarted();
  });
  return <section ref={selection} className="tier-selection" onKeyDown={(event) => navigateTiers(event, {
    tiers: [...selection.current.querySelectorAll('[data-tier]:not(:disabled)')], start: startButton.current, select: setTier,
    advance: (id) => { setTier(id); setAdvanceFocus(true); }, selectedScope: scopeGroup.current?.querySelector(':checked'),
  })}>
    <div className="tier-selection-scroll"><div className="tier-selection-content">
      <div className="tier-selection-heading">
        <div className="tier-heading-copy">
          <h3>학습 범위 선택</h3>
          <p className="tier-selection-help">{personal ? '선택한 내 단어장으로 모험합니다.' : '티어를 고른 뒤 아래에서 출제 범위를 확인하세요.'}</p>
        </div>
        <div className="tier-heading-actions">
          {wordbooks.length > 0 && <select className="tier-book-select" aria-label="내 단어장 선택" value={personal ? tier : ''} onChange={(event) => setTier(event.target.value || 'bronze')}>
            <option value="">내 단어장</option>
            {wordbooks.map((book) => <option key={book.id} value={book.id}>{book.name} · {book.words.length}개</option>)}
          </select>}
          {onTutorial && <button type="button" className="tier-tutorial-button" aria-label="모험 튜토리얼" onClick={onTutorial}>
            <span className="tier-guide-title">모험 </span>튜토리얼
          </button>}
          <details className="tier-guide"><summary aria-label="모험 정보와 출제 안내"><span className="tier-guide-title">출제 </span>안내</summary><div className="tier-guide-content">
            <div className="adventure-brief"><p><span>시작 덱</span><strong>12장 · 에너지 3 · HP 72</strong></p><p><span>던전</span><strong>8층 · 갈림길 · 보스 1체</strong></p><p><span>출제 범위</span><strong>단어 {wordCount}개 · 문제 {pool.length}개</strong></p></div>
            <p className="game-help">일반전과 보스전에서는 객관식에 철자 채우기, 숙어 조립, 문장 빈칸이 무작위로 섞입니다. 문장 빈칸에 쓸 예문이 없으면 영단어를 직접 입력합니다.</p>
            <p className="game-help">정예전 첫 문제는 영단어 직접 입력입니다. 같은 단어는 보통 두 층을 건너뛴 뒤 다시 나옵니다.</p>
          </div></details>
        </div>
      </div>
      <div className="adventure-tiers" role="group" aria-label="모험 티어" data-keyboard-group>
        {TIERS.map((t, i) => {
          const isSelected = t.id === tier;
          const clears = progress.learning.clears[t.id] ?? 0;
          const countLabel = `누적 ${t.count.toLocaleString()}개 단어`;
          return <button type="button" key={t.id} data-tier={t.id} className={`tier-choice tier-${t.id}`} aria-pressed={isSelected} data-initial-focus={i === 0 ? '' : undefined} onClick={() => setTier(t.id)}
            aria-label={`${t.label}, ${countLabel}`}>
            <span className="tier-accent-bar" aria-hidden="true" />
            <span className="tier-crest-wrap"><TierCrest tier={t.id} /></span>
            <span className="tier-card-title"><strong>{t.label}</strong><small>{t.english}</small></span>
            <span className="tier-word-count">{countLabel}</span>
            <small className="tier-condition">
              <span className="tier-condition-full">{isSelected ? '✓ 선택됨' : clears > 0 ? `★ 클리어 ${clears}회` : '선택 가능'}</span>
              <span className="tier-condition-compact" aria-hidden="true">{isSelected ? '✓ 선택' : clears > 0 ? `★${clears}` : '가능'}</span>
            </small>
          </button>;
        })}
      </div>
      <div className="tier-brief-strip" aria-label="선택한 범위 요약">
        <div className="tier-brief-cell">
          <span>출제 범위</span>
          <strong>단어 {wordCount.toLocaleString()}개 · 문제 {pool.length.toLocaleString()}개</strong>
        </div>
        <div className="tier-brief-cell">
          <span>출제 유형</span>
          <strong>{personal ? '내 단어장 뜻 문제' : '뜻 · 유의어 · 반의어'}</strong>
        </div>
        <div className="tier-brief-cell">
          <span>던전 구성</span>
          <strong>8층 · 갈림길 · 보스 1체</strong>
        </div>
        <div className="tier-brief-cell">
          <span>시작 장비 · 기록</span>
          <strong>덱 12장 · HP 72 · {selectedClears > 0 ? `${selectedClears}회 클리어` : '첫 도전'}</strong>
        </div>
      </div>
    </div></div>
    <div className="tier-entry-actions"><div className="tier-entry-content">
      {ongoing && <p id="tier-restart-notice" className="game-notice"><strong>{tierLabel(progress.run.tier) ?? wordbooks.find((book) => book.id === progress.run.tier)?.name} 모험 교체</strong><span>덱·유물 초기화 · 학습 기록 유지</span></p>}
      {showScopes && <fieldset className="tier-scope" ref={scopeGroup}>
        <legend>출제 범위</legend>
        <div className="tier-scope-options">
          {[
            ['cumulative', '누적 복습', `브론즈~${selectedName}`, cumulativePool],
            ['tier', `${selectedName}만`, `${selectedName} 단어만`, focusedPool],
          ].map(([value, label, detail, questions]) => {
            const count = wordTotal(questions).toLocaleString();
            return <label className="tier-scope-option" key={value}>
              <input type="radio" name="adventure-quiz-scope" value={value} checked={scope === value}
                aria-labelledby={`tier-scope-${value}`} aria-describedby={`tier-scope-detail-${value}`} onChange={() => setQuizScope(value)} />
              <span className="tier-scope-copy">
                <strong id={`tier-scope-${value}`}>{label} <span className="tier-scope-count">· {count}개</span></strong>
                <small id={`tier-scope-detail-${value}`}>{detail}</small>
              </span>
            </label>;
          })}
        </div>
        {tier === 'master' && scope === 'tier' && <small className="tier-scope-note" role="status">범위가 좁아 단어가 반복될 수 있어요.</small>}
      </fieldset>}
      <label className="tier-challenge tier-scope-option">
        <input type="checkbox" checked={challenge} onChange={(event) => setChallenge(event.target.checked)}
          aria-labelledby="tier-challenge-label" aria-describedby="tier-challenge-detail" />
        <span className="tier-scope-copy">
          <strong id="tier-challenge-label">도전 전투</strong>
          <small id="tier-challenge-detail">적 체력 +{CHALLENGE_RULES.extraHp}% · {CHALLENGE_RULES.rageInterval + 1}턴부터 {CHALLENGE_RULES.rageInterval}턴마다 적의 타격당 피해 +{CHALLENGE_RULES.rageBonus} (최대 +{CHALLENGE_RULES.maxRage})</small>
        </span>
      </label>
      <div className={`tier-entry-row${showScopes ? ' has-quiz-scope' : ''}`}>
        {!showScopes && <div className="tier-entry-summary">
          <TierCrest tier={personal ? 'personal' : tier} />
          <div>
            <p className="game-eyebrow">선택한 범위로 입장</p>
            <p aria-live="polite" aria-atomic="true"><strong>{selectedName}</strong><span>단어 {wordCount.toLocaleString()}개</span></p>
          </div>
        </div>}
        <button type="button" ref={startButton} className="game-primary tier-start" aria-describedby={ongoing ? 'tier-restart-notice' : undefined} onClick={enter}>{ongoing ? '모험 교체 후 입장' : '던전 입장하기'} <span aria-hidden="true">▸</span></button>
      </div>
    </div></div>
  </section>;
}

function Result({ run, scopeLabel, progress, onClose }) {
  const school = TIERS.some(({ id }) => id === run.tier);
  const showSurveyNotice = run.result.won && school && schoolClearCount(progress) === 1;
  const hasUnlocks = run.result.unlocked || showSurveyNotice;
  const weakCount = Object.values(progress.learning.entries).filter((e) => e.active).length;
  return <section className={`run-result phase-layout${run.result.won ? ' is-won' : ' is-lost'}`}>
    <div className="phase-scroll"><div className="phase-content result-stage">
      <div className="result-hero">
        <div className="location-scene result-scene"><SceneView mode="result" won={run.result.won} /></div>
        <div className="result-summary-col">
          <p className="game-eyebrow">{run.result.won ? '석문 돌파' : '모험의 끝'}{run.challenge && ' · 도전 전투'}</p>
          <h3>{run.result.won ? '석문을 돌파했습니다' : '다음 도전을 준비하세요'}</h3>
          <div className="result-metrics">
            <div><span>범위</span><strong>{scopeLabel}{school && (run.quizScope === 'tier' ? ' · 이 티어만' : ' · 하위 티어 포함')}</strong></div>
            <div><span>전투 승리</span><strong>{run.fights}회</strong></div>
            <div><span>단어 정답</span><strong>{run.correct} / {run.answers}</strong></div>
            <div><span>덱 · 유물</span><strong>{run.result.cards}장 · {run.result.relics}개</strong></div>
          </div>
          <p className="result-learning-note">누적 학습 <strong>{progress.learning.attempts}문제</strong> · 약점 <strong>{weakCount}문제</strong><br /><span className="game-muted">학습·오답·클리어 기록은 보존됩니다. 임시 카드와 유물은 다음 모험에 이월되지 않습니다.</span></p>
        </div>
      </div>
      {hasUnlocks && <div className="result-unlocks">
        {run.result.unlocked && <div className="unlock-notice"><strong>전설 카드 ‘불멸의 서약’ 해금</strong><small>다음 모험부터 카드 보상과 상점에 등장합니다.</small></div>}
        {showSurveyNotice && <div className="unlock-notice survey-unlock"><strong>타이틀 메뉴에 ‘설문 참여’가 열렸습니다</strong><small>직접 플레이해 본 느낌을 사용자 경험 조사로 들려주세요.</small></div>}
      </div>}
    </div></div>
    <div className="phase-actions is-ready"><div className="phase-actions-content">
      <button className="game-primary phase-next-action" data-initial-focus onClick={onClose}>타이틀로 돌아가기</button>
    </div></div>
  </section>;
}

export default function AdventureDialog({ progress, dispatch, error, newAdventure, onTutorial, onClose, motionPreference, shortcutConfirm = 'single', onOpenSettings }) {
  const dialog = useRef(null);
  const transition = useSceneTransition();
  const [animateBattle, setAnimateBattle] = useState(false);
  const battleMenu = useRef(null);
  const [choosing, setChoosing] = useState(newAdventure);
  const [entering, setEntering] = useState(false);
  const [inspect, setInspect] = useState(null);
  const [battleHeroHp, setBattleHeroHp] = useState(null);
  const [restUpgrade, setRestUpgrade] = useState(null);
  const previousPhase = useRef(null);
  const run = progress.run;
  const upgradeAtRest = (action) => {
    const card = run.deck.find(({ uid }) => uid === action.uid);
    // Apply (and attempt storage) before changing screens or showing success.
    if (card && dispatch(action)) setRestUpgrade({ floor: run.floor, card });
  };
  const activeInspect = run ? inspect : null;
  const inspectionCloseLabel = {
    deck: '덱 닫고 모험으로 돌아가기',
    relics: '유물 닫고 모험으로 돌아가기',
    map: '전체 경로 닫고 모험으로 돌아가기',
  }[activeInspect];
  const closeLabel = inspectionCloseLabel ?? '모험 닫고 타이틀로';
  const requestClose = () => transition(() => {
    if (inspectionCloseLabel) setInspect(null);
    else dialog.current.close();
  });
  useEffect(() => { if (!run && inspect) setInspect(null); }, [run, inspect]);
  const wordbooks = progress.wordbooks ?? [];
  const book = wordbooks.find(({ id }) => id === run?.tier);
  const scopeLabel = book?.name ?? tierLabel(run?.tier);
  const returnToTitle = () => transition(() => dialog.current.close(run?.tier === 'bronze' && run.result?.won ? 'bronze-clear' : ''));
  const phase = choosing ? 'tier' : entering ? 'entry' : run?.phase;
  const entranceScope = phase === 'entry' && run ? {
    id: book ? 'personal' : run.tier,
    label: scopeLabel,
    count: wordTotal(questionPool(run.tier, wordbooks, run.quizScope)),
  } : null;
  const inCombat = phase === 'battle' && !activeInspect;
  const isMapView = activeInspect === 'map' || (!activeInspect && !choosing && phase === 'map');
  const isEntryView = !activeInspect && !choosing && phase === 'entry';
  const isTierView = !activeInspect && choosing;
  const isPinnedView = isTierView || (Boolean(activeInspect) && activeInspect !== 'map') || (!activeInspect && !choosing && ['reward', 'rest', 'forge', 'result'].includes(phase));
  const bodyClass = `game-body${inCombat ? ' is-battle' : isMapView ? ' is-map' : isEntryView ? ' is-entry' : isPinnedView ? ' is-pinned' : ''}`;
  const showRunStats = !choosing && run && !['result', 'entry'].includes(phase) && !inCombat;
  useEffect(() => { if (!inCombat) setBattleHeroHp(null); }, [inCombat]);
  const topHeroHp = inCombat && battleHeroHp !== null ? battleHeroHp : (run?.hp ?? 0);
  const openInspect = (id) => {
    if (battleMenu.current?.open) battleMenu.current.open = false;
    transition(() => { setAnimateBattle(false); setInspect(id); });
  };
  const titles = { tier: '새 모험', entry: '던전 입장', map: '던전 경로', battle: '카드 전투', reward: '모험의 보상', rest: '돌불 쉼터', forge: '불씨 대장간', result: '도전 결과' };
  const headingTitle = activeInspect === 'deck' ? '나의 덱' : activeInspect === 'relics' ? '보유 유물' : activeInspect === 'map' ? '던전 경로' : activeInspect === 'log' ? '전투 기록' : titles[phase];
  useEffect(() => { if (!dialog.current.open) dialog.current.showModal(); }, []);
  const quizId = run?.battle?.pending?.question.id;
  const feedback = !!run?.battle?.feedback;
  useEffect(() => {
    const target = dialog.current.querySelector('[data-initial-focus]:not(:disabled):not([inert] *)') ?? dialog.current.querySelector('.adventure-title');
    const enteringBattle = phase === 'battle' && previousPhase.current !== 'battle' && !activeInspect && !quizId && !feedback;
    target?.focus({ preventScroll: enteringBattle || inCombat || Boolean(activeInspect) || ['entry', 'map', 'reward', 'rest', 'forge', 'result'].includes(phase) });
    if (!inCombat || (!quizId && !feedback)) {
      const body = dialog.current.querySelector('.game-body');
      if (body) body.scrollTop = 0;
      const scroll = dialog.current.querySelector('.phase-scroll');
      if (scroll) scroll.scrollTop = 0;
    }
    previousPhase.current = phase;
  }, [phase, activeInspect, quizId, feedback, inCombat]);

  return <dialog ref={dialog} className={`game-dialog${inCombat ? ' is-battle' : ''}${phase === 'entry' ? ' is-entering' : ''}${isTierView ? ' is-tier' : ''}`} aria-labelledby="adventure-title" onClose={(event) => onClose(event.currentTarget.returnValue)} onKeyDown={navigateGameButtons}
    onPointerDown={(event) => { if (battleMenu.current?.open && !battleMenu.current.contains(event.target)) battleMenu.current.open = false; }}
    onCancel={(event) => { if (battleMenu.current?.open) { event.preventDefault(); battleMenu.current.open = false; battleMenu.current.querySelector('summary').focus(); } else { event.preventDefault(); requestClose(); } }}>
    {inCombat ? (
      <header className="game-header is-battle-topbar">
        <div className="topbar-stats">
          <h2 id="adventure-title" className="adventure-title sr-only" tabIndex={-1}>{`${run.floor + 1}층 · 카드 전투`}</h2>
          <span className="topbar-scope"><TierCrest tier={book ? 'personal' : run.tier} small /><strong>{scopeLabel}</strong></span>
          <span className={`topbar-stat is-hp${topHeroHp <= run.maxHp * 0.3 ? ' is-low' : ''}`} title={`체력 ${topHeroHp} / ${run.maxHp}`}>
            <GameIcon name="heart" /><strong>{topHeroHp}/{run.maxHp}</strong>
          </span>
          <span className="topbar-stat is-gold" title={`보유 금화 ${run.gold}`}>
            <GameIcon name="coin" /><strong>{run.gold}</strong>
          </span>
        </div>
        <div className="topbar-center">
          <span className="topbar-floor" title={`${run.floor + 1}층 / 전체 8층`}>
            <GameIcon name="stairs" /><strong>{run.floor + 1}</strong><small>/8층</small>
          </span>
          {error && <span className="battle-save-status is-error" title={error}>저장 확인</span>}
        </div>
        <div className="game-header-actions topbar-actions">
          <details className="battle-menu" ref={battleMenu}>
            <summary aria-label="전투 메뉴 열기" title="전투 메뉴"><GameIcon name="menu" /><span className="battle-menu-label">메뉴</span></summary>
            <div className="battle-menu-content">
              <p className="battle-menu-heading">전투 메뉴</p>
              <div className="battle-menu-items" data-keyboard-group>
                {[['deck', 'deck', '나의 덱', `${run.deck.length}장`], ['relics', 'spark', '보유 유물', `${run.relics.length}개`], ['map', 'map', '던전 경로', `${run.floor + 1}/8층`], ['log', 'scroll', '전투 기록 · 규칙', '']].map(([id, icon, label, meta]) =>
                  <button key={id} type="button" className="battle-menu-item" onClick={() => openInspect(id)}>
                    <GameIcon name={icon} /><span>{label}</span>{meta && <small>{meta}</small>}
                  </button>)}
                {onOpenSettings && <button type="button" className="battle-menu-item" onClick={() => { battleMenu.current.open = false; onOpenSettings(); }}>
                  <GameIcon name="gear" /><span>설정</span><small>화면·소리·조작</small>
                </button>}
                <button type="button" className="battle-menu-item is-exit" aria-label="모험 닫고 타이틀로"
                  onClick={() => { battleMenu.current.open = false; requestClose(); }}>
                  <GameIcon name="exit" /><span>타이틀로 나가기</span><small>자동 저장됨</small>
                </button>
              </div>
              <p className={`battle-menu-save${error ? ' is-error' : ''}`}>{error ? '저장을 확인해 주세요' : '선택할 때마다 자동 저장돼요'}</p>
            </div>
          </details>
        </div>
      </header>
    ) : (
      <header className={`game-header is-adventure-topbar${showRunStats ? ' has-run-stats' : ''}`}>
        <div className="adventure-bar-lead">
          {!choosing && run && <TierCrest tier={book ? 'personal' : run.tier} small />}
          <h2 id="adventure-title" className="adventure-title" tabIndex={-1}>{headingTitle}</h2>
          {phase !== 'tier' && scopeLabel && <span className="topbar-phase-scope">{scopeLabel}{run?.challenge && ' · 도전'}</span>}
        </div>
        {showRunStats && <div className="adventure-bar-stats">
          <span className="topbar-floor" title={run.floor < 0 ? '던전 입구' : `${run.floor + 1}층 / 전체 8층`}>
            <GameIcon name="stairs" /><strong>{run.floor < 0 ? '입구' : run.floor + 1}</strong>{run.floor >= 0 && <small>/8층</small>}
          </span>
          <span className={`topbar-stat is-hp${run.hp <= run.maxHp * 0.3 ? ' is-low' : ''}`} title={`체력 ${run.hp} / ${run.maxHp}`}>
            <GameIcon name="heart" /><strong>{run.hp}/{run.maxHp}</strong>
          </span>
          <span className="topbar-stat is-gold" title={`보유 금화 ${run.gold}`}>
            <GameIcon name="coin" /><strong>{run.gold}</strong>
          </span>
        </div>}
        <div className="game-header-actions adventure-bar-actions">
          {showRunStats && <div className="run-inspect-buttons">
            {[['deck', `덱 ${run.deck.length}`], ['relics', `유물 ${run.relics.length}`], ['map', '경로']].map(([id, label]) =>
              <button key={id} className="game-secondary topbar-tab-btn" aria-pressed={activeInspect === id} onClick={() => transition(() => { setAnimateBattle(false); setInspect(activeInspect === id ? null : id); })}>{label}</button>)}
          </div>}
          <button className="settings-close" aria-label={closeLabel} title={closeLabel} data-initial-focus={inspectionCloseLabel ? true : undefined} onClick={requestClose}>×</button>
        </div>
      </header>
    )}
    {error && <p role="alert" className="game-save-error">{error}</p>}
    <div className={bodyClass}>
      {activeInspect === 'map' ? <section className="inspection is-map">
        <RouteOverview run={run} />
      </section>
        : activeInspect ? <section className="inspection phase-layout">
          <div className="phase-scroll"><div className="phase-content">
            {activeInspect === 'deck' ? <div className="deck-inspection">{run.deck.map((card) => <div className="deck-item" key={card.uid}><img className="upgrade-thumb" src={cardArtUrl(card.type)} alt="" aria-hidden="true" decoding="async" /><div className="deck-item-copy"><strong>{CARDS[card.type].name}{card.upgraded && '+'}</strong><span>에너지 {CARDS[card.type].cost} · {CARDS[card.type].rarity} · {CARDS[card.type].kind}</span><p>{describeCard(card)}</p></div></div>)}</div>
              : activeInspect === 'relics' ? <div className="relic-inspection">{run.relics.map((relic) => <Relic key={relic.id} relic={relic} />)}</div>
                : <BattleLog battle={run.battle} />}
          </div></div>
          <div className="phase-actions is-ready"><div className="phase-actions-content">
            <p className="phase-action-status">{activeInspect === 'deck' ? `보유 카드 총 ${run.deck.length}장` : activeInspect === 'relics' ? `보유 유물 총 ${run.relics.length}개` : '이번 전투의 행동 기록입니다.'}</p>
            {activeInspect === 'log' && <button className="game-secondary inspect-back phase-next-action" data-initial-focus onClick={() => transition(() => setInspect(null))}>← 모험으로 돌아가기</button>}
          </div></div>
        </section>
          : choosing ? <TierSelection progress={progress} dispatch={dispatch} onTutorial={onTutorial} onStarted={() => { setRestUpgrade(null); setChoosing(false); setEntering(true); }} />
            : phase === 'entry' ? <DungeonEntrance tier={entranceScope} motionPreference={motionPreference} onComplete={() => transition(() => setEntering(false))} />
              : phase === 'map' ? <DungeonMap key={run.floor} run={run} onExpand={() => openInspect('map')} upgradeNotice={restUpgrade?.floor === run.floor ? restUpgrade.card : null} saveError={error} motionPreference={motionPreference} onSelect={(id) => transition(() => { if (dispatch({ type: 'SELECT_NODE', id })) setAnimateBattle(true); })} />
                : phase === 'battle' ? <Battle key={run.floor} run={run} wordbooks={wordbooks} dispatch={dispatch} motionPreference={motionPreference} shortcutConfirm={shortcutConfirm} animateOpening={animateBattle} onOpeningDone={() => setAnimateBattle(false)} onInspect={openInspect} onHeroHpChange={setBattleHeroHp} />
                  : phase === 'reward' ? <Reward run={run} dispatch={(action) => action.type === 'LEAVE_REWARD' ? transition(() => dispatch(action)) : dispatch(action)} />
                    : ['rest', 'forge'].includes(phase) ? <Services key={`${phase}-${run.floor}`} run={run} onRestUpgrade={upgradeAtRest} dispatch={(action) => action.type === 'LEAVE_FORGE' || phase === 'rest' ? transition(() => dispatch(action)) : dispatch(action)} />
                      : phase === 'result' ? <Result run={run} scopeLabel={scopeLabel} progress={progress} onClose={returnToTitle} /> : <p>이어서 진행할 모험이 없습니다.</p>}
    </div>
    {!inCombat && !['tier', 'entry', 'map'].includes(phase) && <footer className="game-footer"><span><kbd>방향키</kbd> 항목 이동 <kbd>Enter</kbd> 선택 <kbd>Esc</kbd> {inspectionCloseLabel ? '모험으로 돌아가기' : '타이틀'}</span><span>{error ? '저장 상태를 확인하세요' : '선택할 때마다 자동 저장'}</span></footer>}
    <TransitionVeil />
  </dialog>;
}
