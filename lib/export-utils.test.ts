import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCritiqueMarkdownReport,
  buildDaVinciMarkersCsv,
  buildEdlMarkers,
  collectTimelineMarkers,
  secondsToSmpte,
} from './export-utils.ts';
import type { AnalysisQueryRecord, VideoSceneItem } from './video-utils.ts';

test('secondsToSmpte formats SMPTE HH:MM:SS:FF accurately at 24fps', () => {
  assert.equal(secondsToSmpte(0, 24), '00:00:00:00');
  assert.equal(secondsToSmpte(75, 24), '00:01:15:00');
  assert.equal(secondsToSmpte(3661.5, 24), '01:01:01:12');
});

test('collectTimelineMarkers, CSV, EDL, and Markdown report produce valid NLE exports', () => {
  const analyses: AnalysisQueryRecord[] = [
    {
      id: 'a1',
      chatId: 'c1',
      videoId: 'v1',
      videoTitle: 'La_espera.mov',
      scope: 'full',
      fps: 1,
      thinkingLevel: 'high',
      roleId: 'editor',
      prompt: '¿Dónde decae el ritmo?',
      answer: 'En [00:42] el plano aguanta dos segundos de más antes del corte.',
      model: 'gemini-4-neon',
      createdAt: '2026-12-17T10:00:00.000Z',
      citations: [{ label: '00:42', seconds: 42 }],
    },
  ];
  const scenes: VideoSceneItem[] = [
    {
      id: 's1',
      sceneNumber: 1,
      title: 'Cocina al alba',
      startTime: '00:00',
      endTime: '00:50',
      startSeconds: 0,
      endSeconds: 50,
      shotType: 'Plano medio',
      cameraMovement: 'Fija',
      lightingAndColor: 'Luz azulada natural',
      narrativeAction: 'Protagonista prepara café en silencio.',
      soundDesign: 'Goteo y respiración',
      dramaticFunction: 'Planteamiento de soledad',
      directorNote: 'Gran atmósfera inicial; vigilar corte en 00:42.',
      paletteHex: ['#0f172a', '#475569', '#f59e0b'],
    },
  ];

  const markers = collectTimelineMarkers(analyses, scenes);
  assert.equal(markers.length, 2);
  assert.equal(markers[0].seconds, 0);
  assert.equal(markers[1].seconds, 42);

  const csv = buildDaVinciMarkersCsv(markers, 24);
  assert.ok(csv.startsWith('Record In,Record Out,Color,Name,Notes'));
  assert.ok(csv.includes('00:00:42:00'));
  assert.ok(csv.includes('Yellow'));

  const edl = buildEdlMarkers('La_espera.mov', markers, 24);
  assert.ok(edl.includes('TITLE: La_esperamov'));
  assert.ok(edl.includes('* LOC: 00:00:42:00 RESOLVE_COLOR_YELLOW'));

  const md = buildCritiqueMarkdownReport({
    video: { displayName: 'La_espera.mov', durationSeconds: 320, aspectRatio: '1920×1080' },
    brief: { genre: 'Drama', cutStage: 'fine', directorIntent: 'Transmitir tensión silenciosa' },
    chatTitle: 'Ritmo del primer acto',
    analyses,
    scenes,
  });
  assert.ok(md.includes('# Informe de crítica — La_espera.mov'));
  assert.ok(md.includes('Transmitir tensión silenciosa'));
  assert.ok(md.includes('#0f172a, #475569, #f59e0b'));
});
