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
import { skipPatchNotes } from './browser-fixtures.mjs';

const baseURL = process.env.BROWSER_BASE_URL ?? 'http://127.0.0.1:8175/';
const storageKey = process.env.BROWSER_ADMIN === '1' ? ADMIN_PROGRESS_KEY : PROGRESS_KEY;
const artifacts = fileURLToPath(new URL('../artifacts/', import.meta.url));
mkdirSync(artifacts, { recursive: true });

const bookId = 'book-12345678-1234-4123-8123-123456789abc';
const RNG_BY_MODE = { sentence: 987654312, spelling: 493827156, phrase: 123456789, choice: 890217842, typing: 987654312 };
function battleFixture(tier, ordinal, room, mode, afterFirst = false) {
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
  progress.run.rng = RNG_BY_MODE[mode];
  if (afterFirst) {
    const previous = QUESTION_BANK.find((q) => q.type === 'meaning' && q.word.term === 'protect');
    progress.run.battle.used = [previous.id];
    progress.run.quizHistory = { protect: { floor: progress.run.floor, order: ordinal - 1 } };
  }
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
  const context = await browser.newContext({ offline: baseURL.startsWith('file:'), ...(mobile
    ? { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 } }) });
  await skipPatchNotes(context);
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
      const scope = page.getByRole('group', { name: '출제 범위', exact: true });
      const start = page.getByRole('button', { name: /던전 입장하기/ });
      assert.equal(await scope.count(), 0);
      assert.equal(await page.locator('.tier-choice:enabled').count(), 5);
      if (mobile) {
        await silver.tap();
        await silver.tap(); // Repeatedly selecting a tier must not start a run.
      } else await bronze.press('ArrowRight');
      assert.equal(await silver.getAttribute('aria-pressed'), 'true');
      assert.equal((await read(page))?.run ?? null, null);
      await scope.waitFor({ timeout: 3000 });
      const cumulative = scope.getByRole('radio', { name: '누적 복습 · 290개', exact: true });
      const focused = scope.getByRole('radio', { name: '실버만 · 226개', exact: true });
      assert.ok(await cumulative.isChecked());
      if (mobile) await focused.tap();
      else {
        await silver.press('Enter');
        assert.equal(await cumulative.evaluate((el) => el === document.activeElement), true);
        await cumulative.press('ArrowRight');
      }
      assert.ok(await focused.isChecked());
      const master = page.getByRole('button', { name: /마스터,.*1,000개/ });
      if (mobile) await master.tap();
      else await silver.press('End');
      assert.ok(await scope.getByRole('radio', { name: '마스터만 · 31개', exact: true }).isChecked());
      await scope.getByRole('status').getByText('범위가 좁아 단어가 반복될 수 있어요.').waitFor();
      if (mobile) await silver.tap();
      else {
        await master.press('Home');
        await bronze.press('ArrowRight');
      }
      assert.ok(await focused.isChecked());
      const footerFits = await start.evaluate((button) => {
        const footer = button.closest('.tier-entry-actions');
        const regions = [button, ...footer.querySelectorAll('.tier-scope-option')];
        return regions.every((el) => {
          const { top, left, right, bottom } = el.getBoundingClientRect();
          return top >= 0 && left >= 0 && right <= innerWidth + 1 && bottom <= innerHeight + 1;
        });
      });
      assert.ok(footerFits, 'Scope options and the entry button are visible without scrolling');
      await page.screenshot({ path: `${artifacts}tier-scope-${inputType}.png` });
      await activate(start);
      const run = (await read(page)).run;
      assert.equal(run.tier, 'silver');
      assert.equal(run.quizScope, 'tier');
      assert.deepEqual((await read(page)).learning.clears, {});
      await page.reload();
      await titleReady(page);
      await activate(page.getByRole('button', { name: /^이어하기/ }));
      const route = page.locator('.map-route-options [data-node-id]').first();
      await route.waitFor();
      await activate(route);
      if (mobile) await activate(route); // First tap previews the route, second tap moves.
      await page.locator('.battle-screen[aria-busy="false"]').waitFor();
      await settled(page);
      const firstCard = page.locator('.card-hand .game-card').first();
      if (mobile) await firstCard.tap();
      else await firstCard.press('1');
      await page.locator('.battle-quiz-dock').waitFor();
      const resumed = (await read(page)).run;
      assert.equal(resumed.quizScope, 'tier');
      assert.equal(questionById(resumed.battle.pending.question.id).word.tier, 'silver');
      await context.close();
      console.log(`${inputType} scope selection and focused resume passed`);
    }
    {
      const p = emptyProgress();
      p.wordbooks = [{ id: bookId, name: '동사', words: [{ term: 'look up', meaning: '찾아보다' }] }];
      const { context, page } = await openFixture(p, mobile);
      await activate(page.getByRole('button', { name: /^새 모험/ }));
      await activate(page.getByRole('button', { name: '건너뛰기', exact: true }));
      await settled(page);
      await page.getByRole('combobox', { name: '내 단어장 선택' }).selectOption(bookId);
      assert.equal(await page.getByRole('radio', { name: /누적 복습/ }).count(), 0);
      await page.locator('.tier-entry-summary').getByText('단어 1개', { exact: true }).waitFor();
      await activate(page.getByRole('button', { name: /던전 입장하기/ }));
      const run = (await read(page)).run;
      assert.equal(run.tier, bookId);
      assert.equal(run.quizScope, undefined);
      await context.close();
    }
    for (const [mode, tier, ordinal, room, afterFirst] of [
      ['spelling', 'silver', 5, 'battle', true], ['phrase', 'silver', 5, 'battle', true],
      ['sentence', 'bronze', 5, 'battle', true], ['sentence', 'bronze', 5, 'boss', true],
      ['choice', 'bronze', 5, 'boss', true], ['typing', 'bronze', 1, 'boss'],
      ['typing', 'bronze', 1, 'elite'], ['typing', bookId, 1, 'boss'], ['typing', bookId, 5, 'battle'],
    ]) {
      const fixture = battleFixture(tier, ordinal, room, mode, afterFirst);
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
      if (mode !== 'choice') assert.ok(await submit.isDisabled());
      const pending = (await read(page)).run.battle.pending;
      const { question } = pending;
      assert.equal(question.mode, mode === 'choice' ? undefined : mode);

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
      let answerButton = submit;
      if (mode === 'choice') {
        const options = dock.locator('.quiz-dock-option');
        assert.equal(await options.count(), 4);
        answerButton = options.nth(question.options.indexOf(answer));
      } else if (mode === 'spelling' && mobile) {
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
      assert.ok(await answerButton.isEnabled());
      assert.ok(await dock.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      const fixtureName = `${mode}-${room}-${ordinal}`;
      await page.screenshot({ path: `${artifacts}quiz-${fixtureName}-${inputType}.png` });
      await activate(answerButton);
      if (!correct) {
        await dock.getByRole('status').getByText(/정답/).waitFor();
      }
      const saved = await read(page);
      assert.equal(saved.run.answers, ordinal);
      assert.equal(saved.run.correct, Number(correct));
      assert.equal(saved.learning.entries[question.id].attempts, 1);
      await context.close();
      console.log(`${inputType} ${fixtureName} passed`);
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
