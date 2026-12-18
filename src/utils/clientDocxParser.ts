import JSZip from 'jszip';

export interface ClientDocxImage {
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeKb: number;
}

export interface ClientDocxResult {
  text: string;
  images: ClientDocxImage[];
  skippedNonRaster: string[];
}

const RASTER_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
}

function extractTextFromWordXml(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab[^>]*\/>/g, '  ')
    .replace(/<w:(?:br|cr)[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<\/w:(?:p|tr)>/g, '\n');

  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  return decodeXmlEntities(stripped)
    .split('\n')
    .map((line) =>
      line.replace(/\s+/g, ' ').replace(/^\|\s*|\s*\|$/g, '').trim()
    )
    .filter(Boolean)
    .join('\n');
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export async function optimizeDataUrlForBatch(
  dataUrl: string,
  mimeType: string,
  approxBytes: number
): Promise<{ dataUrl: string; mimeType: string; sizeKb: number }> {
  const rawSizeKb = Math.max(1, Math.round(approxBytes / 1024));
  // Fast path for already compact screenshots (<160KB); compress larger images to max 1280px JPEG so 15-30+ photos upload & analyze much faster
  if (approxBytes <= 160 * 1024 || typeof Image === 'undefined') {
    return { dataUrl, mimeType, sizeKb: rawSizeKb };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl, mimeType, sizeKb: rawSizeKb });
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outUrl = canvas.toDataURL('image/jpeg', 0.8);
      const outSizeKb = Math.max(1, Math.round((outUrl.length * 0.75) / 1024));
      if (outSizeKb >= rawSizeKb && scale >= 1) {
        resolve({ dataUrl, mimeType, sizeKb: rawSizeKb });
        return;
      }
      resolve({
        dataUrl: outUrl,
        mimeType: 'image/jpeg',
        sizeKb: outSizeKb,
      });
    };
    img.onerror = () => resolve({ dataUrl, mimeType, sizeKb: rawSizeKb });
    img.src = dataUrl;
  });
}

export async function optimizeImageFileForBatch(
  file: File
): Promise<{ dataUrl: string; mimeType: string; sizeKb: number }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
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
  return optimizeDataUrlForBatch(
    rawDataUrl,
    file.type || 'image/png',
    file.size
  );
}

export async function extractDocxInBrowser(
  file: File
): Promise<ClientDocxResult> {
  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);

  const docXmlFile = zip.file('word/document.xml');
  const docXml = docXmlFile ? await docXmlFile.async('string') : '';
  const text = docXml ? extractTextFromWordXml(docXml) : '';

  const relsFile = zip.file('word/_rels/document.xml.rels');
  const relsXml = relsFile ? await relsFile.async('string') : '';
  const rIdToPath = new Map<string, string>();
  if (relsXml) {
    const relRegex =
      /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"[^>]*\/?>/g;
    let match: RegExpExecArray | null;
    while ((match = relRegex.exec(relsXml)) !== null) {
      const rId = match[1];
      let target = match[2].replace(/^\/+/, '');
      if (!target.startsWith('word/')) {
        target = `word/${target.replace(/^\.\.\//, '')}`;
      }
      rIdToPath.set(rId, target);
    }
  }

  const orderedPaths: string[] = [];
  const seenPaths = new Set<string>();
  if (docXml) {
    const embedRegex = /r:(?:embed|link)="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = embedRegex.exec(docXml)) !== null) {
      const target = rIdToPath.get(m[1]);
      if (target && target.startsWith('word/media/') && !seenPaths.has(target)) {
        seenPaths.add(target);
        orderedPaths.push(target);
      }
    }
  }

  const remainingMedia = Object.keys(zip.files)
    .filter(
      (p) => p.startsWith('word/media/') && !zip.files[p].dir && !seenPaths.has(p)
    )
    .sort(naturalCompare);
  orderedPaths.push(...remainingMedia);

  const skippedNonRaster: string[] = [];
  const rasterEntries: Array<{ baseName: string; mimeType: string; entry: JSZip.JSZipObject }> = [];

  for (const mediaPath of orderedPaths) {
    const entry = zip.file(mediaPath);
    if (!entry) continue;
    const baseName = mediaPath.split('/').pop() || mediaPath;
    const ext = baseName.split('.').pop()?.toLowerCase() || '';
    const mimeType = RASTER_MIME_MAP[ext];
    if (!mimeType) {
      skippedNonRaster.push(baseName);
      continue;
    }
    rasterEntries.push({ baseName, mimeType, entry });
  }

  const images = (
    await Promise.all(
      rasterEntries.map(async ({ baseName, mimeType, entry }) => {
        const base64 = await entry.async('base64');
        if (!base64) return null;
        const approxBytes = Math.round((base64.length * 3) / 4);
        const rawDataUrl = `data:${mimeType};base64,${base64}`;
        const opt = await optimizeDataUrlForBatch(rawDataUrl, mimeType, approxBytes);
        return {
          name: baseName,
          mimeType: opt.mimeType,
          dataUrl: opt.dataUrl,
          sizeKb: opt.sizeKb,
        } satisfies ClientDocxImage;
      })
    )
  ).filter((item): item is ClientDocxImage => item !== null);

  return { text, images, skippedNonRaster };
}

export async function safeParseJsonResponse<T = Record<string, unknown>>(
  resp: Response
): Promise<T> {
  const rawText = await resp.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!resp.ok) {
      throw new Error(
        `El servidor respondió vacío (HTTP ${resp.status}). Intenta nuevamente.`
      );
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const looksLikeHtml =
      trimmed.startsWith('<') ||
      trimmed.toLowerCase().includes('<html') ||
      trimmed.toLowerCase().includes('<!doctype');

    if (resp.status === 413) {
      throw new Error(
        'La solicitud supera el límite permitido por el servidor (HTTP 413). Divide la muestra en bloques o sube las capturas directamente en lote.'
      );
    }
    if (resp.status === 502 || resp.status === 504) {
      throw new Error(
        `El análisis tardó demasiado o el servidor se reinició (HTTP ${resp.status}). Intenta de nuevo; las capturas se procesan por bloques.`
      );
    }
    if (looksLikeHtml) {
      throw new Error(
        `La ruta de análisis devolvió una página HTML inesperada (HTTP ${resp.status}). Verifica que el servidor API esté en ejecución o recarga la página.`
      );
    }
    throw new Error(
      `Respuesta no válida del servidor (HTTP ${resp.status}): ${trimmed.slice(0, 140)}`
    );
  }
}
export function isTransientAiError(err: unknown, status?: number): boolean {
  if (status === 429 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('504') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('429') ||
    msg.includes('tardó demasiado') ||
    msg.includes('alta demanda') ||
    msg.includes('timeout') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('servidor se reinició')
  );
}
