import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProgress, enemyRage, gameReducer, intentFor, reachableNodes } from '../src/game/engine.js';
import { CARDS, cardDetails } from '../src/game/catalog.js';
import { previewCardPlay } from '../src/game/cardPreview.js';
import { pickQuizAnswer } from '../src/admin/adminEngine.js';
import { validProgress } from '../src/game/storage.js';

function start(seed = 42, tier = 'bronze') {
  const p = gameReducer(emptyProgress(), { type: 'START', tier, seed });
  return gameReducer(p, { type: 'SELECT_NODE', id: reachableNodes(p.run)[0].id });
}
function select(p, type) {
  const card = p.run.deck.find((c) => c.type === type);
  // Arrange a known hand while preserving the full deck partition.
  const b = p.run.battle;
  for (const pile of ['hand', 'draw', 'discard', 'exhaust']) b[pile] = b[pile].filter((uid) => uid !== card.uid);
  b.hand.push(card.uid);
  return gameReducer(p, { type: 'SELECT_CARD', uid: card.uid });
}
function answer(p, correct = true) {
  const question = p.run.battle.pending.question;
  const choice = pickQuizAnswer(question, p.wordbooks, correct);
  return gameReducer(p, { type: 'ANSWER', id: question.id, answer: choice });
}

function battleWithCard(type, upgraded = false) {
  const progress = start(42);
  const run = progress.run;
  const card = { type, upgraded, uid: `card-${run.nextCard++}` };
  run.deck.push(card);
  run.battle.draw.push(card.uid);
  return { progress, card };
}

test('each new adventure deals one basic parry in its starting deck and reserves the stronger form for card offers', () => {
  for (const challenge of [false, true]) {
    const p = gameReducer(emptyProgress(), { type: 'START', tier: 'bronze', seed: 1, challenge });
    const cards = p.run.deck.map(({ type }) => type);
    assert.equal(cards.length, 12);
    assert.equal(cards.filter((type) => type === 'parry').length, 1);
    assert.equal(cards.includes('counterParry'), false);
  }
  assert.equal(CARDS.parry.starterOnly, true);
  assert.equal(CARDS.counterParry.starterOnly, undefined);
});

test('advanced parry counters once after the enemy attack and a saved lethal counter awards victory once', () => {
  const { progress } = battleWithCard('counterParry');
  const b = progress.run.battle;
  Object.assign(b.enemy, { type: 'hound', strength: 1 });
  b.block = 0;
  const ready = gameReducer(answer(select(progress, 'counterParry')), { type: 'ACK' });
  assert.equal(ready.run.battle.armedCounter, 8);

  const missed = gameReducer(ready, { type: 'END_TURN', turn: 1, parry: false });
  assert.equal(missed.run.battle.counterPending, undefined);
  const fatal = structuredClone(ready);
  fatal.run.hp = 3;
  assert.equal(gameReducer(fatal, { type: 'END_TURN', turn: 1, parry: true }).run.result.won, false);

  const lethal = structuredClone(ready);
  lethal.run.battle.enemy.hp = 7;
  const queued = JSON.parse(JSON.stringify(gameReducer(lethal, { type: 'END_TURN', turn: 1, parry: true })));
  assert.ok(validProgress(queued));
  assert.deepEqual(queued.run.battle.effect.impacts, [0, 0, 4]);
  assert.equal(queued.run.battle.enemy.hp, 7);
  assert.equal(queued.run.battle.counterPending, 8);
  assert.strictEqual(gameReducer(queued, { type: 'END_TURN' }), queued);

  const action = { type: 'RESOLVE_PARRY_COUNTER', effectId: queued.run.battle.effect.id };
  const hit = gameReducer(queued, action);
  assert.equal(hit.run.battle.enemy.hp, 0);
  assert.equal(hit.run.battle.effect.amount, 7);
  assert.equal(hit.run.battle.energy, 4);
  assert.equal(hit.run.battle.counterPending, undefined);
  assert.equal(hit.run.battle.effect.parryCounter, true);
  assert.ok(validProgress(hit));
  assert.strictEqual(gameReducer(hit, action), hit);

  const claim = { ...action, effectId: hit.run.battle.effect.id };
  const victory = gameReducer(JSON.parse(JSON.stringify(hit)), claim);
  assert.equal(victory.run.phase, 'reward');
  assert.equal(victory.run.fights, 1);
  assert.strictEqual(gameReducer(victory, claim), victory);
});

