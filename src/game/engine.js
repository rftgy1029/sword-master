import { CARDS, MONSTERS, NORMAL_MONSTERS, PARRY_ENERGY, RELICS, cardDetails, tacticsOptions } from './catalog.js';
import { random, shuffle } from './random.js';
import { buildDungeonMap, routeLinked } from './dungeonMap.js';
import { acceptsAnswer, isCorrectAnswer, makeMatchingQuestion, makeQuestion, matchingSources, nextQuestion, questionById, wordHistoryKey } from './quiz.js';
import { validWordbooks } from './wordbooks.js';
import { TIERS } from '../vocabulary.js';

export function emptyProgress() {
  return { version: 1, run: null, review: null, learning: { entries: {}, attempts: 0, correct: 0, runs: 0, clears: {}, unlocked: [] } };
}
const relicLevel = (run, id) => run.relics.find((r) => r.id === id)?.level ?? 0;
const rng = (run) => () => random(run);
const pick = (run, items) => items[Math.floor(random(run) * items.length)];
const activeBattle = (run) => run?.phase === 'battle' && run.battle.enemy.hp > 0 &&
  !run.battle.pending && !run.battle.feedback && !run.battle.recall && !run.battle.counterPending;
// Each special format gets one draw out of twelve; the other draws use the base quiz.
const SPECIAL_QUIZ_FORMATS = ['sentence', 'spelling', 'phrase'];
export const CHALLENGE_RULES = Object.freeze({ extraHp: 20, rageInterval: 2, rageBonus: 4, maxRage: 12, bossInterruptDamage: 12 });

export function enemyRage(enemy, step = enemy.step) {
  const { rageInterval, rageBonus, maxRage } = CHALLENGE_RULES;
  return enemy.challenge ? Math.min(maxRage, Math.floor(step / rageInterval) * rageBonus) : 0;
}

// 방 배치·갈림길 규칙은 dungeonMap.js가 정한다(같은 시드 → 같은 지도).
export function generateMap(run) {
  return buildDungeonMap(rng(run));
}

function addCard(run, type) {
  const card = { uid: `card-${run.nextCard++}`, type, upgraded: false };
  run.deck.push(card);
  return card;
}

function createRun(tier, seed, quizScope, challenge) {
  const run = { tier, rng: seed >>> 0, seed: seed >>> 0, phase: 'map', floor: -1, lane: 1, visited: [],
    hp: 72, maxHp: 72, gold: 35, deck: [], relics: [{ id: 'bastion', level: 1 }], nextCard: 0,
    battle: null, reward: null, service: null, result: null, fights: 0, answers: 0, correct: 0, encounterHistory: [],
    quizScope, quizHistory: {}, ...(challenge && { challenge: true }) };
  const starter = ['strike', challenge ? 'riposte' : 'strike', 'strike', 'guard', challenge ? 'bulwark' : 'parry',
    'heavy', 'twin', 'heal', 'empower', challenge ? 'parry' : 'weaken', 'focus', challenge ? 'tactics' : 'flow'];
  for (const type of starter) addCard(run, type);
  run.map = generateMap(run);
  return run;
}

/** 현재 위치(입구 포함). 새 지도는 저장된 길(next), 이전 저장은 옆 칸 이동 규칙으로 이어진다. */
export function currentRoute(run) {
  return run.floor < 0 ? { floor: -1, lane: run.lane } : run.map[run.floor].find((node) => node.lane === run.lane);
}

export function reachableNodes(run) {
  if (run?.phase !== 'map') return [];
  const here = currentRoute(run);
  return here ? (run.map[run.floor + 1] ?? []).filter((node) => routeLinked(here, node)) : [];
}

export function bossInterruptRemaining(enemy, damage = 0) {
  if (!enemy.challenge || enemy.type !== 'boss') return null;
  const { pattern } = MONSTERS.boss;
  const index = enemy.step % pattern.length;
  const previous = pattern[(index + pattern.length - 1) % pattern.length];
  if (pattern[index].kind !== 'attack' || previous.kind !== 'charge') return null;
  return Math.max(0, CHALLENGE_RULES.bossInterruptDamage - (enemy.interruptDamage ?? 0) - damage);
}

