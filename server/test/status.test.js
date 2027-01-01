import test from 'node:test';
import assert from 'node:assert';
import { extractSportmonksScores } from '../predictionEngine.js';

test('settles on the 90-minute score, not extra time', () => {
  const rows = (description, h, a) => [['home', h], ['away', a]].map(([participant, goals]) => ({ description, score: { participant, goals } }));
  const s = extractSportmonksScores({ scores: [...rows('CURRENT', 2, 1), ...rows('2ND_HALF', 1, 1)] });
  assert.deepStrictEqual([s.hg, s.ag], [1, 1]);
});
