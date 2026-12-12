import { useLayoutEffect, useRef } from 'react';
import { CARDS, describeCard } from '../game/catalog.js';
import { cardArtUrl } from '../game/cardArt.js';

export default function BattleRecallDock({ cards, onChoose }) {
  const first = useRef(null);
  useLayoutEffect(() => { first.current?.focus({ preventScroll: true }); }, []);

  return <section className="battle-reaction-panel battle-recall-panel" aria-labelledby="battle-recall-title" onKeyDown={(event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onChoose(null);
  }}>
    <div className="reaction-heading">
      <h3 id="battle-recall-title">전술 회수</h3>
      <span>버린 카드에서 한 장을 고르세요.</span>
    </div>
    <div className="recall-options" data-keyboard-group>
      {cards.map((card, index) => <button ref={index === 0 ? first : null} key={card.uid} type="button" className="game-secondary recall-option"
        data-initial-focus={index === 0 ? '' : undefined} onClick={() => onChoose(card.uid)}>
        <img src={cardArtUrl(card.type)} alt="" />
        <span><strong>{CARDS[card.type].name}{card.upgraded && '+'}</strong><small>{describeCard(card)}</small></span>
        <small className="recall-cost">에너지 {CARDS[card.type].cost}</small>
      </button>)}
    </div>
    <button type="button" className="game-secondary recall-skip" onClick={() => onChoose(null)}>넘기기</button>
  </section>;
}