test('pierce ignores enemy block while a cadence hit still uses that block', () => {
  const { progress, card } = battleWithCard('pierce');
  const b = progress.run.battle;
  b.enemy.block = 13;
  b.streak = 2;
  progress.run.relics.push({ id: 'cadence', level: 1 });
  const preview = previewCardPlay(progress.run, card);
  assert.equal(preview.hpDamage, 7);
  assert.equal(preview.enemyBlockAfter, 7);
  const result = answer(select(progress, 'pierce'));
  assert.equal(result.run.battle.enemy.hp, preview.enemyHpAfter);
  assert.equal(result.run.battle.enemy.block, preview.enemyBlockAfter);
  assert.deepEqual(result.run.battle.effect.impacts, [7]);
});

test('brace and reprieve apply their situational bonuses with the same numbers as the preview', () => {
  for (const step of [0, 1, 2]) {
    const { progress, card } = battleWithCard('brace', true);
    const b = progress.run.battle;
    Object.assign(b.enemy, { type: 'hound', step });
    const preview = previewCardPlay(progress.run, card);
    assert.equal(preview.blockGain, step === 0 ? 17 : 10); // Multi-hit, wait, then a single hit.
    assert.equal(answer(select(progress, 'brace')).run.battle.block, preview.playerBlockAfter);
  }
  for (const hp of [36, 37]) {
    const { progress, card } = battleWithCard('reprieve');
    progress.run.hp = hp;
    const preview = previewCardPlay(progress.run, card);
    assert.equal(preview.healGain, hp === 36 ? 10 : 5);
    assert.equal(answer(select(progress, 'reprieve')).run.hp, preview.playerHpAfter);
  }
});

test('recall restores a selected upgraded card once after save and keeps the rest of the battle unchanged', () => {
  let { progress, card } = battleWithCard('recall');
  const emptyDiscard = answer(select(structuredClone(progress), 'recall'));
  assert.equal(emptyDiscard.run.battle.recall, undefined);
  const spent = progress.run.deck.find(({ type }) => type === 'strike');
  spent.upgraded = true;
  progress = gameReducer(answer(select(progress, 'strike')), { type: 'ACK' });
  progress = answer(select(progress, 'recall'));
  assert.strictEqual(gameReducer(progress, { type: 'RECOVER_CARD', effectId: progress.run.battle.effect.id, uid: spent.uid }), progress);
  progress = gameReducer(progress, { type: 'ACK' });
  progress = JSON.parse(JSON.stringify(progress));
  assert.equal(validProgress(progress), true);
  const before = progress.run.battle;
  const action = { type: 'RECOVER_CARD', effectId: before.effect.id, uid: spent.uid };
  assert.strictEqual(gameReducer(progress, { ...action, uid: card.uid }), progress);
  assert.strictEqual(gameReducer(progress, { ...action, effectId: before.effect.id - 1 }), progress);
  assert.strictEqual(gameReducer(progress, { type: 'END_TURN' }), progress);
  const skipped = gameReducer(progress, { ...action, uid: null });
  assert.deepEqual(skipped.run.battle.discard, before.discard);
  assert.equal(skipped.run.battle.recall, undefined);
  const recovered = gameReducer(progress, action);
  assert.equal(recovered.run.battle.recall, undefined);
  assert.equal(recovered.run.battle.hand.at(-1), spent.uid);
  assert.equal(recovered.run.deck.find(({ uid }) => uid === spent.uid).upgraded, true);
  assert.equal(recovered.run.battle.energy, before.energy);
  assert.equal(recovered.run.battle.focus, 1);
  assert.strictEqual(gameReducer(recovered, action), recovered);
  assert.equal(validProgress(recovered), true);
});

