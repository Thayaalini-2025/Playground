// The one place the app talks to a language model. Any OpenAI-compatible chat endpoint works
// (set LLM_BASE_URL, LLM_API_KEY, LLM_MODEL). When nothing is configured, chat() returns null and
// every caller falls back to its deterministic path, so the whole loop still works offline.
// Whether ILMU models are required inside the product is an open question for the organizers.

export const configured = () => Boolean(process.env.LLM_BASE_URL && process.env.LLM_MODEL);

export async function chat(messages, { json = false, temperature = 0.3, fetchFn = fetch } = {}) {
  if (!configured()) return null;
  const base = process.env.LLM_BASE_URL.replace(/\/$/, '');
  const r = await fetchFn(`${base}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    headers: { 'Content-Type': 'application/json', ...(process.env.LLM_API_KEY && { Authorization: `Bearer ${process.env.LLM_API_KEY}` }) },
    body: JSON.stringify({
      model: process.env.LLM_MODEL, temperature, messages,
      ...(json && { response_format: { type: 'json_object' } }),
    }),
  });
  if (!r.ok) throw new Error(`LLM request failed (HTTP ${r.status})`);
  const data = await r.json();
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('LLM returned no content');
  return text;
}

// Every generation prompt starts with these rules.
export const GROUND_RULES = `You help a job seeker prepare an application. Hard rules:
- Use ONLY facts that appear in the PROFILE section. Never invent employers, titles, dates, numbers, tools, skills or achievements.
- Do not mention a skill or tool from the job posting unless the PROFILE shows the candidate has it.
- Keep the candidate's real numbers exactly as given. Do not add new numbers.
- Plain, natural tone. No buzzword padding. Do not use the word "passionate".`;
