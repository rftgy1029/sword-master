import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { pickQuizAnswer } from '../src/admin/adminEngine.js';
import { mapPaths } from '../src/game/dungeonMap.js';
import { emptyProgress, gameReducer, reachableNodes } from '../src/game/engine.js';
import { QUESTION_BANK, questionById } from '../src/game/quiz.js';
import { PROGRESS_KEY, validProgress } from '../src/game/storage.js';
import { ADMIN_PROGRESS_KEY } from '../src/admin/adminState.js';

const baseURL = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8175/';
const storageKey = process.env.BROWSER_ADMIN === '1' ? ADMIN_PROGRESS_KEY : PROGRESS_KEY;
const artifacts = fileURLToPath(new URL('../artifacts/', import.meta.url));
mkdirSync(artifacts, { recursive: true });

const bookId = 'book-12345678-1234-4123-8123-123456789abc';
function battleFixture(tier, ordinal, room) {
  const initial = emptyProgress();
  if (tier === bookId) initial.wordbooks = [{ id: bookId, name: '동사', words: [{ term: 'look up', meaning: '찾아보다' }] }];
  let progress = gameReducer(initial, { type: 'START', tier, seed: 42 });
  if (room !== 'battle') {
    const path = mapPaths(progress.run.map).find((nodes) => nodes.some((node) => node.type === room));
    const index = path.findIndex((node) => node.type === room);
    const previous = path[index - 1];
    Object.assign(progress.run, { floor: previous.floor, lane: previous.lane, visited: path.slice(0, index).map((n) => n.id) });
  }
  const node = reachableNodes(progress.run).find((node) => node.type === room);
  progress = gameReducer(progress, { type: 'SELECT_NODE', id: node.id });
  progress.run.answers = ordinal - 1;
  return progress;
}

function reviewFixture() {
  const p = emptyProgress();
  for (const term of ['protect', 'complex', 'risk']) {
    const q = QUESTION_BANK.find((row) => row.type === 'meaning' && row.word.term === term);
    p.learning.entries[q.id] = { attempts: 2, correct: 1, wrong: 1, consecutive: 1, active: true };
  }
  p.learning.attempts = 6;
  p.learning.correct = 3;
  return p;
}

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
const errors = [];
const read = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key))?.progress, storageKey);
const settled = (page) => page.waitForFunction(() => !document.querySelector('.scene-transition'));
const titleReady = (page) => page.locator('.start-screen:not([inert])').waitFor();

async function openFixture(progress, mobile) {
  if (progress) assert.ok(validProgress(progress));
  const context = await browser.newContext(mobile
    ? { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 } });
  await context.addInitScript(({ progress, storageKey, mobile }) => {
    if (progress && !localStorage.getItem(storageKey)) localStorage.setItem(storageKey, JSON.stringify({ version: 1, progress }));
    localStorage.setItem('sword-master.settings.v1', JSON.stringify({
      version: 1,
      settings: { graphicsQuality: 'lowest', backgroundMotion: 'off', textSize: mobile ? 'larger' : 'normal' },
    }));
  }, { progress, storageKey, mobile });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(baseURL);
  await titleReady(page);
  return { context, page };
}

