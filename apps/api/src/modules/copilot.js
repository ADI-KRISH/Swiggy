import { z } from 'zod';
const text = z.string().trim().min(1).max(2400);
const body = z
  .object({
    question: text.max(500),
    context: text,
    history: z.array(z.object({ question: text, answer: text }).strict()).max(3),
  })
  .strict();

export async function copilotRoutes(app) {
  let running = false;
  app.post(
    '/copilot',
    { preHandler: app.authenticate, config: { rateLimit: { max: 12, timeWindow: '1 minute' } }, schema: { body } },
    async (req, reply) => {
      const model = app.ctx.config.OLLAMA_MODEL;
      if (!model || running)
        return reply.code(503).send({
          error: {
            message: running
              ? 'Copilot is busy. Try again shortly.'
              : 'Local model disabled. Use Plan to build a meal plan.',
          },
        });
      running = true;
      try {
        const { context, history, question } = req.body;
        const messages = [
          {
            role: 'system',
            content:
              'You advise a college food event organiser. Answer concisely in English in at most three sentences. Use only the supplied current figures. All costs are Indian rupees. Never claim you executed actions, guarantee food safety or invent vendors. For allergy questions advise checking with the kitchen.',
          },
          ...history.flatMap(h => [
            { role: 'user', content: h.question },
            { role: 'assistant', content: h.answer },
          ]),
          { role: 'user', content: 'Current event facts: ' + context + '\nQuestion: ' + question },
        ];
        const response = await fetch(new URL('/api/chat', app.ctx.config.OLLAMA_URL), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(60000),
          body: JSON.stringify({
            model,
            stream: false,
            messages,
            options: { num_gpu: 0, temperature: 0.1, num_predict: 170, num_ctx: 4096 },
          }),
        });
        if (!response.ok) throw Error();
        const answer = (await response.json()).message?.content?.trim();
        if (!answer) throw Error();
        return { answer: answer.slice(0, 2400), model };
      } catch {
        return reply
          .code(503)
          .send({ error: { message: 'Local model unavailable. Check Ollama or use Plan for instant planning.' } });
      } finally {
        running = false;
      }
    },
  );
}