export function intentFor(enemy, damage = 0) {
  const base = MONSTERS[enemy.type].pattern[enemy.step % MONSTERS[enemy.type].pattern.length];
  const interruptRemaining = bossInterruptRemaining(enemy, damage);
  if (interruptRemaining === 0) return { kind: 'wait', value: 0, interrupted: true, label: '강타 저지 · 공격하지 않음' };
  if (base.kind === 'charge' && enemy.type === 'boss' && enemy.challenge) {
    const value = base.value + enemyRage(enemy, enemy.step + 1);
    return { ...base, value, label: `강타 준비 · 다음 턴 피해 ${CHALLENGE_RULES.bossInterruptDamage}로 저지`,
      interruptTarget: CHALLENGE_RULES.bossInterruptDamage };
  }
  let value = base.value;
  if (base.kind === 'attack') value = Math.floor((value + enemy.strength + enemyRage(enemy)) * (enemy.weak > 0 ? .75 : 1));
  if (base.kind === 'charge') value += enemyRage(enemy, enemy.step + 1);
  const labels = { attack: `공격 ${value}${base.hits ? ` × ${base.hits}회` : ''}`, block: `방어 ${value} 획득`, buff: `힘 +${value}`, charge: `강타 준비 · 다음 행동에 기본 피해 ${value}`, wait: '숨 고르기 · 이번 행동은 공격하지 않음' };
  return { ...base, value, label: labels[base.kind], ...(interruptRemaining === null ? {} : { interruptRemaining }) };
}

export function situationalCardBonuses(run, card, hp = run.hp) {
  const intent = card.multiBlock ? intentFor(run.battle.enemy) : null;
  return {
    block: intent?.kind === 'attack' && intent.hits > 1 ? card.multiBlock : 0,
    heal: card.crisisHeal && hp * 2 <= run.maxHp ? card.crisisHeal : 0,
  };
}

export function enemyDamageImpacts(intent, block, parried = false) {
  return Array.from({ length: intent.hits ?? 1 }, (_, hit) => {
    if (parried && hit === 0) return 0;
    const absorbed = Math.min(block, intent.value);
    block -= absorbed;
    return intent.value - absorbed;
  });
}

export function resolveTurnReaction(battle, intent, action) {
  const attacking = intent.kind === 'attack';
  const parry = battle.parry && attacking ? (action.parry === true ? 'success' : 'miss') : null;
  const tactics = battle.tactics ? tacticsOptions(battle.tactics) : null;
  const guard = tactics && attacking && action.tactics !== 'draw' ? tactics.block : 0;
  const draw = tactics && !guard ? tactics.draw : 0;
  const counterDamage = parry === 'success' ? battle.armedCounter ?? 0 : 0;
  return { parry, guard, draw, counterDamage };
}

export function enemyAttackCue(enemy, intent = intentFor(enemy)) {
  const { pattern } = MONSTERS[enemy.type];
  const previous = pattern[(enemy.step + pattern.length - 1) % pattern.length];
  return { heavy: enemy.step > 0 && previous.kind === 'charge', raw: intent.value };
}

function drawCards(run, count) {
  const b = run.battle;
  for (let i = 0; i < count && b.hand.length < 10; i++) {
    if (!b.draw.length) {
      b.draw = shuffle(b.discard, rng(run));
      b.discard = [];
    }
    if (!b.draw.length) break;
    b.hand.push(b.draw.pop());
  }
}

export function chooseEncounter(run, type) {
  const pool = type === 'boss' ? ['boss'] : type === 'elite' ? ['ravager', 'watcher'] : NORMAL_MONSTERS;
  const history = run.encounterHistory ?? [];
  const unseen = pool.filter((id) => !history.includes(id));
  const choices = unseen.length ? unseen : pool.filter((id) => id !== history.at(-1));
  const selected = pick(run, choices.length ? choices : pool);
  run.encounterHistory = [...history, selected].slice(-32);
  return selected;
}

