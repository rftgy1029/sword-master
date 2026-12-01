import test from 'node:test';
import assert from 'node:assert/strict';
import { pickQuizAnswer } from '../src/admin/adminEngine.js';
import { QUIZ_SENTENCES } from '../src/data/quizSentences.js';
import { mapPaths } from '../src/game/dungeonMap.js';
import { emptyProgress, gameReducer, reachableNodes } from '../src/game/engine.js';
import { acceptsAnswer, findMatchingIds, isCorrectAnswer, QUESTION_BANK, questionById, wordHistoryKey } from '../src/game/quiz.js';
import { sentenceFor, supportsFormat } from '../src/game/quizFormats.js';
import { validProgress } from '../src/game/storage.js';

const meaning = (term) => QUESTION_BANK.find((row) => row.type === 'meaning' && row.word.term === term);
const bookId = 'book-12345678-1234-4123-8123-123456789abc';

function selectCard(tier, ordinal, room = 'battle', words, setup = () => {}) {
  const initial = emptyProgress();
  if (words) initial.wordbooks = [{ id: bookId, name: '영어', words }];
  let p = gameReducer(initial, { type: 'START', tier, seed: 42 });
  const matches = (node) => typeof room === 'number' ? node.floor === room && node.type === 'battle' : node.type === room;
  if (room !== 'battle') {
    const path = mapPaths(p.run.map).find((nodes) => nodes.some(matches));
    const index = path.findIndex(matches);
    const previous = path[index - 1];
    Object.assign(p.run, { floor: previous.floor, lane: previous.lane, visited: path.slice(0, index).map((n) => n.id) });
  }
  p = gameReducer(p, { type: 'SELECT_NODE', id: reachableNodes(p.run).find(matches).id });
  p.run.answers = ordinal - 1;
  setup(p);
  const uid = p.run.battle.hand.find((id) => p.run.deck.find((card) => card.uid === id).type === 'strike') ?? p.run.battle.hand[0];
  const selected = gameReducer(p, { type: 'SELECT_CARD', uid });
  assert.ok(validProgress(selected));
  return selected;
}

test('ordinary battles retain the every-fourth-card spelling and phrase formats', () => {
  for (const ordinal of [1, 2, 3, 5, 6, 7]) {
    assert.equal(selectCard('silver', ordinal).run.battle.pending.question.mode, undefined);
  }
  assert.equal(selectCard('silver', 4).run.battle.pending.question.mode, 'spelling');
  assert.equal(selectCard('silver', 8).run.battle.pending.question.mode, 'phrase');
  assert.equal(selectCard('bronze', 8).run.battle.pending.question.mode, 'spelling');
  const personal = selectCard(bookId, 8, 'battle', [{ term: 'look up', meaning: '찾아보다' }]);
  assert.equal(personal.run.battle.pending.question.mode, 'phrase');
  assert.equal(supportsFormat(meaning('claim (주장)'), 'spelling'), false);
});

test('the first elite and boss question is typed even when it is not the fourth card', () => {
  for (const room of ['elite', 'boss']) {
    let p = selectCard('bronze', 1, room);
    const { question } = p.run.battle.pending;
    assert.equal(question.mode, 'sentence');
    assert.equal(questionById(question.id).word.tier, 'bronze');
    p = gameReducer(p, { type: 'ANSWER', id: question.id, answer: pickQuizAnswer(question, [], false) });
    p = gameReducer(p, { type: 'ACK' });
    p = gameReducer(p, { type: 'SELECT_CARD', uid: p.run.battle.hand[0] });
    assert.equal(p.run.battle.pending.question.mode, undefined);
  }
});

test('the direct-input fallback accepts equivalent terms in the current book after reload', () => {
  const p = selectCard(bookId, 8, 'elite', [
    { term: 'look up', meaning: '찾아보다' }, { term: 'search for', meaning: '찾아보다' },
  ]);
  const restored = JSON.parse(JSON.stringify(p));
  const { question } = restored.run.battle.pending;
  assert.equal(question.mode, 'typing');
  assert.deepEqual(question.options, []);
  for (const answer of ['  LOOK   UP ', 'search for']) {
    const next = gameReducer(restored, { type: 'ANSWER', id: question.id, answer });
    assert.ok(validProgress(next));
    assert.equal(next.run.battle.feedback.correct, true);
  }
  const next = gameReducer(restored, { type: 'ANSWER', id: question.id, answer: 'look over' });
  assert.equal(next.learning.entries[question.id].wrong, 1);
  assert.ok(validProgress(next));
});

test('1st-floor words stay out for two floors and fourth-card review favors a weak word', () => {
  const setup = (p) => {
    p.run.quizHistory = { protect: { floor: 0, order: 1 }, complex: { floor: 0, order: 2 } };
    const synonym = QUESTION_BANK.find((q) => q.wordId === meaning('complex').wordId && q.type === 'synonym');
    p.learning.entries[synonym.id] = { attempts: 1, correct: 0, wrong: 1, consecutive: 0, active: true };
    p.learning.attempts = 1;
  };
  for (const floor of [1, 2, 3]) {
    const p = selectCard('bronze', 4, floor, undefined, setup);
    const key = wordHistoryKey(questionById(p.run.battle.pending.question.id));
    if (floor < 3) assert.ok(!['protect', 'complex'].includes(key));
    else assert.equal(key, 'complex');
    assert.deepEqual(JSON.parse(JSON.stringify(p)).run.quizHistory[key], { floor, order: 4 });
  }
  const p = selectCard('bronze', 5, 3, undefined, setup);
  assert.ok(!['protect', 'complex'].includes(wordHistoryKey(questionById(p.run.battle.pending.question.id))));
});