test('challenge mode preserves quiz selection across reload and its announced rage matches real damage', () => {
  const startMode = (challenge) => {
    const p = gameReducer(emptyProgress(), { type: 'START', tier: 'silver', scope: 'tier', seed: 1, challenge });
    return gameReducer(p, { type: 'SELECT_NODE', id: reachableNodes(p.run)[0].id });
  };
  const normal = startMode(false);
  let challenge = startMode(true);
  assert.equal(normal.run.challenge, undefined);
  assert.equal(challenge.run.battle.enemy.type, normal.run.battle.enemy.type);
  assert.equal(challenge.run.battle.enemy.maxHp, Math.round(normal.run.battle.enemy.maxHp * 1.2));
  assert.equal(challenge.run.deck.length, normal.run.deck.length);
  assert.deepEqual(select(structuredClone(challenge), 'strike').run.battle.pending.question,
    select(structuredClone(normal), 'strike').run.battle.pending.question);

  for (let turn = 1; turn <= 2; turn++) {
    assert.equal(enemyRage(challenge.run.battle.enemy), 0);
    challenge = gameReducer(challenge, { type: 'END_TURN' });
  }
  challenge = JSON.parse(JSON.stringify(challenge));
  assert.equal(validProgress(challenge), true);
  assert.equal(validProgress(JSON.parse(JSON.stringify(normal))), true);
  assert.equal(challenge.run.quizScope, 'tier');
  assert.equal(challenge.run.battle.turn, 3);
  assert.equal(enemyRage(challenge.run.battle.enemy), 4);
  challenge = gameReducer(challenge, { type: 'END_TURN' });
  assert.equal(intentFor(challenge.run.battle.enemy).value, 21); // Charge announces the boosted strike.
  challenge = gameReducer(challenge, { type: 'END_TURN' });
  assert.equal(intentFor(challenge.run.battle.enemy).value, 21);
  const before = challenge.run.hp;
  challenge = gameReducer(challenge, { type: 'END_TURN' });
  assert.equal(before - challenge.run.hp, 21);
  assert.equal(enemyRage({ ...challenge.run.battle.enemy, step: 30 }), 12);
});

test('only the challenge boss loses its charged attack after 12 actual HP damage that turn', () => {
  const prepare = (challenge) => {
    let p = gameReducer(emptyProgress(), { type: 'START', tier: 'bronze', seed: 1, challenge });
    p = gameReducer(p, { type: 'SELECT_NODE', id: reachableNodes(p.run)[0].id });
    Object.assign(p.run.battle.enemy, { type: 'boss', step: 3, block: 0 });
    p.run.battle.turn = 4;
    return p;
  };
  const play = (p, type, correct = true) => gameReducer(answer(select(p, type), correct), { type: 'ACK' });
  let p = prepare(true);
  assert.equal(intentFor(p.run.battle.enemy).interruptTarget, 12);
  p = gameReducer(p, { type: 'END_TURN', turn: 4 });
  assert.equal(intentFor(p.run.battle.enemy).interruptRemaining, 12);

  p.run.battle.enemy.block = 5;
  p = play(p, 'strike');
  assert.equal(p.run.battle.enemy.interruptDamage, 3, 'absorbed damage does not count');
  const preview = previewCardPlay(p.run, p.run.deck.find(({ type }) => type === 'twin'));
  assert.equal(preview.hpDamage, 10);
  assert.equal(preview.nextIntent.interrupted, true);
  const missed = play(structuredClone(p), 'twin', false);
  assert.equal(intentFor(missed.run.battle.enemy).interruptRemaining, 9);
  const hit = gameReducer(missed, { type: 'END_TURN', turn: 5 });
  assert.equal(hit.run.battle.effect.kind, 'hurt');

  p = JSON.parse(JSON.stringify(play(p, 'twin')));
  assert.equal(validProgress(p), true);
  assert.equal(p.run.battle.enemy.interruptDamage, 12);
  assert.equal(intentFor(p.run.battle.enemy).interrupted, true);
  p.run.battle.parry = 1;
  const after = gameReducer(p, { type: 'END_TURN', turn: 5, parry: true });
  assert.equal(after.run.hp, p.run.hp);
  assert.equal(after.run.battle.energy, 3);
  assert.equal(after.run.battle.enemy.interruptDamage, undefined);
  assert.equal(intentFor(after.run.battle.enemy).kind, 'attack');
  assert.equal(gameReducer(after, { type: 'END_TURN', turn: 5 }), after);

  let normal = prepare(false);
  assert.equal(intentFor(normal.run.battle.enemy).interruptTarget, undefined);
  normal = gameReducer(normal, { type: 'END_TURN', turn: 4 });
  normal = play(normal, 'heavy');
  assert.equal(intentFor(normal.run.battle.enemy).kind, 'attack');
  assert.equal(normal.run.battle.enemy.interruptDamage, undefined);
  assert.equal(intentFor({ ...p.run.battle.enemy, type: 'ravager', step: 1 }).kind, 'attack');
});

