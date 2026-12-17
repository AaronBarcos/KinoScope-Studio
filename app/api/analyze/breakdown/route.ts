import { NextRequest, NextResponse } from 'next/server';
import { metric } from '@vercel/functions';
import {
  DEFAULT_BREAKDOWN_MODEL,
  getGeminiServerClient,
} from '@/lib/gemini-server';
import { getActiveGeminiFile } from '@/lib/gemini-files';
import {
  buildInteractionsVideoContent,
  parseTimecodeToSeconds,
  validateAnalysisSettings,
} from '@/lib/video-utils';

export const maxDuration = 300;

const breakdownJsonSchema = {
  type: 'object',
  properties: {
    scenes: {
      type: 'array',
      description: 'Lista ordenada cronológicamente de las escenas del cortometraje.',
      items: {
        type: 'object',
        properties: {
          sceneNumber: {
            type: 'integer',
            description: 'Número correlativo de la escena empezando en 1.',
          },
          title: {
            type: 'string',
            description: 'Título breve y evocador de la escena.',
          },
          startTime: {
            type: 'string',
            description: 'Momento de inicio exacto en formato MM:SS.',
          },
          endTime: {
            type: 'string',
            description: 'Momento de fin exacto en formato MM:SS.',
          },
          shotType: {
            type: 'string',
            description: 'Tipo de planos predominantes (ej. Plano medio y primeros planos).',
          },
          cameraMovement: {
            type: 'string',
            description: 'Comportamiento de cámara (cámara en mano, fija, travellings, etc.).',
          },
          lightingAndColor: {
            type: 'string',
            description: 'Atmósfera lumínica, contraste y temperatura de color.',
          },
          narrativeAction: {
            type: 'string',
            description: 'Qué ocurre en la escena en 1-2 frases precisas.',
          },
          soundDesign: {
            type: 'string',
            description: 'Diálogos, música, ambientes o silencios relevantes.',
          },
          dramaticFunction: {
            type: 'string',
            description: 'Función dramática de esta escena en el arco del cortometraje (ej. Detonante, clímax, respiro).',
          },
          directorNote: {
            type: 'string',
            description: 'Una observación breve y honesta de cineasta: qué destaca o qué conviene revisar en montaje/luz/sonido.',
          },
          paletteHex: {
            type: 'array',
            description: '3 colores hexadecimales reales (#RRGGBB) dominantes observados en esta escena (sombras, tonos medios y acento).',
            items: { type: 'string' },
            minItems: 3,
            maxItems: 3,
          },
        },
        required: [
          'sceneNumber',
          'title',
          'startTime',
          'endTime',
          'shotType',
          'cameraMovement',
          'lightingAndColor',
          'narrativeAction',
          'soundDesign',
          'dramaticFunction',
          'directorNote',
          'paletteHex',
        ],
      },
    },
  },
  required: ['scenes'],
};

const BREAKDOWN_PROMPT = `Analiza este cortometraje como un director y montador profesional y divídelo en sus escenas principales en orden cronológico.
Para cada escena indica en español:
- Tiempos exactos de inicio y fin (MM:SS) cubriendo todo el metraje sin solapamientos.
- Título corto, acción narrativa y función dramática dentro del arco del corto.
- Planos predominantes, movimiento de cámara, luz/color y diseño sonoro.
- Una nota breve de dirección constructiva (un acierto o un punto concreto a vigilar en postproducción).
- 3 colores hexadecimales reales (#RRGGBB) extraídos visualmente de la fotografía de esa escena.`;

const HEX_EXTRACT_REGEX = /#?([0-9a-fA-F]{6})\b/;
const FALLBACK_PALETTES: Array<[string, string, string]> = [
  ['#161b26', '#475569', '#d97706'],
  ['#1c1917', '#78716c', '#f59e0b'],
  ['#0f172a', '#334155', '#38bdf8'],
  ['#18181b', '#52525b', '#e11d48'],
];

function sanitizePalette(
  raw: unknown,
  fallbackIndex: number
): [string, string, string] {
  const fallback = FALLBACK_PALETTES[fallbackIndex % FALLBACK_PALETTES.length];
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .map((c) => {
      if (typeof c !== 'string') return '';
      const match = c.trim().match(HEX_EXTRACT_REGEX);
      return match ? `#${match[1].toLowerCase()}` : '';
    })
    .filter(Boolean);
  if (cleaned.length >= 3) {
    return [cleaned[0], cleaned[1], cleaned[2]];
  }
  return [
    cleaned[0] || fallback[0],
    cleaned[1] || fallback[1],
    cleaned[2] || fallback[2],
  ];
}

