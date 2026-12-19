import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const cleanText = String(body?.text || '').trim().slice(0, 800);
    const voice = String(body?.voice || 'onyx').trim() || 'onyx';

    if (!cleanText) {
      return NextResponse.json({ error: 'Missing text to speak' }, { status: 400 });
    }

    const requestyKey =
      process.env.REQUESTY_API_KEY ||
      (process.env.OPENAI_API_KEY?.startsWith('rqsty') ? process.env.OPENAI_API_KEY : undefined) ||
      process.env.OPENAI_API_KEY;

    if (!requestyKey) {
      return NextResponse.json({ error: 'TTS API key is not configured' }, { status: 502 });
    }

    const upstream = await fetch('https://router.requesty.ai/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${requestyKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai/tts-1',
        voice,
        input: cleanText,
        speed: 1.04,
      }),
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      console.warn(`[api/voice/speak] Upstream HTTP ${upstream.status}: ${errText.slice(0, 180)}`);
      return NextResponse.json({ error: 'TTS generation failed' }, { status: 502 });
    }

    const audioBuffer = await upstream.arrayBuffer();
    return new NextResponse(audioBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    console.error('[api/voice/speak]', err);
    return NextResponse.json({ error: err?.message || 'TTS request failed' }, { status: 502 });
  }
}