function startBattle(run, type) {
  const monsterType = chooseEncounter(run, type);
  const monster = MONSTERS[monsterType];
  const baseHp = monster.hp + (type === 'boss' ? 0 : run.floor * 2);
  const maxHp = run.challenge ? baseHp + Math.round(baseHp * CHALLENGE_RULES.extraHp / 100) : baseHp;
  run.phase = 'battle';
  if (type === 'boss' && relicLevel(run, 'hearth')) run.hp = Math.min(run.maxHp, run.hp + (relicLevel(run, 'hearth') === 1 ? 16 : 26));
  run.battle = { enemy: { type: monsterType, hp: maxHp, maxHp, block: 0, strength: Math.floor(run.floor / 3), weak: 0, step: 0,
    ...(run.challenge && { challenge: true }) },
    turn: 1, energy: 3, block: relicLevel(run, 'bastion') ? (relicLevel(run, 'bastion') === 1 ? 6 : 10) : 0,
    strength: 0, focus: 0, hand: [], draw: shuffle(run.deck.map((c) => c.uid), rng(run)), discard: [], exhaust: [],
    pending: null, feedback: null, used: [], streak: 0, firstAttack: true, springUsed: false,
    log: ['전투 시작 · 카드를 선택하고 단어의 힘을 깨우세요.'], effect: { id: 0, kind: 'start', amount: 0 } };
  drawCards(run, 5);
}

function damageEnemy(run, amount, ignoresBlock = false) {
  const enemy = run.battle.enemy;
  const absorbed = ignoresBlock ? 0 : Math.min(enemy.block, amount);
  enemy.block -= absorbed;
  const dealt = Math.min(enemy.hp, amount - absorbed);
  enemy.hp -= dealt;
  const remaining = bossInterruptRemaining(enemy);
  if (dealt > 0 && remaining > 0) {
    enemy.interruptDamage = (enemy.interruptDamage ?? 0) + Math.min(dealt, remaining);
  }
  return dealt;
}

function applyCard(run, card) {
  const b = run.battle;
  const c = cardDetails(card);
  const bonuses = situationalCardBonuses(run, c);
  const usesFocus = !c.focus && c.reaction !== 'tactics';
  const focus = usesFocus ? b.focus : 0;
  if (usesFocus) b.focus = 0;
  let damage = 0;
  const impacts = [];
  if (c.damage) {
    const first = b.firstAttack && relicLevel(run, 'whetstone') ? (relicLevel(run, 'whetstone') === 1 ? 4 : 7) : 0;
    for (let i = 0; i < (c.hits ?? 1); i++) {
      const echo = i > 0 && relicLevel(run, 'echo') ? (relicLevel(run, 'echo') === 1 ? 3 : 5) : 0;
      const dealt = damageEnemy(run, c.damage + b.strength + focus + first + echo, c.ignoresBlock);
      damage += dealt; impacts.push(dealt);
    }
    b.firstAttack = false;
  }
  // Applied values (focus included) for the floating number; the state changes below are the rule.
  const block = c.block && c.block + focus + bonuses.block;
  const strength = c.strength && c.strength + focus;
  const weak = c.weak && c.weak + focus;
  let healed = 0;
  if (c.block) b.block += block;
  if (c.heal) {
    const before = run.hp;
    run.hp = Math.min(run.maxHp, run.hp + c.heal + focus + bonuses.heal);
    healed = run.hp - before; // Like damage dealt: the HP actually gained, capped by max HP.
  }
  if (c.strength) b.strength += strength;
  if (c.weak) b.enemy.weak += weak;
  if (c.focus) b.focus += c.focus;
  if (c.reaction) b[c.reaction] = Math.max(b[c.reaction] ?? 0, card.upgraded ? 2 : 1);
  if (c.counterDamage) b.armedCounter = Math.max(b.armedCounter ?? 0, c.counterDamage);
  if (c.draw) drawCards(run, c.draw);
  if (!c.damage && !b.springUsed && relicLevel(run, 'spring')) {
    b.energy++;
    b.springUsed = true;
    if (relicLevel(run, 'spring') === 2) drawCards(run, 1);
  }
  if (c.recall && b.discard.length && b.hand.length < 10) b.recall = true;
  b.effect = { id: b.effect.id + 1, kind: c.damage ? 'attack' : c.heal ? 'heal' : 'block', amount: damage || block || healed || strength || c.focus || weak,
    cardType: card.type, upgraded: card.upgraded, impacts };
  if (c.reaction === 'parry') return `방어 +${block} · ${c.counterDamage ? '반격 패링' : '패링'} 준비`;
  if (c.reaction === 'tactics') return '전술 선택 준비';
  if (c.recall) return b.recall ? `집중 +${c.focus} · 회수할 카드 선택` : `집중 +${c.focus}`;
  if (c.damage) return `피해 ${damage}${c.ignoresBlock ? ' · 방어 무시' : ''}${weak ? ` · 약화 +${weak}턴` : ''}`;
  if (c.block) return `방어 +${block}${c.focus ? ` · 집중 +${c.focus}` : ''}`;
  return c.heal ? `HP 회복 ${healed}` : '효과 발동';
}

