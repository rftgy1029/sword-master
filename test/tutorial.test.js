import test from 'node:test';
import assert from 'node:assert/strict';
import { createPracticeBattle, practiceBattleReducer, shouldOpenTutorialForMenu } from '../src/game/tutorial.js';
import { questionById } from '../src/game/quiz.js';

test('tutorial opens automatically only when starting 새 모험 for every visitor', () => {
  assert.equal(shouldOpenTutorialForMenu('새 모험'), true);
  for (const menu of ['이어하기', '단어장', '오답 복습', '설정', '설문 참여', null]) {
    assert.equal(shouldOpenTutorialForMenu(menu), false, `${menu} does not auto-open the tutorial`);
  }
});

test('practice teaches attack and armed parry against a repeatable multi-hit attack', () => {
  const first = createPracticeBattle();
  const second = createPracticeBattle();
  assert.deepEqual(first, second, 'Retrying the practice battle produces the same deterministic setup');
  assert.equal(first.run.phase, 'battle');
  assert.deepEqual(first.run.deck.map(card => card.type), ['strike', 'parry']);

  const picked = practiceBattleReducer(first, { type: 'SELECT_CARD', uid: first.run.deck[0].uid });
  const q = picked.run.battle.pending.question;
  assert.equal(q.mode, undefined, 'The tutorial always teaches with a multiple-choice question');
  assert.equal(q.options.length, 4);
  const answer = q.options.find((option) => questionById(q.id).answers.includes(option));
  const answered = practiceBattleReducer(picked, { type: 'ANSWER', id: q.id, answer });
  assert.equal(answered.run.battle.feedback.correct, true);
  assert.ok(answered.run.battle.enemy.hp < first.run.battle.enemy.hp);

  const afterStrike = practiceBattleReducer(answered, { type: 'ACK' });
  const parryQuiz = practiceBattleReducer(afterStrike, { type: 'SELECT_CARD', uid: first.run.deck[1].uid });
  const parryQ = parryQuiz.run.battle.pending.question;
  const correct = questionById(parryQ.id).answers;
  const reply = option => practiceBattleReducer(parryQuiz, { type: 'ANSWER', id: parryQ.id, answer: option });
  const wrong = reply(parryQ.options.find(option => !correct.includes(option)));
  assert.equal(wrong.run.battle.parry, undefined);
  const armed = practiceBattleReducer(reply(parryQ.options.find(option => correct.includes(option))), { type: 'ACK' });
  assert.equal(armed.run.battle.parry, 1);
  assert.equal(armed.run.battle.energy, 1);
  const result = practiceBattleReducer(armed, { type: 'END_TURN', turn: 1, parry: true });
  assert.equal(result.run.battle.turn, 2);
  assert.equal(result.run.battle.effect.parried, true);
  assert.equal(result.run.battle.effect.impacts.length, 2);
  assert.equal(result.run.battle.effect.impacts[0], 0);
  assert.equal(result.run.battle.energy, 4);
  assert.deepEqual(createPracticeBattle(), first);
});