test('the two new starter skills preview and apply defense, focus, damage and weak in succession', () => {
  let p = gameReducer(emptyProgress(), { type: 'START', tier: 'bronze', seed: 1, challenge: true });
  p = gameReducer(p, { type: 'SELECT_NODE', id: reachableNodes(p.run)[0].id });
  const defense = p.run.deck.find(({ type }) => type === 'bulwark');
  const attack = p.run.deck.find(({ type }) => type === 'riposte');
  const previewDefense = previewCardPlay(p.run, defense);
  assert.equal(previewDefense.blockGain, 7);
  assert.equal(previewDefense.focusGain, 2);
  p = answer(select(p, defense.type));
  assert.equal(p.run.battle.block, previewDefense.playerBlockAfter);
  assert.equal(p.run.battle.focus, previewDefense.focusGain);
  p = gameReducer(p, { type: 'ACK' });

  const previewAttack = previewCardPlay(p.run, attack);
  assert.equal(previewAttack.hpDamage, 8);
  assert.equal(previewAttack.weakGain, 3);
  p = answer(select(p, attack.type));
  assert.equal(p.run.battle.enemy.hp, previewAttack.enemyHpAfter);
  assert.equal(p.run.battle.enemy.weak, previewAttack.weakGain);
  assert.equal(p.run.battle.focus, 0);
  assert.equal(validProgress(JSON.parse(JSON.stringify(p))), true);
});

test('parry consumes one preparation, spares block on the first hit, and cannot resolve a stale turn', () => {
  let p = gameReducer(emptyProgress(), { type: 'START', tier: 'bronze', seed: 1, challenge: true });
  p = gameReducer(p, { type: 'SELECT_NODE', id: reachableNodes(p.run)[0].id });
  Object.assign(p.run.battle.enemy, { type: 'hound', strength: 1 });
  p.run.battle.block = 0;
  const withoutPreparation = gameReducer(p, { type: 'END_TURN', turn: 1, parry: true });
  assert.deepEqual(withoutPreparation.run.battle.effect.impacts, [4, 4, 4]);
  assert.equal(withoutPreparation.run.battle.energy, 3);

  p = answer(select(p, 'parry'));
  p = gameReducer(p, { type: 'ACK' });
  p = JSON.parse(JSON.stringify(p));
  assert.equal(validProgress(p), true);
  assert.equal(p.run.battle.parry, 1);
  const missed = gameReducer(p, { type: 'END_TURN', turn: 1, parry: false });
  assert.deepEqual(missed.run.battle.effect.impacts, [1, 4, 4]);
  assert.equal(missed.run.battle.energy, 3);

  const action = { type: 'END_TURN', turn: 1, parry: true };
  const parried = gameReducer(p, action);
  assert.deepEqual(parried.run.battle.effect.impacts, [0, 1, 4]);
  assert.equal(parried.run.battle.effect.parried, true);
  assert.equal(parried.run.hp, p.run.hp - 5);
  assert.equal(parried.run.battle.energy, 4);
  assert.equal(parried.run.battle.parry, undefined);
  assert.equal(validProgress(parried), true);
  assert.strictEqual(gameReducer(parried, action), parried);
});

test('tactics selects guard or extra draw and gives the draw automatically when the enemy does not attack', () => {
  let p = gameReducer(emptyProgress(), { type: 'START', tier: 'bronze', seed: 1, challenge: true });
  p = gameReducer(p, { type: 'SELECT_NODE', id: reachableNodes(p.run)[0].id });
  Object.assign(p.run.battle.enemy, { type: 'hound', strength: 1 });
  p.run.battle.block = 0;
  p.run.battle.focus = 2;
  p = answer(select(p, 'tactics'));
  p = gameReducer(p, { type: 'ACK' });
  assert.equal(p.run.battle.tactics, 1);
  assert.equal(p.run.battle.focus, 2);

  const guard = gameReducer(p, { type: 'END_TURN', turn: 1, tactics: 'guard' });
  const draw = gameReducer(p, { type: 'END_TURN', turn: 1, tactics: 'draw' });
  assert.deepEqual(guard.run.battle.effect.impacts, [0, 0, 4]);
  assert.deepEqual(draw.run.battle.effect.impacts, [4, 4, 4]);
  assert.equal(guard.run.battle.hand.length, 5);
  assert.equal(draw.run.battle.hand.length, 7);
  assert.equal(draw.run.battle.tactics, undefined);
  p.run.battle.enemy.step = 1; // The hound waits on this step.
  const safe = gameReducer(p, { type: 'END_TURN' });
  assert.equal(safe.run.battle.hand.length, 7);
  assert.equal(safe.run.hp, p.run.hp);
  assert.equal(validProgress(safe), true);
});

