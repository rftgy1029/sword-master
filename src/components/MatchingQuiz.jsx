import { useState } from 'react';
import { questionById } from '../game/quiz.js';

export default function MatchingQuiz({ question, feedback, wordbooks, showAnswerHint, onAnswer, onContinue }) {
  const [selected, setSelected] = useState(null);
  const [answers, setAnswers] = useState({});
  const { pairs, options } = question;
  const meaning = (id) => questionById(id, wordbooks).word.meaning;
  const term = (id) => questionById(id, wordbooks).word.term;

  function connect(option) {
    if (!selected) return;
    const next = { ...answers };
    const previous = Object.keys(next).find((id) => next[id] === option);
    if (previous) delete next[previous];
    if (previous !== selected) next[selected] = option;
    setAnswers(next);
    setSelected(null);
  }

  return <section className="quiz-panel quiz-matching" aria-labelledby="matching-title">
    <h3 id="matching-title">단어–뜻 짝 맞추기</h3>
    {feedback ? <>
      <ul className="quiz-match-results" aria-label="채점 결과">
        {pairs.map((id, index) => {
          const correct = feedback.answer[index] === id;
          return <li key={id} className={correct ? 'is-correct' : 'is-wrong'}>
            <span>{correct ? '정답' : '오답'}</span>
            <strong lang="en">{term(id)}</strong>
            <span>{meaning(id)}</span>
            {!correct && <small>고른 뜻 {meaning(feedback.answer[index])}</small>}
          </li>;
        })}
      </ul>
      <button className="game-primary" onClick={onContinue} data-initial-focus>목록으로 돌아가기</button>
    </> : <form onSubmit={(event) => {
      event.preventDefault();
      if (pairs.every((id) => answers[id])) onAnswer(pairs.map((id) => answers[id]));
    }}>
      <p>단어를 고르고 뜻을 고르세요.</p>
      <div className="quiz-match-board">
        <div className="quiz-match-column" role="group" aria-label="영단어" data-keyboard-group>
          {pairs.map((id, index) => <button key={id} type="button" className="game-secondary quiz-match-tile"
            data-initial-focus={index === 0 ? '' : undefined} aria-pressed={selected === id}
            onClick={() => setSelected(selected === id ? null : id)}>
            <strong lang="en">{term(id)}</strong>
            {answers[id] && <small>{meaning(answers[id])}</small>}
            {showAnswerHint && <small className="admin-answer-pill">정답 {meaning(id)}</small>}
          </button>)}
        </div>
        <div className="quiz-match-column" role="group" aria-label="뜻" data-keyboard-group>
          {options.map((id) => {
            const connection = Object.keys(answers).find((key) => answers[key] === id);
            return <button key={id} type="button" className="game-secondary quiz-match-tile" disabled={!selected}
              onClick={() => connect(id)}>
              <strong>{meaning(id)}</strong>
              {connection && <small lang="en">{term(connection)}</small>}
            </button>;
          })}
        </div>
      </div>
      <button className="game-primary" type="submit" disabled={!pairs.every((id) => answers[id])}>확인</button>
    </form>}
  </section>;
}
