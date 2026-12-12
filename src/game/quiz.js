import { findVocabulary, TIERS } from '../vocabulary.js';
import { shuffle } from './random.js';
import { acceptsConstructedAnswer, constructedAnswers, CONSTRUCTED_MODES, makeConstructedQuestion, supportsFormat } from './quizFormats.js';
import { MAX_TERM_LENGTH, normalizeText, validText } from './wordbooks.js';

// Hand-made groups: meanings within a row are distinct for the source sense.
// Words outside these groups get automatic meaning choices further below.
const MEANING_GROUPS = [
  ['additional', 'complex', 'central', 'financial', 'physical', 'annual', 'effective', 'particular'],
  ['protect', 'link', 'challenge', 'contact', 'judge', 'realize', 'wonder', 'spread'],
  ['income', 'majority', 'risk', 'surface', 'species', 'strength', 'waste', 'feature'],
  ['immediately', 'previously', 'eventually', 'definitely', 'pre-modern', 'separate', 'senior', 'remain'],
  ['target', 'administration', 'captain', 'cell', 'cancer', 'population', 'loss', 'demand'],
  ['absolute', 'acquired', 'ancient', 'appropriate', 'as a whole', 'alternative', 'according to', 'access to'],
  ['abandon', 'absorb', 'accidentally', 'accommodate', 'accomplish', 'acknowledge', 'acquire', 'activate'],
  ['a sense of ease', 'accelerate', 'accumulate', 'adequately', 'adjust to', 'adulthood', 'aroma', 'assemble'],
  ['accustomed to', 'align with', 'at best', 'be called upon to', 'blind oneself to', 'bother to', 'clothed in', 'deprive A of B'],
];

// Each row supplies three reviewed WRONG choices. All source-listed answers
// are accepted, rather than picking one synonym and treating others as wrong.
const RELATION_CHOICES = [
  ['complex', 'silent|annual|fragile', 'noisy|ancient|distant'],
  ['protect', 'divide|measure|forget', 'gather|observe|borrow'],
  ['link', 'destroy|observe|imagine', 'collect|reduce|arrive'],
  ['risk', 'income|surface|species', 'price|winter|shape'],
  ['majority', 'surface|danger|income', 'safety|intensity|exterior'],
  ['surface', 'danger|earnings|intensity', 'minority|safety|weakness'],
  ['immediately', 'previously|silently|yearly', 'quietly|certainly|annually'],
  ['senior', 'separate|complex|financial', 'connected|simple|limited'],
  ['acquired', 'ancient|limited|suitable', 'modern|inappropriate|total'],
  ['ancient', 'suitable|learned|limited', 'innate|total|inappropriate'],
  ['appropriate', 'ancient|learned|total', 'modern|innate|limited'],
  ['absolute', 'suitable|learned|ancient', 'inappropriate|modern|innate'],
  ['absorb', 'give up|achieve|lose', 'keep|fail|deny'],
  ['accidentally', 'eagerly|silently|slowly', 'annually|silently|previously'],
  ['accomplish', 'absorb|abandon|exclude', 'emit|include|keep'],
  ['activate', 'abandon|include|obtain', 'achieve|keep|lose'],
  ['accelerate', 'gather|resist|allocate', 'preserve|withhold|adapt to'],
  ['adulthood', 'aroma|anxiety|assertion', 'denial|stink|preservation'],
  ['adequately', 'eagerly|silently|annually', 'deliberately|silently|instantly'],
  ['assemble', 'resist|hasten|withhold', 'adapt to|speed up|allocate'],
  ['accustomed to', 'covered with|in conflict with|at most', 'in line with|at worst|provided with'],
  ['align with', 'take from|ignore|be asked to', 'provide with|recognize|be excused from'],
  ['be called upon to', 'ignore|agree with|take from', 'recognize|conflict with|provide with'],
  ['deprive A of B', 'agree with|ignore|be asked to', 'conflict with|recognize|be excused from'],
];

