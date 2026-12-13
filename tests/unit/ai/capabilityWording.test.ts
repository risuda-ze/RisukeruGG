import { expect, it } from 'vitest';
import { AI_CAPABILITIES } from '@/lib/ai/capabilities/registry';

/* /settings/ai の「AI にできること」に出る能力の説明（AC-114） */

it('AC-114: 予定・見送りの能力の説明に「ブリーフ」「工程」の語が無く、「親タスク」「子タスク」になっている', () => {
  const descriptions = AI_CAPABILITIES.filter((c) => c.stage !== 'available').map(
    (c) => c.description
  );
  expect(descriptions).toHaveLength(3);
  for (const d of descriptions) expect(d).not.toMatch(/ブリーフ|工程/);
  expect(descriptions.join('\n')).toContain('親タスク');
  expect(descriptions.join('\n')).toContain('子タスク');
});