function recordAnswer(progress, question, correct) {
  const entry = progress.learning.entries[question.id] ?? { attempts: 0, correct: 0, wrong: 0, consecutive: 0, active: false };
  entry.attempts++;
  if (correct) {
    entry.correct++;
    entry.consecutive++;
    if (entry.consecutive >= 2) entry.active = false;
    progress.learning.correct++;
  } else {
    entry.wrong++;
    entry.consecutive = 0;
    entry.active = true;
  }
  progress.learning.entries[question.id] = entry;
  progress.learning.attempts++;
}

function cardOffers(run, learning) {
  const available = Object.keys(CARDS).filter((id) => !CARDS[id].starterOnly && (!CARDS[id].unlock || learning.unlocked.includes(id)));
  const pool = [...available, ...available.filter((id) => CARDS[id].rarity === '일반')];
  return [...new Set(shuffle(pool, rng(run)))].slice(0, 3);
}

function relicOffer(run) {
  const unowned = Object.keys(RELICS).filter((id) => !relicLevel(run, id));
  if (unowned.length) return pick(run, unowned);
  return pick(run, run.relics.filter((r) => r.level < 2).map((r) => r.id)) ?? null;
}

function makeReward(progress, nodeType) {
  const run = progress.run;
  const relic = ['elite', 'treasure'].includes(nodeType) ? relicOffer(run) : null;
  const gold = nodeType === 'elite' ? 45 : nodeType === 'treasure' ? 20 : 25;
  run.gold += gold;
  run.reward = { cards: nodeType === 'treasure' ? [] : cardOffers(run, progress.learning), relic, gold,
    cardTaken: nodeType === 'treasure', relicTaken: !relic };
  run.battle = null;
  run.phase = 'reward';
}

function finishRun(progress, won) {
  const run = progress.run;
  const isSchool = TIERS.some((tier) => tier.id === run.tier);
  const unlocked = won && isSchool && !progress.learning.unlocked.includes('oath');
  if (won) {
    const clears = isSchool ? progress.learning.clears : (progress.learning.bookClears ??= {});
    clears[run.tier] = (clears[run.tier] ?? 0) + 1;
    if (unlocked) progress.learning.unlocked.push('oath');
  }
  run.result = { won, cards: run.deck.length, relics: run.relics.length, unlocked };
  run.phase = 'result';
  run.deck = [];
  run.relics = [];
  run.battle = null;
  run.reward = null;
  run.service = null;
}

function finishVictory(progress) {
  const run = progress.run;
  run.fights++;
  const type = run.map[run.floor].find((node) => node.lane === run.lane).type;
  if (type === 'boss') finishRun(progress, true);
  else makeReward(progress, type);
}

