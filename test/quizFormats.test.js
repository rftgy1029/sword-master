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
const ROLL = { sentence: 987654312, spelling: 493827156, phrase: 123456789, choice: 890217842 };
const withRoll = (format) => (p) => { p.run.rng = ROLL[format]; };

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

test('ordinary encounters and later boss questions use the random mix of formats', () => {
  const previouslyAsked = meaning('protect');
  for (const room of ['battle', 'boss']) {
    for (const ordinal of (room === 'boss' ? [4, 12, 13] : [1, 4, 12, 13])) {
      for (const format of Object.keys(ROLL)) {
        const p = selectCard('silver', ordinal, room, undefined, (state) => {
          withRoll(format)(state);
          if (ordinal > 1) {
            state.run.battle.used = [previouslyAsked.id];
            state.run.quizHistory = { protect: { floor: state.run.floor, order: ordinal - 1 } };
          }
        });
        const { question } = p.run.battle.pending;
        assert.equal(question.mode, format === 'choice' ? undefined : format, `${room} #${ordinal}: ${format}`);
        if (ordinal > 1) assert.notEqual(question.id, previouslyAsked.id);
      }
    }
  }
});

test('a boss always opens with a direct answer within the current word list', () => {
  for (const format of Object.keys(ROLL)) {
    const p = selectCard('master', 37, 'boss', undefined, (state) => {
      state.run.quizScope = 'tier';
      withRoll(format)(state);
    });
    const { question } = p.run.battle.pending;
    assert.equal(question.mode, 'typing');
    assert.deepEqual(question.options, []);
    assert.equal(questionById(question.id).word.tier, 'master');
    assert.ok(validProgress(JSON.parse(JSON.stringify(p))));
  }
  const personal = [{ term: 'look up', meaning: '찾아보다' }];
  const p = selectCard(bookId, 5, 'boss', personal);
  assert.equal(p.run.battle.pending.question.mode, 'typing');
  assert.ok(isCorrectAnswer(p.run.battle.pending.question, 'look up', p.wordbooks));
});

test('drawn formats fall back without leaving the selected word list', () => {
  assert.equal(selectCard('bronze', 3, 'battle', undefined, withRoll('phrase')).run.battle.pending.question.mode, 'spelling');
  const personal = [{ term: 'look up', meaning: '찾아보다' }];
  assert.equal(selectCard(bookId, 3, 'battle', personal, withRoll('spelling')).run.battle.pending.question.mode, 'phrase');
  assert.equal(supportsFormat(meaning('claim (주장)'), 'spelling'), false);
});

test('the ordinary written question falls back to direct word input when there is no example', () => {
  const p = selectCard(bookId, 12, 'battle', [{ term: 'look up', meaning: '찾아보다' }], (progress) => {
    withRoll('sentence')(progress);
    const question = selectCard(bookId, 1, 'battle', progress.wordbooks[0].words).run.battle.pending.question;
    progress.run.battle.used = [question.id];
    progress.run.quizHistory = { 'look up': { floor: progress.run.floor, order: 11 } };
  });
  const { question } = p.run.battle.pending;
  assert.equal(question.mode, 'typing');
  assert.equal(question.recycled, true);
  assert.deepEqual(p.run.battle.used, [question.id]);
  assert.equal(isCorrectAnswer(question, 'look up', p.wordbooks), true);
});

test('the elite still opens with direct word input', () => {
  const p = selectCard('bronze', 1, 'elite', undefined, withRoll('sentence'));
  assert.equal(p.run.battle.pending.question.mode, 'typing');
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

test('a weak word returns only after both the floor and question spacing when fresh words are available', () => {
  const setup = (p) => {
    p.run.quizHistory = { protect: { floor: 0, order: 1 }, complex: { floor: 0, order: 2 } };
    const synonym = QUESTION_BANK.find((q) => q.wordId === meaning('complex').wordId && q.type === 'synonym');
    p.learning.entries[synonym.id] = { attempts: 1, correct: 0, wrong: 1, consecutive: 0, active: true };
    p.learning.attempts = 1;
  };
  for (const floor of [1, 2, 3]) {
    const p = selectCard('bronze', 8, floor, undefined, (state) => { setup(state); withRoll('spelling')(state); });
    const key = wordHistoryKey(questionById(p.run.battle.pending.question.id));
    if (floor < 3) assert.ok(!['protect', 'complex'].includes(key));
    else assert.equal(key, 'complex');
    assert.deepEqual(JSON.parse(JSON.stringify(p)).run.quizHistory[key], { floor, order: 8 });
  }
  const tooRecent = selectCard('bronze', 7, 3, undefined, (state) => { setup(state); withRoll('spelling')(state); });
  assert.notEqual(wordHistoryKey(questionById(tooRecent.run.battle.pending.question.id)), 'complex');
  const p = selectCard('bronze', 4, 3, undefined, (state) => { setup(state); withRoll('choice')(state); });
  assert.ok(!['protect', 'complex'].includes(wordHistoryKey(questionById(p.run.battle.pending.question.id))));
});

test('a review draw prefers a fresh word over a spaced word with no active mistakes', () => {
  const p = selectCard('bronze', 10, 3, undefined, (state) => {
    state.run.quizHistory = { complex: { floor: 0, order: 1 } };
    withRoll('spelling')(state);
  });
  assert.notEqual(wordHistoryKey(questionById(p.run.battle.pending.question.id)), 'complex');
});

test('the oldest word is reused when a tiny personal pool is exhausted', () => {
  const p = selectCard(bookId, 3, 'battle', [
    { term: 'look up', meaning: '찾아보다' }, { term: 'search for', meaning: '검색하다' },
  ], (state) => {
    state.run.quizHistory = { 'look up': { floor: 0, order: 1 }, 'search for': { floor: 0, order: 2 } };
  });
  assert.equal(questionById(p.run.battle.pending.question.id, p.wordbooks).word.term, 'look up');
});

test('forced early review preserves older floors when a word has been out of play for eleven questions', () => {
  const words = [
    { term: 'look up', meaning: '찾아보다' },
    { term: 'turn over', meaning: '뒤집다' },
    { term: 'take on', meaning: '맡다' },
  ];
  const setup = (lastOrder) => (p) => {
    p.run.quizHistory = {
      'look up': { floor: 0, order: 1 },
      'turn over': { floor: 1, order: 2 },
      'take on': { floor: 2, order: lastOrder },
    };
  };
  const roomTwo = selectCard(bookId, 16, 2, words, setup(4));
  assert.equal(questionById(roomTwo.run.battle.pending.question.id, roomTwo.wordbooks).word.term, 'take on');
  const tooRecent = selectCard(bookId, 16, 2, words, setup(5));
  assert.equal(questionById(tooRecent.run.battle.pending.question.id, tooRecent.wordbooks).word.term, 'turn over');
  const roomThree = selectCard(bookId, 17, 3, words, setup(16));
  assert.equal(questionById(roomThree.run.battle.pending.question.id, roomThree.wordbooks).word.term, 'look up');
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
  for (const [tier, room, format] of [['silver', 'battle', 'spelling'], ['silver', 'battle', 'phrase'], ['bronze', 'boss', 'typing']]) {
    const p = JSON.parse(JSON.stringify(selectCard(tier, 5, room, undefined, withRoll(format))));
    const q = p.run.battle.pending.question;
    assert.equal(q.mode, format);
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
