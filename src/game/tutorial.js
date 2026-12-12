import { emptyProgress, gameReducer, reachableNodes } from './engine.js';

export function shouldOpenTutorialForMenu(menuLabel) {
  return menuLabel === '새 모험';
}

export function practiceBattleReducer(progress, action) {
  return gameReducer(progress, action, { practice: true });
}

export function createPracticeBattle() {
  // Keep the two lesson cards in a fixed order. This seed opens with a two-hit enemy attack.
  const practice = practiceBattleReducer(emptyProgress(), { type: 'START', tier: 'bronze', seed: 180 });
  practice.run.deck = ['strike', 'parry'].map((type) => practice.run.deck.find((card) => card.type === type));
  return practiceBattleReducer(practice, { type: 'SELECT_NODE', id: reachableNodes(practice.run)[0].id });
}