// A single pure reducer owns card consumption, quiz resolution, rewards and
// learning records. UI double-clicks and stale actions cannot grant extra effects.
export function gameReducer(current, action, { practice = false } = {}) {
  // Imported books are append-only. Keep their question pools reusable between turns.
  const { wordbooks, ...mutableProgress } = current;
  if (action.type === 'START') {
    const custom = wordbooks?.some((book) => book.id === action.tier);
    if ((!custom && !TIERS.some(({ id }) => id === action.tier)) || !Number.isInteger(action.seed)) return current;
    const next = structuredClone(mutableProgress);
    if (wordbooks) next.wordbooks = wordbooks;
    next.run = createRun(action.tier, action.seed, custom ? undefined : action.scope === 'tier' ? 'tier' : 'cumulative',
      !practice && action.challenge === true);
    next.learning.runs++;
    return next;
  }
  const next = structuredClone(mutableProgress);
  if (wordbooks) next.wordbooks = wordbooks;
  const run = next.run;
  const books = next.wordbooks ?? [];
  if (run && !run.quizHistory) {
    // Older saves only contain the question history of the active battle.
    const used = run.battle?.used ?? [];
    const lastOrder = run.answers + Number(Boolean(run.battle?.pending));
    run.quizHistory = Object.fromEntries(used.map((id, index) => [
      wordHistoryKey(questionById(id, books)),
      { floor: run.floor, order: Math.max(1, lastOrder - used.length + index + 1) },
    ]));
  }
  switch (action.type) {
    case 'ADD_WORDBOOK': {
      const updated = [...books, action.book];
      if (!validWordbooks(updated)) return current;
      next.wordbooks = [...books, structuredClone(action.book)];
      break;
    }
    case 'REVIEW_START': {
      const ids = action.ids ?? [action.id];
      if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
          !ids.every((id) => next.learning.entries[id]?.wrong > 0) || !Number.isInteger(action.seed)) return current;
      const q = questionById(ids[0], books);
      if (!q) return current;
      const source = { rng: action.seed >>> 0 };
      next.review = { question: makeQuestion(q, rng(source)), feedback: null };
      if (ids.length > 1) next.review.session = { ids: [...ids], index: 0 };
      break;
    }
    case 'REVIEW_MATCH_START': {
      const { ids } = action;
      if (!matchingSources(ids, books) || !ids.every((id) => next.learning.entries[id]?.wrong > 0) ||
          !Number.isInteger(action.seed)) return current;
      next.review = { question: makeMatchingQuestion(ids, rng({ rng: action.seed >>> 0 })), feedback: null };
      break;
    }
    case 'REVIEW_ANSWER': {
      const review = next.review;
      if (!review || review.feedback || review.question.id !== action.id || !acceptsAnswer(review.question, action.answer)) return current;
      const correct = isCorrectAnswer(review.question, action.answer, books);
      if (review.question.mode === 'matching') {
        review.question.pairs.forEach((id, index) => recordAnswer(next, { id }, id === action.answer[index]));
      } else {
        recordAnswer(next, review.question, correct);
      }
      review.feedback = { correct, answer: structuredClone(action.answer) };
      break;
    }
    case 'REVIEW_NEXT': {
      const review = next.review;
      if (!review?.feedback || review.question.id !== action.id || !Number.isInteger(action.seed)) return current;
      const session = review.session;
      if (!session || session.index + 1 === session.ids.length) {
        next.review = null;
      } else {
        const q = questionById(session.ids[++session.index], books);
        if (!q) return current;
        review.question = makeQuestion(q, rng({ rng: action.seed >>> 0 }));
        review.feedback = null;
      }
      break;
    }
    case 'REVIEW_CLOSE': next.review = null; break;
    case 'SELECT_NODE': {
      const node = reachableNodes(run).find((n) => n.id === action.id);
      if (!node) return current;
      run.floor = node.floor;
      run.lane = node.lane;
      run.visited.push(node.id);
      if (['battle', 'elite', 'boss'].includes(node.type)) startBattle(run, node.type);
      else if (node.type === 'treasure') makeReward(next, node.type);
      else {
        run.phase = node.type;
        run.battle = null;
        run.service = { stock: node.type === 'forge' ? cardOffers(run, next.learning) : [], bought: false };
      }
      break;
    }
    case 'SELECT_CARD': {
      if (!activeBattle(run)) return current;
      const b = run.battle;
      const card = run.deck.find((c) => c.uid === action.uid);
      if (!card || !b.hand.includes(card.uid) || CARDS[card.type].cost > b.energy) return current;
      const ordinal = run.answers + 1;
      const room = currentRoute(run);
      const nextRandom = rng(run);
      let format;
      if (!practice) {
        if (!b.used.length && ['elite', 'boss'].includes(room.type)) {
          format = 'typing';
        } else if (room.type === 'elite') {
          if (ordinal % 4 === 0) format = ordinal % 8 === 0 ? 'phrase' : 'spelling';
        } else {
          format = SPECIAL_QUIZ_FORMATS[Math.floor(nextRandom() * 12)];
        }
      }
      const written = format === 'sentence' || format === 'typing' ? format : null;
      const formats = format === 'phrase' ? ['phrase', 'spelling'] : format === 'spelling' ? ['spelling', 'phrase'] : [];
      const question = nextQuestion(run.tier, b.used, nextRandom, books, formats, next.learning.entries, {
        scope: run.quizScope ?? 'cumulative',
        history: run.quizHistory,
        floor: run.floor,
        order: ordinal,
        review: Boolean(format) && format !== 'typing',
        written,
      });
      if (!question) return current; // No valid item: never consume a card for a broken question.
      const key = wordHistoryKey(questionById(question.id, books));
      run.quizHistory = { ...run.quizHistory, [key]: { floor: run.floor, order: ordinal } };
      b.energy -= CARDS[card.type].cost;
      b.hand = b.hand.filter((uid) => uid !== card.uid);
      if (question.recycled) b.used = [];
      b.used.push(question.id);
      b.pending = { uid: card.uid, question };
      break;
    }
    case 'ANSWER': {
      const b = run?.battle;
      if (run?.phase !== 'battle' || !b.pending || b.feedback || b.pending.question.id !== action.id || !acceptsAnswer(b.pending.question, action.answer)) return current;
      const { question, uid } = b.pending;
      const card = run.deck.find((c) => c.uid === uid);
      const correct = isCorrectAnswer(question, action.answer, books);
      // Resolve before drawing: consumed cards leave the draw cycle on either answer.
      (CARDS[card.type].exhaust ? b.exhaust : b.discard).push(uid);
      b.pending = null;
      run.answers++;
      if (correct) run.correct++;
      recordAnswer(next, question, correct);
      b.streak = correct ? b.streak + 1 : 0;
      const effect = correct ? applyCard(run, card) : '효과 없음';
      if (!correct) b.effect = { id: b.effect.id + 1, kind: 'miss', amount: 0, cardType: card.type, upgraded: card.upgraded };
      if (correct && b.streak % 3 === 0 && relicLevel(run, 'cadence')) {
        const bonus = damageEnemy(run, relicLevel(run, 'cadence') === 1 ? 6 : 10);
        if (b.effect.kind === 'attack') {
          b.effect.amount += bonus;
          b.effect.impacts[b.effect.impacts.length - 1] += bonus;
        }
      }
      b.feedback = { question, answer: action.answer, correct, cardName: CARDS[card.type].name };
      b.log = [`${CARDS[card.type].name} · ${correct ? effect : '오답 · 에너지와 카드 소비, 효과 없음'}`, ...b.log].slice(0, 5);
      break;
    }
    case 'ACK': {
      if (run?.phase !== 'battle' || !run.battle.feedback) return current;
      run.battle.feedback = null;
      if (run.battle.enemy.hp <= 0) finishVictory(next);
      break;
    }
    case 'RECOVER_CARD': {
      if (run?.phase !== 'battle') return current;
      const b = run.battle;
      if (!b.recall || b.pending || b.feedback || b.enemy.hp === 0 || b.effect.id !== action.effectId) return current;
      if (action.uid !== null) {
        const index = b.discard.indexOf(action.uid);
        if (index < 0 || b.hand.length >= 10) return current;
        const [uid] = b.discard.splice(index, 1);
        b.hand.push(uid);
        const card = run.deck.find((entry) => entry.uid === uid);
        b.log = [`전술 회수 · ${CARDS[card.type].name}${card.upgraded ? '+' : ''} → 손패`, ...b.log].slice(0, 5);
      }
      delete b.recall;
      break;
    }
    case 'END_TURN': {
      if (!activeBattle(run)) return current;
      const b = run.battle;
      if (action.turn !== undefined && action.turn !== b.turn) return current;
      const intent = intentFor(b.enemy);
      const { parry, guard, draw, counterDamage } = resolveTurnReaction(b, intent, action);
      delete b.parry;
      delete b.tactics;
      delete b.armedCounter;
      b.discard.push(...b.hand);
      b.hand = [];
      b.enemy.block = 0;
      if (intent.kind === 'attack') {
        const parried = parry === 'success';
        const impacts = enemyDamageImpacts(intent, b.block + guard, parried);
        const amount = impacts.reduce((total, hit) => total + hit, 0);
        const absorbed = intent.value * (impacts.length - Number(parried)) - amount;
        run.hp = Math.max(0, run.hp - amount);
        const parryText = parried ? '패링 성공 · 첫 타격 무효 · ' : parry ? '패링 실패 · ' : '';
        b.log = [`${parryText}${intent.label} · 방어 ${absorbed} · HP −${amount}`, ...b.log];
        b.effect = { id: b.effect.id + 1, kind: 'hurt', amount, impacts, ...(parried && { parried: true }) };
        if (counterDamage && run.hp > 0) b.counterPending = counterDamage;
      } else if (intent.kind === 'block') b.enemy.block = intent.value;
      else if (intent.kind === 'buff') b.enemy.strength += intent.value;
      if (intent.kind !== 'attack') {
        b.log = [`적 행동 · ${intent.label}`, ...b.log];
        b.effect = { id: b.effect.id + 1, kind: 'enemy', amount: 0, enemyAction: intent.kind };
      }
      if (draw) b.log.unshift(`전술 전환 · 다음 턴 ${draw}장 더 뽑기`);
      if (guard) b.log.unshift(`전술 전환 · 이번 턴 방어 +${guard}`);
      b.log = b.log.slice(0, 5);
      delete b.enemy.interruptDamage;
      b.enemy.step++;
      b.enemy.weak = Math.max(0, b.enemy.weak - 1);
      if (run.hp === 0) finishRun(next, false);
      else {
        b.block = 0;
        b.turn++;
        b.energy = 3 + (parry === 'success' ? PARRY_ENERGY : 0);
        b.springUsed = false;
        drawCards(run, 5 + draw);
      }
      break;
    }
    case 'RESOLVE_PARRY_COUNTER': {
      if (run?.phase !== 'battle') return current;
      const b = run.battle;
      if (b.effect.id !== action.effectId || b.pending || b.feedback) return current;
      if (b.effect.parryCounter && b.enemy.hp === 0) finishVictory(next);
      else if (b.counterPending && b.effect.kind === 'hurt' && b.effect.parried && b.enemy.hp > 0) {
        const amount = damageEnemy(run, b.counterPending);
        delete b.counterPending;
        b.effect = { id: b.effect.id + 1, kind: 'attack', cardType: 'riposte', amount, impacts: [amount], parryCounter: true };
        b.log = [`패링 반격 · 피해 ${amount}`, ...b.log].slice(0, 5);
      } else return current;
      break;
    }
    case 'TAKE_CARD': {
      if (run?.phase !== 'reward' || run.reward.cardTaken || !run.reward.cards.includes(action.card)) return current;
      addCard(run, action.card);
      run.reward.cardTaken = true;
      break;
    }
    case 'SKIP_CARD':
      if (run?.phase !== 'reward' || run.reward.cardTaken) return current;
      run.reward.cardTaken = true;
      break;
    case 'TAKE_RELIC': {
      if (run?.phase !== 'reward' || run.reward.relicTaken || !run.reward.relic) return current;
      const owned = run.relics.find((r) => r.id === run.reward.relic);
      if (owned) owned.level = 2;
      else run.relics.push({ id: run.reward.relic, level: 1 });
      run.reward.relicTaken = true;
      break;
    }
    case 'LEAVE_REWARD':
      if (run?.phase !== 'reward' || !run.reward.cardTaken || !run.reward.relicTaken) return current;
      run.reward = null;
      run.battle = null;
      run.phase = 'map';
      break;
    case 'REST':
      if (run?.phase !== 'rest') return current;
      run.hp = Math.min(run.maxHp, run.hp + 24);
      run.phase = 'map';
      run.service = null;
      break;
    case 'UPGRADE_CARD': {
      if (!['rest', 'forge'].includes(run?.phase)) return current;
      const card = run.deck.find((c) => c.uid === action.uid);
      const price = run.phase === 'rest' ? 0 : 30;
      if (!card || card.upgraded || run.gold < price) return current;
      card.upgraded = true;
      run.gold -= price;
      if (run.phase === 'rest') { run.phase = 'map'; run.service = null; }
      break;
    }
    case 'UPGRADE_RELIC': {
      const relic = run?.relics.find((r) => r.id === action.id);
      if (run?.phase !== 'forge' || !relic || relic.level !== 1 || run.gold < 45) return current;
      relic.level = 2;
      run.gold -= 45;
      break;
    }
    case 'BUY_CARD':
      if (run?.phase !== 'forge' || run.service.bought || run.gold < 35 || !run.service.stock.includes(action.card)) return current;
      run.gold -= 35;
      addCard(run, action.card);
      run.service.bought = true;
      break;
    case 'LEAVE_FORGE':
      if (run?.phase !== 'forge') return current;
      run.phase = 'map';
      run.service = null;
      break;
    default: return current;
  }
  return next;
}
