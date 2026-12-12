import { useEffect, useMemo, useRef, useState } from 'react';
import { CARDS, MONSTERS } from '../game/catalog.js';
import { enemyAttackCue, intentFor } from '../game/engine.js';
import { questionById } from '../game/quiz.js';
import CombatScene from './CombatScene.jsx';
import { createPracticeBattle, practiceBattleReducer } from '../game/tutorial.js';
import { Card, navigateGameButtons } from './AdventureDialog.jsx';
import BattleQuizDock from './BattleQuizDock.jsx';
import { ParryTiming } from './BattleReactionDock.jsx';
import { CombatHealthBar } from './CombatIndicators.jsx';
import { useGraphics } from './GraphicsContext.jsx';
import { ADMIN_MODE, useAdmin } from '../admin/entry.js';
import { TransitionVeil } from './SceneTransition.jsx';
import './tutorial.css';

const steps = ['카드 선택', '단어 퀴즈', '패링 준비', '패링 실습'];

function lessonFor(battle, parryQuiz, phase, miss) {
  if (battle.turn > 1) return {
    kind: 'done', step: 4, title: '패링 성공!',
    hint: `첫 타격을 막았어요. 연속 공격의 나머지 타격은 방어로 받아요. 패링 보너스로 이번 턴 에너지는 ${battle.energy}예요.`,
  };
  if (phase) return {
    kind: 'timing', step: 4, title: '적의 신호를 보세요',
    hint: '적 옆에 금빛 ‘지금!’이 뜨면 스페이스바나 패링 버튼을 한 번 누르세요.',
  };
  if (battle.parry) return {
    kind: 'armed', step: 4, title: miss ? '한 번 더 막아 보세요' : '패링 준비 완료!',
    hint: miss === 'early' ? '조금 빨랐어요. 다음에는 ‘패링 준비’가 ‘지금!’으로 바뀐 뒤 누르세요.'
      : miss === 'late' ? '신호가 지나갔어요. 다시 시작하고 금빛 ‘지금!’이 보이면 바로 누르세요.'
      : '턴을 종료하면 적이 공격해요. 적 옆에 금빛 ‘지금!’이 뜰 때 스페이스바나 아래 패링 버튼을 누르세요.',
  };
  if (battle.pending) return {
    kind: 'quiz', step: parryQuiz ? 3 : 2, title: parryQuiz ? '퀴즈를 맞혀 패링을 준비하세요' : '단어 퀴즈에 도전!',
    hint: parryQuiz ? '정답을 고르면 이번 턴에 패링을 쓸 수 있어요.' : '정답을 고르면 공격이 적중해요.',
  };
  if (battle.feedback && !battle.feedback.correct) return {
    kind: 'wrong', step: parryQuiz ? 3 : 2, title: '다시 한 번 도전해요',
    hint: '뜻을 확인하고 같은 문제를 다시 풀어 보세요.',
  };
  if (battle.feedback) return {
    kind: 'parryCard', step: 3, title: '이번에는 공격을 막아 보세요',
    hint: `첫 공격으로 피해 ${battle.effect.amount}을 줬어요. 이제 ‘찰나의 패링’ 카드를 고르세요.`,
  };
  return {
    kind: 'strikeCard', step: 1, title: '카드를 골라 보세요',
    hint: '‘검의 궤적’을 눌러 보세요. 왼쪽 위의 숫자만큼 에너지를 써요. 공격 다음에는 패링을 연습해요.',
  };
}

