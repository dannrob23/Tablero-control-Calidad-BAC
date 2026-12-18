import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  getIsoWeekPeriod,
  normalizeEvaluatedTicket,
  type ActionPlan,
  type FrontType,
} from './src/utils/itsmAnalytics.ts';
import {
  extractDocxContent,
  extractLegacyDocText,
} from './src/utils/wordParser.ts';
import { TEAM_DIRECTORY } from './src/data/teamDirectory.ts';

const OFFICIAL_ROSTER_GUIDE = [
  'Nómina oficial del equipo técnico (usa esta clasificación exacta de frente):',
  ...TEAM_DIRECTORY.map((m) => `- ${m.name} -> ${m.front} (${m.role})`),
].join('\n');

const DUAL_FRONT_EXTRACTION_RULE = `
REGLA CRÍTICA DE DOBLE FRENTE (Mesa de Ayuda + Soporte en Sitio):
- Un mismo ticket, captura o fila de informe frecuentemente muestra DOS gestiones distintas: (1) el triaje/escalamiento inicial por Mesa de Ayuda y (2) la primera nota/atención técnica por Soporte en Sitio.
- Si aparecen AMBAS gestiones para un mismo Ticket_ID (por ejemplo: nota o escalamiento de un analista de Mesa de Ayuda como Juan Carlos Montoya, Heidy Yuliana Castro, Carlos Andrés Torres o "MDA Colsof", Y además atención o asignación de un técnico en sitio), DEBES emitir DOS objetos separados en la lista para ese mismo ticketId:
  1) Un registro con frente="Mesa de Ayuda", responsable=Analista de Mesa de Ayuda (si aparece nombre individual usa el nombre oficial; si solo aparece genérico "MDA Colsof" sin nombre personal, usa "MDA Colsof"), horaRecepcion -> horaAtencion (escalamiento, ANS <= 15 min).
  2) Un registro con frente="Soporte en Sitio", responsable=Técnico de Soporte en Sitio, horaRecepcion (o asignación) -> horaAtencion (primera nota técnica en sitio, ANS < 60 min).
- No omitas el registro de Mesa de Ayuda por existir también Soporte en Sitio en el mismo caso.`.trim();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY no está configurada en el entorno del servidor.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `TIMEOUT_GEMINI: ${label} excedió ${Math.round(timeoutMs / 1000)}s.`
            )
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateWithModelFallback<T>(
  fn: (
    model: string,
    generationConfig?: { thinking_level?: 'low' | 'medium' | 'high' }
  ) => Promise<T>,
  preferFast = true,
  budgetOpts?: { totalBudgetMs?: number; perAttemptMs?: number }
): Promise<T> {
  const totalBudgetMs = budgetOpts?.totalBudgetMs ?? 42_000;
  const perAttemptMs = budgetOpts?.perAttemptMs ?? 20_000;
  const deadline = Date.now() + totalBudgetMs;

  const attempts: Array<{
    model: string;
    generationConfig?: { thinking_level?: 'low' | 'medium' | 'high' };
    delayMs: number;
  }> = preferFast
    ? [
        { model: 'gemini-3.5-flash-lite', delayMs: 0 },
        { model: 'gemini-4-hydrogen', generationConfig: { thinking_level: 'low' }, delayMs: 500 },
        { model: 'gemini-3.5-flash-lite', delayMs: 900 },
      ]
    : [
        { model: 'gemini-4-hydrogen', generationConfig: { thinking_level: 'low' }, delayMs: 0 },
        { model: 'gemini-3.5-flash-lite', delayMs: 500 },
      ];

  let lastError: unknown;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    const remainingBeforeDelay = deadline - Date.now();
    if (i > 0 && remainingBeforeDelay < 7_000) {
      break;
    }
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(attempt.delayMs, Math.max(0, remainingBeforeDelay - 5_000))));
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs < 5_000) {
      lastError = lastError ?? new Error('TIMEOUT_GEMINI: Presupuesto de tiempo agotado.');
      break;
    }
    const attemptTimeoutMs = Math.max(6_000, Math.min(perAttemptMs, remainingMs - 1_000));

    try {
      return await withTimeout(
        fn(attempt.model, attempt.generationConfig),
        attemptTimeoutMs,
        attempt.model
      );
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt.generationConfig && msg.toLowerCase().includes('thinking')) {
        const retryBudget = deadline - Date.now();
        if (retryBudget >= 6_000) {
          try {
            return await withTimeout(
              fn(attempt.model, undefined),
              Math.max(6_000, Math.min(perAttemptMs, retryBudget - 1_000)),
              attempt.model
            );
          } catch (retryErr) {
            lastError = retryErr;
          }
        }
      }
      const errMsg = lastError instanceof Error ? lastError.message : String(lastError);
      const retryable =
        errMsg.includes('TIMEOUT_GEMINI') ||
        errMsg.includes('DEADLINE_EXCEEDED') ||
        errMsg.includes('ETIMEDOUT') ||
        errMsg.includes('ECONNRESET') ||
        errMsg.includes('504') ||
        errMsg.includes('503') ||
        errMsg.includes('502') ||
        errMsg.includes('UNAVAILABLE') ||
        errMsg.includes('429') ||
        errMsg.includes('404') ||
        errMsg.includes('400');
      if (!retryable || i === attempts.length - 1) {
        throw lastError;
      }
    }
  }
  throw lastError;
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 2
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, tasks.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= tasks.length) break;
        results[idx] = await tasks[idx]();
      }
    })
  );
  return results;
}

