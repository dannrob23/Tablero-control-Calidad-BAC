import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  Loader2,
  Plus,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  buildAuditTicketFromDraft,
  calculateElapsedMinutes,
  calculateQualityScore,
  computeKpiSummary,
  formatCommitteeReviewClipboard,
  getIsoWeekPeriod,
  parseCsvBatch,
  recalculateDraftMetrics,
  SLA_MDA_MAX_MINUTES,
  SLA_SITIO_MAX_MINUTES,
  ticketToReviewDraft,
  type ActionPlan,
  type ActionStatus,
  type AuditReviewDraft,
  type AuditTicket,
  type EvidenceStatus,
  type FrontType,
  type IngestedReport,
  type SpellingQuality,
  type TemplateCompliance,
  type TicketStatus,
} from '../utils/itsmAnalytics';
import {
  MESA_DE_AYUDA_STAFF,
  SITE_REGIONAL_OPTIONS,
  SOPORTE_EN_SITIO_STAFF,
  TEAM_DIRECTORY,
  canonicalizePersonName,
  findTeamMemberByName,
} from '../data/teamDirectory';
import { ProfessionalReportTemplate } from './ProfessionalReportTemplate';
import {
  buildGapActionPlansFromTickets,
  generateManagementPackage,
  sanitizeFrontNomenclature,
  triggerBlobDownload,
} from '../utils/reportGenerators';
import {
  extractDocxInBrowser,
  isTransientAiError,
  optimizeImageFileForBatch,
  safeParseJsonResponse,
} from '../utils/clientDocxParser';

interface AuditRegistryViewProps {
  tickets: AuditTicket[];
  actionPlans: ActionPlan[];
  ingestedReports: IngestedReport[];
  onAddTickets: (newTickets: AuditTicket[]) => Promise<void> | void;
  onUpdateTicketStatus: (idRegistro: string, status: TicketStatus) => void;
  onAddActionPlan: (plan: ActionPlan) => Promise<void> | void;
  onAddActionPlans: (plans: ActionPlan[]) => Promise<void> | void;
  onUpdateActionStatus: (idAccion: string, status: ActionStatus) => void;
  onAddIngestedReport: (report: IngestedReport) => Promise<void> | void;
  isCloudUser?: boolean;
  isAdminUser?: boolean;
  linkedSheetTitle?: string | null;
}

type RegistrySubTab = 'screenshot' | 'report' | 'manual' | 'batch' | 'plans';

const SAMPLE_BATCH_CSV = [
  'Fecha_Auditoria,Ticket_ID,Sitio_Regional,Frente,Analista_MDA,Hora_Recepcion,Hora_Escalamiento_MDA,Tecnico_Sitio,Hora_Primera_Nota_Sitio,Uso_Plantilla,Ortografia_Coherencia,Evidencia_Adjunta,Estado_Ticket,Hallazgo_Detalle,Accion_Recomendada',
  '2026-12-10,INC-45480,Bogotá - Sede Central,Mesa de Ayuda,Juan Carlos Montoya Hernandez,09:00,09:11,N/A,,Cumple,Cumple,Sí,Cerrado,,',
  '2026-12-10,INC-45481,Bogotá - Sede Central,Soporte en Sitio,N/A,10:15,,Santiago Andres Noel Jimenez,11:02,Cumple,Cumple,Sí,Cerrado,,',
].join('\n');

interface ScreenshotDraft {
  fechaAuditoria: string;
  ticketId: string;
  sitioRegional: string;
  frente: FrontType;
  responsable: string;
  horaRecepcion: string;
  horaAtencion: string;
  usoPlantilla: TemplateCompliance;
  ortografiaCoherencia: SpellingQuality;
  evidenciaAdjunta: EvidenceStatus;
  estadoTicket: TicketStatus;
  hallazgoDetalle: string;
  accionRecomendada: string;
  resumenEvaluacion: string;
  plantillaGenerada: string;
}

interface ReportIngestPreview {
  fileName: string;
  sourceFormat: 'csv_excel' | 'ai_report';
  executiveSummary: string;
  tickets: AuditTicket[];
  actionPlans: ActionPlan[];
}