test('card selection spends energy once, locks turn and persists an unanswered quiz', () => {
  const p = select(start(), 'strike');
  assert.equal(p.run.battle.energy, 2);
  assert.ok(p.run.battle.pending);
  assert.ok(validProgress(p));
  assert.strictEqual(gameReducer(p, { type: 'END_TURN' }), p);
  assert.strictEqual(gameReducer(p, { type: 'SELECT_CARD', uid: p.run.battle.hand[0] }), p);
  assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
});

test('correct answer deals damage once, wrong answer consumes card and records weakness', () => {
  const selected = select(start(), 'strike');
  const enemyHp = selected.run.battle.enemy.hp;
  const p = answer(selected);
  assert.equal(p.run.battle.enemy.hp, enemyHp - 8);
  assert.equal(p.learning.attempts, 1);
  assert.ok(validProgress(p));
  const f = p.run.battle.feedback;
  assert.strictEqual(gameReducer(p, { type: 'ANSWER', id: f.question.id, answer: f.answer }), p);
  const wrong = answer(select(start(), 'strike'), false);
  assert.equal(wrong.run.battle.enemy.hp, enemyHp);
  assert.equal(wrong.run.battle.energy, 2);
  assert.equal(wrong.run.battle.discard.length, 1);
  assert.equal(wrong.learning.entries[wrong.run.battle.feedback.question.id].active, true);
});

test('insufficient energy and invalid answer cannot consume cards or advance the quiz', () => {
  const p = start();
  p.run.battle.energy = 0;
  const card = p.run.deck.find((c) => p.run.battle.hand.includes(c.uid) && CARDS[c.type].cost > 0);
  assert.strictEqual(gameReducer(p, { type: 'SELECT_CARD', uid: card.uid }), p);
  const selected = select(start(), 'guard');
  assert.strictEqual(gameReducer(selected, { type: 'ANSWER', id: selected.run.battle.pending.question.id, answer: '' }), selected);
});

test('enemy intent matches attack resolution, block expires and energy/draw reset', () => {
  let p = start();
  p.run.battle.enemy = { type: 'crawler', hp: 36, maxHp: 36, block: 0, strength: 2, weak: 1, step: 0 };
  p.run.battle.block = 3;
  const value = intentFor(p.run.battle.enemy).value;
  assert.equal(value, 6);
  p = gameReducer(p, { type: 'END_TURN' });
  assert.equal(p.run.hp, 69);
  assert.equal(p.run.battle.block, 0);
  assert.equal(p.run.battle.enemy.weak, 0);
  assert.equal(p.run.battle.energy, 3);
  assert.equal(p.run.battle.hand.length, 5);
  assert.ok(validProgress(p));
});

test('all monster behaviors have deterministic, advertised effects', () => {
  for (const [type, step, kind] of [['sentinel', 0, 'block'], ['ember', 0, 'buff'], ['ravager', 0, 'charge']]) {
    const p = start();
    Object.assign(p.run.battle.enemy, { type, step, strength: 0 });
    const intent = intentFor(p.run.battle.enemy);
    assert.equal(intent.kind, kind);
    const after = gameReducer(p, { type: 'END_TURN' });
    assert.equal(after.run.hp, p.run.hp);
    if (kind === 'block') assert.equal(after.run.battle.enemy.block, intent.value);
    if (kind === 'buff') assert.equal(after.run.battle.enemy.strength, intent.value);
  }
});

test('multi-hit, first attack and focus synergies apply once with persistent strength', () => {
  let p = start();
  p.run.relics.push({ id: 'echo', level: 1 }, { id: 'whetstone', level: 1 });
  p.run.battle.enemy.hp = p.run.battle.enemy.maxHp = 200;
  p.run.battle.strength = 2;
  p.run.battle.focus = 3;
  p = answer(select(p, 'twin'));
  assert.equal(p.run.battle.enemy.hp, 200 - (5 + 2 + 3 + 4) * 2 - 3);
  assert.equal(p.run.battle.focus, 0);
  assert.equal(p.run.battle.firstAttack, false);
});

