import { QUIZ_SENTENCES } from '../data/quizSentences.js';
import { shuffle } from './random.js';
import { normalizeText, validText, MAX_TERM_LENGTH } from './wordbooks.js';

export const CONSTRUCTED_MODES = ['spelling', 'phrase', 'sentence'];
const ALPHABET = [...'abcdefghijklmnopqrstuvwxyz'];

export function sentenceFor(source) {
  if (source?.type !== 'meaning' || source.bookId) return null;
  const term = source.word.term;
  const example = Object.hasOwn(QUIZ_SENTENCES, term) ? QUIZ_SENTENCES[term] : null;
  if (!example) return null;
  const [prompt, hint, alternatives = []] = example;
  return { id: term, prompt, hint, answers: [term, ...alternatives] };
}

function phraseParts(term) {
  if (!/^[a-z]+(?:['’-][a-z]+)*(?: +[a-z]+(?:['’-][a-z]+)*){1,3}$/i.test(term) || /(?:^| )[A-HJ-Z](?= |$)/.test(term)) return [];
  const parts = normalizeText(term).split(' ');
  return new Set(parts).size > 1 ? parts : [];
}

export function supportsFormat(source, mode) {
  if (source?.type !== 'meaning') return false;
  if (mode === 'sentence') return !!sentenceFor(source);
  if (mode === 'phrase') return phraseParts(source.word.term).length > 0;
  return mode === 'spelling' && /^[a-z]{4,15}$/i.test(source.word.term);
}

export function makeConstructedQuestion(source, mode, random) {
  const { id } = source;
  const term = normalizeText(source.word.term);
  if (mode === 'sentence') return { id, mode, exampleId: sentenceFor(source).id, options: [] };
  if (mode === 'phrase') {
    const parts = phraseParts(source.word.term);
    const options = shuffle(parts, random);
    if (options.join(' ') === term) options.push(options.shift());
    return { id, mode, options };
  }
  const blanks = shuffle(Array.from(term, (_, i) => i), random)
    .slice(0, term.length < 7 ? 1 : 2).sort((a, b) => a - b);
  const letters = blanks.map((i) => term[i]);
  const distractors = shuffle(ALPHABET.filter((letter) => !letters.includes(letter)), random);
  return { id, mode, blanks, options: shuffle([...letters, ...distractors.slice(0, 5 - letters.length)], random) };
}

export function spellingPattern(term, blanks, letters = []) {
  return Array.from(normalizeText(term), (letter, i) => {
    const slot = blanks.indexOf(i);
    return slot < 0 ? letter : (letters[slot] ?? '_');
  }).join('');
}

function usesTiles(parts, options) {
  const remaining = [...options];
  return parts.every((part) => {
    const index = remaining.indexOf(part);
    if (index < 0) return false;
    remaining.splice(index, 1);
    return true;
  });
}

// Spelling submits only the letters entered in the blanks. Phrase and sentence
// submit the complete text so all three formats share the ordinary feedback flow.
export function acceptsConstructedAnswer(question, answer) {
  if (!validText(answer, MAX_TERM_LENGTH)) return false;
  const text = normalizeText(answer);
  if (question.mode === 'sentence') return /^[a-z]+(?:[ '-][a-z]+)*$/.test(text);
  if (question.mode === 'phrase') {
    const parts = text.split(' ');
    return parts.length === question.options.length && usesTiles(parts, question.options);
  }
  return text.length === question.blanks.length && /^[a-z]+$/.test(text);
}

export function constructedAnswers(question, source) {
  if (question.mode === 'sentence') return sentenceFor(source)?.answers ?? [];
  const term = normalizeText(source.word.term);
  if (question.mode === 'phrase') return [term];
  return [question.blanks.map((index) => term[index]).join('')];
}

export function validConstructedQuestion(question, source) {
  const { mode, options } = question;
  if (!supportsFormat(source, mode)) return false;
  const term = normalizeText(source.word.term);
  if (mode === 'sentence') return !options.length && question.exampleId === sentenceFor(source).id;
  if (mode === 'phrase') {
    return options.length === phraseParts(source.word.term).length &&
      options.join(' ') !== term && usesTiles(options, phraseParts(source.word.term));
  }
  const { blanks } = question;
  return Array.isArray(blanks) && blanks.length === (term.length < 7 ? 1 : 2) &&
    blanks.every((n, i) => Number.isInteger(n) && n >= 0 && n < term.length && (i === 0 || n > blanks[i - 1])) &&
    options.length === 5 && options.every((letter) => typeof letter === 'string' && /^[a-z]$/.test(letter)) &&
    usesTiles(blanks.map((index) => term[index]), options) && new Set(options).size >= 4;
}