type QueuedImageItem = {
  id: string;
  dataUrl: string;
  mimeType: string;
  fileName: string;
  sizeKb: number;
};

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`No se pudo leer ${file.name}`));
      }
    };
    reader.onerror = () => reject(new Error(`Error leyendo ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const AuditRegistryView: React.FC<AuditRegistryViewProps> = ({
  tickets,
  actionPlans,
  ingestedReports,
  onAddTickets,
  onUpdateTicketStatus,
  onAddActionPlan,
  onAddActionPlans,
  onUpdateActionStatus,
  onAddIngestedReport,
  isCloudUser = false,
  isAdminUser = false,
  linkedSheetTitle = null,
}) => {
  const [subTab, setSubTab] = useState<RegistrySubTab>('screenshot');

  const persistenceDestinationNote = isCloudUser
    ? linkedSheetTitle
      ? `en Firestore (nube) y enviado a Google Sheets '${linkedSheetTitle}'`
      : 'en Firestore (nube). Para respaldar también en Google Sheets, vincula tu hoja en el menú lateral'
    : linkedSheetTitle
      ? `en este navegador (local) y enviado a Google Sheets '${linkedSheetTitle}'`
      : 'solo en este navegador (local). Inicia sesión con Google para guardar en Firestore y Google Sheets';

  // --- Screenshot batch (unlimited) / Word (.docx/.doc) / PDF multi-case AI evaluation & review queue state ---
  const [uploadKind, setUploadKind] = useState<'images' | 'pdf' | 'word' | null>(null);
  const [queuedImages, setQueuedImages] = useState<QueuedImageItem[]>([]);
  const [wordTextContext, setWordTextContext] = useState<string>('');
  const [uploadedDataUrl, setUploadedDataUrl] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>('muestra.docx');
  const [uploadedSizeKb, setUploadedSizeKb] = useState<number>(0);
  const [frontHint, setFrontHint] = useState<string>('');
  const [auditorNotes, setAuditorNotes] = useState<string>('');
  const [evaluatingShot, setEvaluatingShot] = useState(false);
  const [evalProgressMsg, setEvalProgressMsg] = useState<string>('');
  const [shotError, setShotError] = useState<string | null>(null);
  const [shotSuccess, setShotSuccess] = useState<string | null>(null);
  const [reviewDrafts, setReviewDrafts] = useState<AuditReviewDraft[]>([]);
  const [activeDraftIdx, setActiveDraftIdx] = useState<number>(0);
  const [sampleSummary, setSampleSummary] = useState<string>('');
  const [createPlansForGaps, setCreatePlansForGaps] = useState<boolean>(true);
  const [savingReview, setSavingReview] = useState(false);
  const [copiedTpl, setCopiedTpl] = useState(false);
  const [copiedCommittee, setCopiedCommittee] = useState(false);
  const [showOfficialReportPreview, setShowOfficialReportPreview] = useState(false);
  const [autoExportDocs, setAutoExportDocs] = useState(true);
  const [regeneratingDocs, setRegeneratingDocs] = useState(false);
  const [generatedDocs, setGeneratedDocs] = useState<{
    pdfUrl: string;
    pdfName: string;
    docxUrl: string;
    docxName: string;
    generatedAt: string;
  } | null>(null);

  // --- Report ingestion state ---
  const [reportText, setReportText] = useState('');
  const [reportFileName, setReportFileName] = useState('Informe_Operativo.txt');
  const [ingestingReport, setIngestingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportSuccess, setReportSuccess] = useState<string | null>(null);
  const [reportPreview, setReportPreview] = useState<ReportIngestPreview | null>(null);

  // --- Manual form state ---
  const todayStr = new Date().toISOString().slice(0, 10);
  const [fecha, setFecha] = useState(todayStr);
  const [semana, setSemana] = useState(getIsoWeekPeriod(todayStr));
  const [ticketId, setTicketId] = useState('');
  const [regional, setRegional] = useState('Bogotá - Sede Central');
  const [frente, setFrente] = useState<FrontType>('Mesa de Ayuda');
  const [analista, setAnalista] = useState(
    MESA_DE_AYUDA_STAFF[0]?.name || 'Juan Carlos Montoya Hernandez'
  );
  const [tecnico, setTecnico] = useState(
    SOPORTE_EN_SITIO_STAFF[0]?.name || 'Santiago Andres Noel Jimenez'
  );
  const [customPersonMode, setCustomPersonMode] = useState(false);
  const [horaRecepcion, setHoraRecepcion] = useState('09:00');
  const [horaFin, setHoraFin] = useState('09:12');
  const [usoPlantilla, setUsoPlantilla] = useState<TemplateCompliance>('Cumple');
  const [ortografia, setOrtografia] = useState<SpellingQuality>('Cumple');
  const [evidencia, setEvidencia] = useState<EvidenceStatus>('Sí');
  const [estadoTicket, setEstadoTicket] = useState<TicketStatus>('Cerrado');
  const [hallazgo, setHallazgo] = useState('');
  const [accionRec, setAccionRec] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // --- Batch upload state ---
  const [batchPreview, setBatchPreview] = useState<AuditTicket[]>([]);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);

  // --- Action plan form state ---
  const [planFrente, setPlanFrente] = useState<FrontType>('Mesa de Ayuda');
  const [planHallazgo, setPlanHallazgo] = useState('');
  const [planAccion, setPlanAccion] = useState('');
  const [planResp, setPlanResp] = useState('');
  const [planFecha, setPlanFecha] = useState(todayStr);
  const [planError, setPlanError] = useState<string | null>(null);

  // Real-time SLA calculation for manual form
  const liveCalc = useMemo(() => {
    const minutes = calculateElapsedMinutes(horaRecepcion, horaFin);
    const isMda = frente === 'Mesa de Ayuda';
    const cumpleMda =
      isMda && minutes !== null ? minutes <= SLA_MDA_MAX_MINUTES : null;
    const cumpleSitio =
      !isMda && minutes !== null ? minutes < SLA_SITIO_MAX_MINUTES : null;
    const score = calculateQualityScore({
      front: frente,
      cumpleMda,
      cumpleSitio,
      usoPlantilla,
      ortografia,
      evidencia,
    });
    const slaOk = isMda ? cumpleMda === true : cumpleSitio === true;
    return { minutes, cumpleMda, cumpleSitio, score, slaOk };
  }, [frente, horaRecepcion, horaFin, usoPlantilla, ortografia, evidencia]);

  const activeDraft = reviewDrafts[activeDraftIdx] ?? null;

  // Real-time SLA calculation for currently selected case in review queue
  const activeDraftCalc = useMemo(() => {
    if (!activeDraft) return null;
    return recalculateDraftMetrics(activeDraft);
  }, [activeDraft]);

  const reviewStats = useMemo(() => {
    const included = reviewDrafts.filter((d) => d.included);
    const approvedCount = included.filter((d) => d.approved).length;
    const avgScore =
      included.length > 0
        ? Math.round(
            (included.reduce(
              (acc, d) => acc + recalculateDraftMetrics(d).score,
              0
            ) /
              included.length) *
              10
          ) / 10
        : 0;
    const gapCases = included.filter(
      (d) =>
        recalculateDraftMetrics(d).score < 90 &&
        (d.accionRecomendada.trim().length > 0 || d.hallazgoDetalle.trim().length > 0)
    );
    return {
      totalCount: reviewDrafts.length,
      includedCount: included.length,
      approvedCount,
      avgScore,
      gapCasesCount: gapCases.length,
    };
  }, [reviewDrafts]);

  const previewReportData = useMemo(() => {
    const included = reviewDrafts.filter((d) => d.included);
    const builtTickets = included.map((d, idx) =>
      buildAuditTicketFromDraft(d, 'screenshot_ai', `PREV-${idx + 1}`)
    );
    const derivedPlans: ActionPlan[] = [];
    included.forEach((d, idx) => {
      const calc = recalculateDraftMetrics(d);
      if (
        calc.score < 90 &&
        (d.accionRecomendada.trim() || d.hallazgoDetalle.trim())
      ) {
        derivedPlans.push({
          ID_Accion: `PREV-PA-${idx + 1}`,
          Fecha_Creacion: d.fechaAuditoria || new Date().toISOString().slice(0, 10),
          Semana_Periodo: getIsoWeekPeriod(
            d.fechaAuditoria || new Date().toISOString().slice(0, 10)
          ),
          Frente: d.frente,
          Hallazgo_Asociado: `${d.ticketId}: ${d.hallazgoDetalle.trim() || 'Brecha ANS/Calidad'}`,
          Accion_Correctiva:
            d.accionRecomendada.trim() ||
            'Aplicar retroalimentación y plantilla estándar ITSM',
          Responsable: d.responsable.trim() || 'Coordinación Operativa',
          Fecha_Compromiso: 'Inmediato / Semanal',
          Estado_Accion: 'Pendiente',
        });
      }
    });
    return { tickets: builtTickets, plans: derivedPlans };
  }, [reviewDrafts]);

  const updateActiveDraft = (patch: Partial<AuditReviewDraft>) => {
    setReviewDrafts((prev) =>
      prev.map((d, idx) => (idx === activeDraftIdx ? { ...d, ...patch } : d))
    );
  };

  // --- PDF & Screenshot file handlers ---
  const clearGeneratedDocs = () => {
    setGeneratedDocs((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev.pdfUrl);
        URL.revokeObjectURL(prev.docxUrl);
      }
      return null;
    });
  };

  const resetReviewQueue = () => {
    setShotError(null);
    setShotSuccess(null);
    setReviewDrafts([]);
    setActiveDraftIdx(0);
    setSampleSummary('');
    clearGeneratedDocs();
  };

  const loadAuditFiles = async (fileList: File[], appendImages = false) => {
    if (fileList.length === 0) return;
    resetReviewQueue();

    const first = fileList[0];
    const lowerFirst = first.name.toLowerCase();
    const isPdf =
      first.type === 'application/pdf' || lowerFirst.endsWith('.pdf');
    const isWord =
      lowerFirst.endsWith('.docx') ||
      lowerFirst.endsWith('.doc') ||
      first.type ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      first.type === 'application/msword';

    if (fileList.length === 1 && (isPdf || isWord)) {
      if (isPdf) {
        if (first.size > 20 * 1024 * 1024) {
          setShotError(
            'El PDF supera 20 MB (el límite del proxy en la nube es 32 MB en base64). Sube el .docx original o las capturas en lote.'
          );
          return;
        }
        const dataUrl = await readFileAsDataUrl(first);
        setQueuedImages([]);
        setWordTextContext('');
        setUploadKind('pdf');
        setUploadedDataUrl(dataUrl);
        setUploadedFileName(first.name);
        setUploadedSizeKb(Math.max(1, Math.round(first.size / 1024)));
        return;
      }

      // Word (.docx): extract images & text locally in browser so 15-30+ screenshots send in tiny chunks (never 413 or timeout)
      if (lowerFirst.endsWith('.docx')) {
        try {
          const parsedDocx = await extractDocxInBrowser(first);
          if (parsedDocx.images.length > 0) {
            const imgs: QueuedImageItem[] = parsedDocx.images.map((im, idx) => ({
              id: `docx-${Date.now()}-${idx}`,
              dataUrl: im.dataUrl,
              mimeType: im.mimeType,
              fileName: `${first.name} · ${im.name}`,
              sizeKb: im.sizeKb,
            }));
            setUploadedDataUrl(null);
            setWordTextContext(parsedDocx.text);
            setQueuedImages(imgs);
            setUploadKind('images');
            setUploadedFileName(first.name);
            setUploadedSizeKb(imgs.reduce((acc, item) => acc + item.sizeKb, 0));
            return;
          }
          if (parsedDocx.text.trim().length >= 25) {
            setQueuedImages([]);
            setWordTextContext(parsedDocx.text.trim());
            setUploadKind('word');
            setUploadedDataUrl('TEXT_ONLY_DOCX');
            setUploadedFileName(first.name);
            setUploadedSizeKb(Math.max(1, Math.round(first.size / 1024)));
            return;
          }
          setShotError(
            parsedDocx.skippedNonRaster.length > 0
              ? `El archivo Word solo contiene objetos vectoriales (${parsedDocx.skippedNonRaster.join(', ')}) sin imágenes PNG/JPG ni texto legible. Pega capturas como imagen o sube las fotos directamente.`
              : 'El archivo .docx no contiene imágenes ni texto auditable.'
          );
          return;
        } catch (err) {
          setShotError(
            err instanceof Error
              ? `No se pudo leer el archivo .docx: ${err.message}`
              : 'No se pudo leer el archivo .docx.'
          );
          return;
        }
      }

      // Legacy binary .doc
      if (first.size > 20 * 1024 * 1024) {
        setShotError(
          'El archivo .doc supera 20 MB. Guárdalo en Word como .docx o sube las capturas en lote.'
        );
        return;
      }
      const dataUrl = await readFileAsDataUrl(first);
      setQueuedImages([]);
      setWordTextContext('');
      setUploadKind('word');
      setUploadedDataUrl(dataUrl);
      setUploadedFileName(first.name);
      setUploadedSizeKb(Math.max(1, Math.round(first.size / 1024)));
      return;
    }

    const imageFiles = fileList.filter(
      (f) =>
        f.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)
    );
    if (imageFiles.length === 0) {
      setShotError(
        'Formato no compatible. Sube archivos Word (.docx / .doc), PDF (.pdf) o un lote de fotos (.png, .jpg, .webp).'
      );
      return;
    }

    const optimized = await Promise.all(
      imageFiles.map(async (file, idx) => {
        const opt = await optimizeImageFileForBatch(file);
        return {
          id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: opt.dataUrl,
          mimeType: opt.mimeType,
          fileName: file.name || `Captura_${idx + 1}.png`,
          sizeKb: opt.sizeKb,
        } satisfies QueuedImageItem;
      })
    );

    setUploadedDataUrl(null);
    setWordTextContext('');
    setUploadKind('images');
    setQueuedImages((prev) => {
      const next = appendImages ? [...prev, ...optimized] : optimized;
      const totalKb = next.reduce((acc, item) => acc + item.sizeKb, 0);
      setUploadedSizeKb(totalKb);
      setUploadedFileName(
        next.length === 1
          ? next[0].fileName
          : `Lote_${next.length}_Pantallazos.png`
      );
      return next;
    });
  };

  const handleAuditFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) {
      void loadAuditFiles(files, false);
    }
    e.target.value = '';
  };

  const handleAppendMoreImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length > 0) {
      void loadAuditFiles(files, true);
    }
    e.target.value = '';
  };

  const handleRemoveQueuedImage = (id: string) => {
    setQueuedImages((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (next.length === 0) {
        setUploadKind(null);
        setUploadedSizeKb(0);
      } else {
        setUploadedSizeKb(next.reduce((acc, item) => acc + item.sizeKb, 0));
        setUploadedFileName(
          next.length === 1
            ? next[0].fileName
            : `Lote_${next.length}_Pantallazos.png`
        );
      }
      return next;
    });
  };

  const handleScreenshotPaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/') || item.type === 'application/pdf') {
        const blob = item.getAsFile();
        if (blob) pastedFiles.push(blob);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      const shouldAppend =
        uploadKind === 'images' &&
        pastedFiles.every((f) => f.type.startsWith('image/'));
      void loadAuditFiles(pastedFiles, shouldAppend);
    }
  };

  const mapApiCasesToDrafts = (
    rawCases: Array<{
      caseNumber?: number;
      paginaReferencia?: string;
      resumenEvaluacion?: string;
      plantillaGenerada?: string;
      ticket: AuditTicket;
    }>,
    fallbackRef: string
  ): AuditReviewDraft[] =>
    rawCases.map((item, idx) =>
      ticketToReviewDraft(
        {
          ...item.ticket,
          Hallazgo_Detalle: sanitizeFrontNomenclature(
            item.ticket.Hallazgo_Detalle || ''
          ),
          Accion_Recomendada: sanitizeFrontNomenclature(
            item.ticket.Accion_Recomendada || ''
          ),
        },
        {
          caseNumber: item.caseNumber ?? idx + 1,
          paginaReferencia: item.paginaReferencia || `${fallbackRef} ${idx + 1}`,
          resumenEvaluacion: sanitizeFrontNomenclature(
            item.resumenEvaluacion || ''
          ),
          plantillaGenerada: sanitizeFrontNomenclature(
            item.plantillaGenerada || ''
          ),
        }
      )
    );

  const finalizeSampleEvaluation = async (
    drafts: AuditReviewDraft[],
    summaryText: string,
    sourceLabel: string
  ) => {
    const nextSummary = sanitizeFrontNomenclature(summaryText);
    setReviewDrafts(drafts);
    setActiveDraftIdx(0);
    setSampleSummary(nextSummary);

    const builtTickets = drafts.map((d, idx) =>
      buildAuditTicketFromDraft(d, 'screenshot_ai', `AUTO-${idx + 1}`)
    );
    const derivedPlans = buildGapActionPlansFromTickets(builtTickets);
    const pkg = await generateManagementPackage(
      {
        tickets: builtTickets,
        actionPlans: derivedPlans,
        executiveNarrative: nextSummary,
      },
      uploadedFileName
    );

    const pdfUrl = URL.createObjectURL(pkg.pdfBlob);
    const docxUrl = URL.createObjectURL(pkg.docxBlob);
    clearGeneratedDocs();
    setGeneratedDocs({
      pdfUrl,
      pdfName: pkg.pdfFilename,
      docxUrl,
      docxName: pkg.docxFilename,
      generatedAt: new Date().toLocaleTimeString('es-CO', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    });

    if (autoExportDocs && drafts.length >= 1) {
      triggerBlobDownload(pkg.pdfBlob, pkg.pdfFilename);
      setTimeout(() => {
        triggerBlobDownload(pkg.docxBlob, pkg.docxFilename);
      }, 350);
      setShotSuccess(
        `${sourceLabel} auditado (${drafts.length} ${drafts.length === 1 ? 'caso' : 'casos'}). Se generaron y descargaron ${pkg.pdfFilename} y ${pkg.docxFilename}.`
      );
    } else {
      setShotSuccess(
        `${sourceLabel} auditado (${drafts.length} ${drafts.length === 1 ? 'caso' : 'casos'}). Revisa cada hallazgo antes de guardar en el tablero.`
      );
    }
  };

  const handleEvaluateUpload = async () => {
    const hasImages = uploadKind === 'images' && queuedImages.length > 0;
    const hasDoc = (uploadKind === 'pdf' || uploadKind === 'word') && uploadedDataUrl;
    if (!hasImages && !hasDoc) {
      setShotError(
        'Primero adjunta un Word (.docx/.doc), un PDF o un lote de fotos/pantallazos.'
      );
      return;
    }

    setEvaluatingShot(true);
    setEvalProgressMsg('');
    setShotError(null);
    setShotSuccess(null);

    const postJsonWithRetry = async <T extends { error?: string }>(
      url: string,
      payload: unknown,
      fallbackError: string,
      retryMessage?: string,
      maxAttempts = 2
    ): Promise<T> => {
      let lastErr: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await safeParseJsonResponse<T>(resp);
          if (!resp.ok) {
            const err = new Error(data.error || fallbackError);
            if (attempt < maxAttempts && isTransientAiError(err, resp.status)) {
              lastErr = err;
              if (retryMessage) setEvalProgressMsg(retryMessage);
              await new Promise((r) => setTimeout(r, 1200 * attempt));
              continue;
            }
            throw err;
          }
          return data;
        } catch (err) {
          lastErr = err;
          if (attempt < maxAttempts && isTransientAiError(err)) {
            if (retryMessage) setEvalProgressMsg(retryMessage);
            await new Promise((r) => setTimeout(r, 1200 * attempt));
            continue;
          }
          throw err;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(fallbackError);
    };

    try {
      if (uploadKind === 'pdf') {
        setEvalProgressMsg('Analizando páginas del PDF...');
        const data = await postJsonWithRetry<{
          error?: string;
          resumenMuestra?: string;
          cases?: Array<{
            caseNumber?: number;
            paginaReferencia?: string;
            resumenEvaluacion?: string;
            plantillaGenerada?: string;
            ticket: AuditTicket;
          }>;
        }>(
          '/api/audit/evaluate-pdf',
          {
            pdfBase64: uploadedDataUrl,
            fileName: uploadedFileName,
            frontHint,
            auditorNotes,
          },
          'No se pudo auditar el archivo PDF.',
          'Alta latencia detectada; reintentando lectura del PDF...'
        );

        const rawCases = Array.isArray(data.cases) ? data.cases : [];
        if (rawCases.length === 0) {
          throw new Error(
            'No se detectaron casos auditables en el PDF. Verifica que los pantallazos sean legibles.'
          );
        }

        const drafts = mapApiCasesToDrafts(rawCases, 'Página');
        await finalizeSampleEvaluation(
          drafts,
          data.resumenMuestra ||
            `Muestra PDF procesada (${drafts.length} casos detectados para revisión).`,
          'PDF'
        );
      } else if (uploadKind === 'word') {
        setEvalProgressMsg('Analizando documento Word sin distorsión...');
        const isClientTextOnly = uploadedDataUrl === 'TEXT_ONLY_DOCX';
        const data = await postJsonWithRetry<{
          error?: string;
          resumenMuestra?: string;
          cases?: Array<{
            caseNumber?: number;
            paginaReferencia?: string;
            resumenEvaluacion?: string;
            plantillaGenerada?: string;
            ticket: AuditTicket;
          }>;
        }>(
          isClientTextOnly ? '/api/audit/evaluate-word-text' : '/api/audit/evaluate-word',
          isClientTextOnly
            ? {
                text: wordTextContext,
                fileName: uploadedFileName,
                frontHint,
                auditorNotes,
              }
            : {
                fileBase64: uploadedDataUrl,
                fileName: uploadedFileName,
                frontHint,
                auditorNotes,
              },
          'No se pudo auditar el documento Word.',
          'Alta latencia detectada; reintentando análisis del documento Word...'
        );

        const rawCases = Array.isArray(data.cases) ? data.cases : [];
        if (rawCases.length === 0) {
          throw new Error(
            'No se detectaron casos auditables en el documento Word. Verifica que las capturas o tablas estén completas.'
          );
        }

        const drafts = mapApiCasesToDrafts(rawCases, 'Word Captura');
        await finalizeSampleEvaluation(
          drafts,
          data.resumenMuestra ||
            `Documento Word evaluado (${drafts.length} casos detectados).`,
          'Word'
        );
      } else if (queuedImages.length === 1 && !wordTextContext) {
        setEvalProgressMsg('Analizando pantallazo...');
        const onlyImg = queuedImages[0];
        const data = await postJsonWithRetry<{
          error?: string;
          resumenEvaluacion?: string;
          resumenMuestra?: string;
          plantillaGenerada?: string;
          ticket?: AuditTicket;
          cases?: Array<{
            caseNumber?: number;
            paginaReferencia?: string;
            resumenEvaluacion?: string;
            plantillaGenerada?: string;
            ticket: AuditTicket;
          }>;
        }>(
          '/api/audit/evaluate-screenshot',
          {
            imageBase64: onlyImg.dataUrl,
            mimeType: onlyImg.mimeType,
            frontHint,
            auditorNotes,
          },
          'No se pudo evaluar el pantallazo.',
          'Alta latencia detectada; reintentando evaluación del pantallazo...'
        );

        const rawCases =
          Array.isArray(data.cases) && data.cases.length > 0
            ? data.cases
            : data.ticket
              ? [
                  {
                    caseNumber: 1,
                    paginaReferencia: onlyImg.fileName || 'Captura única',
                    resumenEvaluacion: data.resumenEvaluacion || '',
                    plantillaGenerada: data.plantillaGenerada || '',
                    ticket: data.ticket,
                  },
                ]
              : [];

        if (rawCases.length === 0) {
          throw new Error('No se detectaron datos auditables en el pantallazo.');
        }

        const drafts = mapApiCasesToDrafts(
          rawCases.map((c, idx) => ({
            ...c,
            paginaReferencia:
              c.paginaReferencia && c.paginaReferencia !== 'Captura 1'
                ? c.paginaReferencia
                : onlyImg.fileName || `Captura ${idx + 1}`,
          })),
          onlyImg.fileName || 'Captura'
        );
        await finalizeSampleEvaluation(
          drafts,
          data.resumenMuestra ||
            data.resumenEvaluacion ||
            `Evaluación visual de ${drafts.map((d) => d.ticketId).join(', ')} lista para revisión.`,
          'Pantallazo'
        );
      } else {
        // Batch mode (2, 15, 20, 30+ images or Word .docx images): chunks of 2 to avoid HTTP 504, auto-splitting to 1 on transient failure
        const chunkSize = 2;
        const totalImages = queuedImages.length;
        const totalChunks = Math.ceil(totalImages / chunkSize);
        type BatchApiCase = {
          caseNumber?: number;
          paginaReferencia?: string;
          resumenEvaluacion?: string;
          plantillaGenerada?: string;
          ticket: AuditTicket;
        };
        type BatchApiResponse = {
          error?: string;
          resumenMuestra?: string;
          cases?: BatchApiCase[];
        };
        const chunkResults = new Array<{
          summary: string;
          cases: BatchApiCase[];
        }>(totalChunks);

        const evaluateSliceWithSplitFallback = async (
          slice: typeof queuedImages,
          start: number,
          includeWordContext: boolean,
          chunkIdx: number
        ): Promise<{ summary: string; cases: BatchApiCase[] }> => {
          const payload = {
            images: slice.map((item) => ({
              imageBase64: item.dataUrl,
              mimeType: item.mimeType,
              fileName: item.fileName,
            })),
            frontHint,
            auditorNotes,
            startIndex: start,
            ...(includeWordContext && wordTextContext
              ? {
                  extraTextContext: wordTextContext,
                  sourceLabel: `documento Word "${uploadedFileName}" (imágenes originales sin compresión PDF)`,
                }
              : {}),
          };

          try {
            const data = await postJsonWithRetry<BatchApiResponse>(
              '/api/audit/evaluate-images-batch',
              payload,
              `Error evaluando el bloque ${chunkIdx + 1} de ${totalChunks}.`,
              slice.length === 1
                ? `Reintentando captura ${start + 1} de ${totalImages} por alta latencia...`
                : undefined,
              slice.length === 1 ? 2 : 1
            );
            return {
              summary:
                typeof data.resumenMuestra === 'string'
                  ? data.resumenMuestra.trim()
                  : '',
              cases: Array.isArray(data.cases) ? data.cases : [],
            };
          } catch (err) {
            if (slice.length > 1 && isTransientAiError(err)) {
              const splitSummaries: string[] = [];
              const splitCases: BatchApiCase[] = [];
              for (let i = 0; i < slice.length; i += 1) {
                setEvalProgressMsg(
                  `Bloque ${chunkIdx + 1} lento; reintentando captura ${start + i + 1} de ${totalImages} de forma individual...`
                );
                await new Promise((r) => setTimeout(r, 800));
                const singleRes = await evaluateSliceWithSplitFallback(
                  [slice[i]],
                  start + i,
                  includeWordContext && i === 0,
                  chunkIdx
                );
                if (singleRes.summary) splitSummaries.push(singleRes.summary);
                splitCases.push(...singleRes.cases);
              }
              return {
                summary: splitSummaries[0] || '',
                cases: splitCases,
              };
            }
            throw err;
          }
        };

        let completedChunks = 0;
        let nextChunkCursor = 0;
        const concurrency = Math.min(2, totalChunks);

        setEvalProgressMsg(
          `Analizando ${totalImages} capturas en bloques de ${chunkSize} (${totalChunks} ${totalChunks === 1 ? 'bloque' : 'bloques'})...`
        );

        await Promise.all(
          Array.from({ length: concurrency }, async () => {
            while (true) {
              const chunkIdx = nextChunkCursor;
              nextChunkCursor += 1;
              if (chunkIdx >= totalChunks) break;

              const start = chunkIdx * chunkSize;
              const end = Math.min(start + chunkSize, totalImages);
              const slice = queuedImages.slice(start, end);

              chunkResults[chunkIdx] = await evaluateSliceWithSplitFallback(
                slice,
                start,
                chunkIdx === 0 && Boolean(wordTextContext),
                chunkIdx
              );
              completedChunks += 1;
              setEvalProgressMsg(
                `Analizando (${completedChunks}/${totalChunks} bloques listos · ${totalImages} capturas)...`
              );
            }
          })
        );

        const collectedCases: BatchApiCase[] = [];
        const chunkSummaries: string[] = [];
        for (const chunkRes of chunkResults) {
          if (!chunkRes) continue;
          if (chunkRes.summary) chunkSummaries.push(chunkRes.summary);
          for (const item of chunkRes.cases) {
            collectedCases.push({
              ...item,
              caseNumber: collectedCases.length + 1,
            });
          }
        }

        if (collectedCases.length === 0) {
          throw new Error(
            'No se detectaron casos auditables en el lote de fotos. Verifica la legibilidad de los pantallazos.'
          );
        }

        const drafts = mapApiCasesToDrafts(collectedCases, 'Captura');
        await finalizeSampleEvaluation(
          drafts,
          chunkSummaries[0] ||
            `${wordTextContext ? `Word "${uploadedFileName}"` : `Lote de ${totalImages} fotos`} auditado (${drafts.length} casos detectados).`,
          wordTextContext ? 'Word' : `Lote de ${totalImages} fotos`
        );
      }
    } catch (err) {
      setShotError(
        err instanceof Error ? err.message : 'Error evaluando el archivo.'
      );
    } finally {
      setEvaluatingShot(false);
      setEvalProgressMsg('');
    }
  };

  const handleCopyGeneratedTemplate = async () => {
    if (!activeDraft?.plantillaGenerada) return;
    await navigator.clipboard.writeText(activeDraft.plantillaGenerada);
    setCopiedTpl(true);
    setTimeout(() => setCopiedTpl(false), 1800);
  };

  const handleCopyCommitteeSummary = async () => {
    if (reviewDrafts.length === 0) return;
    const text = formatCommitteeReviewClipboard(
      uploadedFileName,
      sampleSummary,
      reviewDrafts
    );
    await navigator.clipboard.writeText(text);
    setCopiedCommittee(true);
    setTimeout(() => setCopiedCommittee(false), 2000);
  };

  const handleApproveAllIncluded = () => {
    setReviewDrafts((prev) =>
      prev.map((d) => (d.included ? { ...d, approved: true } : d))
    );
  };

  const handleRegenerateManagementDocs = async (downloadBoth = true) => {
    if (previewReportData.tickets.length === 0) return;
    setRegeneratingDocs(true);
    try {
      const pkg = await generateManagementPackage(
        {
          tickets: previewReportData.tickets,
          actionPlans: previewReportData.plans,
          executiveNarrative: sampleSummary,
        },
        uploadedFileName
      );
      const pdfUrl = URL.createObjectURL(pkg.pdfBlob);
      const docxUrl = URL.createObjectURL(pkg.docxBlob);
      clearGeneratedDocs();
      setGeneratedDocs({
        pdfUrl,
        pdfName: pkg.pdfFilename,
        docxUrl,
        docxName: pkg.docxFilename,
        generatedAt: new Date().toLocaleTimeString('es-CO', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
      if (downloadBoth) {
        triggerBlobDownload(pkg.pdfBlob, pkg.pdfFilename);
        setTimeout(() => {
          triggerBlobDownload(pkg.docxBlob, pkg.docxFilename);
        }, 350);
      }
    } finally {
      setRegeneratingDocs(false);
    }
  };

  const handleSaveReviewedCases = async () => {
    const included = reviewDrafts.filter((d) => d.included);
    if (included.length === 0) {
      setShotError('Selecciona al menos un caso incluido para guardar en el tablero.');
      return;
    }

    setSavingReview(true);
    setShotError(null);

    try {
      const ticketsToSave = included.map((d, idx) =>
        buildAuditTicketFromDraft(d, 'screenshot_ai', `R${idx + 1}`)
      );
      await onAddTickets(ticketsToSave);

      let plansCreated = 0;
      if (createPlansForGaps) {
        const autoPlans: ActionPlan[] = [];
        included.forEach((d, idx) => {
          const calc = recalculateDraftMetrics(d);
          if (
            calc.score < 90 &&
            (d.accionRecomendada.trim() || d.hallazgoDetalle.trim())
          ) {
            autoPlans.push({
              ID_Accion: `PA-${Date.now().toString(36).toUpperCase().slice(-4)}-${idx + 1}`,
              Fecha_Creacion: todayStr,
              Semana_Periodo: getIsoWeekPeriod(d.fechaAuditoria || todayStr),
              Frente: d.frente,
              Hallazgo_Asociado: `${d.ticketId}: ${
                d.hallazgoDetalle.trim() || 'Brecha detectada en auditoría'
              }`.slice(0, 1000),
              Accion_Correctiva: (
                d.accionRecomendada.trim() ||
                'Aplicar retroalimentación y plantilla estándar ITSM'
              ).slice(0, 1000),
              Responsable: (d.responsable.trim() || 'Coordinador TI').slice(0, 120),
              Fecha_Compromiso: todayStr,
              Estado_Accion: 'Pendiente',
            });
          }
        });
        if (autoPlans.length > 0) {
          await onAddActionPlans(autoPlans);
          plansCreated = autoPlans.length;
        }
      }

      await onAddIngestedReport({
        ID_Informe: `INF-${Date.now().toString(36).toUpperCase()}`,
        fileName: uploadedFileName,
        sourceFormat: 'ai_screenshot',
        executiveSummary:
          sampleSummary.trim() ||
          `Muestra revisada (${ticketsToSave.length} casos · Promedio ${reviewStats.avgScore}/100).`,
        ticketsCount: ticketsToSave.length,
        plansCount: plansCreated,
        createdAt: todayStr,
      });

      setShotSuccess(
        `${ticketsToSave.length} ${
          ticketsToSave.length === 1 ? 'caso guardado' : 'casos guardados'
        }${
          plansCreated > 0
            ? ` y ${plansCreated} ${
                plansCreated === 1
                  ? 'plan de acción generado'
                  : 'planes de acción generados'
              }`
            : ''
        } ${persistenceDestinationNote}.`
      );
      setReviewDrafts([]);
      setActiveDraftIdx(0);
      setSampleSummary('');
      setUploadedDataUrl(null);
      setQueuedImages([]);
      setUploadKind(null);
      setAuditorNotes('');
    } catch (err) {
      setShotError(
        err instanceof Error
          ? err.message
          : 'No se pudieron guardar los casos revisados.'
      );
    } finally {
      setSavingReview(false);
    }
  };

  // --- Report ingestion handlers ---
  const handleReportFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReportError(null);
    setReportSuccess(null);
    setReportPreview(null);
    setReportFileName(file.name);

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
      let csvText = '';
      if (lower.endsWith('.csv')) {
        csvText = await file.text();
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        csvText = wb.SheetNames.map(
          (name) => `# Hoja: ${name}\n${XLSX.utils.sheet_to_csv(wb.Sheets[name])}`
        ).join('\n\n');
      }

      // Try deterministic parse if structured headers are present
      const firstLine = csvText
        .split(/\r?\n/)
        .find((l) => l.trim() && !l.startsWith('#')) || '';
      if (firstLine.includes('Ticket_ID') && firstLine.includes('Frente')) {
        const parsed = parseCsvBatch(csvText.replace(/^# Hoja:.*\n/, '')).map((r) => ({
          ...r,
          sourceType: 'csv_excel' as const,
        }));
        if (parsed.length > 0) {
          const summary = computeKpiSummary(parsed);
          setReportPreview({
            fileName: file.name,
            sourceFormat: 'csv_excel',
            executiveSummary: `Informe tabular procesado (${parsed.length} casos). ANS MDA: ${summary.mdaPct.toFixed(1)}% · ANS Sitio: ${summary.sitioPct.toFixed(1)}% · Score promedio: ${summary.avgQualityScore}/100.`,
            tickets: parsed,
            actionPlans: [],
          });
          setReportText(csvText.slice(0, 12000));
          return;
        }
      }

      setReportText(csvText.slice(0, 28000));
      return;
    }

    const txt = await file.text();
    setReportText(txt.slice(0, 28000));
  };

  const handleAnalyzeReportWithAi = async () => {
    if (reportText.trim().length < 15) {
      setReportError('Pega o carga un informe con contenido operativo para analizar.');
      return;
    }
    setIngestingReport(true);
    setReportError(null);
    setReportSuccess(null);
    setReportPreview(null);

    try {
      const resp = await fetch('/api/audit/ingest-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportText,
          fileName: reportFileName,
        }),
      });
      const data = await safeParseJsonResponse<{
        error?: string;
        executiveSummary?: string;
        tickets?: AuditTicket[];
        actionPlans?: ActionPlan[];
      }>(resp);
      if (!resp.ok) {
        throw new Error(data.error || 'Error al analizar el informe.');
      }

      setReportPreview({
        fileName: reportFileName,
        sourceFormat: 'ai_report',
        executiveSummary: data.executiveSummary || 'Informe analizado.',
        tickets: Array.isArray(data.tickets) ? data.tickets : [],
        actionPlans: Array.isArray(data.actionPlans) ? data.actionPlans : [],
      });
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'No se pudo procesar el informe.'
      );
    } finally {
      setIngestingReport(false);
    }
  };

  const handleCommitReportPreview = async () => {
    if (!reportPreview) return;
    setReportError(null);
    try {
      if (reportPreview.tickets.length > 0) {
        await onAddTickets(reportPreview.tickets);
      }
      if (reportPreview.actionPlans.length > 0) {
        await onAddActionPlans(reportPreview.actionPlans);
      }
      await onAddIngestedReport({
        ID_Informe: `INF-${Date.now().toString(36).toUpperCase()}`,
        fileName: reportPreview.fileName,
        sourceFormat: reportPreview.sourceFormat,
        executiveSummary: reportPreview.executiveSummary,
        ticketsCount: reportPreview.tickets.length,
        plansCount: reportPreview.actionPlans.length,
        createdAt: todayStr,
      });

      setReportSuccess(
        `Informe incorporado (${reportPreview.tickets.length} tickets y ${reportPreview.actionPlans.length} planes) ${persistenceDestinationNote}.`
      );
      setReportPreview(null);
      setReportText('');
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'No se pudo guardar el informe en la base de datos.'
      );
    }
  };

  // --- Manual form handlers ---
  const handleDateChange = (nextDate: string) => {
    setFecha(nextDate);
    if (nextDate) {
      setSemana(getIsoWeekPeriod(nextDate));
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!ticketId.trim()) {
      setFormError('Ingresa el identificador del ticket (ej. INC-45500).');
      return;
    }
    if (!regional.trim()) {
      setFormError('Ingresa la sede o regional.');
      return;
    }
    const personValue = frente === 'Mesa de Ayuda' ? analista.trim() : tecnico.trim();
    if (!personValue) {
      setFormError(
        frente === 'Mesa de Ayuda'
          ? 'Ingresa el nombre del Analista MDA.'
          : 'Ingresa el nombre del Técnico en Sitio.'
      );
      return;
    }
    if (liveCalc.minutes === null) {
      setFormError('Verifica que las horas de recepción y atención tengan formato válido.');
      return;
    }

    const isMda = frente === 'Mesa de Ayuda';
    const canonicalAnalista = isMda ? canonicalizePersonName(analista.trim()) : 'N/A';
    const canonicalTecnico = !isMda ? canonicalizePersonName(tecnico.trim()) : 'N/A';

    const newRecord: AuditTicket = {
      ID_Registro: `AUD-${Date.now().toString(36).toUpperCase()}`,
      Fecha_Auditoria: fecha,
      Semana_Periodo: semana.trim() || getIsoWeekPeriod(fecha),
      Ticket_ID: ticketId.trim().toUpperCase(),
      Sitio_Regional: regional.trim(),
      Frente: frente,
      Analista_MDA: canonicalAnalista,
      Hora_Recepcion: horaRecepcion,
      Hora_Escalamiento_MDA: isMda ? horaFin : '',
      Minutos_Escalamiento: isMda ? liveCalc.minutes : null,
      Cumple_MDA_15m: isMda ? liveCalc.cumpleMda : null,
      Tecnico_Sitio: canonicalTecnico,
      Hora_Primera_Nota_Sitio: !isMda ? horaFin : '',
      Minutos_Respuesta_Sitio: !isMda ? liveCalc.minutes : null,
      Cumple_Sitio_1h: !isMda ? liveCalc.cumpleSitio : null,
      Uso_Plantilla: usoPlantilla,
      Ortografia_Coherencia: ortografia,
      Evidencia_Adjunta: evidencia,
      Estado_Ticket: estadoTicket,
      Puntaje_Calidad: liveCalc.score,
      Hallazgo_Detalle: hallazgo.trim(),
      Accion_Recomendada: accionRec.trim(),
      sourceType: 'manual',
    };

    try {
      await onAddTickets([newRecord]);
      setFormSuccess(
        `Auditoría ${newRecord.Ticket_ID} guardada (${liveCalc.minutes} min · Score ${newRecord.Puntaje_Calidad}/100) ${persistenceDestinationNote}.`
      );
      setTicketId('');
      setHallazgo('');
      setAccionRec('');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'No se pudo guardar la auditoría.'
      );
    }
  };

  // --- Batch handlers ---
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBatchMessage(null);

    if (file.name.toLowerCase().endsWith('.csv')) {
      const text = await file.text();
      const parsed = parseCsvBatch(text).map((r) => ({
        ...r,
        sourceType: 'csv_excel' as const,
      }));
      setBatchPreview(parsed);
      setBatchMessage(`Archivo CSV leído: ${parsed.length} registros listos para importar.`);
    } else {
      const data = await file.arrayBuffer();
      const wb = XLSX.read(data, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[firstSheet]);
      const parsed = parseCsvBatch(csv).map((r) => ({
        ...r,
        sourceType: 'csv_excel' as const,
      }));
      setBatchPreview(parsed);
      setBatchMessage(`Archivo Excel leído: ${parsed.length} registros listos para importar.`);
    }
  };

  const handleConfirmBatch = async () => {
    if (batchPreview.length === 0) return;
    try {
      await onAddTickets(batchPreview);
      setBatchMessage(`${batchPreview.length} tickets guardados ${persistenceDestinationNote}.`);
      setBatchPreview([]);
    } catch (err) {
      setBatchMessage(
        err instanceof Error ? `Error al guardar lote: ${err.message}` : 'Error al guardar el lote.'
      );
    }
  };

  // --- Action plan handlers ---
  const handlePlanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlanError(null);
    if (!planHallazgo.trim() || !planAccion.trim() || !planResp.trim()) {
      setPlanError('Completa hallazgo, acción correctiva y responsable.');
      return;
    }
    try {
      await onAddActionPlan({
        ID_Accion: `PA-${Date.now().toString(36).toUpperCase().slice(-5)}`,
        Fecha_Creacion: todayStr,
        Semana_Periodo: getIsoWeekPeriod(todayStr),
        Frente: planFrente,
        Hallazgo_Asociado: planHallazgo.trim(),
        Accion_Correctiva: planAccion.trim(),
        Responsable: canonicalizePersonName(planResp.trim()),
        Fecha_Compromiso: planFecha,
        Estado_Accion: 'Pendiente',
      });
      setPlanHallazgo('');
      setPlanAccion('');
      setPlanResp('');
    } catch (err) {
      setPlanError(
        err instanceof Error ? err.message : 'No se pudo guardar el plan de acción.'
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className={`space-y-6 ${showOfficialReportPreview ? 'print:hidden' : ''}`}>
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Registro de Auditoría, Informes y Evaluación Visual
          </h2>
          <p className="text-xs text-slate-500">
            Sube documentos Word (.docx / .doc) sin distorsión de PDF, PDFs consolidados o lotes ilimitados de fotos (15, 20+ pantallazos semanales)
          </p>
          <p className="text-[11px] font-medium text-[#1e3a8a] mt-1">
            Destino de guardado actual: {isCloudUser ? 'Firestore en la nube' : 'Navegador local (inicia sesión con Google para nube)'} ·{' '}
            {linkedSheetTitle
              ? `Google Sheets '${linkedSheetTitle}' (sincronización automática)`
              : 'Google Sheets sin vincular (opcional en menú lateral)'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Opciones de registro"
          className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
        >
          {[
            { id: 'screenshot' as const, label: 'Evaluar Fotos / Word / PDF (IA)' },
            { id: 'report' as const, label: 'Alimentar desde Informe' },
            { id: 'manual' as const, label: 'Registro Manual' },
            { id: 'batch' as const, label: 'Carga Masiva' },
            { id: 'plans' as const, label: `Plan de Acción (${actionPlans.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === t.id
                  ? 'bg-white text-[#1e3a8a] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: EVALUAR WORD (.docx/.doc), PDF O LOTE ILIMITADO DE FOTOS + BANDEJA DE REVISIÓN PREVIA */}
      {subTab === 'screenshot' && (
        <div
          onPaste={handleScreenshotPaste}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#1d4ed8]" />
                Auditoría de Muestra en Word (.docx / .doc), PDF o Lote de Fotos (Sin Límite)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Evita la distorsión al pasar de Word a PDF: sube directamente tu archivo .docx/.doc o selecciona 15+ pantallazos en lote (también puedes pegar múltiples capturas con Ctrl+V).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN: Upload & Trigger */}
            <div className="lg:col-span-4 space-y-4">
              <label
                htmlFor="screenshot-input"
                className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-xl p-5 text-center cursor-pointer hover:border-[#1d4ed8] hover:bg-slate-50/70 transition-colors"
              >
                {uploadKind === 'images' && queuedImages.length === 1 ? (
                  <img
                    src={queuedImages[0].dataUrl}
                    alt="Vista previa del pantallazo de ticket"
                    className="max-h-[220px] w-auto object-contain rounded-lg border border-slate-200"
                  />
                ) : uploadKind === 'images' && queuedImages.length > 1 ? (
                  <div className="w-full space-y-2.5 text-left">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[#1e3a8a] tabular-nums">
                        {queuedImages.length} fotos en lote listas
                      </span>
                      <span className="text-slate-500 tabular-nums">
                        {uploadedSizeKb >= 1024
                          ? `${(uploadedSizeKb / 1024).toFixed(1)} MB`
                          : `${uploadedSizeKb} KB`}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 max-h-[190px] overflow-y-auto p-1 bg-slate-50 rounded-lg border border-slate-200">
                      {queuedImages.map((img, idx) => (
                        <div
                          key={img.id}
                          className="relative group aspect-square rounded border border-slate-200 bg-white overflow-hidden"
                        >
                          <img
                            src={img.dataUrl}
                            alt={`Captura ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                              handleRemoveQueuedImage(img.id);
                            }}
                            title={`Quitar ${img.fileName}`}
                            className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/75 text-white flex items-center justify-center opacity-85 hover:bg-red-600"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                          <span className="absolute bottom-0 left-0 right-0 bg-slate-900/65 text-[9px] text-white text-center px-0.5 truncate tabular-nums">
                            #{idx + 1}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="text-[11px] text-center font-medium text-[#1d4ed8]">
                      Clic aquí para reemplazar el lote
                    </div>
                  </div>
                ) : uploadedDataUrl && (uploadKind === 'pdf' || uploadKind === 'word') ? (
                  <div className="w-full flex flex-col items-center gap-2 py-2">
                    <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center">
                      <FileText className="w-6 h-6 text-[#1d4ed8]" />
                    </div>
                    <div className="text-sm font-semibold text-[#1e3a8a] break-all">
                      {uploadedFileName}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {uploadKind === 'word'
                        ? 'Documento Word (extracción sin distorsión)'
                        : 'PDF consolidado'}{' '}
                      ·{' '}
                      {uploadedSizeKb >= 1024
                        ? `${(uploadedSizeKb / 1024).toFixed(1)} MB`
                        : `${uploadedSizeKb} KB`}
                    </div>
                    <span className="text-xs font-medium text-[#1d4ed8]">
                      Clic para reemplazar archivo
                    </span>
                  </div>
                ) : (
                  <>
                    <UploadCloud className="w-8 h-8 text-[#1d4ed8] mb-2" />
                    <span className="text-sm font-medium text-slate-800">
                      Subir Word (.docx / .doc), PDF o Lote de Fotos
                    </span>
                    <span className="text-xs text-slate-500 mt-1">
                      Sin límite de 4–5 fotos: selecciona 15, 20 o más capturas a la vez, o pega con Ctrl+V.
                    </span>
                  </>
                )}
                <input
                  id="screenshot-input"
                  type="file"
                  multiple
                  accept="application/pdf,.pdf,.docx,.doc,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp"
                  onChange={handleAuditFileChange}
                  className="sr-only"
                />
              </label>

              {uploadKind === 'images' && (
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="screenshot-append-input"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#1d4ed8]" />
                    Agregar más fotos al lote
                    <input
                      id="screenshot-append-input"
                      type="file"
                      multiple
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleAppendMoreImages}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setQueuedImages([]);
                      setUploadKind(null);
                      setUploadedSizeKb(0);
                    }}
                    className="text-xs text-slate-500 hover:text-red-600"
                  >
                    Limpiar lote
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label
                    htmlFor="shot-front-hint"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Frente de la Muestra (opcional)
                  </label>
                  <select
                    id="shot-front-hint"
                    value={frontHint}
                    onChange={(e) => setFrontHint(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
                  >
                    <option value="">Detección automática por caso y nómina</option>
                    <option value="Mesa de Ayuda">Mesa de Ayuda (≤ 15m)</option>
                    <option value="Soporte en Sitio">Soporte en Sitio (&lt; 60m)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="shot-notes"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Foco / Notas del Auditor (opcional)
                  </label>
                  <input
                    id="shot-notes"
                    type="text"
                    value={auditorNotes}
                    onChange={(e) => setAuditorNotes(e.target.value)}
                    placeholder="ej. Verificar evidencias de cierre y uso de plantilla"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
                  />
                </div>

                <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoExportDocs}
                    onChange={(e) => setAutoExportDocs(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-[#1d4ed8] focus:ring-[#1d4ed8]"
                  />
                  <span>
                    Generar y descargar automáticamente <strong>PDF y Word (.docx)</strong> para gerencia al auditar la muestra
                  </span>
                </label>
              </div>

              <button
                type="button"
                disabled={
                  evaluatingShot ||
                  (!uploadedDataUrl && queuedImages.length === 0)
                }
                onClick={handleEvaluateUpload}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#1d4ed8] text-white text-sm font-medium hover:bg-[#1e3a8a] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {evaluatingShot ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span className="truncate">
                      {evalProgressMsg || 'Auditando muestra y generando informes...'}
                    </span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    {uploadKind === 'word'
                      ? 'Auditar Word Sin Distorsión'
                      : uploadKind === 'pdf'
                        ? 'Auditar Muestra PDF'
                        : queuedImages.length > 1
                          ? `Auditar Lote (${queuedImages.length} Fotos)`
                          : 'Evaluar Muestra y Generar Plantilla'}
                  </>
                )}
              </button>

              {shotError && (
                <div
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
                >
                  {shotError}
                </div>
              )}
              {shotSuccess && (
                <div
                  role="status"
                  className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5"
                >
                  {shotSuccess}
                </div>
              )}
            </div>

            {/* RIGHT COLUMN: Pre-Committee Multi-Case Review Workbench */}
            <div className="lg:col-span-8 space-y-4">
              {reviewDrafts.length === 0 ? (
                <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/70 text-xs text-slate-600 space-y-2.5">
                  <div className="font-semibold text-slate-800 text-sm">
                    Flujo de Auditoría Sin Distorsión y Lotes Semanales (15+ Casos)
                  </div>
                  <p>
                    1. Sube directamente tu documento <strong>Word (.docx / .doc)</strong> para extraer las capturas originales con máxima nitidez (sin pérdida por conversión a PDF), o selecciona un <strong>lote completo de 15+ fotos</strong> a la vez.
                  </p>
                  <p>
                    2. La aplicación optimiza y procesa los bloques en paralelo en segundos, detecta cada ticket por separado, evalúa tiempos ANS (≤ 15 min Mesa de Ayuda / &lt; 60 min Soporte en Sitio), plantilla, ortografía y evidencia, y genera la plantilla ITSM estandarizada.
                  </p>
                  <p>
                    3. Todos los resultados llegan primero a esta <strong>bandeja de revisión editable</strong>: podrás ajustar hallazgos y plantillas, descargar el informe ejecutivo PDF + Word Colsof y guardar todo en el tablero.
                  </p>
                </div>
              ) : (
                <div className="space-y-4 border border-blue-200 rounded-xl p-5 bg-slate-50/50">
                  {/* Review Queue Summary & Actions */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div>
                        <h4 className="font-display text-sm font-semibold text-[#1e3a8a]">
                          Revisión de Hallazgos ({reviewStats.includedCount} de {reviewStats.totalCount} casos incluidos)
                        </h4>
                        <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                          Revisados: {reviewStats.approvedCount}/{reviewStats.includedCount} · Score promedio muestra:{' '}
                          <span className="font-mono font-semibold text-[#1e3a8a]">
                            {reviewStats.avgScore}/100
                          </span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleApproveAllIncluded}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                          Aprobar Todos
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowOfficialReportPreview(true)}
                          disabled={reviewStats.includedCount === 0}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f2942] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50 whitespace-nowrap"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Vista Previa Informe Colsof
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyCommitteeSummary}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1d4ed8]/30 bg-blue-50/60 text-xs font-medium text-[#1e3a8a] hover:bg-blue-100/70 whitespace-nowrap"
                        >
                          {copiedCommittee ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedCommittee ? 'Resumen Copiado' : 'Copiar Resumen Comité'}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="sample-executive-summary"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Resumen Ejecutivo de la Muestra (editable antes de presentar)
                      </label>
                      <textarea
                        id="sample-executive-summary"
                        rows={3}
                        value={sampleSummary}
                        onChange={(e) => setSampleSummary(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
                      />
                    </div>

                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-3 flex flex-col gap-2.5 overflow-hidden">
                      <div className="text-xs min-w-0">
                        <div className="font-semibold text-emerald-900">
                          {generatedDocs
                            ? `Informes ejecutivos listos para Gerencia y Coordinación (${generatedDocs.generatedAt})`
                            : 'Exportación directa para Gerencia y Coordinación'}
                        </div>
                        <div className="text-emerald-800/90 mt-0.5 break-all">
                          {generatedDocs
                            ? `${generatedDocs.pdfName} · ${generatedDocs.docxName}`
                            : 'Genera los documentos oficiales Colsof + Banco Agrario en PDF y Word (.docx) con estos casos revisados.'}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {generatedDocs ? (
                          <>
                            <a
                              href={generatedDocs.pdfUrl}
                              download={generatedDocs.pdfName}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f2942] text-white text-xs font-medium hover:bg-[#1e3a8a] whitespace-nowrap"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Descargar PDF
                            </a>
                            <a
                              href={generatedDocs.docxUrl}
                              download={generatedDocs.docxName}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 text-xs font-medium hover:bg-emerald-100 whitespace-nowrap"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Descargar Word (.docx)
                            </a>
                            <button
                              type="button"
                              disabled={regeneratingDocs || previewReportData.tickets.length === 0}
                              onClick={() => handleRegenerateManagementDocs(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                            >
                              {regeneratingDocs ? 'Actualizando...' : 'Regenerar con ajustes'}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={regeneratingDocs || previewReportData.tickets.length === 0}
                            onClick={() => handleRegenerateManagementDocs(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f2942] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50 whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {regeneratingDocs ? 'Generando...' : 'Generar y Descargar PDF + Word'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Case Selector Strip */}
                  <div
                    role="tablist"
                    aria-label="Casos detectados en la muestra"
                    className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-[260px] overflow-y-auto pr-1"
                  >
                    {reviewDrafts.map((d, idx) => {
                      const calc = recalculateDraftMetrics(d);
                      const isActive = idx === activeDraftIdx;
                      return (
                        <button
                          key={d.draftId}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          onClick={() => setActiveDraftIdx(idx)}
                          className={`text-left rounded-lg border p-2.5 transition-colors ${
                            isActive
                              ? 'border-[#1d4ed8] bg-white ring-2 ring-[#1d4ed8]/20'
                              : 'border-slate-200 bg-white/80 hover:bg-white'
                          } ${!d.included ? 'opacity-55' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
                            <span className="font-medium truncate">
                              Caso {d.caseNumber} · {d.paginaReferencia}
                            </span>
                            {d.approved && d.included && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-1">
                            <span className="font-mono text-xs font-semibold text-[#1e3a8a] truncate">
                              {d.ticketId}
                            </span>
                            <span
                              className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                                calc.score >= 90
                                  ? 'text-emerald-700'
                                  : calc.score >= 75
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                              }`}
                            >
                              {calc.score}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected Case Review Form */}
                  {activeDraft && activeDraftCalc && (
                    <div className="space-y-4 bg-white border border-slate-200 rounded-xl p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                        <div className="text-xs">
                          <span className="font-semibold text-slate-900">
                            Caso {activeDraft.caseNumber} ({activeDraft.paginaReferencia}):{' '}
                          </span>
                          <span className="font-mono font-semibold text-[#1e3a8a] tabular-nums">
                            {activeDraftCalc.minutes !== null
                              ? `${activeDraftCalc.minutes} min`
                              : '--'}
                          </span>
                          <span className="mx-2 text-slate-300">·</span>
                          <span
                            className={
                              activeDraftCalc.slaOk
                                ? 'font-medium text-emerald-700'
                                : 'font-medium text-red-700'
                            }
                          >
                            {activeDraft.frente === 'Mesa de Ayuda'
                              ? activeDraftCalc.slaOk
                                ? 'Cumple ANS MDA (≤ 15m)'
                                : 'Incumple ANS MDA (> 15m)'
                              : activeDraftCalc.slaOk
                                ? 'Cumple ANS Sitio (< 60m)'
                                : 'Incumple ANS Sitio (≥ 60m)'}
                          </span>
                          <span className="mx-2 text-slate-300">·</span>
                          <span className="font-mono font-bold text-[#1e3a8a] tabular-nums">
                            Score: {activeDraftCalc.score}/100
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={activeDraft.included}
                              onChange={(e) =>
                                updateActiveDraft({ included: e.target.checked })
                              }
                              className="rounded border-slate-300 text-[#1d4ed8] focus:ring-[#1d4ed8]"
                            />
                            Incluir caso
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              updateActiveDraft({ approved: !activeDraft.approved })
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors ${
                              activeDraft.approved
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            {activeDraft.approved ? 'Revisado' : 'Marcar Revisado'}
                          </button>
                        </div>
                      </div>

                      {activeDraft.resumenEvaluacion && (
                        <div className="text-xs text-slate-700 bg-blue-50/70 border border-blue-200 rounded-lg p-3">
                          <span className="font-semibold text-[#1e3a8a]">Dictamen IA: </span>
                          {activeDraft.resumenEvaluacion}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Ticket ID
                          </label>
                          <input
                            type="text"
                            value={activeDraft.ticketId}
                            onChange={(e) =>
                              updateActiveDraft({ ticketId: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Frente
                          </label>
                          <select
                            value={activeDraft.frente}
                            onChange={(e) =>
                              updateActiveDraft({
                                frente: e.target.value as FrontType,
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                          >
                            <option value="Mesa de Ayuda">Mesa de Ayuda</option>
                            <option value="Soporte en Sitio">Soporte en Sitio</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Responsable
                          </label>
                          <input
                            type="text"
                            list="team-roster-datalist"
                            value={activeDraft.responsable}
                            onChange={(e) => {
                              const val = e.target.value;
                              const matched = findTeamMemberByName(val);
                              updateActiveDraft({
                                responsable: val,
                                ...(matched
                                  ? {
                                      frente: matched.front,
                                      sitioRegional:
                                        activeDraft.sitioRegional || matched.defaultSite,
                                    }
                                  : {}),
                              });
                            }}
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Hora Recepción
                          </label>
                          <input
                            type="time"
                            value={activeDraft.horaRecepcion}
                            onChange={(e) =>
                              updateActiveDraft({ horaRecepcion: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Hora Escalamiento / 1.ª Nota
                          </label>
                          <input
                            type="time"
                            value={activeDraft.horaAtencion}
                            onChange={(e) =>
                              updateActiveDraft({ horaAtencion: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Regional / Sitio
                          </label>
                          <input
                            type="text"
                            list="site-regional-datalist"
                            value={activeDraft.sitioRegional}
                            onChange={(e) =>
                              updateActiveDraft({ sitioRegional: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Uso de Plantilla
                          </label>
                          <select
                            value={activeDraft.usoPlantilla}
                            onChange={(e) =>
                              updateActiveDraft({
                                usoPlantilla: e.target.value as TemplateCompliance,
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                          >
                            <option value="Cumple">Cumple</option>
                            <option value="Parcial">Parcial</option>
                            <option value="No Cumple">No Cumple</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Ortografía / Coherencia
                          </label>
                          <select
                            value={activeDraft.ortografiaCoherencia}
                            onChange={(e) =>
                              updateActiveDraft({
                                ortografiaCoherencia: e.target.value as SpellingQuality,
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                          >
                            <option value="Cumple">Cumple</option>
                            <option value="Con Observaciones">Con Observaciones</option>
                            <option value="No Cumple">No Cumple</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Evidencia y Estado
                          </label>
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              aria-label="Evidencia adjunta del caso"
                              value={activeDraft.evidenciaAdjunta}
                              onChange={(e) =>
                                updateActiveDraft({
                                  evidenciaAdjunta: e.target.value as EvidenceStatus,
                                })
                              }
                              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white"
                            >
                              <option value="Sí">Evidencia: Sí</option>
                              <option value="No">Evidencia: No</option>
                              <option value="N/A">Evidencia: N/A</option>
                            </select>
                            <select
                              aria-label="Estado del ticket"
                              value={activeDraft.estadoTicket}
                              onChange={(e) =>
                                updateActiveDraft({
                                  estadoTicket: e.target.value as TicketStatus,
                                })
                              }
                              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs bg-white"
                            >
                              <option value="Cerrado">Cerrado</option>
                              <option value="En espera">En espera</option>
                              <option value="Abierto">Abierto</option>
                            </select>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Hallazgo Detectado (editable)
                          </label>
                          <textarea
                            rows={2}
                            value={activeDraft.hallazgoDetalle}
                            onChange={(e) =>
                              updateActiveDraft({ hallazgoDetalle: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Acción Recomendada (editable)
                          </label>
                          <textarea
                            rows={2}
                            value={activeDraft.accionRecomendada}
                            onChange={(e) =>
                              updateActiveDraft({ accionRecomendada: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label
                            htmlFor="generated-template-box"
                            className="text-xs font-semibold text-[#1e3a8a]"
                          >
                            Plantilla Estándar ITSM Generada (Caso {activeDraft.caseNumber})
                          </label>
                          <button
                            type="button"
                            onClick={handleCopyGeneratedTemplate}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1d4ed8] hover:text-[#1e3a8a]"
                          >
                            {copiedTpl ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedTpl ? 'Copiada' : 'Copiar Plantilla'}
                          </button>
                        </div>
                        <textarea
                          id="generated-template-box"
                          rows={6}
                          value={activeDraft.plantillaGenerada}
                          onChange={(e) =>
                            updateActiveDraft({ plantillaGenerada: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono bg-white leading-relaxed"
                        />
                      </div>

                      {reviewDrafts.length > 1 && (
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            disabled={activeDraftIdx === 0}
                            onClick={() =>
                              setActiveDraftIdx((prev) => Math.max(0, prev - 1))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            Caso Anterior
                          </button>
                          <span className="text-xs text-slate-500 tabular-nums">
                            Caso {activeDraftIdx + 1} de {reviewDrafts.length}
                          </span>
                          <button
                            type="button"
                            disabled={activeDraftIdx >= reviewDrafts.length - 1}
                            onClick={() =>
                              setActiveDraftIdx((prev) =>
                                Math.min(reviewDrafts.length - 1, prev + 1)
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          >
                            Siguiente Caso
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Final Commit Bar */}
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={createPlansForGaps}
                        onChange={(e) => setCreatePlansForGaps(e.target.checked)}
                        className="rounded border-slate-300 text-[#1d4ed8] focus:ring-[#1d4ed8]"
                      />
                      Generar planes de acción automáticos para hallazgos &lt; 90 pts ({reviewStats.gapCasesCount})
                    </label>
                    <button
                      type="button"
                      disabled={savingReview || reviewStats.includedCount === 0}
                      onClick={handleSaveReviewedCases}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50 whitespace-nowrap"
                    >
                      {savingReview ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Guardando muestra revisada...
                        </>
                      ) : (
                        <>
                          <ClipboardCheck className="w-4 h-4" />
                          Guardar Casos Revisados en Tablero ({reviewStats.includedCount})
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ALIMENTAR DESDE INFORMES */}
      {subTab === 'report' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#1d4ed8]" />
                  Alimentar Reporte desde Informes Operativos
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Carga informes diarios/semanales (.xlsx, .csv, .txt, .md) o pega actas/correos operativos para extraer tickets, métricas ANS y planes de acción.
                </p>
              </div>
              <label
                htmlFor="report-file-upload"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap self-start"
              >
                <FileUp className="w-4 h-4 text-[#1d4ed8]" />
                Subir Archivo de Informe
                <input
                  id="report-file-upload"
                  type="file"
                  accept=".txt,.md,.log,.csv,.xlsx,.xls"
                  onChange={handleReportFileUpload}
                  className="sr-only"
                />
              </label>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="report-text-area"
                  className="text-xs font-medium text-slate-700"
                >
                  Contenido del Informe ({reportFileName})
                </label>
                <span className="text-xs text-slate-400 tabular-nums">
                  {reportText.length} caracteres
                </span>
              </div>
              <textarea
                id="report-text-area"
                rows={7}
                value={reportText}
                onChange={(e) => setReportText(e.target.value)}
                placeholder="Pega aquí el informe semanal, resumen de cierre de mesa de ayuda, bitácora de incidentes o sube un archivo arriba..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Los archivos Excel/CSV con columnas estándar se procesan al instante; cualquier informe redactado o bitácora libre se estructura con IA.
              </p>
              <button
                type="button"
                disabled={ingestingReport || reportText.trim().length < 15}
                onClick={handleAnalyzeReportWithAi}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {ingestingReport ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Extrayendo casos e indicadores...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Analizar Informe con IA
                  </>
                )}
              </button>
            </div>

            {reportError && (
              <div
                role="alert"
                className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5"
              >
                {reportError}
              </div>
            )}
            {reportSuccess && (
              <div
                role="status"
                className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5"
              >
                {reportSuccess}
              </div>
            )}

            {reportPreview && (
              <div className="border border-blue-200 bg-blue-50/40 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h4 className="font-display text-sm font-semibold text-[#1e3a8a]">
                      Vista Previa de Extracción ({reportPreview.fileName})
                    </h4>
                    <p className="text-xs text-slate-700 mt-1">
                      {reportPreview.executiveSummary}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCommitReportPreview}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a] whitespace-nowrap shrink-0"
                  >
                    <ClipboardCheck className="w-4 h-4" />
                    Incorporar al Tablero ({reportPreview.tickets.length})
                  </button>
                </div>

                {reportPreview.tickets.length > 0 && (
                  <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-3">Ticket</th>
                          <th className="py-2 px-3">Frente</th>
                          <th className="py-2 px-3">Responsable</th>
                          <th className="py-2 px-3 text-right">ANS (min)</th>
                          <th className="py-2 px-3 text-right">Score</th>
                          <th className="py-2 px-3">Hallazgo</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {reportPreview.tickets.map((t) => {
                          const isMda = t.Frente === 'Mesa de Ayuda';
                          const mins = isMda
                            ? t.Minutos_Escalamiento
                            : t.Minutos_Respuesta_Sitio;
                          return (
                            <tr key={t.ID_Registro}>
                              <td className="py-2 px-3 font-mono font-semibold text-[#1e3a8a]">
                                {t.Ticket_ID}
                              </td>
                              <td className="py-2 px-3">{t.Frente}</td>
                              <td className="py-2 px-3">
                                {isMda ? t.Analista_MDA : t.Tecnico_Sitio}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                {mins !== null ? `${mins}m` : '-'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-[#1e3a8a] tabular-nums">
                                {t.Puntaje_Calidad}
                              </td>
                              <td className="py-2 px-3 text-slate-600 max-w-xs truncate">
                                {t.Hallazgo_Detalle || 'Sin hallazgo'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {reportPreview.actionPlans.length > 0 && (
                  <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded-lg p-3 space-y-1">
                    <div className="font-semibold text-slate-900">
                      Planes de acción sugeridos ({reportPreview.actionPlans.length}):
                    </div>
                    {reportPreview.actionPlans.map((p) => (
                      <div key={p.ID_Accion} className="text-slate-600">
                        · <span className="font-medium text-slate-800">{p.Responsable}</span>: {p.Accion_Correctiva}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* History of ingested reports */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#1d4ed8]" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Historial de Informes y Evaluaciones Procesadas
                </h3>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">
                {ingestedReports.length} registros
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Fecha</th>
                    <th className="py-2.5 px-4">Origen / Archivo</th>
                    <th className="py-2.5 px-4">Tipo</th>
                    <th className="py-2.5 px-4 text-right">Casos</th>
                    <th className="py-2.5 px-4 text-right">Planes</th>
                    <th className="py-2.5 px-4">Resumen Ejecutivo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ingestedReports.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                        Aún no se han incorporado informes ni evaluaciones visuales en esta sesión.
                      </td>
                    </tr>
                  ) : (
                    ingestedReports.map((rep) => (
                      <tr key={rep.ID_Informe} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                          {rep.createdAt || todayStr}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                          {rep.fileName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                          {rep.sourceFormat === 'ai_screenshot'
                            ? 'Pantallazo IA'
                            : rep.sourceFormat === 'csv_excel'
                              ? 'Excel / CSV'
                              : 'Informe IA'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {rep.ticketsCount}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {rep.plansCount}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 max-w-md">
                          {rep.executiveSummary}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: REGISTRO MANUAL */}
      {subTab === 'manual' && (
        <form
          onSubmit={handleManualSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
        >
          {/* Live Calculation Banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-3">
              {liveCalc.slaOk ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-red-700 shrink-0" />
              )}
              <div className="text-sm">
                <span className="font-semibold text-slate-900">Cálculo en Tiempo Real: </span>
                <span className="font-mono tabular-nums text-[#1e3a8a] font-semibold">
                  {liveCalc.minutes !== null ? `${liveCalc.minutes} min` : '--'}
                </span>
                <span className="mx-2 text-slate-300">·</span>
                <span
                  className={`font-medium ${
                    liveCalc.slaOk ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {frente === 'Mesa de Ayuda'
                    ? liveCalc.slaOk
                      ? 'Cumple ANS MDA (≤ 15 min)'
                      : 'Incumple ANS MDA (> 15 min)'
                    : liveCalc.slaOk
                      ? 'Cumple ANS Sitio (< 60 min)'
                      : 'Incumple ANS Sitio (≥ 60 min)'}
                </span>
              </div>
            </div>
            <div className="text-sm font-mono tabular-nums">
              <span className="text-slate-500">Puntaje Calidad: </span>
              <span className="font-bold text-[#1e3a8a] text-base">{liveCalc.score}/100</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="audit-date" className="block text-xs font-medium text-slate-700 mb-1">
                Fecha de Auditoría
              </label>
              <input
                id="audit-date"
                type="date"
                value={fecha}
                onChange={(e) => handleDateChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div>
              <label htmlFor="audit-week" className="block text-xs font-medium text-slate-700 mb-1">
                Semana / Periodo
              </label>
              <input
                id="audit-week"
                type="text"
                value={semana}
                onChange={(e) => setSemana(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div>
              <label htmlFor="audit-ticket-id" className="block text-xs font-medium text-slate-700 mb-1">
                Ticket ID *
              </label>
              <input
                id="audit-ticket-id"
                type="text"
                placeholder="ej. INC-45501"
                value={ticketId}
                onChange={(e) => setTicketId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div>
              <label htmlFor="audit-regional" className="block text-xs font-medium text-slate-700 mb-1">
                Sitio / Regional *
              </label>
              <input
                id="audit-regional"
                type="text"
                list="site-regional-datalist"
                value={regional}
                onChange={(e) => setRegional(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div>
              <label htmlFor="audit-front" className="block text-xs font-medium text-slate-700 mb-1">
                Frente Operativo
              </label>
              <select
                id="audit-front"
                value={frente}
                onChange={(e) => {
                  setFrente(e.target.value as FrontType);
                  setCustomPersonMode(false);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              >
                <option value="Mesa de Ayuda">Mesa de Ayuda</option>
                <option value="Soporte en Sitio">Soporte en Sitio</option>
              </select>
            </div>

            {frente === 'Mesa de Ayuda' ? (
              <div>
                <label htmlFor="audit-analyst" className="block text-xs font-medium text-slate-700 mb-1">
                  Analista Mesa de Ayuda *
                </label>
                {!customPersonMode ? (
                  <select
                    id="audit-analyst"
                    value={
                      MESA_DE_AYUDA_STAFF.some((m) => m.name === analista)
                        ? analista
                        : '__custom__'
                    }
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setCustomPersonMode(true);
                        setAnalista('');
                      } else {
                        const member = MESA_DE_AYUDA_STAFF.find(
                          (m) => m.name === e.target.value
                        );
                        setAnalista(e.target.value);
                        if (member) setRegional(member.defaultSite);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
                  >
                    {MESA_DE_AYUDA_STAFF.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                    <option value="__custom__">Otro técnico (escribir)...</option>
                  </select>
                ) : (
                  <div className="flex gap-2">
                    <input
                      id="audit-analyst"
                      type="text"
                      value={analista}
                      onChange={(e) => setAnalista(e.target.value)}
                      placeholder="Nombre del analista"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPersonMode(false);
                        setAnalista(MESA_DE_AYUDA_STAFF[0].name);
                      }}
                      className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Lista
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label htmlFor="audit-tech" className="block text-xs font-medium text-slate-700 mb-1">
                  Técnico Soporte en Sitio *
                </label>
                {!customPersonMode ? (
                  <select
                    id="audit-tech"
                    value={
                      SOPORTE_EN_SITIO_STAFF.some((m) => m.name === tecnico)
                        ? tecnico
                        : '__custom__'
                    }
                    onChange={(e) => {
                      if (e.target.value === '__custom__') {
                        setCustomPersonMode(true);
                        setTecnico('');
                      } else {
                        const member = SOPORTE_EN_SITIO_STAFF.find(
                          (m) => m.name === e.target.value
                        );
                        setTecnico(e.target.value);
                        if (member) setRegional(member.defaultSite);
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
                  >
                    {SOPORTE_EN_SITIO_STAFF.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name} — {m.role.replace('Técnico ', '')}
                      </option>
                    ))}
                    <option value="__custom__">Otro técnico (escribir)...</option>
                  </select>
                ) : (
                  <div className="flex gap-2">
                    <input
                      id="audit-tech"
                      type="text"
                      value={tecnico}
                      onChange={(e) => setTecnico(e.target.value)}
                      placeholder="Nombre del técnico"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPersonMode(false);
                        setTecnico(SOPORTE_EN_SITIO_STAFF[0].name);
                      }}
                      className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Lista
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="audit-h-start" className="block text-xs font-medium text-slate-700 mb-1">
                Hora Recepción
              </label>
              <input
                id="audit-h-start"
                type="time"
                value={horaRecepcion}
                onChange={(e) => setHoraRecepcion(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div>
              <label htmlFor="audit-h-end" className="block text-xs font-medium text-slate-700 mb-1">
                {frente === 'Mesa de Ayuda' ? 'Hora Escalamiento' : 'Hora 1.ª Nota Sitio'}
              </label>
              <input
                id="audit-h-end"
                type="time"
                value={horaFin}
                onChange={(e) => setHoraFin(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div>
              <label htmlFor="audit-template" className="block text-xs font-medium text-slate-700 mb-1">
                Uso de Plantilla
              </label>
              <select
                id="audit-template"
                value={usoPlantilla}
                onChange={(e) => setUsoPlantilla(e.target.value as TemplateCompliance)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              >
                <option value="Cumple">Cumple</option>
                <option value="Parcial">Parcial</option>
                <option value="No Cumple">No Cumple</option>
              </select>
            </div>

            <div>
              <label htmlFor="audit-spelling" className="block text-xs font-medium text-slate-700 mb-1">
                Ortografía / Coherencia
              </label>
              <select
                id="audit-spelling"
                value={ortografia}
                onChange={(e) => setOrtografia(e.target.value as SpellingQuality)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              >
                <option value="Cumple">Cumple</option>
                <option value="Con Observaciones">Con Observaciones</option>
                <option value="No Cumple">No Cumple</option>
              </select>
            </div>

            <div>
              <label htmlFor="audit-evidence" className="block text-xs font-medium text-slate-700 mb-1">
                Evidencia Adjunta
              </label>
              <select
                id="audit-evidence"
                value={evidencia}
                onChange={(e) => setEvidencia(e.target.value as EvidenceStatus)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              >
                <option value="Sí">Sí</option>
                <option value="No">No</option>
                <option value="N/A">N/A</option>
              </select>
            </div>

            <div>
              <label htmlFor="audit-status" className="block text-xs font-medium text-slate-700 mb-1">
                Estado Ticket
              </label>
              <select
                id="audit-status"
                value={estadoTicket}
                onChange={(e) => setEstadoTicket(e.target.value as TicketStatus)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              >
                <option value="Cerrado">Cerrado</option>
                <option value="En espera">En espera</option>
                <option value="Abierto">Abierto</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="audit-finding" className="block text-xs font-medium text-slate-700 mb-1">
                Detalle del Hallazgo
              </label>
              <textarea
                id="audit-finding"
                rows={2}
                placeholder="Describe brechas de calidad, tiempo o evidencia..."
                value={hallazgo}
                onChange={(e) => setHallazgo(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>

            <div>
              <label htmlFor="audit-action" className="block text-xs font-medium text-slate-700 mb-1">
                Acción Recomendada
              </label>
              <textarea
                id="audit-action"
                rows={2}
                placeholder="Acción de corrección o retroalimentación..."
                value={accionRec}
                onChange={(e) => setAccionRec(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1d4ed8]"
              />
            </div>
          </div>

          {formError && (
            <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
              {formError}
            </div>
          )}
          {formSuccess && (
            <div role="status" className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
              {formSuccess}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1d4ed8] text-white text-sm font-medium hover:bg-[#1e3a8a] transition-colors whitespace-nowrap"
            >
              <ClipboardCheck className="w-4 h-4" />
              Guardar Auditoría
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: CARGA MASIVA */}
      {subTab === 'batch' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Importación Masiva desde Excel (.xlsx) o CSV
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Calcula automáticamente minutos transcurridos, cumplimiento ANS (≤15m / &lt;60m) y puntaje.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const parsed = parseCsvBatch(SAMPLE_BATCH_CSV).map((r) => ({
                  ...r,
                  sourceType: 'csv_excel' as const,
                }));
                setBatchPreview(parsed);
                setBatchMessage(`Lote de ejemplo cargado (${parsed.length} registros).`);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileUp className="w-4 h-4" />
              Cargar Lote de Ejemplo
            </button>
          </div>

          <label
            htmlFor="batch-file-input"
            className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-xl p-8 text-center cursor-pointer hover:border-[#1d4ed8] hover:bg-slate-50/60 transition-colors"
          >
            <UploadCloud className="w-8 h-8 text-[#1d4ed8] mb-2" />
            <span className="text-sm font-medium text-slate-800">
              Seleccionar archivo .xlsx o .csv
            </span>
            <span className="text-xs text-slate-500 mt-1">
              Columnas: Fecha_Auditoria, Ticket_ID, Sitio_Regional, Frente, Analista_MDA, Hora_Recepcion, ...
            </span>
            <input
              id="batch-file-input"
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleFileUpload}
              className="sr-only"
            />
          </label>

          {batchMessage && (
            <div className="text-xs font-medium text-[#1e3a8a] bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5">
              {batchMessage}
            </div>
          )}

          {batchPreview.length > 0 && (
            <div className="space-y-3">
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">Ticket</th>
                      <th className="py-2.5 px-3">Frente</th>
                      <th className="py-2.5 px-3">Responsable</th>
                      <th className="py-2.5 px-3 text-right">Minutos</th>
                      <th className="py-2.5 px-3 text-right">Puntaje</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batchPreview.map((r) => (
                      <tr key={r.ID_Registro}>
                        <td className="py-2 px-3 font-mono">{r.Ticket_ID}</td>
                        <td className="py-2 px-3">{r.Frente}</td>
                        <td className="py-2 px-3">
                          {r.Frente === 'Mesa de Ayuda' ? r.Analista_MDA : r.Tecnico_Sitio}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {r.Frente === 'Mesa de Ayuda'
                            ? `${r.Minutos_Escalamiento ?? '-'} min`
                            : `${r.Minutos_Respuesta_Sitio ?? '-'} min`}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-semibold text-[#1e3a8a] tabular-nums">
                          {r.Puntaje_Calidad}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleConfirmBatch}
                  className="px-4 py-2 rounded-lg bg-[#1d4ed8] text-white text-sm font-medium hover:bg-[#1e3a8a] transition-colors"
                >
                  Confirmar Importación ({batchPreview.length})
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: PLANES DE ACCIÓN */}
      {subTab === 'plans' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Seguimiento de Planes de Acción (Pestaña Plan_Accion)
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                {actionPlans.length} acciones registradas
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Frente</th>
                    <th className="py-3 px-4">Hallazgo Asociado</th>
                    <th className="py-3 px-4">Acción Correctiva</th>
                    <th className="py-3 px-4">Responsable</th>
                    <th className="py-3 px-4">Compromiso</th>
                    <th className="py-3 px-4">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {actionPlans.map((plan) => {
                    const locked =
                      isCloudUser && !isAdminUser && plan.Estado_Accion === 'Cerrada';
                    return (
                      <tr key={plan.ID_Accion} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {plan.ID_Accion}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-slate-800">
                          {plan.Frente}
                        </td>
                        <td className="py-3 px-4 text-slate-700 max-w-xs">
                          {plan.Hallazgo_Asociado}
                        </td>
                        <td className="py-3 px-4 text-slate-700 max-w-xs">
                          {plan.Accion_Correctiva}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-900">
                          {plan.Responsable}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                          {plan.Fecha_Compromiso}
                        </td>
                        <td className="py-3 px-4">
                          <select
                            aria-label={`Estado de acción ${plan.ID_Accion}`}
                            value={plan.Estado_Accion}
                            disabled={locked}
                            onChange={(e) =>
                              onUpdateActionStatus(
                                plan.ID_Accion,
                                e.target.value as ActionStatus
                              )
                            }
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#1d4ed8] disabled:bg-slate-100 disabled:text-slate-500"
                          >
                            <option value="Pendiente">Pendiente</option>
                            <option value="En Proceso">En Proceso</option>
                            <option value="Cerrada">Cerrada</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Tickets con Seguimiento Abierto o Sin Cierre
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Ticket</th>
                    <th className="py-2.5 px-4">Responsable</th>
                    <th className="py-2.5 px-4">Hallazgo</th>
                    <th className="py-2.5 px-4">Estado Ticket</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tickets.filter((t) => t.Estado_Ticket !== 'Cerrado').length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 px-4 text-center text-slate-500">
                        Todos los tickets auditados se encuentran cerrados.
                      </td>
                    </tr>
                  ) : (
                    tickets
                      .filter((t) => t.Estado_Ticket !== 'Cerrado')
                      .map((t) => (
                        <tr key={t.ID_Registro}>
                          <td className="py-2.5 px-4 font-mono font-semibold text-[#1e3a8a]">
                            {t.Ticket_ID}
                          </td>
                          <td className="py-2.5 px-4">
                            {t.Frente === 'Mesa de Ayuda' ? t.Analista_MDA : t.Tecnico_Sitio}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700">
                            {t.Hallazgo_Detalle || 'Sin hallazgo detallado'}
                          </td>
                          <td className="py-2.5 px-4">
                            <select
                              aria-label={`Estado de ticket ${t.Ticket_ID}`}
                              value={t.Estado_Ticket}
                              onChange={(e) =>
                                onUpdateTicketStatus(
                                  t.ID_Registro,
                                  e.target.value as TicketStatus
                                )
                              }
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium"
                            >
                              <option value="Abierto">Abierto</option>
                              <option value="En espera">En espera</option>
                              <option value="Cerrado">Cerrado</option>
                            </select>
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <form
            onSubmit={handlePlanSubmit}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Registrar Nuevo Plan de Acción
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label htmlFor="plan-front" className="block text-xs font-medium text-slate-700 mb-1">
                  Frente
                </label>
                <select
                  id="plan-front"
                  value={planFrente}
                  onChange={(e) => setPlanFrente(e.target.value as FrontType)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="Mesa de Ayuda">Mesa de Ayuda</option>
                  <option value="Soporte en Sitio">Soporte en Sitio</option>
                </select>
              </div>
              <div>
                <label htmlFor="plan-resp" className="block text-xs font-medium text-slate-700 mb-1">
                  Responsable *
                </label>
                <input
                  id="plan-resp"
                  type="text"
                  list="team-roster-datalist"
                  value={planResp}
                  onChange={(e) => setPlanResp(e.target.value)}
                  placeholder="Nombre del responsable"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="plan-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Fecha Compromiso
                </label>
                <input
                  id="plan-date"
                  type="date"
                  value={planFecha}
                  onChange={(e) => setPlanFecha(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="plan-finding" className="block text-xs font-medium text-slate-700 mb-1">
                  Hallazgo Asociado *
                </label>
                <input
                  id="plan-finding"
                  type="text"
                  value={planHallazgo}
                  onChange={(e) => setPlanHallazgo(e.target.value)}
                  placeholder="Brecha identificada"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="plan-action" className="block text-xs font-medium text-slate-700 mb-1">
                  Acción Correctiva *
                </label>
                <input
                  id="plan-action"
                  type="text"
                  value={planAccion}
                  onChange={(e) => setPlanAccion(e.target.value)}
                  placeholder="Medida a ejecutar"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            {planError && <p className="text-xs text-red-700">{planError}</p>}
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d4ed8] text-white text-xs font-medium hover:bg-[#1e3a8a]"
              >
                <Plus className="w-4 h-4" />
                Agregar Plan de Acción
              </button>
            </div>
          </form>
        </div>
      )}

      <datalist id="team-roster-datalist">
        {TEAM_DIRECTORY.map((m) => (
          <option key={m.name} value={m.name}>
            {m.front} · {m.role}
          </option>
        ))}
      </datalist>
      <datalist id="site-regional-datalist">
        {SITE_REGIONAL_OPTIONS.map((site) => (
          <option key={site} value={site} />
        ))}
      </datalist>
      </div>

      {/* Official Colsof + Banco Agrario Pre-Committee Report Modal */}
      {showOfficialReportPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Vista Previa del Informe Oficial Colsof y Banco Agrario"
          className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-3 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
        >
          <div className="max-w-6xl mx-auto bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden print:shadow-none print:border-0 print:max-w-none">
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50 print:hidden">
              <div>
                <h3 className="font-display text-sm font-bold text-[#0f2942]">
                  Vista Previa de Comité · Informe Oficial Colsof S.A.S. / Banco Agrario
                </h3>
                <p className="text-xs text-slate-500">
                  Muestra previa basada en {previewReportData.tickets.length} casos revisados de {uploadedFileName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOfficialReportPreview(false)}
                aria-label="Cerrar vista previa del informe oficial"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
                Cerrar Vista Previa
              </button>
            </div>
            <div className="p-4 sm:p-6 print:p-0">
              <ProfessionalReportTemplate
                tickets={previewReportData.tickets}
                actionPlans={previewReportData.plans}
                initialNarrative={sampleSummary}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
