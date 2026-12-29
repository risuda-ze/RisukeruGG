import { streamText, type ModelMessage } from 'ai';
import { anthropic } from '@ai-sdk/anthropic';
import type { NextRequest } from 'next/server';
import { verifyBearerToken } from '@/lib/firebase/verifyBearerToken';
import { generateSystemPrompt, type AiChatContext } from '@/lib/ai/systemPrompt';
import { aiToday } from '@/lib/ai/today';

export async function POST(req: NextRequest) {
  const authResult = await verifyBearerToken(req);
  if (authResult instanceof Response) return authResult;

  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: 'ANTHROPIC_API_KEY が設定されていません' }, { status: 503 });
  }

  const { messages: rawMessages, context } = (await req.json()) as {
    messages: Array<{ role: 'user' | 'assistant'; content: string }>;
    context?: AiChatContext;
  };
  // AI SDK の ModelMessage 型にキャスト
  const messages = rawMessages as ModelMessage[];

  const { today, todayISO } = aiToday(new Date());

  const systemPrompt = generateSystemPrompt(
    context ?? {
      tasks: [],
      schedules: [],
      collabs: [],
      members: [],
      columns: [],
    },
    today,
    todayISO
  );

  const result = streamText({
    model: anthropic('claude-haiku-4-5'),
    system: systemPrompt,
    messages,
  });

  return result.toTextStreamResponse();
}
