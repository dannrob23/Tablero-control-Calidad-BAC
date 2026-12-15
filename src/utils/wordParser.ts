import JSZip from 'jszip';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export interface ExtractedWordImage {
  name: string;
  mimeType: string;
  base64: string;
}

export interface ExtractedDocxResult {
  text: string;
  images: ExtractedWordImage[];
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
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export function extractTextFromWordXml(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab[^>]*\/>/g, '  ')
    .replace(/<w:(?:br|cr)[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<\/w:(?:p|tr)>/g, '\n');

  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  return decodeXmlEntities(stripped)
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').replace(/^\|\s*|\s*\|$/g, '').trim())
    .filter(Boolean)
    .join('\n');
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export async function extractDocxContent(buffer: Buffer): Promise<ExtractedDocxResult> {
  const zip = await JSZip.loadAsync(buffer);

  const docXmlFile = zip.file('word/document.xml');
  const docXml = docXmlFile ? await docXmlFile.async('string') : '';

  const textChunks: string[] = [];
  if (docXml) {
    const bodyText = extractTextFromWordXml(docXml);
    if (bodyText) textChunks.push(bodyText);
  }

  // Parse relationship map (rId -> word/media/...) to preserve exact visual order
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const relsXml = relsFile ? await relsFile.async('string') : '';
  const rIdToPath = new Map<string, string>();
  if (relsXml) {
    const relRegex = /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"[^>]*\/?>/g;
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

  // Gather ordered media references found in word/document.xml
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

  // Append any remaining media entries not explicitly linked in order (naturally sorted)
  const remainingMedia = Object.keys(zip.files)
    .filter((p) => p.startsWith('word/media/') && !zip.files[p].dir && !seenPaths.has(p))
    .sort(naturalCompare);
  orderedPaths.push(...remainingMedia);

  const images: ExtractedWordImage[] = [];
  const skippedNonRaster: string[] = [];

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
    const base64 = await entry.async('base64');
    if (base64.length > 0) {
      images.push({ name: baseName, mimeType, base64 });
    }
  }

  return {
    text: textChunks.join('\n').trim(),
    images,
    skippedNonRaster,
  };
}

export async function extractLegacyDocText(buffer: Buffer): Promise<string> {
  const WordExtractorCtor = require('word-extractor') as {
    new (): {
      extract(buf: Buffer): Promise<{
        getBody(): string;
        getHeaders(opts?: { includeFooters?: boolean }): string;
        getTextboxes(opts?: { includeHeadersAndFooters?: boolean }): string;
      }>;
    };
  };
  const extractor = new WordExtractorCtor();
  const doc = await extractor.extract(buffer);
  const parts = [
    doc.getHeaders?.({ includeFooters: true }) || '',
    doc.getBody?.() || '',
    doc.getTextboxes?.({ includeHeadersAndFooters: true }) || '',
  ]
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.join('\n\n').trim();
}
