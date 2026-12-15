import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { extractDocxContent } from './wordParser.ts';

test('extractDocxContent extracts text and 16 native images in document order without cap', async () => {
  const zip = new JSZip();

  const relsEntries: string[] = [];
  const docDrawings: string[] = [];
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );

  for (let i = 1; i <= 16; i += 1) {
    const fileName = `image${i}.png`;
    zip.file(`word/media/${fileName}`, tinyPng);
    relsEntries.push(
      `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${fileName}"/>`
    );
    docDrawings.push(`<w:p><w:r><w:t>Caso ${i}: INC-450${i}</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="rId${i}"/></w:drawing></w:r></w:p>`);
  }

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships>${relsEntries.join('')}</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document><w:body>${docDrawings.join('')}</w:body></w:document>`
  );

  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  const result = await extractDocxContent(buf);

  assert.equal(result.images.length, 16);
  assert.equal(result.images[0].name, 'image1.png');
  assert.equal(result.images[9].name, 'image10.png');
  assert.equal(result.images[15].name, 'image16.png');
  assert.equal(result.images[0].mimeType, 'image/png');
  assert.match(result.text, /Caso 16: INC-45016/);
  assert.equal(result.skippedNonRaster.length, 0);
});
