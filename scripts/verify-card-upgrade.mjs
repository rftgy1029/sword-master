import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mapPaths } from '../src/game/dungeonMap.js';
import { emptyProgress, gameReducer, reachableNodes } from '../src/game/engine.js';
import { PROGRESS_KEY, validProgress } from '../src/game/storage.js';
import { answerBattleQuestion } from './quiz-browser-answers.mjs';
import { skipPatchNotes } from './browser-fixtures.mjs';

const url = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8175/';
const [target, other] = ['card-0', 'card-2'];
const titleReady = (page) => page.locator('.start-screen:not([inert])').waitFor();
const readRun = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).progress.run, PROGRESS_KEY);

function serviceFixture(room) {
  const progress = gameReducer(emptyProgress(), { type: 'START', tier: 'bronze', seed: 7 });
  const path = mapPaths(progress.run.map).find((route) => route[6].type === room);
  const previous = path[5];
  Object.assign(progress.run, { floor: previous.floor, lane: previous.lane, visited: path.slice(0, 6).map((node) => node.id) });
  const fixture = gameReducer(progress, { type: 'SELECT_NODE', id: path[6].id });
  assert.equal(fixture.run.phase, room);
  assert.ok(validProgress(fixture));
  return fixture;
}

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});

async function openService(room, callback) {
  const progress = serviceFixture(room);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  try {
    await skipPatchNotes(context);
    await context.addInitScript(({ key, progress }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 1, progress }));
      localStorage.setItem('sword-master.settings.v1', JSON.stringify({
        version: 1, settings: { graphicsQuality: 'lowest', backgroundMotion: 'normal' },
      }));
    }, { key: PROGRESS_KEY, progress });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await titleReady(page);
    await resume(page);
    const card = page.locator('.upgrade-item').filter({ hasText: '검의 궤적' }).first();
    await callback(page, card, progress.run);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function resume(page) {
  await page.getByRole('button', { name: /^이어하기/ }).click();
  await page.locator('.game-dialog[open]').waitFor();
  await page.waitForFunction(() => !document.querySelector('.scene-transition'));
}

function verifyUpgrade(run, gold) {
  assert.deepEqual(run.deck.filter((card) => card.upgraded).map((card) => card.uid), [target]);
  assert.equal(run.gold, gold);
}

async function verifyBattle(page) {
  await page.locator('.map-route-options').waitFor();
  await page.waitForFunction(() => !document.querySelector('.scene-transition'));
  const run = await readRun(page);
  const boss = reachableNodes(run).find((node) => node.type === 'boss');
  await page.locator(`.map-route-options [data-node-id="${boss.id}"]`).click();
  await page.locator('.battle-screen[aria-busy="false"]').waitFor();
  await page.waitForFunction(() => !document.querySelector('.scene-transition'));
  const hand = page.locator('.card-hand');
  for (const [uid, damage] of [[other, 8], [target, 12]]) {
    const card = hand.locator(`[data-card-uid="${uid}"]`);
    await card.locator('.card-banner strong').getByText(uid === target ? '검의 궤적+' : '검의 궤적', { exact: true }).waitFor();
    const before = (await readRun(page)).battle.enemy.hp;
    await card.click();
    const { pending } = (await readRun(page)).battle;
    assert.equal(pending.uid, uid);
    await answerBattleQuestion(page, pending.question);
    const { battle } = await readRun(page);
    assert.equal(before - battle.enemy.hp, damage, `damage from ${uid}`);
    await page.waitForFunction((key) => !JSON.parse(localStorage.getItem(key)).progress.run.battle?.feedback, PROGRESS_KEY);
  }
}

try {
  await openService('rest', async (page, card, before) => {
    // Sample the actual browser save in the same task as the click. The old
    // timer could announce the upgrade, then lose it if the page reloaded.
    const rawAfterClick = await card.evaluate((button, key) => {
      button.click();
      return localStorage.getItem(key);
    }, PROGRESS_KEY);
    await page.reload();
    await titleReady(page);
    await resume(page);
    const saved = JSON.parse(rawAfterClick).progress.run;
    assert.equal(saved.phase, 'map', 'rest upgrade must be stored before the click returns');
    verifyUpgrade(saved, before.gold);
    verifyUpgrade(await readRun(page), before.gold);
    await verifyBattle(page);
    console.log('Rest: immediate save, reload, and 8/12 damage from the two copies');
  });

  await openService('rest', async (page, card) => {
    await card.click();
    const notice = page.locator('.map-selection').getByRole('status').filter({ hasText: '검의 궤적 1장 강화 완료' });
    await notice.getByText('피해 8 → 피해 12', { exact: true }).waitFor();
    if (process.env.UPGRADE_SCREENSHOT) await notice.screenshot({ path: process.env.UPGRADE_SCREENSHOT });
    console.log('Rest: map confirms the card and its before/after effect');
  });

  await openService('rest', async (page, card) => {
    await page.evaluate((progressKey) => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === progressKey) throw new DOMException('Test write failure', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
    }, PROGRESS_KEY);
    await card.click();
    const notice = page.locator('.map-selection').getByRole('status');
    await notice.getByText('검의 궤적 1장 강화 · 이번 접속에만 적용', { exact: true }).waitFor({ timeout: 5000 });
    await page.getByRole('alert').getByText(/브라우저에 저장할 수 없습니다/).waitFor();
    await page.getByRole('button', { name: /^덱 12/ }).click();
    await page.locator('.deck-inspection').getByText('검의 궤적+', { exact: true }).waitFor();
    await page.reload();
    await titleReady(page);
    await resume(page);
    const saved = await readRun(page);
    assert.equal(saved.phase, 'rest');
    assert.equal(saved.deck.find(({ uid }) => uid === target).upgraded, false);
    console.log('Rest: failed write is labeled as session-only; reload preserves the prior save');
  });

  await openService('forge', async (page, card, before) => {
    await card.click();
    await page.locator('.upgrade-item:disabled').getByText('검의 궤적+', { exact: true }).waitFor();
    await page.reload();
    await titleReady(page);
    await resume(page);
    verifyUpgrade(await readRun(page), before.gold - 30);
    await page.getByRole('button', { name: /^다음 경로로/ }).click();
    await verifyBattle(page);
    console.log('Forge: 30 gold, reload, and 8/12 damage from the two copies');
  });
} finally {
  await browser.close();
}