test('floating amount includes focus exactly as applied to block, heal, strength and weak', () => {
  // Played focus card: its own amount stays the raw focus value.
  let p = answer(select(start(), 'focus'));
  assert.equal(p.run.battle.focus, 5);
  assert.equal(p.run.battle.effect.amount, 5);
  let block = p.run.battle.block; // Starting relic block is not part of the card's amount.
  p = answer(select(gameReducer(p, { type: 'ACK' }), 'guard'));
  assert.equal(p.run.battle.block - block, 9 + 5);
  assert.equal(p.run.battle.effect.amount, 14);
  assert.equal(p.run.battle.focus, 0);

  // Reported repro: bronze seed 42, focus then heal below the cap.
  p = start();
  p.run.hp = 50;
  p = answer(select(gameReducer(answer(select(p, 'focus')), { type: 'ACK' }), 'heal'));
  assert.equal(p.run.hp, 64);
  assert.equal(p.run.battle.effect.kind, 'heal');
  assert.equal(p.run.battle.effect.amount, 14);
  assert.match(p.run.battle.log[0], /HP 회복 14$/);

  // Heal capped by max HP: the amount is the HP actually gained, like damage dealt.
  p = start();
  p.run.hp = p.run.maxHp - 3;
  p.run.battle.focus = 5;
  p = answer(select(p, 'heal'));
  assert.equal(p.run.hp, p.run.maxHp);
  assert.equal(p.run.battle.effect.amount, 3);
  assert.match(p.run.battle.log[0], /HP 회복 3$/);

  p = start();
  p.run.battle.focus = 5;
  p = answer(select(p, 'empower'));
  assert.equal(p.run.battle.strength, 2 + 5);
  assert.equal(p.run.battle.effect.amount, 7);

  p = start();
  p.run.battle.focus = 5;
  p = answer(select(p, 'weaken'));
  assert.equal(p.run.battle.enemy.weak, 2 + 5);
  assert.equal(p.run.battle.effect.amount, 7);

  // Block + strength card keeps block as the shown value; focus applies to both stats.
  p = start();
  p.run.deck.push({ uid: `card-${p.run.nextCard++}`, type: 'oath', upgraded: false });
  p.run.battle.focus = 5;
  block = p.run.battle.block;
  p = answer(select(p, 'oath'));
  assert.equal(p.run.battle.block - block, 8 + 5);
  assert.equal(p.run.battle.strength, 3 + 5);
  assert.equal(p.run.battle.effect.amount, 13);

  // No focus: unchanged raw values.
  p = answer(select(start(), 'guard'));
  assert.equal(p.run.battle.effect.amount, 9);
  assert.ok(validProgress(p));
});

test('healing/exhaust and first skill energy relic cannot be farmed', () => {
  let p = start();
  p.run.relics.push({ id: 'spring', level: 2 });
  p.run.hp = 70;
  p = answer(select(p, 'heal'));
  assert.equal(p.run.hp, 72);
  assert.equal(p.run.battle.energy, 3);
  assert.equal(p.run.battle.exhaust.length, 1);
  p = gameReducer(p, { type: 'ACK' });
  p = answer(select(p, 'guard'));
  assert.equal(p.run.battle.energy, 2);
  assert.ok(validProgress(p));
});

test('three correct answers trigger cadence; a wrong answer breaks the streak', () => {
  let p = start();
  p.run.relics.push({ id: 'cadence', level: 1 });
  p.run.battle.enemy.hp = p.run.battle.enemy.maxHp = 100;
  p.run.battle.streak = 2;
  p = answer(select(p, 'guard'));
  assert.equal(p.run.battle.enemy.hp, 94);
  p = gameReducer(p, { type: 'ACK' });
  p = answer(select(p, 'strike'), false);
  assert.equal(p.run.battle.streak, 0);
});

test('defeat resets temporary deck/relics, keeps learning and leaves clear records intact', () => {
  let p = answer(select(start(), 'guard'), false);
  p = gameReducer(p, { type: 'ACK' });
  p.run.hp = 1;
  p.run.battle.block = 0;
  Object.assign(p.run.battle.enemy, { type: 'crawler', step: 0 });
  const records = structuredClone(p.learning);
  p = gameReducer(p, { type: 'END_TURN' });
  assert.equal(p.run.phase, 'result');
  assert.equal(p.run.result.won, false);
  assert.deepEqual(p.learning, records);
  assert.deepEqual(p.run.deck, []);
  assert.deepEqual(p.run.relics, []);
  assert.ok(validProgress(p));
});

test('new adventures retain learning and preserve cumulative tier meaning', () => {
  let p = answer(select(start(), 'strike'), false);
  const records = p.learning.entries;
  p.learning.clears.platinum = 1; // Existing higher-tier clears remain honored.
  p = gameReducer(p, { type: 'START', tier: 'master', seed: 7 });
  assert.deepEqual(p.learning.entries, records);
  assert.equal(p.learning.runs, 2);
  assert.equal(p.run.deck.length, 12);
  assert.equal(cardDetails(p.run.deck[0]).damage, 8);
  assert.ok(validProgress(p));
});
