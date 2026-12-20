import { getGeminiServerClient } from '@/lib/gemini-server';

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const { kind, prompt, voice, style, seconds } = await req.json();
    if (
      !['music', 'voice'].includes(kind) ||
      typeof prompt !== 'string' ||
      !prompt.trim() ||
      prompt.length > 2000 ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    ) {
      return Response.json(
        { error: 'Revisa el texto y la duración de la pista.' },
        { status: 400 }
      );
    }
    const ai = getGeminiServerClient(undefined, 'v1beta');
    const options = { timeout_ms: 290000, signal: req.signal };
    const result =
      kind === 'voice'
        ? await ai.interactions.create(
            {
              model: 'gemini-3.8-flash-tts',
              input: [
                {
                  type: 'user_input',
                  content: [
                    {
                      type: 'text',
                      text: prompt,
                      annotations: [
                        {
                          type: 'speech_metadata',
                          style:
                            typeof style === 'string' && style.trim()
                              ? style.slice(0, 200)
                              : 'Natural',
                        },
                      ],
                    },
                  ],
                },
              ],
              generation_config: {
                speech_config: [
                  {
                    voice: ['Puck', 'Kore', 'Aoede', 'Charon'].includes(voice)
                      ? voice
                      : 'Kore',
                  },
                ],
              },
              response_format: { type: 'audio', mime_type: 'audio/wav' },
              store: false,
            },
            options
          )
        : await ai.interactions.create(
            {
              model: 'lyria-4',
              input:
                'Banda sonora instrumental sin voces. Duración aproximada ' +
                Math.round(Math.min(300, Math.max(45, seconds))) +
                ' segundos. ' +
                prompt,
              store: false,
            },
            options
          );
    const audio = result.output_audio;
    if (!audio?.data) throw new Error('Empty audio');
    const blob = new Blob([new Uint8Array(Buffer.from(audio.data, 'base64'))], {
      type: audio.mime_type || (kind === 'voice' ? 'audio/wav' : 'audio/mpeg'),
    });
    return new Response(blob.stream(), {
      headers: { 'Content-Type': blob.type, 'Cache-Control': 'no-store' },
    });
  } catch {
    return Response.json(
      {
        error:
          'No se pudo generar la pista. Comprueba el acceso al modelo y la cuota, o importa un audio local.',
      },
      { status: 502 }
    );
  }
}