const CHOICE_PROMPTS = new Map([
  ['word-66ca4b8b0a78:meaning', 'They claim it is true.'],
]);

export function choicePrompt(source) {
  return CHOICE_PROMPTS.get(source.id) ?? source.word.term;
}

export const QUIZ_TYPES = { meaning: '뜻', synonym: '유의어', antonym: '반의어' };
const words = findVocabulary({ tier: 'master' });
const byTerm = new Map(words.map((word) => [word.term, word]));
export const normalizeAnswer = normalizeText;

function sourceAnswers(text) {
  // Multi-sense and relative-word annotations require separate editorial work.
  if (!text || text === '—' || /[①-⑨\[\]]/.test(text)) return [];
  return text.replace(/\([^)]*\)/g, '').split(',').map((s) => s.trim()).filter(Boolean);
}

const reviewed = [];
for (const terms of MEANING_GROUPS) {
  for (const term of terms) {
    const word = byTerm.get(term);
    if (!word) throw new Error(`선택지 묶음의 단어 누락: ${term}`);
    reviewed.push({ id: `${word.id}:meaning`, wordId: word.id, type: 'meaning', word,
      answers: [word.meaning], distractors: terms.filter((t) => t !== term).map((t) => byTerm.get(t).meaning) });
  }
}
for (const [term, synonyms, antonyms] of RELATION_CHOICES) {
  const word = byTerm.get(term);
  for (const [type, field, wrong] of [['synonym', 'synonyms', synonyms], ['antonym', 'antonyms', antonyms]]) {
    const answers = sourceAnswers(word[field]);
    if (answers.length && wrong.split('|').every((s) => !answers.map(normalizeAnswer).includes(normalizeAnswer(s)))) {
      reviewed.push({ id: `${word.id}:${type}`, wordId: word.id, type, word, answers, distractors: wrong.split('|') });
    }
  }
}

// Every other word in the teacher's list gets a meaning question too. Its wrong
// choices are the meanings of other words of the same kind (multi-sense or not,
// verb/adjective/adverb/noun), same tier first, so the format never gives the
// answer away. A candidate is skipped when its meaning shares a stem with the
// answer or when either word lists the other as a synonym or antonym.
const AUTO_DISTRACTORS = 7;
const termKey = (term) => normalizeAnswer(term.replace(/\([^)]*\)/g, ''));
const senses = (meaning) => meaning.replace(/\([^)]*\)/g, ' ').split(/[①-⑨]/).map((s) => s.trim()).filter(Boolean);
function wordKind(word) {
  if (/ly$/i.test(word.term.trim())) return 'adverb';
  const first = (senses(word.meaning)[0] ?? '').split(',')[0].trim();
  if (/다$/.test(first)) return 'verb';
  if (/(한|인|의|운|된|은|는|른|난|진|던|할|될)$/.test(first)) return 'adjective';
  return 'noun';
}
const SUFFIXES = ['하게', '하는', '하다', '되다', '이다', '적인', '적으로', '으로', '하여', '한', '히', '의', '다', '게', '된', '인', '적'];
function stems(meaning) {
  const out = new Set();
  for (const token of meaning.replace(/\([^)]*\)/g, ' ').split(/[,·/;①-⑨\s~]+/)) {
    let stem = token.replace(/[^가-힣]/g, '');
    for (const suffix of SUFFIXES) if (stem.length > suffix.length + 1 && stem.endsWith(suffix)) { stem = stem.slice(0, -suffix.length); break; }
    if (stem) out.add(stem);
  }
  return out;
}
const relatedTerms = (word) => new Set([word.synonyms, word.antonyms].join(',').replace(/\([^)]*\)/g, '')
  .split(/[,①-⑨]/).map((s) => normalizeAnswer(s)).filter(Boolean));