function safeParseAiJson<T = Record<string, unknown>>(raw: string | undefined): T {
  const cleaned = (raw ?? '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return {} as T;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('La respuesta del modelo de IA no tuvo formato JSON válido.');
  }
}

function formatGeminiError(error: unknown, fallback: string): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error || fallback);
  if (
    raw.includes('TIMEOUT_GEMINI') ||
    raw.includes('DEADLINE_EXCEEDED') ||
    raw.includes('ETIMEDOUT') ||
    raw.includes('504')
  ) {
    return {
      status: 504,
      message:
        'El motor de análisis IA tardó demasiado en responder (504). El bloque se reintentará con menos capturas o puedes reintentar en unos segundos.',
    };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
    return {
      status: 503,
      message: 'El motor de análisis IA está experimentando alta demanda temporal (503). Reintenta en unos segundos.',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Se alcanzó temporalmente el límite de solicitudes de análisis IA. Intenta nuevamente en un momento.',
    };
  }
  return { status: 500, message: raw || fallback };
}

const MULTI_CASE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    resumenMuestra: { type: 'string' },
    cases: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          caseNumber: { type: 'integer' },
          paginaReferencia: { type: 'string' },
          ticketId: { type: 'string' },
          fechaAuditoria: { type: 'string' },
          sitioRegional: { type: 'string' },
          frente: { type: 'string' },
          responsable: { type: 'string' },
          horaRecepcion: { type: 'string' },
          horaAtencion: { type: 'string' },
          usoPlantilla: { type: 'string' },
          ortografiaCoherencia: { type: 'string' },
          evidenciaAdjunta: { type: 'string' },
          estadoTicket: { type: 'string' },
          hallazgoDetalle: { type: 'string' },
          accionRecomendada: { type: 'string' },
          resumenEvaluacion: { type: 'string' },
          plantillaGenerada: { type: 'string' },
        },
        required: [
          'ticketId',
          'frente',
          'usoPlantilla',
          'ortografiaCoherencia',
          'evidenciaAdjunta',
          'estadoTicket',
          'hallazgoDetalle',
          'accionRecomendada',
          'resumenEvaluacion',
          'plantillaGenerada',
        ],
      },
    },
  },
  required: ['resumenMuestra', 'cases'],
};

const INGEST_REPORT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    executiveSummary: { type: 'string' },
    tickets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          ticketId: { type: 'string' },
          fechaAuditoria: { type: 'string' },
          sitioRegional: { type: 'string' },
          frente: { type: 'string' },
          responsable: { type: 'string' },
          horaRecepcion: { type: 'string' },
          horaAtencion: { type: 'string' },
          usoPlantilla: { type: 'string' },
          ortografiaCoherencia: { type: 'string' },
          evidenciaAdjunta: { type: 'string' },
          estadoTicket: { type: 'string' },
          hallazgoDetalle: { type: 'string' },
          accionRecomendada: { type: 'string' },
          plantillaGenerada: { type: 'string' },
        },
        required: ['ticketId', 'frente', 'responsable'],
      },
    },
    actionPlans: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          frente: { type: 'string' },
          hallazgoAsociado: { type: 'string' },
          accionCorrectiva: { type: 'string' },
          responsable: { type: 'string' },
          fechaCompromiso: { type: 'string' },
        },
        required: ['frente', 'hallazgoAsociado', 'accionCorrectiva', 'responsable'],
      },
    },
  },
  required: ['executiveSummary', 'tickets', 'actionPlans'],
};

function mapNormalizedMultiCases(
  rawCases: unknown[],
  prefix: string,
  refFallbackPrefix: string,
  startIndex = 0
) {
  return rawCases.map((raw, idx) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const normalized = normalizeEvaluatedTicket(
      item as Record<string, string>,
      'screenshot_ai',
      `${prefix}${startIndex + idx + 1}`
    );
    return {
      caseNumber:
        typeof item.caseNumber === 'number' && item.caseNumber > 0
          ? startIndex + idx + 1
          : startIndex + idx + 1,
      paginaReferencia:
        typeof item.paginaReferencia === 'string' && item.paginaReferencia.trim()
          ? item.paginaReferencia.trim()
          : `${refFallbackPrefix} ${startIndex + idx + 1}`,
      resumenEvaluacion:
        typeof item.resumenEvaluacion === 'string'
          ? item.resumenEvaluacion.trim()
          : '',
      plantillaGenerada:
        normalized.generatedTemplate ||
        (typeof item.plantillaGenerada === 'string' ? item.plantillaGenerada : ''),
      ticket: normalized,
    };
  });
}

