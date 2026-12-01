import { useState } from 'react';
import { acceptsAnswer } from '../game/quiz.js';
import { constructedAnswers, spellingPattern } from '../game/quizFormats.js';
import { MAX_TERM_LENGTH } from '../game/wordbooks.js';

function SpellingInput({ question, term, text, setText, busy }) {
  const { blanks, options } = question;
  const unused = [...text.toLowerCase()];
  return <>
    <label className="quiz-spelling-input">
      <span className="quiz-spelling-pattern" aria-hidden="true">{spellingPattern(term, blanks, text)}</span>
      <span className="sr-only">빈칸 글자 입력. {spellingPattern(term, blanks).split('').map((char) => char === '_' ? '빈칸' : char).join(' ')}</span>
      <input value={text} onChange={(event) => setText(event.target.value.replace(/[^a-z]/gi, '').slice(0, blanks.length))}
        placeholder="빈칸 글자" disabled={busy} maxLength={blanks.length}
        inputMode="none" autoComplete="off" autoCapitalize="none" spellCheck={false} lang="en" data-initial-focus />
    </label>
    <div className="quiz-tiles" role="group" aria-label="글자 타일">
      {options.map((letter, index) => {
        const used = unused.indexOf(letter);
        if (used >= 0) unused.splice(used, 1);
        return <button className="game-secondary" type="button" key={index} lang="en"
          disabled={busy || used >= 0 || text.length >= blanks.length}
          onClick={() => setText(text + letter)}>{letter}</button>;
      })}
    </div>
  </>;
}

function PhraseInput({ question, selected, setSelected, busy }) {
  return <div className="quiz-phrase-input">
    <div className="quiz-tiles quiz-phrase-slots" role="group" aria-label="배치한 조각">
      {question.options.map((_, slot) => {
        const index = selected[slot];
        const word = question.options[index];
        return word
          ? <button className="game-secondary" type="button" key={slot} lang="en" disabled={busy}
              aria-label={`${slot + 1}번째 조각 ${word} 빼기`}
              onClick={() => setSelected(selected.filter((tile) => tile !== index))}>{word}</button>
          : <span className="quiz-empty-slot" aria-label={`${slot + 1}번째 빈칸`} key={slot}>＿</span>;
      })}
    </div>
    <div className="quiz-tiles" role="group" aria-label="숙어 조각">
      {question.options.map((word, index) => <button className="game-secondary" type="button" key={index} lang="en"
        disabled={busy} aria-pressed={selected.includes(index)} data-initial-focus={index === 0 ? '' : undefined}
        onClick={() => {
          if (!selected.includes(index)) setSelected([...selected, index]);
        }}>{word}</button>)}
    </div>
  </div>;
}

export default function ConstructedAnswer({ question, source, sentence, feedback, busy, showAnswerHint, onAnswer }) {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState([]);
  const { mode } = question;
  const answer = mode === 'phrase' ? selected.map((index) => question.options[index]).join(' ') : text.trim();

  if (feedback) {
    const submitted = mode === 'spelling'
      ? spellingPattern(source.word.term, question.blanks, [...feedback.answer.toLowerCase()])
      : feedback.answer;
    const solution = sentence ? sentence.prompt.replace('___', (_, index) => {
      const answer = sentence.answers[0];
      return index === 0 ? answer[0].toUpperCase() + answer.slice(1) : answer;
    }) : source.word.term;
    return <div className={`quiz-dock-typing-reveal${feedback.correct ? ' is-correct' : ' is-wrong'}`} role="status">
      <span className="quiz-dock-reveal-mark" aria-hidden="true">{feedback.correct ? '✓' : '✕'}</span>
      <p>{!feedback.correct && <>입력 <span lang="en">{submitted}</span> · </>}
        <strong>정답 <span lang="en">{solution}</span></strong>
      </p>
    </div>;
  }

  return <form className="quiz-constructed" onSubmit={(event) => {
    event.preventDefault();
    if (!busy && acceptsAnswer(question, answer)) onAnswer(answer);
  }}>
    {showAnswerHint && <p className="admin-typing-hint">정답 힌트 <strong lang="en">
      {mode === 'spelling' ? source.word.term : constructedAnswers(question, source).join(' / ')}
    </strong></p>}
    {mode === 'spelling' && <SpellingInput question={question} term={source.word.term} text={text}
      setText={setText} busy={busy} />}
    {mode === 'phrase' && <PhraseInput question={question} selected={selected} setSelected={setSelected} busy={busy} />}
    <div className="quiz-constructed-actions">
      {mode === 'sentence'
        ? <label className="quiz-sentence-input"><span className="sr-only">문장에 들어갈 영단어 또는 숙어</span>
          <input value={text} onChange={(event) => setText(event.target.value)} disabled={busy} data-initial-focus
            placeholder="빈칸에 들어갈 말" maxLength={MAX_TERM_LENGTH} lang="en" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </label>
        : <button className="game-secondary" type="button" disabled={busy || !answer} onClick={() => {
          setText('');
          setSelected([]);
        }}>지우기</button>}
      <button className="game-primary" type="submit" disabled={busy || !acceptsAnswer(question, answer)}>확인</button>
    </div>
  </form>;
}