try {
  for (const mobile of [false, true]) {
    const inputType = mobile ? 'touch' : 'keyboard';
    const activate = (locator) => mobile ? locator.tap() : locator.press('Enter');
    {
      const { context, page } = await openFixture(null, mobile);
      await page.getByRole('button', { name: /^새 모험/ }).click();
      await activate(page.getByRole('button', { name: '건너뛰기', exact: true }));
      await settled(page);
      const bronze = page.getByRole('button', { name: /브론즈,.*64개/ });
      const silver = page.getByRole('button', { name: /실버,.*290개/ });
      const scope = page.getByRole('combobox', { name: '학교 단어 출제 범위' });
      assert.equal(await scope.count(), 0);
      assert.equal(await page.locator('.tier-choice:enabled').count(), 5);
      if (mobile) await silver.tap();
      else await bronze.press('ArrowRight');
      assert.equal(await silver.getAttribute('aria-pressed'), 'true');
      await page.locator('.tier-entry-summary').getByText('단어 290개', { exact: true }).waitFor();
      await activate(page.getByRole('button', { name: /던전 입장하기/ }));
      const run = (await read(page)).run;
      assert.equal(run.tier, 'silver');
      assert.equal(run.quizScope, 'cumulative');
      assert.deepEqual((await read(page)).learning.clears, {});
      await context.close();
      console.log(`${inputType} first-run scope selection passed`);
    }
    for (const [mode, tier, ordinal, room] of [
      ['spelling', 'silver', 4, 'battle'], ['phrase', 'silver', 8, 'battle'],
      ['sentence', 'bronze', 1, 'boss'], ['typing', bookId, 1, 'elite'],
    ]) {
      const fixture = battleFixture(tier, ordinal, room);
      const { context, page } = await openFixture(fixture, mobile);
      const dock = page.locator('.battle-quiz-dock');
      const submit = dock.getByRole('button', { name: mode === 'typing' ? '발동' : '확인', exact: true });
      await activate(page.getByRole('button', { name: /^이어하기/ }));
      await page.locator('.battle-screen[aria-busy="false"]').waitFor();
      await settled(page);
      const firstCard = page.locator('.card-hand .game-card').first();
      if (mobile) await firstCard.tap();
      else await firstCard.press('1');
      await dock.waitFor();
      await page.locator('.battle-screen[aria-busy="false"]').waitFor();
      await settled(page);
      assert.ok(await submit.isDisabled());
      const pending = (await read(page)).run.battle.pending;
      const { question } = pending;
      assert.equal(question.mode, mode);

      if (mode === 'sentence' || (mode === 'spelling' && !mobile)) {
        const field = dock.getByRole('textbox');
        await field.fill('a');
        await page.reload();
        await titleReady(page);
        await activate(page.getByRole('button', { name: /^이어하기/ }));
        await dock.waitFor();
        await page.locator('.battle-screen[aria-busy="false"]').waitFor();
        await settled(page);
        assert.equal(await field.inputValue(), '');
        assert.deepEqual((await read(page)).run.battle.pending, pending);
        await field.press('1');
        assert.equal((await read(page)).run.battle.pending.question.id, question.id);
        assert.equal((await read(page)).run.battle.turn, fixture.run.battle.turn);
        await field.clear();
      }

      const correct = !['sentence', 'typing'].includes(mode) || !mobile;
      const answer = pickQuizAnswer(question, fixture.wordbooks, correct);
      if (mode === 'spelling' && mobile) {
        for (const letter of answer) await dock.getByRole('button', { name: letter, exact: true }).and(dock.locator('button:not(:disabled)')).first().tap();
      } else if (mode === 'phrase') {
        const tiles = dock.getByRole('group', { name: '숙어 조각' });
        await activate(tiles.getByRole('button').first());
        await activate(dock.getByRole('group', { name: '배치한 조각' }).getByRole('button').first());
        for (const word of answer.split(' ')) {
          const tile = tiles.getByRole('button', { name: word, exact: true }).and(tiles.locator('[aria-pressed="false"]')).first();
          await activate(tile);
        }
      } else {
        const field = dock.getByRole('textbox');
        if (mobile) await field.fill(answer);
        else await field.pressSequentially(answer);
      }
      assert.ok(await submit.isEnabled());
      assert.ok(await dock.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await page.screenshot({ path: `${artifacts}quiz-${mode}-${inputType}.png` });
      await activate(submit);
      if (!correct) {
        await dock.getByRole('status').getByText(/정답/).waitFor();
      }
      const saved = await read(page);
      assert.equal(saved.run.answers, ordinal);
      assert.equal(saved.run.correct, Number(correct));
      assert.equal(saved.learning.entries[question.id].attempts, 1);
      await context.close();
      console.log(`${inputType} ${mode} passed`);
    }

    const { context, page } = await openFixture(reviewFixture(), mobile);
    await activate(page.getByRole('button', { name: /^오답 복습/ }));
    await settled(page);
    await activate(page.getByRole('button', { name: '짝 맞추기', exact: true }));
    const { question } = (await read(page)).review;
    const match = page.locator('.quiz-matching');
    const words = match.getByRole('group', { name: '영단어' });
    const meanings = match.getByRole('group', { name: '뜻' });
    const submit = match.getByRole('button', { name: '확인', exact: true });
    assert.ok(await submit.isDisabled());
    const answer = pickQuizAnswer(question, [], false);
    for (let index = 0; index < question.pairs.length; index++) {
      await activate(words.getByRole('button').nth(index));
      await activate(meanings.getByRole('button').nth(question.options.indexOf(answer[index])));
    }
    const layout = await match.evaluate((panel) => {
      const board = panel.querySelector('.quiz-match-board').getBoundingClientRect();
      const rect = panel.getBoundingClientRect();
      const button = panel.querySelector('button[type=submit]').getBoundingClientRect();
      return { centered: Math.abs((board.left + board.right) - (rect.left + rect.right)) < 4, buttonVisible: button.bottom <= innerHeight };
    });
    assert.ok(layout.centered);
    if (mobile) assert.ok(layout.buttonVisible);
    await page.screenshot({ path: `${artifacts}quiz-matching-${inputType}.png` });
    await activate(submit);
    await match.getByRole('list', { name: '채점 결과' }).waitFor();
    assert.equal(await match.locator('.is-correct').count(), 1);
    assert.equal(await match.locator('.is-wrong').count(), 2);
    const saved = await read(page);
    for (const [index, id] of question.pairs.entries()) {
      assert.equal(saved.learning.entries[id].active, index !== 2, questionById(id).word.term);
    }
    await page.reload();
    await titleReady(page);
    await activate(page.getByRole('button', { name: /^오답 복습/ }));
    await page.locator('.quiz-match-results').waitFor();
    await context.close();
    console.log(`${inputType} matching passed`);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