async function evaluateImageChunkWithGemini(opts: {
  images: Array<{ base64: string; mimeType: string; name: string }>;
  frontHint?: string;
  auditorNotes?: string;
  extraTextContext?: string;
  sourceLabel: string;
  startIndex: number;
}) {
  const ai = getGeminiClient();
  const today = new Date().toISOString().slice(0, 10);
  const imageManifest = opts.images
    .map((img, i) => `- Imagen ${opts.startIndex + i + 1}: ${img.name}`)
    .join('\n');

  const prompt = `Eres un Auditor Senior de Calidad ITSM/ANS.
Analiza TODAS las imágenes adjuntas correspondientes a ${opts.sourceLabel}.
Identifica cada caso/ticket por separado en orden de aparición y audítalo según las reglas ITSM/ANS:
- Mesa de Ayuda: escalamiento <= 15 minutos desde la hora de recepción.
- Soporte en Sitio: primera nota/respuesta en sitio < 60 minutos desde la hora de recepción.
- Uso de plantilla estándar ("Cumple", "Parcial" o "No Cumple").
- Ortografía y coherencia ("Cumple", "Con Observaciones" o "No Cumple").
- Evidencia adjunta ("Sí", "No" o "N/A") y estado del ticket ("Abierto", "En espera" o "Cerrado").
- Si falta fecha en la captura, usa ${today} e indícalo brevemente en hallazgoDetalle.
- En "paginaReferencia", indica el nombre de la captura correspondiente.
- Sé muy breve y directo para máxima velocidad: "hallazgoDetalle", "accionRecomendada" y "resumenEvaluacion" en 1 frase concisa; "plantillaGenerada" compacta (4-6 líneas estándar ITSM listas para copiar); "resumenMuestra" ejecutivo en 1-2 líneas.
${OFFICIAL_ROSTER_GUIDE}
${DUAL_FRONT_EXTRACTION_RULE}
Imágenes incluidas en este bloque:
${imageManifest}
${opts.extraTextContext ? `\nTexto complementario del Word:\n${opts.extraTextContext.slice(0, 6000)}` : ''}
${opts.frontHint ? `Sugerencia de frente: ${opts.frontHint}` : ''}
${opts.auditorNotes ? `Notas del auditor: ${opts.auditorNotes}` : ''}`;

  const inputBlocks = [
    ...opts.images.map((img) => ({
      type: 'image' as const,
      mime_type: img.mimeType,
      data: img.base64,
    })),
    { type: 'text' as const, text: prompt },
  ];

  const interaction = await generateWithModelFallback(
    (model, generationConfig) =>
      ai.interactions.create({
        model,
        input: inputBlocks,
        store: false,
        ...(generationConfig ? { generation_config: generationConfig } : {}),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: MULTI_CASE_JSON_SCHEMA,
        },
      }),
    true
  );

  const parsed = safeParseAiJson<{
    resumenMuestra?: string;
    cases?: unknown[];
  }>(interaction.output_text);
  const rawCases = Array.isArray(parsed.cases) ? parsed.cases : [];
  const cases = mapNormalizedMultiCases(
    rawCases,
    'IMG',
    'Captura',
    opts.startIndex
  );
  return {
    resumenMuestra: (parsed.resumenMuestra || '').trim(),
    cases,
  };
}