const info = new Map(words.map((word) => [word.id, {
  kind: wordKind(word), multi: /[①-⑨]/.test(word.meaning), stems: stems(word.meaning),
  meaning: normalizeAnswer(word.meaning), term: termKey(word.term), related: relatedTerms(word),
}]));
function overlaps(a, b) {
  for (const x of a) for (const y of b) if (x === y || (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x)))) return true;
  return false;
}
// Different spellings of one idea; meanings that hit the same row never face each other.
const NEAR_MEANINGS = [
  ['중요', '주요', '주된', '핵심', '중대', '상당', '의미있'], ['분명', '명백', '확실', '뚜렷', '명확', '틀림없'],
  ['이익', '이득', '혜택', '이점', '유익', '수익'], ['결국', '마침내', '최종', '끝내'], ['즉시', '즉각', '곧바로', '당장'],
  ['이전', '예전', '과거', '사전', '앞선', '먼저'], ['증가', '늘리', '늘어', '증대', '확대'], ['감소', '줄이', '줄어', '축소'],
  ['부족', '결핍', '모자'], ['주목', '주의', '알아차', '인지', '인식', '눈치'], ['언급', '논평', '말하', '진술', '주장'],
  ['공식', '공무', '관리', '당국', '권위'], ['연습', '훈련', '실천', '관행'], ['가능', '잠재'], ['처리', '다루', '취급'],
  ['남은', '잔해', '나머지', '여분', '추가', '남다'], ['이론', '가설', '학설'], ['가치', '값', '수치'], ['정의', '공정', '재판'],
  ['이끌', '촉진', '추진', '몰다', '운전'], ['일치', '맞추', '어울', '조화'], ['다가', '접근'], ['최고', '수석', '으뜸', '주된'],
];
const nearRows = (meaning) => new Set(NEAR_MEANINGS.flatMap((row, i) => row.some((w) => meaning.includes(w)) ? [i] : []));
for (const word of words) info.get(word.id).near = nearRows(word.meaning);
function safeDistractor(word, other) {
  const a = info.get(word.id), b = info.get(other.id);
  return other.id !== word.id && a.meaning !== b.meaning && a.term !== b.term &&
    !a.related.has(b.term) && !b.related.has(a.term) && ![...a.related].some((t) => b.related.has(t)) &&
    !overlaps(a.stems, b.stems) && ![...a.near].some((i) => b.near.has(i));
}
function hash(text) { // FNV-1a: a fixed, data-only order keeps saved choices valid across reloads
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
function autoDistractors(word) {
  const me = info.get(word.id);
  const passes = [(o) => o.tier === word.tier && info.get(o.id).multi === me.multi && info.get(o.id).kind === me.kind,
    (o) => info.get(o.id).multi === me.multi && info.get(o.id).kind === me.kind,
    (o) => info.get(o.id).multi === me.multi, () => true];
  const chosen = [];
  const seen = new Set([me.meaning]);
  for (const pass of passes) {
    const pool = words.filter((o) => pass(o) && safeDistractor(word, o)).sort((x, y) => hash(word.id + x.id) - hash(word.id + y.id));
    for (const other of pool) {
      const key = info.get(other.id).meaning;
      if (seen.has(key) || chosen.some((c) => overlaps(info.get(c.id).stems, info.get(other.id).stems))) continue;
      seen.add(key); chosen.push(other);
      if (chosen.length === AUTO_DISTRACTORS) return chosen.map((o) => o.meaning);
    }
  }
  return chosen.map((o) => o.meaning);
}
const handMade = new Set(reviewed.filter((q) => q.type === 'meaning').map((q) => q.wordId));
for (const word of words) {
  if (handMade.has(word.id)) continue;
  reviewed.push({ id: `${word.id}:meaning`, wordId: word.id, type: 'meaning', word, answers: [word.meaning], distractors: autoDistractors(word) });
}

export const QUESTION_BANK = reviewed;
const byId = new Map(reviewed.map((q) => [q.id, q]));
export function questionById(id, wordbooks = []) {
  const schoolQuestion = byId.get(id);
  if (schoolQuestion || typeof id !== 'string') return schoolQuestion;
  const match = /^(book-[a-f0-9-]{36}):(0|[1-9]\d*):meaning$/.exec(id);
  const book = match && wordbooks.find(({ id: bookId }) => bookId === match[1]);
  return book ? customQuestions(book)[Number(match[2])] : undefined;
}

const customPools = new WeakMap();
function customQuestions(book) {
  if (customPools.has(book)) return customPools.get(book);
  const meanings = new Map();
  const meaningsByTerm = new Map();
  const termsByMeaning = new Map();
  for (const word of book.words) {
    const term = normalizeAnswer(word.term);
    const meaning = normalizeAnswer(word.meaning);
    meanings.set(meaning, word.meaning);
    if (!meaningsByTerm.has(term)) meaningsByTerm.set(term, new Set());
    meaningsByTerm.get(term).add(meaning);
    if (!termsByMeaning.has(meaning)) termsByMeaning.set(meaning, new Set());
    termsByMeaning.get(meaning).add(term);
  }
  const pool = book.words.map((word, index) => {
    const wordId = `${book.id}:${index}`;
    const excludedMeanings = meaningsByTerm.get(normalizeAnswer(word.term));
    const typing = excludedMeanings.size === meanings.size;
    return {
      id: `${wordId}:meaning`, wordId, bookId: book.id, type: 'meaning', typing,
      word: { ...word, id: wordId, sources: [book.name] },
      answers: [typing ? word.term : word.meaning], meanings, excludedMeanings,
      typingAnswers: typing ? termsByMeaning.get(normalizeAnswer(word.meaning)) : undefined,
    };
  });
  customPools.set(book, pool);
  return pool;
}

export function questionPool(tier, wordbooks = [], scope = 'cumulative') {
  const book = wordbooks.find(({ id }) => id === tier);
  if (book) return customQuestions(book);
  if (scope === 'tier') return reviewed.filter((q) => q.word.tier === tier);
  const tierIndex = TIERS.findIndex((t) => t.id === tier);
  const allowed = new Set(TIERS.slice(0, tierIndex + 1).map((t) => t.id));
  return reviewed.filter((q) => allowed.has(q.word.tier));
}

export function makeQuestion(template, nextRandom = Math.random) {
  if (template.typing) return { id: template.id, mode: 'typing', options: [] };
  const wrong = shuffle(distractorsFor(template), nextRandom).slice(0, 3);
  const answer = template.answers[Math.floor(nextRandom() * template.answers.length)];
  return { id: template.id, options: shuffle([answer, ...wrong], nextRandom) };
}

export function distractorsFor(template) {
  if (!template.bookId) return template.distractors;
  return [...template.meanings].filter(([key]) => !template.excludedMeanings.has(key)).map(([, meaning]) => meaning);
}

export const wordHistoryKey = (source) => normalizeAnswer(source.word.term);
const REVIEW_FLOOR_GAP = 3;
const REVIEW_QUESTION_GAP = 6;
const EARLY_REVIEW_QUESTION_GAP = 12;

function adventureCandidates(pool, { history, floor, order = Infinity, review }, entries) {
  const fresh = [];
  const due = [];
  let fallback = [];
  let fallbackFloor = -1;
  let fallbackOrder = Infinity;
  let oldest = [];
  let oldestFloor = Infinity;
  let oldestOrder = Infinity;
  for (const source of pool) {
    const key = wordHistoryKey(source);
    const last = Object.hasOwn(history, key) ? history[key] : null;
    if (!last) {
      fresh.push(source);
      continue;
    }
    if (floor - last.floor >= REVIEW_FLOOR_GAP && order - last.order >= REVIEW_QUESTION_GAP) due.push(source);
    // When all words are cooling down, prefer a recently visited floor if the word itself is well spaced.
    // This lets the older floors' words become eligible sooner.
    if (order - last.order >= EARLY_REVIEW_QUESTION_GAP && last.floor >= fallbackFloor) {
      if (last.floor > fallbackFloor || last.order < fallbackOrder) {
        fallbackFloor = last.floor;
        fallbackOrder = last.order;
        fallback = [];
      }
      if (last.order === fallbackOrder) fallback.push(source);
    }
    if (last.floor < oldestFloor || (last.floor === oldestFloor && last.order < oldestOrder)) {
      oldestFloor = last.floor;
      oldestOrder = last.order;
      oldest = [];
    }
    if (last.floor === oldestFloor && last.order === oldestOrder) oldest.push(source);
  }
  if (review && due.length) {
    const weakWords = new Set(pool.filter((q) => entries[q.id]?.active).map(wordHistoryKey));
    const weak = due.filter((q) => weakWords.has(wordHistoryKey(q)));
    if (weak.length) return weak;
  }
  if (fresh.length) return fresh;
  return due.length ? due : fallback.length ? fallback : oldest;
}

export function nextQuestion(tier, used, nextRandom, wordbooks, formats = [], entries = {}, adventure) {
  const pool = questionPool(tier, wordbooks, adventure?.scope);
  const candidates = adventure ? adventureCandidates(pool, adventure, entries) : pool;
  const usedIds = new Set(used);
  let available = candidates.filter((q) => !usedIds.has(q.id));
  const recycled = available.length === 0;
  if (recycled) available = candidates;
  if (!available.length) return null;
  if (adventure?.written) {
    // A relation question can share the selected word with its meaning question.
    const keys = new Set(candidates.map(wordHistoryKey));
    const meanings = pool.filter((q) => q.type === 'meaning' && keys.has(wordHistoryKey(q)));
    const unusedMeanings = meanings.filter((q) => !usedIds.has(q.id));
    const writtenPool = unusedMeanings.length ? unusedMeanings : meanings;
    const writtenRecycled = !unusedMeanings.length;
    if (adventure.written === 'sentence') {
      const examples = writtenPool.filter((q) => supportsFormat(q, 'sentence'));
      if (examples.length) {
        const template = examples[Math.floor(nextRandom() * examples.length)];
        return { ...makeConstructedQuestion(template, 'sentence', nextRandom), recycled: writtenRecycled };
      }
    }
    const template = writtenPool[Math.floor(nextRandom() * writtenPool.length)];
    return { id: template.id, mode: 'typing', options: [], tier, scope: adventure.scope, recycled: writtenRecycled };
  }
  const usedWords = new Set(pool.filter((q) => usedIds.has(q.id)).map((q) => q.wordId));
  for (const mode of formats) {
    const eligible = available.filter((source) => supportsFormat(source, mode));
    if (!eligible.length) continue;
    const unseen = eligible.filter((source) => !usedWords.has(source.wordId));
    const preferred = unseen.length ? unseen : eligible;
    const studied = preferred.filter((source) => entries[source.id]?.attempts);
    const candidates = studied.length ? studied : preferred;
    const template = candidates[Math.floor(nextRandom() * candidates.length)];
    return { ...makeConstructedQuestion(template, mode, nextRandom), recycled };
  }
  // Favor words not yet encountered, then allow other question types for them.
  const unseen = available.filter((q) => !usedWords.has(q.wordId));
  if (unseen.length) available = unseen;
  const template = available[Math.floor(nextRandom() * available.length)];
  return { ...makeQuestion(template, nextRandom), recycled };
}


export function matchingSources(ids, wordbooks) {
  if (!Array.isArray(ids) || ids.length !== 3) return null;
  const sources = Array.from(ids, (id) => questionById(id, wordbooks));
  if (!sources.every((source) => source?.type === 'meaning' && source.bookId === sources[0]?.bookId)) return null;
  return ['term', 'meaning'].every((key) => new Set(sources.map((source) => normalizeAnswer(source.word[key]))).size === 3)
    ? sources : null;
}

export function findMatchingIds(ids, entries, wordbooks) {
  const books = new Map();
  for (const id of ids) {
    const source = questionById(id, wordbooks);
    if (source?.type !== 'meaning' || !entries[id]?.wrong) continue;
    const key = source.bookId ?? 'school';
    if (!books.has(key)) books.set(key, []);
    books.get(key).push(source);
  }
  let best = [];
  let bestActive = -1;
  for (const sources of books.values()) {
    const byTerm = new Map();
    const byMeaning = new Map();
    // Find three disjoint pairs even when a word or meaning occurs in several rows.
    function assign(term, visited) {
      for (const source of byTerm.get(term)) {
        const meaning = normalizeAnswer(source.word.meaning);
        if (visited.has(meaning)) continue;
        visited.add(meaning);
        const current = byMeaning.get(meaning);
        if (!current || assign(normalizeAnswer(current.word.term), visited)) {
          byMeaning.set(meaning, source);
          return true;
        }
      }
      return false;
    }
    for (const source of [...sources].sort((a, b) => Number(entries[b.id].active) - Number(entries[a.id].active))) {
      const term = normalizeAnswer(source.word.term);
      if (!byTerm.has(term)) byTerm.set(term, []);
      byTerm.get(term).push(source);
    }
    for (const term of byTerm.keys()) {
      if (assign(term, new Set()) && byMeaning.size === 3) {
        const selected = [...byMeaning.values()].map(({ id }) => id);
        const active = selected.filter((id) => entries[id].active).length;
        if (active > bestActive) {
          best = selected;
          bestActive = active;
        }
        break;
      }
    }
    if (bestActive === 3) break;
  }
  return best;
}

export function makeMatchingQuestion(pairs, nextRandom) {
  const options = shuffle(pairs, nextRandom);
  if (options.every((id, i) => id === pairs[i])) options.push(options.shift());
  return { id: pairs[0], mode: 'matching', pairs: [...pairs], options };
}

export function acceptsAnswer(question, answer) {
  if (question.mode === 'matching') {
    return Array.isArray(answer) && answer.length === 3 && new Set(answer).size === 3 &&
      Array.from(answer).every((id) => question.options.includes(id));
  }
  if (CONSTRUCTED_MODES.includes(question.mode)) return acceptsConstructedAnswer(question, answer);
  return question.mode === 'typing' ? validText(answer, MAX_TERM_LENGTH) : question.options.includes(answer);
}

function typingAnswerTexts(question, source, wordbooks) {
  if (!question.tier) return [source.word.term, ...(source.typingAnswers ?? [])];
  const meaning = normalizeAnswer(source.word.meaning);
  const alternatives = questionPool(question.tier, wordbooks, question.scope)
    .filter((q) => q.type === 'meaning' && q !== source && normalizeAnswer(q.word.meaning) === meaning)
    .map((q) => q.word.term);
  return [source.word.term, ...alternatives];
}

export function isCorrectAnswer(question, answer, wordbooks) {
  if (question.mode === 'matching') {
    return acceptsAnswer(question, answer) && question.pairs.every((id, index) => id === answer[index]);
  }
  if (typeof answer !== 'string') return false;
  const source = questionById(question.id, wordbooks);
  const normalized = normalizeAnswer(answer);
  if (source && CONSTRUCTED_MODES.includes(question.mode)) {
    return constructedAnswers(question, source).some((value) => normalizeAnswer(value) === normalized);
  }
  if (source && question.mode === 'typing') {
    return typingAnswerTexts(question, source, wordbooks).some((value) => normalizeAnswer(value) === normalized);
  }
  return source?.typing ? source.typingAnswers.has(normalized) :
    (source?.answers.some((s) => normalizeAnswer(s) === normalized) ?? false);
}