export async function POST(req: NextRequest) {
  const startedAt = performance.now();
  let modelUsed: string = DEFAULT_BREAKDOWN_MODEL;

  try {
    const body = (await req.json()) as {
      fileName?: string;
      fileUri?: string;
      model?: unknown;
      fps?: unknown;
      thinkingLevel?: unknown;
      resolution?: unknown;
    };

    const settingsCheck = validateAnalysisSettings({
      model: body.model ?? DEFAULT_BREAKDOWN_MODEL,
      fps: body.fps ?? 1,
      thinkingLevel: body.thinkingLevel ?? 'medium',
      resolution: body.resolution ?? 'low',
      processingMode: 'static',
      contentLayersMode: 'frames_audio',
    });
    if (!settingsCheck.valid) {
      return NextResponse.json({ error: settingsCheck.error }, { status: 400 });
    }
    const settings = settingsCheck.settings;
    modelUsed = settings.model;

    const activeFile = await getActiveGeminiFile({
      fileName: body.fileName,
      fileUri: body.fileUri,
    });
    const ai = getGeminiServerClient();

    // For scene breakdown across a full short film, static sampling ensures chronological coverage.
    const videoBlock = buildInteractionsVideoContent({
      fileUri: activeFile.fileUri,
      mimeType: activeFile.mimeType,
      fps: settings.fps,
      resolution: settings.resolution,
      processingMode: 'static',
      contentLayersMode: 'frames_audio',
    });

    const interaction = await ai.interactions.create(
      {
        model: settings.model,
        input: [videoBlock, { type: 'text', text: BREAKDOWN_PROMPT }],
        generation_config: {
          thinking_level: settings.thinkingLevel,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: breakdownJsonSchema,
        },
        store: false,
      },
      { timeout_ms: 290_000 }
    );

    const rawText = (interaction.output_text ?? '{"scenes":[]}').trim();
    const parsedJson = JSON.parse(rawText) as {
      scenes?: Array<{
        sceneNumber: number;
        title: string;
        startTime: string;
        endTime: string;
        shotType: string;
        cameraMovement: string;
        lightingAndColor: string;
        narrativeAction: string;
        soundDesign: string;
        dramaticFunction?: string;
        directorNote?: string;
        paletteHex?: string[];
      }>;
    };

    const rawScenes = Array.isArray(parsedJson?.scenes)
      ? parsedJson.scenes
      : Array.isArray(parsedJson)
        ? (parsedJson as unknown as NonNullable<typeof parsedJson.scenes>)
        : [];

    const scenes = rawScenes.map((item, idx) => ({
      id: `sc-gen-${idx + 1}`,
      sceneNumber: item.sceneNumber || idx + 1,
      title: item.title || `Escena ${idx + 1}`,
      startTime: item.startTime || '00:00',
      endTime: item.endTime || '00:10',
      startSeconds: parseTimecodeToSeconds(item.startTime || '') ?? idx * 30,
      endSeconds: parseTimecodeToSeconds(item.endTime || '') ?? (idx + 1) * 30,
      shotType: item.shotType || '',
      cameraMovement: item.cameraMovement || '',
      lightingAndColor: item.lightingAndColor || '',
      narrativeAction: item.narrativeAction || '',
      soundDesign: item.soundDesign || '',
      dramaticFunction: item.dramaticFunction || undefined,
      directorNote: item.directorNote || undefined,
      paletteHex: sanitizePalette(item.paletteHex, idx),
    }));

    metric('kinoscope.breakdown.completed', 1, {
      model: settings.model,
      outcome: 'success',
    });
    metric('kinoscope.breakdown.duration_ms', performance.now() - startedAt, {
      model: settings.model,
    });

    return NextResponse.json({
      scenes,
      ...settings,
    });
  } catch (error: unknown) {
    console.error('[analyze:breakdown] Error:', error);
    metric('kinoscope.breakdown.completed', 1, {
      model: modelUsed,
      outcome: 'error',
    });
    const message =
      error instanceof Error ? error.message : 'Error al detectar las escenas.';
    const status = message.includes('VIDEO_EXPIRED') ? 410 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
