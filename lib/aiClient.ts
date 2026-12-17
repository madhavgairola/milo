import OpenAI from 'openai';

/**
 * Central AI Client provider for Milo's Dual-Brain Architecture
 * (Blueprint Orchestrator, Memory Synthesizer, Deterministic Scoring Brain, & Vision Evaluator).
 */
export function getAiClient(): { client: OpenAI; model: string; hasKey: boolean } {
  const directGeminiKey =
    process.env.GEMINI_DIRECT_API_KEY ||
    (process.env.GEMINI_API_KEY?.startsWith('AIza') ? process.env.GEMINI_API_KEY : undefined);

  const requestyKey =
    process.env.REQUESTY_API_KEY ||
    (process.env.OPENAI_API_KEY?.startsWith('rqsty') ? process.env.OPENAI_API_KEY : undefined) ||
    process.env.OPENAI_API_KEY;

  if (directGeminiKey) {
    return {
      client: new OpenAI({
        apiKey: directGeminiKey,
        baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      }),
      model: 'gemini-2.5-flash',
      hasKey: true,
    };
  }

  if (requestyKey && requestyKey !== 'your_openai_api_key_here') {
    return {
      client: new OpenAI({
        apiKey: requestyKey,
        baseURL: 'https://router.requesty.ai/v1',
      }),
      model: 'openai/gpt-4o-mini',
      hasKey: true,
    };
  }

  return {
    client: new OpenAI({
      apiKey: process.env.GEMINI_API_KEY || 'missing-key',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    }),
    model: 'gemini-2.5-flash',
    hasKey: Boolean(process.env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY.includes('your_')),
  };
}

/**
 * Strips markdown code fences and parses JSON safely from model output.
 */
export function extractJsonFromText<T>(raw: string): T | null {
  if (!raw || typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  // Remove ```json ... ``` or ``` ... ```
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Attempt extracting outermost { ... } or [ ... ]
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // ignore
      }
    }
    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      try {
        return JSON.parse(cleaned.slice(firstBracket, lastBracket + 1)) as T;
      } catch {
        // ignore
      }
    }
    return null;
  }
}

/**
 * Calls the LLM expecting strict JSON output, supporting optional base64 PNG image input
 * (e.g., Excalidraw whiteboard snapshots for Gemini Vision).
 */
export async function callJsonModel<T>(
  systemPrompt: string,
  userPrompt: string,
  fallback: T,
  imageBase64?: string,
  temperature: number = 0.25
): Promise<T> {
  const { client, model, hasKey } = getAiClient();
  if (!hasKey) {
    return fallback;
  }

  try {
    const userContent: any = imageBase64
      ? [
          { type: 'text', text: userPrompt },
          {
            type: 'image_url',
            image_url: {
              url: imageBase64.startsWith('data:')
                ? imageBase64
                : `data:image/png;base64,${imageBase64}`,
            },
          },
        ]
      : userPrompt;

    const response = await client.chat.completions.create({
      model,
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
    });

    const content = response.choices?.[0]?.message?.content || '';
    const parsed = extractJsonFromText<T>(content);
    if (!parsed) {
      console.warn('[aiClient.callMultimodalJsonModel] Unparseable response:', content.slice(0, 240));
    }
    return parsed ?? fallback;
  } catch (err: any) {
    console.warn('[aiClient.callJsonModel] Falling back due to error:', err?.message || err);
    return fallback;
  }
}

/**
 * Calls the LLM expecting plain text / Markdown output (used for summary.md synthesis).
 */
export async function callTextModel(
  systemPrompt: string,
  userPrompt: string,
  fallback: string,
  temperature: number = 0.3
): Promise<string> {
  const { client, model, hasKey } = getAiClient();
  if (!hasKey) {
    return fallback;
  }

  try {
    const response = await client.chat.completions.create({
      model,
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });
    const content = response.choices?.[0]?.message?.content?.trim();
    return content && content.length > 0 ? content : fallback;
  } catch (err: any) {
    console.warn('[aiClient.callTextModel] Falling back due to error:', err?.message || err);
    return fallback;
  }
}

/**
 * Calls Gemini 2.5 Flash multimodally with multiple screen keyframes + optional 20s WAV audio
 * (verified on Requesty via google/gemini-2.5-flash and direct Gemini API).
 */
