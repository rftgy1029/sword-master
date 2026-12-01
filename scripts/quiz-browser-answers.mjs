import { pickQuizAnswer } from '../src/admin/adminEngine.js';

export async function answerBattleQuestion(page, question, wordbooks = []) {
  const answer = pickQuizAnswer(question, wordbooks);
  const dock = page.locator('.battle-quiz-dock');
  if (!question.mode) {
    await dock.locator('.quiz-options button').nth(question.options.indexOf(answer)).click();
    return;
  }
  if (question.mode === 'phrase') {
    const remaining = question.options.map((word, index) => ({ word, index }));
    for (const word of answer.split(' ')) {
      const [{ index }] = remaining.splice(remaining.findIndex((tile) => tile.word === word), 1);
      await dock.getByRole('group', { name: '숙어 조각' }).getByRole('button').nth(index).click();
    }
  } else {
    await dock.getByRole('textbox').fill(answer);
  }
  await dock.getByRole('button', { name: question.mode === 'typing' ? '발동' : '확인', exact: true }).click();
}