async function evaluateWordTextCases(opts: {
  text: string;
  fileName: string;
  frontHint?: string;
  auditorNotes?: string;
}) {
  const deepseekKey = (process.env.DEEPSEEK_API_KEY || '').trim();
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const useDeepseek =
    Boolean(deepseekKey) &&
    (!geminiKey || (process.env.AI_PROVIDER || '').toLowerCase() === 'deepseek');

  const today = new Date().toISOString().slice(0, 10);
  const prompt = `Eres un Auditor Senior de Calidad ITSM/ANS.
Analiza el texto extraído del documento Word (${opts.fileName}), identifica cada caso/ticket por separado y audítalo según las reglas ITSM/ANS:
- Mesa de Ayuda: escalamiento <= 15 minutos desde la hora de recepción.
- Soporte en Sitio: primera nota/respuesta < 60 minutos desde la hora de recepción.
- Evalúa uso de plantilla ("Cumple", "Parcial" o "No Cumple"), ortografía ("Cumple", "Con Observaciones" o "No Cumple"), evidencia ("Sí", "No" o "N/A") y estado ("Abierto", "En espera" o "Cerrado").
- Fecha por defecto si falta: ${today}.
- Genera "plantillaGenerada" completa y "resumenMuestra" ejecutivo.
${OFFICIAL_ROSTER_GUIDE}
${DUAL_FRONT_EXTRACTION_RULE}
${opts.frontHint ? `Sugerencia general de frente: ${opts.frontHint}` : ''}
${opts.auditorNotes ? `Notas del auditor: ${opts.auditorNotes}` : ''}

CONTENIDO EXTRAÍDO DE WORD:
${opts.text.slice(0, 28000)}`;

  let parsed: { resumenMuestra?: string; cases?: unknown[] };
  if (useDeepseek) {
    const dsRes = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${deepseekKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: (process.env.DEEPSEEK_MODEL || 'deepseek-chat').trim(),
        messages: [
          {
            role: 'system',
            content:
              'Eres un Auditor Senior de Calidad ITSM/ANS. Responde estrictamente en JSON con las claves resumenMuestra (string) y cases (lista de objetos con caseNumber, paginaReferencia, ticketId, fechaAuditoria, sitioRegional, frente, responsable, horaRecepcion, horaAtencion, usoPlantilla, ortografiaCoherencia, evidenciaAdjunta, estadoTicket, hallazgoDetalle, accionRecomendada, resumenEvaluacion, plantillaGenerada).',
          },
          { role: 'user', content: prompt },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.1,
      }),
    });
    if (!dsRes.ok) {
      const errText = await dsRes.text();
      throw new Error(`Error DeepSeek API (${dsRes.status}): ${errText.slice(0, 180)}`);
    }
    const dsJson = (await dsRes.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    parsed = safeParseAiJson<{ resumenMuestra?: string; cases?: unknown[] }>(
      dsJson.choices?.[0]?.message?.content
    );
  } else {
    const ai = getGeminiClient();
    const interaction = await generateWithModelFallback(
      (model, generationConfig) =>
        ai.interactions.create({
          model,
          input: prompt,
          store: false,
          ...(generationConfig ? { generation_config: generationConfig } : {}),
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: MULTI_CASE_JSON_SCHEMA,
          },
        }),
      true
    );
    parsed = safeParseAiJson<{ resumenMuestra?: string; cases?: unknown[] }>(
      interaction.output_text
    );
  }

  const rawCases = Array.isArray(parsed.cases) ? parsed.cases : [];
  return {
    resumenMuestra:
      (parsed.resumenMuestra || '').trim() ||
      `Documento Word evaluado (${rawCases.length} casos detectados).`,
    cases: mapNormalizedMultiCases(rawCases, 'DOC', 'Sección', 0),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '60mb' }));

  // 1. Evaluar pantallazo de ticket auditado y generar plantilla ITSM estandarizada
  app.post('/api/audit/evaluate-screenshot', async (req, res) => {
    try {
      const { imageBase64, mimeType, frontHint, auditorNotes } = req.body ?? {};
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'Debes adjuntar una imagen en base64.' });
        return;
      }

      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
      const validMime =
        typeof mimeType === 'string' && mimeType.startsWith('image/')
          ? mimeType
          : 'image/png';

      const ai = getGeminiClient();

      const prompt = `Analiza este pantallazo de un caso/ticket de soporte técnico TI (Mesa de Ayuda o Soporte en Sitio).
Extrae todos los datos visibles y evalúa estrictamente la calidad operativa según las reglas ITSM/ANS:
- Mesa de Ayuda: tiempo de escalamiento <= 15 minutos desde la hora de recepción.
- Soporte en Sitio: primera nota/respuesta en sitio < 60 minutos desde la hora de recepción.
- Evalúa si cumple con plantilla estándar ("Cumple", "Parcial" o "No Cumple"), ortografía y coherencia ("Cumple", "Con Observaciones" o "No Cumple") y evidencia adjunta ("Sí", "No" o "N/A").
- Si un dato de fecha u hora no es visible en la captura, infiere la fecha de hoy (${new Date().toISOString().slice(0, 10)}) o una hora estimada razonable indicando en el hallazgo qué dato faltó en el pantallazo.
- Además, GENERA en el campo "plantillaGenerada" la plantilla operativa estandarizada completa (en español, lista para copiar y pegar en la herramienta ITSM) adaptada al frente evaluado, rellenando los datos observados en el pantallazo y dejando marcados entre corchetes [COMPLETAR] los campos obligatorios que faltaron.
${OFFICIAL_ROSTER_GUIDE}
${DUAL_FRONT_EXTRACTION_RULE}
${frontHint ? `Sugerencia de frente del auditor: ${frontHint}` : ''}
${auditorNotes ? `Notas adicionales del auditor: ${auditorNotes}` : ''}`;

      const interaction = await generateWithModelFallback(
        (model, generationConfig) =>
          ai.interactions.create({
            model,
            input: [
              {
                type: 'image',
                mime_type: validMime,
                data: cleanBase64,
              },
              { type: 'text', text: prompt },
            ],
            store: false,
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: MULTI_CASE_JSON_SCHEMA,
            },
          }),
        true
      );

      const parsed = safeParseAiJson<{
        resumenMuestra?: string;
        cases?: unknown[];
      } & Record<string, string>>(interaction.output_text);
      const rawCases = Array.isArray(parsed.cases) && parsed.cases.length > 0
        ? parsed.cases
        : [parsed];
      const cases = mapNormalizedMultiCases(rawCases, 'SCR', 'Captura', 0);

      res.json({
        ticket: cases[0]?.ticket,
        resumenEvaluacion:
          cases[0]?.resumenEvaluacion || parsed.resumenMuestra || '',
        plantillaGenerada: cases[0]?.plantillaGenerada || '',
        resumenMuestra:
          (parsed.resumenMuestra || '').trim() ||
          cases[0]?.resumenEvaluacion ||
          '',
        cases,
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Error al evaluar el pantallazo.');
      console.error('Error /api/audit/evaluate-screenshot:', error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1b. Evaluar PDF consolidado con muestra aleatoria de múltiples casos (3 a 4+ pantallazos)
  app.post('/api/audit/evaluate-pdf', async (req, res) => {
    try {
      const { pdfBase64, fileName, frontHint, auditorNotes } = req.body ?? {};
      if (!pdfBase64 || typeof pdfBase64 !== 'string') {
        res.status(400).json({ error: 'Debes adjuntar un archivo PDF en base64.' });
        return;
      }

      const cleanBase64 = pdfBase64.replace(/^data:[^;]+;base64,/, '').trim();
      if (cleanBase64.length < 100) {
        res.status(400).json({ error: 'El archivo PDF está vacío o corrupto.' });
        return;
      }

      const ai = getGeminiClient();
      const today = new Date().toISOString().slice(0, 10);

      const prompt = `Eres un Auditor Senior de Calidad ITSM/ANS.
El usuario consolidó en este archivo PDF (${fileName || 'muestra_casos.pdf'}) una muestra aleatoria de varios casos (típicamente 3 a 4 casos con pantallazos pegados).
Analiza TODAS las páginas e imágenes del PDF, identifica cada caso/ticket por separado (en orden de aparición) y audita cada uno de forma independiente según las reglas ITSM/ANS:
- Mesa de Ayuda: tiempo de escalamiento <= 15 minutos desde la hora de recepción.
- Soporte en Sitio: primera nota/respuesta en sitio < 60 minutos desde la hora de recepción.
- Uso de plantilla estándar ("Cumple", "Parcial" o "No Cumple").
- Ortografía y coherencia ("Cumple", "Con Observaciones" o "No Cumple").
- Evidencia adjunta ("Sí", "No" o "N/A") y estado del ticket ("Abierto", "En espera" o "Cerrado").
- Si falta la fecha en algún pantallazo, usa ${today} e indícalo en el hallazgo del caso. Si falta una hora exacta, estima razonablemente según lo visible o deja constancia en "hallazgoDetalle".
- Para CADA caso detectado, genera una "plantillaGenerada" completa y lista para copiar en la herramienta ITSM (adaptada a Mesa de Ayuda o Soporte en Sitio, con los datos del pantallazo y marcando [COMPLETAR] donde falte información obligatoria).
- Redacta un "resumenMuestra" ejecutivo (3 a 5 líneas) consolidando los hallazgos de toda la muestra para revisión previa antes de presentar en comité.
${OFFICIAL_ROSTER_GUIDE}
${DUAL_FRONT_EXTRACTION_RULE}
${frontHint ? `Sugerencia general de frente del auditor: ${frontHint}` : ''}
${auditorNotes ? `Instrucciones o foco del auditor: ${auditorNotes}` : ''}`;

      const interaction = await generateWithModelFallback(
        (model, generationConfig) =>
          ai.interactions.create({
            model,
            input: [
              {
                type: 'document',
                mime_type: 'application/pdf',
                data: cleanBase64,
              },
              { type: 'text', text: prompt },
            ],
            store: false,
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: MULTI_CASE_JSON_SCHEMA,
            },
          }),
        true,
        { totalBudgetMs: 46_000, perAttemptMs: 26_000 }
      );

      const parsed = safeParseAiJson<{ resumenMuestra?: string; cases?: unknown[] }>(
        interaction.output_text
      );
      const rawCases = Array.isArray(parsed.cases) ? parsed.cases : [];

      const cases = rawCases.map((rawItem: unknown, idx: number) => {
        const item = (rawItem ?? {}) as Record<string, unknown>;
        const normalized = normalizeEvaluatedTicket(
          item as Record<string, string>,
          'screenshot_ai',
          `PDF${idx + 1}`
        );
        return {
          caseNumber:
            typeof item.caseNumber === 'number' && item.caseNumber > 0
              ? item.caseNumber
              : idx + 1,
          paginaReferencia:
            typeof item.paginaReferencia === 'string' && item.paginaReferencia.trim()
              ? item.paginaReferencia.trim()
              : `Página ${idx + 1}`,
          resumenEvaluacion:
            typeof item.resumenEvaluacion === 'string'
              ? item.resumenEvaluacion.trim()
              : '',
          plantillaGenerada:
            normalized.generatedTemplate ||
            (typeof item.plantillaGenerada === 'string'
              ? item.plantillaGenerada
              : ''),
          ticket: normalized,
        };
      });

      res.json({
        resumenMuestra:
          typeof parsed.resumenMuestra === 'string' && parsed.resumenMuestra.trim()
            ? parsed.resumenMuestra.trim()
            : `Muestra PDF evaluada: ${cases.length} casos detectados.`,
        cases,
      });
    } catch (error) {
      const formatted = formatGeminiError(
        error,
        'Error al analizar el archivo PDF con la muestra de casos.'
      );
      console.error('Error /api/audit/evaluate-pdf:', error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1c. Evaluar lote ilimitado de pantallazos (ej. 15, 20, 30+ fotos semanales o capturas extraídas de Word)
  app.post('/api/audit/evaluate-images-batch', async (req, res) => {
    try {
      const {
        images,
        frontHint,
        auditorNotes,
        startIndex = 0,
        extraTextContext,
        sourceLabel,
      } = req.body ?? {};
      if (!Array.isArray(images) || images.length === 0) {
        res.status(400).json({ error: 'Debes adjuntar al menos una imagen para auditar el lote.' });
        return;
      }

      if (!(process.env.GEMINI_API_KEY || '').trim()) {
        res.status(400).json({
          error:
            'El análisis visual de pantallazos requiere GEMINI_API_KEY configurada en el servidor (DeepSeek solo procesa texto).',
        });
        return;
      }

      const normalizedImages = images
        .filter(
          (img: unknown): img is { imageBase64: string; mimeType?: string; fileName?: string } =>
            Boolean(img && typeof (img as { imageBase64?: unknown }).imageBase64 === 'string')
        )
        .map((img, idx) => ({
          base64: img.imageBase64.replace(/^data:[^;]+;base64,/, '').trim(),
          mimeType:
            typeof img.mimeType === 'string' && img.mimeType.startsWith('image/')
              ? img.mimeType
              : 'image/png',
          name: (img.fileName || `Captura_${Number(startIndex) + idx + 1}.png`).trim(),
        }))
        .filter((img) => img.base64.length > 20);

      if (normalizedImages.length === 0) {
        res.status(400).json({ error: 'Las imágenes adjuntas están vacías o corruptas.' });
        return;
      }

      const chunkSize = 2;
      const chunkTasks: Array<() => Promise<Awaited<ReturnType<typeof evaluateImageChunkWithGemini>>>> = [];
      for (let offset = 0; offset < normalizedImages.length; offset += chunkSize) {
        const chunk = normalizedImages.slice(offset, offset + chunkSize);
        const isFirst = offset === 0;
        const localOffset = offset;
        chunkTasks.push(() =>
          evaluateImageChunkWithGemini({
            images: chunk,
            frontHint: typeof frontHint === 'string' ? frontHint : '',
            auditorNotes: typeof auditorNotes === 'string' ? auditorNotes : '',
            extraTextContext:
              isFirst && typeof extraTextContext === 'string'
                ? extraTextContext
                : undefined,
            sourceLabel:
              typeof sourceLabel === 'string' && sourceLabel.trim()
                ? sourceLabel.trim()
                : `lote de pantallazos (${chunk.length} capturas)`,
            startIndex: Number(startIndex) + localOffset,
          })
        );
      }

      const chunkResults = await runWithConcurrency(chunkTasks, 2);
      const allCases: ReturnType<typeof mapNormalizedMultiCases> = [];
      const summaries: string[] = [];

      for (const result of chunkResults) {
        if (result.resumenMuestra) summaries.push(result.resumenMuestra);
        for (const item of result.cases) {
          allCases.push({
            ...item,
            caseNumber: Number(startIndex) + allCases.length + 1,
          });
        }
      }

      res.json({
        resumenMuestra:
          summaries[0] ||
          `Lote de ${normalizedImages.length} pantallazos evaluado (${allCases.length} casos detectados).`,
        cases: allCases,
      });
    } catch (error) {
      const formatted = formatGeminiError(
        error,
        'Error al analizar el lote de pantallazos.'
      );
      console.error('Error /api/audit/evaluate-images-batch:', error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1c-bis. Evaluar texto extraído de documento Word (.docx) en el navegador (payload ligero sin límite de tamaño)
  app.post('/api/audit/evaluate-word-text', async (req, res) => {
    try {
      const { text, fileName, frontHint, auditorNotes } = req.body ?? {};
      if (!text || typeof text !== 'string' || text.trim().length < 25) {
        res.status(400).json({
          error: 'El documento Word no contiene texto suficiente ni imágenes auditables.',
        });
        return;
      }
      const result = await evaluateWordTextCases({
        text: text.trim(),
        fileName: typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'muestra.docx',
        frontHint: typeof frontHint === 'string' ? frontHint : '',
        auditorNotes: typeof auditorNotes === 'string' ? auditorNotes : '',
      });
      res.json({ ...result, extractedImagesCount: 0 });
    } catch (error) {
      const formatted = formatGeminiError(
        error,
        'Error al analizar el contenido del documento Word.'
      );
      console.error('Error /api/audit/evaluate-word-text:', error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1d. Evaluar archivo Word (.docx / .doc) extrayendo imágenes originales sin distorsión + texto
  app.post('/api/audit/evaluate-word', async (req, res) => {
    try {
      const { fileBase64, fileName, frontHint, auditorNotes } = req.body ?? {};
      if (!fileBase64 || typeof fileBase64 !== 'string') {
        res.status(400).json({ error: 'Debes adjuntar un archivo Word (.docx o .doc).' });
        return;
      }

      const cleanBase64 = fileBase64.replace(/^data:[^;]+;base64,/, '').trim();
      const buffer = Buffer.from(cleanBase64, 'base64');
      if (buffer.length < 100) {
        res.status(400).json({ error: 'El archivo Word está vacío o corrupto.' });
        return;
      }

      const safeName = typeof fileName === 'string' && fileName.trim() ? fileName.trim() : 'muestra.docx';
      const isDocx = safeName.toLowerCase().endsWith('.docx');
      const isLegacyDoc = safeName.toLowerCase().endsWith('.doc') && !isDocx;

      if (isLegacyDoc) {
        let extractedText = '';
        try {
          extractedText = await extractLegacyDocText(buffer);
        } catch (err) {
          console.error('Legacy .doc parse error:', err);
          res.status(400).json({
            error:
              'No se pudo leer el archivo .doc antiguo. Guárdalo en Word como .docx o sube los pantallazos directamente en lote.',
          });
          return;
        }

        if (extractedText.length < 25) {
          res.status(400).json({
            error:
              'Este archivo .doc antiguo contiene principalmente capturas incrustadas sin texto legible. En Word usa "Guardar como → .docx" o sube las fotos directamente en lote para analizarlas sin distorsión.',
          });
          return;
        }

        const textResult = await evaluateWordTextCases({
          text: extractedText,
          fileName: safeName,
          frontHint: typeof frontHint === 'string' ? frontHint : '',
          auditorNotes: typeof auditorNotes === 'string' ? auditorNotes : '',
        });
        res.json({
          ...textResult,
          extractedImagesCount: 0,
        });
        return;
      }

      const { text, images, skippedNonRaster } = await extractDocxContent(buffer);

      if (images.length > 0) {
        if (!(process.env.GEMINI_API_KEY || '').trim()) {
          if (text.length >= 40) {
            const textOnly = await evaluateWordTextCases({
              text,
              fileName: safeName,
              frontHint: typeof frontHint === 'string' ? frontHint : '',
              auditorNotes: typeof auditorNotes === 'string' ? auditorNotes : '',
            });
            res.json({
              ...textOnly,
              extractedImagesCount: images.length,
            });
            return;
          }
          res.status(400).json({
            error: `El archivo Word contiene ${images.length} pantallazo(s) incrustado(s) sin texto suficiente. Configura GEMINI_API_KEY para analizar imágenes de Word directamente.`,
          });
          return;
        }

        const chunkSize = 2;
        const wordTasks: Array<() => Promise<Awaited<ReturnType<typeof evaluateImageChunkWithGemini>>>> = [];
        for (let offset = 0; offset < images.length; offset += chunkSize) {
          const chunk = images.slice(offset, offset + chunkSize);
          const isFirst = offset === 0;
          const localOffset = offset;
          const blockNum = Math.floor(offset / chunkSize) + 1;
          wordTasks.push(() =>
            evaluateImageChunkWithGemini({
              images: chunk,
              frontHint: typeof frontHint === 'string' ? frontHint : '',
              auditorNotes: typeof auditorNotes === 'string' ? auditorNotes : '',
              extraTextContext: isFirst ? text : undefined,
              sourceLabel: `documento Word "${safeName}" (imágenes originales sin compresión PDF, bloque ${blockNum})`,
              startIndex: localOffset,
            })
          );
        }

        const chunkResults = await runWithConcurrency(wordTasks, 2);
        const allCases: ReturnType<typeof mapNormalizedMultiCases> = [];
        const summaries: string[] = [];
        for (const chunkRes of chunkResults) {
          if (chunkRes.resumenMuestra) summaries.push(chunkRes.resumenMuestra);
          for (const item of chunkRes.cases) {
            allCases.push({
              ...item,
              caseNumber: allCases.length + 1,
            });
          }
        }

        const summaryNote =
          skippedNonRaster.length > 0
            ? ` (Se omitieron ${skippedNonRaster.length} objetos vectoriales no raster: ${skippedNonRaster.join(', ')}).`
            : '';

        res.json({
          resumenMuestra:
            (summaries.join(' ') ||
              `Documento Word (.docx) evaluado con ${images.length} imagen(es) originales intactas: ${allCases.length} casos detectados.`) +
            summaryNote,
          cases: allCases,
          extractedImagesCount: images.length,
        });
        return;
      }

      if (text.length >= 25) {
        const textResult = await evaluateWordTextCases({
          text,
          fileName: safeName,
          frontHint: typeof frontHint === 'string' ? frontHint : '',
          auditorNotes: typeof auditorNotes === 'string' ? auditorNotes : '',
        });
        res.json({
          ...textResult,
          extractedImagesCount: 0,
        });
        return;
      }

      res.status(400).json({
        error:
          skippedNonRaster.length > 0
            ? `El documento Word solo contiene objetos vectoriales (${skippedNonRaster.join(', ')}) sin imágenes PNG/JPG ni texto legible. Pega los pantallazos como imagen o súbelos directamente en lote.`
            : 'El archivo .docx no contiene imágenes ni texto auditable.',
      });
    } catch (error) {
      const formatted = formatGeminiError(
        error,
        'Error al analizar el archivo Word (.docx / .doc).'
      );
      console.error('Error /api/audit/evaluate-word:', error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Ingerir informes operativos (texto, actas, logs o tablas) y alimentar tablero + planes
  app.post('/api/audit/ingest-report', async (req, res) => {
    try {
      const { reportText, fileName } = req.body ?? {};
      if (!reportText || typeof reportText !== 'string' || reportText.trim().length < 15) {
        res.status(400).json({
          error: 'El informe debe contener texto operativo suficiente para analizar.',
        });
        return;
      }

      const deepseekKey = (process.env.DEEPSEEK_API_KEY || '').trim();
      const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
      const useDeepseek =
        Boolean(deepseekKey) &&
        (!geminiKey || (process.env.AI_PROVIDER || '').toLowerCase() === 'deepseek');

      const today = new Date().toISOString().slice(0, 10);

      const prompt = `Eres un analista senior de calidad ITSM/ANS. Lee el siguiente informe operativo (puede ser un reporte semanal, bitácora de mesa de ayuda/soporte en sitio, correo de cierre o tabla exportada) y extrae:
1. Todos los casos/tickets auditables mencionados, evaluando cumplimiento de tiempos (Mesa de Ayuda <= 15 min, Soporte en Sitio < 60 min), uso de plantilla, ortografía/coherencia, evidencia adjunta y estado.
2. Si un caso tiene incumplimientos o hallazgos relevantes, incluye también acciones correctivas recomendadas en "actionPlans".
3. Genera un "executiveSummary" conciso (3 a 5 líneas) listo para comité semanal.
${OFFICIAL_ROSTER_GUIDE}
${DUAL_FRONT_EXTRACTION_RULE}
Fecha de referencia por defecto si el informe no indica fecha: ${today}.
Nombre del archivo/origen: ${fileName || 'Informe_Operativo'}

CONTENIDO DEL INFORME:
${reportText.slice(0, 30000)}`;

      let parsed: Record<string, unknown>;
      if (useDeepseek) {
        const dsPrompt = `${prompt}\n\nResponde SOLO en JSON válido con las claves: executiveSummary (string), tickets (lista de objetos con ticketId, fechaAuditoria, sitioRegional, frente, responsable, horaRecepcion, horaAtencion, usoPlantilla, ortografiaCoherencia, evidenciaAdjunta, estadoTicket, hallazgoDetalle, accionRecomendada, plantillaGenerada) y actionPlans (lista con frente, hallazgoAsociado, accionCorrectiva, responsable, fechaCompromiso).`;
        const dsRes = await fetch('https://api.deepseek.com/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${deepseekKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: (process.env.DEEPSEEK_MODEL || 'deepseek-chat').trim(),
            messages: [
              {
                role: 'system',
                content: 'Eres un analista senior de calidad ITSM/ANS. Devuelve estrictamente un JSON válido.',
              },
              { role: 'user', content: dsPrompt },
            ],
            response_format: { type: 'json_object' },
            temperature: 0.1,
          }),
        });
        if (!dsRes.ok) {
          const errText = await dsRes.text();
          throw new Error(`Error DeepSeek API (${dsRes.status}): ${errText.slice(0, 180)}`);
        }
        const dsJson = (await dsRes.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        parsed = safeParseAiJson<Record<string, unknown>>(
          dsJson.choices?.[0]?.message?.content
        );
      } else {
        const ai = getGeminiClient();
        const interaction = await generateWithModelFallback(
          (model, generationConfig) =>
            ai.interactions.create({
              model,
              input: prompt,
              store: false,
              ...(generationConfig ? { generation_config: generationConfig } : {}),
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: INGEST_REPORT_JSON_SCHEMA,
              },
            }),
          true
        );
        parsed = safeParseAiJson<Record<string, unknown>>(interaction.output_text);
      }
      const rawTickets = Array.isArray(parsed.tickets) ? parsed.tickets : [];
      const rawPlans = Array.isArray(parsed.actionPlans) ? parsed.actionPlans : [];

      const tickets = rawTickets.map((item: Record<string, string>, idx: number) =>
        normalizeEvaluatedTicket(item, 'report_ai', `R${idx + 1}`)
      );

      const actionPlans: ActionPlan[] = rawPlans.map(
        (p: Record<string, string>, idx: number) => {
          const front: FrontType = (p.frente || '').toLowerCase().includes('sitio')
            ? 'Soporte en Sitio'
            : 'Mesa de Ayuda';
          const commitment = /^\d{4}-\d{2}-\d{2}$/.test((p.fechaCompromiso || '').trim())
            ? p.fechaCompromiso.trim()
            : today;
          return {
            ID_Accion: `PA-${Date.now().toString(36).toUpperCase().slice(-4)}-${idx + 1}`,
            Fecha_Creacion: today,
            Semana_Periodo: getIsoWeekPeriod(today),
            Frente: front,
            Hallazgo_Asociado: (p.hallazgoAsociado || 'Hallazgo de informe').slice(0, 1000),
            Accion_Correctiva: (p.accionCorrectiva || 'Aplicar retroalimentación operativa').slice(0, 1000),
            Responsable: (p.responsable || 'Coordinador TI').slice(0, 120),
            Fecha_Compromiso: commitment,
            Estado_Accion: 'Pendiente',
          };
        }
      );

      res.json({
        executiveSummary: parsed.executiveSummary || 'Informe procesado.',
        tickets,
        actionPlans,
      });
    } catch (error) {
      const formatted = formatGeminiError(error, 'Error al procesar el informe operativo.');
      console.error('Error /api/audit/ingest-report:', error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Guardar/Sincronizar CSV en data/ del repositorio (y hacer commit a GitHub si GITHUB_TOKEN está configurado)
  app.post('/api/github/sync', async (req, res) => {
    try {
      const { ticketsCsv, plansCsv, ticketsCount, plansCount } = req.body ?? {};
      if (typeof ticketsCsv !== 'string' || typeof plansCsv !== 'string') {
        res.status(400).json({ error: 'Se requieren los contenidos CSV de tickets y planes.' });
        return;
      }
      const dataDir = path.resolve(__dirname, 'data');
      await fs.mkdir(dataDir, { recursive: true });
      await fs.writeFile(path.join(dataDir, 'auditoria_tickets.csv'), ticketsCsv, 'utf-8');
      await fs.writeFile(path.join(dataDir, 'plan_accion.csv'), plansCsv, 'utf-8');

      const token = (process.env.GITHUB_TOKEN || '').trim();
      const repo = (process.env.GITHUB_REPO || 'dannrob23/Tablero-control-Calidad-BAC').trim();
      const branch = (process.env.GITHUB_BRANCH || 'main').trim();

      if (!token) {
        res.json({
          mode: 'local_repo_files',
          message: `Archivos data/auditoria_tickets.csv (${Number(ticketsCount) || 0} reg.) y data/plan_accion.csv (${Number(plansCount) || 0} reg.) actualizados en el workspace local.`,
        });
        return;
      }

      const upsertGithubFile = async (relPath: string, content: string, message: string) => {
        const apiUrl = `https://api.github.com/repos/${repo}/contents/${relPath}`;
        const headers = {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        };
        const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
        let sha: string | undefined;
        if (getRes.ok) {
          const existing = (await getRes.json()) as { sha?: string };
          sha = existing.sha;
        } else if (getRes.status !== 404) {
          throw new Error(`Error leyendo ${relPath} en GitHub (${getRes.status}).`);
        }

        const putRes = await fetch(apiUrl, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            message,
            content: Buffer.from(content, 'utf-8').toString('base64'),
            branch,
            ...(sha ? { sha } : {}),
          }),
        });
        if (!putRes.ok) {
          const errTxt = await putRes.text();
          throw new Error(`Error guardando ${relPath} en GitHub (${putRes.status}): ${errTxt.slice(0, 180)}`);
        }
      };

      await upsertGithubFile(
        'data/auditoria_tickets.csv',
        ticketsCsv,
        `chore(data): sincronizar ${Number(ticketsCount) || 0} auditoria(s) desde tablero web`
      );
      await upsertGithubFile(
        'data/plan_accion.csv',
        plansCsv,
        `chore(data): sincronizar ${Number(plansCount) || 0} plan(es) desde tablero web`
      );

      res.json({
        mode: 'github_remote',
        message: `Sincronizado directamente en GitHub (${repo} · ${branch}).`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Error sincronizando datos con GitHub.';
      console.error('Error /api/github/sync:', error);
      res.status(500).json({ error: msg });
    }
  });

  // Ensure any unmatched /api/* path or Express body-parser error returns JSON (never HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Ruta API no encontrada.' });
  });

  app.use(
    (
      err: { status?: number; statusCode?: number; type?: string; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        const status = err?.status || err?.statusCode || (err?.type === 'entity.too.large' ? 413 : 500);
        const message =
          status === 413
            ? 'La solicitud supera el límite de tamaño permitido por el servidor. Divide la muestra en lotes más pequeños.'
            : err?.message || 'Error interno en la API del servidor.';
        res.status(status).json({ error: message });
        return;
      }
      next(err);
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