export default function TutorialDialog({ replay, onClose }) {
  const dialog = useRef(null);
  const settings = useGraphics();
  const admin = useAdmin();
  const [practice, setPractice] = useState(createPracticeBattle);
  const [completedTurn, setCompletedTurn] = useState(null);
  const [phase, setPhase] = useState(null);
  const [miss, setMiss] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const questionCheckpoint = useRef(null);
  const resolvedCue = useRef(null);
  const { deck: [strike, parry], battle } = (completedTurn ?? practice).run;
  const { enemy, feedback, pending, turn, energy } = battle;
  const parryQuiz = pending ? pending.uid === parry.uid : battle.effect.cardType === 'parry';
  const { kind, step, title, hint } = lessonFor(battle, parryQuiz, phase, miss);
  const armedReady = kind === 'armed' && sceneReady && !busy;
  const offeringCard = kind === 'strikeCard' || kind === 'parryCard';
  const card = kind === 'parryCard' || parryQuiz ? parry : strike;
  const word = feedback && questionById(feedback.question.id).word;
  const cue = useMemo(() => enemyAttackCue(enemy), [enemy]);
  const reduced = settings.backgroundMotion !== 'normal' || matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);
  useEffect(() => {
    dialog.current.querySelector('.tutorial-body').scrollTop = 0;
    if (kind !== 'timing') dialog.current.querySelector('[data-initial-focus]:not(:disabled)')?.focus({ preventScroll: true });
  }, [kind, armedReady]);

  function selectCard() {
    const current = feedback ? practiceBattleReducer(practice, { type: 'ACK' }) : practice;
    const picked = practiceBattleReducer(current, { type: 'SELECT_CARD', uid: card.uid });
    questionCheckpoint.current = picked;
    setPractice(picked);
  }

  function resolveParry(result) {
    setPhase(null);
    if (result !== 'success') {
      setMiss(result);
      return;
    }
    resolvedCue.current = { ...cue, prepared: true };
    const armed = practiceBattleReducer(practice, { type: 'ACK' });
    setMiss(null);
    setCompletedTurn(practiceBattleReducer(armed, { type: 'END_TURN', turn, parry: true }));
  }

  return <dialog ref={dialog} className="game-dialog tutorial-dialog" aria-labelledby="tutorial-title"
    aria-describedby="tutorial-description" onKeyDown={navigateGameButtons}
    onClose={() => onClose()}>
    <header className="tutorial-header">
      <span>모험 튜토리얼</span>
      <button type="button" className="tutorial-skip" onClick={() => dialog.current.close()}>
        {kind === 'done' || replay ? '닫기' : '건너뛰기'}
      </button>
    </header>
    <div className="tutorial-body">
      <div className="tutorial-stage">
        <div className="tutorial-status"><span>{turn}턴</span><b>에너지 {energy}</b></div>
        <div className="tutorial-enemy"><strong>{MONSTERS[enemy.type].name}</strong>
          <CombatHealthBar value={enemy.hp} max={enemy.maxHp} label="연습 상대 체력"
            block={enemy.block} motionPreference={settings.backgroundMotion} />
        </div>
        <div className="tutorial-duel" aria-hidden="true">
          <CombatScene enemy={enemy} effect={battle.effect} motionPreference={settings.backgroundMotion} studying={!!pending}
            parryPhase={phase} parryCue={phase ? cue : null} cue={resolvedCue.current}
            onBusy={setBusy} onReady={() => setSceneReady(true)} onError={() => setSceneReady(true)} />
        </div>
      </div>
      {kind === 'timing' && <ParryTiming rank={battle.parry} reducedMotion={reduced} onPhase={setPhase}
        onResult={resolveParry} onCancel={() => setPhase(null)} showSkip={false} />}
      <section className="tutorial-lesson" aria-labelledby="tutorial-title">
        <ol className="tutorial-progress" aria-label={`${steps.length}단계 중 ${step}단계`}>
          {steps.map((label, i) => <li key={label} aria-current={i + 1 === step ? 'step' : undefined}>{label}</li>)}
        </ol>
        <h2 id="tutorial-title" aria-live="polite">{title}</h2>
        {offeringCard ? <div className="tutorial-hand">
          <Card card={card} compact initialFocus actionLabel="카드 선택" onClick={selectCard} />
          <div><p id="tutorial-description">{hint}</p>
            {kind === 'strikeCard' && <small>연습 결과는 학습 기록에 남지 않아요.</small>}
          </div>
        </div> : <p id="tutorial-description">{hint}</p>}
        {pending && <BattleQuizDock question={pending.question} card={card} cardName={CARDS[card.type].name}
          shortcutMode={settings.shortcutConfirm} showAnswerHint={ADMIN_MODE && admin.cheats.showAnswer}
          onAnswer={(answer) => setPractice(current => practiceBattleReducer(current, { type: 'ANSWER', id: pending.question.id, answer }))} />}
        {feedback && kind !== 'timing' && <p className="tutorial-word" role="status"><strong lang="en">{word.term}</strong> {word.meaning}</p>}
        {kind === 'wrong' && <button className="game-primary" data-initial-focus
          onClick={() => setPractice(questionCheckpoint.current)}>같은 문제 다시 풀기</button>}
        {kind === 'armed' && <>
          <p className="tutorial-intent">적의 다음 행동 · {intentFor(enemy).label}</p>
          <button className="game-primary" data-initial-focus disabled={!armedReady}
            onClick={() => setPhase('preparing')}>{miss ? '패링 다시 연습' : '턴 종료'}</button>
        </>}
        {kind === 'done' && <div className="tutorial-finish-actions">
          <button className="game-secondary" onClick={() => {
            resolvedCue.current = null;
            setCompletedTurn(null);
          }}>패링 한 번 더 연습</button>
          <button className="game-primary" data-initial-focus
            onClick={() => dialog.current.close()}>{replay ? '설정으로 돌아가기' : '새 모험 시작'}</button>
        </div>}
      </section>
    </div>
    <TransitionVeil />
  </dialog>;
}