export async function callMultimodalJsonModel<T>(options: {
  systemPrompt: string;
  userPrompt: string;
  imagesBase64?: string[];
  audioWavBase64?: string;
  fallback: T;
  temperature?: number;
}): Promise<T> {
  const { systemPrompt, userPrompt, imagesBase64 = [], audioWavBase64, fallback, temperature = 0.25 } =
    options;

  const directGeminiKey =
    process.env.GEMINI_DIRECT_API_KEY ||
    (process.env.GEMINI_API_KEY?.startsWith('AIza') ? process.env.GEMINI_API_KEY : undefined);

  const requestyKey =
    process.env.REQUESTY_API_KEY ||
    (process.env.OPENAI_API_KEY?.startsWith('rqsty') ? process.env.OPENAI_API_KEY : undefined) ||
    process.env.OPENAI_API_KEY;

  let client: OpenAI;
  let model: string;

  if (directGeminiKey) {
    client = new OpenAI({
      apiKey: directGeminiKey,
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    });
    model = 'gemini-2.5-flash';
  } else if (requestyKey && !requestyKey.includes('your_')) {
    client = new OpenAI({
      apiKey: requestyKey,
      baseURL: 'https://router.requesty.ai/v1',
    });
    model = 'google/gemini-2.5-flash';
  } else {
    return fallback;
  }

  try {
    const userContent: any[] = [{ type: 'text', text: userPrompt }];

    for (const img of imagesBase64.slice(0, 4)) {
      if (!img) continue;
      userContent.push({
        type: 'image_url',
        image_url: {
          url: img.startsWith('data:') ? img : `data:image/jpeg;base64,${img}`,
        },
      });
    }

    const sendRequest = async (includeAudio: boolean) => {
      const contentParts = [...userContent];
      if (includeAudio && audioWavBase64) {
        const rawAudio = audioWavBase64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '');
        if (rawAudio.length > 64) {
          contentParts.push({
            type: 'file',
            file: {
              filename: 'last-20s.wav',
              file_data: `data:audio/wav;base64,${rawAudio}`,
            },
          } as any);
        }
      }
      return client.chat.completions.create({
        model,
        temperature,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: contentParts },
        ],
      });
    };

    let response;
    try {
      response = await sendRequest(Boolean(audioWavBase64));
    } catch (audioErr: any) {
      if (audioWavBase64) {
        console.warn('[aiClient.callMultimodalJsonModel] Retrying without audio part:', audioErr?.message || audioErr);
        response = await sendRequest(false);
      } else {
        throw audioErr;
      }
    }

    const content = response.choices?.[0]?.message?.content || '';
    const parsed = extractJsonFromText<T>(content);
    if (!parsed) {
      console.warn('[aiClient.callMultimodalJsonModel] Unparseable response:', content.slice(0, 240));
    }
    return parsed ?? fallback;
  } catch (err: any) {
    console.warn('[aiClient.callMultimodalJsonModel] Falling back due to error:', err?.message || err);
    return fallback;
  }
}

/**
 * Transcribes a mono WAV base64 audio clip via Requesty's Whisper endpoint so
 * screen-sharing prompts receive verbatim spoken text alongside the audio file.
 */
export async function transcribeWavAudio(audioWavBase64?: string): Promise<string | null> {
  if (!audioWavBase64) return null;
  const rawAudio = audioWavBase64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '').trim();
  if (rawAudio.length <= 64) return null;

  const requestyKey =
    process.env.REQUESTY_API_KEY ||
    (process.env.OPENAI_API_KEY?.startsWith('rqsty') ? process.env.OPENAI_API_KEY : undefined) ||
    process.env.OPENAI_API_KEY;

  if (!requestyKey) return null;

  try {
    const audioBytes = Buffer.from(rawAudio, 'base64');
    const formData = new FormData();
    formData.append('file', new Blob([audioBytes], { type: 'audio/wav' }), 'last-20s.wav');
    formData.append('model', 'openai/whisper-1');

    const res = await fetch('https://router.requesty.ai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${requestyKey}`,
      },
      body: formData,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[aiClient.transcribeWavAudio] HTTP ${res.status}: ${errText.slice(0, 180)}`);
      return null;
    }

    const data = (await res.json()) as { text?: string };
    const text = (data?.text || '').trim();
    return text.length > 0 ? text : null;
  } catch (err: any) {
    console.warn('[aiClient.transcribeWavAudio] Failed:', err?.message || err);
    return null;
  }
}