test('the oldest word is reused when a tiny personal pool is exhausted', () => {
  const p = selectCard(bookId, 3, 'battle', [
    { term: 'look up', meaning: '찾아보다' }, { term: 'search for', meaning: '검색하다' },
  ], (state) => {
    state.run.quizHistory = { 'look up': { floor: 0, order: 1 }, 'search for': { floor: 0, order: 2 } };
  });
  assert.equal(questionById(p.run.battle.pending.question.id, p.wordbooks).word.term, 'look up');
});

test('legacy pending questions seed history when resumed and answered', () => {
  const p = selectCard('silver', 1);
  delete p.run.quizHistory;
  delete p.run.quizScope;
  const resumed = JSON.parse(JSON.stringify(p));
  assert.ok(validProgress(resumed));
  const { question } = resumed.run.battle.pending;
  const next = gameReducer(resumed, { type: 'ANSWER', id: question.id, answer: pickQuizAnswer(question) });
  assert.deepEqual(next.run.quizHistory[wordHistoryKey(questionById(question.id))], { floor: 0, order: 1 });
  assert.ok(validProgress(next));
});

test('new battle prompts and feedback survive storage and resolve the card only once', () => {
  for (const [tier, ordinal, room] of [['silver', 4, 'battle'], ['silver', 8, 'battle'], ['bronze', 4, 'boss']]) {
    const p = JSON.parse(JSON.stringify(selectCard(tier, ordinal, room)));
    const q = p.run.battle.pending.question;
    const action = { type: 'ANSWER', id: q.id };
    assert.strictEqual(gameReducer(p, { ...action, answer: '' }), p);
    for (const correct of [true, false]) {
      const answer = pickQuizAnswer(q, [], correct);
      assert.ok(acceptsAnswer(q, answer));
      assert.equal(isCorrectAnswer(q, answer, []), correct);
      const next = gameReducer(p, { ...action, answer });
      assert.ok(validProgress(JSON.parse(JSON.stringify(next))));
      assert.equal(next.run.battle.pending, null);
      assert.equal(next.run.battle.feedback.correct, correct);
      assert.equal(next.learning.entries[q.id].attempts, 1);
      assert.equal(next.run.battle.enemy.hp < p.run.battle.enemy.hp, correct);
      assert.strictEqual(gameReducer(next, { ...action, answer }), next);
    }
  }
});

test('the 28 example sentences have one blank, a source sense and valid accepted forms', () => {
  const counts = {};
  for (const term of Object.keys(QUIZ_SENTENCES)) {
    const source = meaning(term);
    const sentence = sentenceFor(source);
    assert.ok(sentence, term);
    assert.equal(sentence.prompt.split('___').length, 2, term);
    assert.ok(sentence.hint);
    counts[source.word.tier] = (counts[source.word.tier] ?? 0) + 1;
    const question = { id: source.id, mode: 'sentence', exampleId: sentence.id, options: [] };
    for (const answer of sentence.answers) {
      const input = `  ${answer.toUpperCase()}  `;
      assert.ok(acceptsAnswer(question, input));
      assert.ok(isCorrectAnswer(question, input));
    }
  }
  assert.deepEqual(counts, { bronze: 12, silver: 4, gold: 4, platinum: 4, master: 4 });
});

test('matching uses three distinguishable wrong entries and records each result independently', () => {
  const initial = emptyProgress();
  const ids = ['risk', 'protect', 'complex'].map((term) => meaning(term).id);
  for (const id of ids) initial.learning.entries[id] = { attempts: 2, correct: 1, wrong: 1, consecutive: 1, active: true };
  initial.learning.attempts = 6;
  initial.learning.correct = 3;
  assert.deepEqual(findMatchingIds(ids, initial.learning.entries, []), ids);
  assert.deepEqual(findMatchingIds(ids.slice(1), initial.learning.entries, []), []);
  const p = gameReducer(initial, { type: 'REVIEW_MATCH_START', ids, seed: 22 });
  const q = p.review.question;
  assert.ok(validProgress(JSON.parse(JSON.stringify(p))));
  assert.notDeepEqual(q.options, ids);
  const submit = (answer) => gameReducer(p, { type: 'REVIEW_ANSWER', id: q.id, answer });
  assert.strictEqual(submit([ids[0], ids[0], ids[2]]), p);
  const next = submit([ids[1], ids[0], ids[2]]);
  assert.ok(validProgress(JSON.parse(JSON.stringify(next))));
  assert.deepEqual(ids.map((id) => next.learning.entries[id].wrong), [2, 2, 1]);
  assert.deepEqual(ids.map((id) => next.learning.entries[id].active), [true, true, false]);
  assert.equal(next.learning.attempts, 9);
  assert.equal(next.learning.correct, 4);
});
