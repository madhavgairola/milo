import path from 'path';

/**
 * Extracts clean plain text from a PDF buffer using pdf-parse/lib/pdf-parse.js
 * directly (proven pattern from EchoSphere to avoid Next.js bundling test-file issues).
 */
export async function extractTextFromPdfBuffer(buffer: Buffer): Promise<string> {
  if (!buffer || buffer.length === 0) {
    throw new Error('PDF file buffer is empty.');
  }

  try {
    // @ts-ignore
    const pdfParse = require('pdf-parse/lib/pdf-parse.js');
    const data = await pdfParse(buffer);
    const rawText = data?.text || '';

    const cleaned = rawText
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n\s*\n/g, '\n\n')
      .trim();

    if (!cleaned || cleaned.length < 5) {
      throw new Error('The PDF contains insufficient readable text (it may be a scanned image).');
    }

    return cleaned;
  } catch (err: any) {
    throw new Error(`Failed to extract text from PDF: ${err.message}`);
  }
}

/**
 * Extracts clean UTF-8 text from an uploaded or local file buffer (.md, .txt, .pdf).
 */
export async function extractTextFromFileBuffer(buffer: Buffer, fileName: string): Promise<string> {
  const ext = path.extname(fileName).toLowerCase();

  if (ext === '.pdf') {
    return extractTextFromPdfBuffer(buffer);
  }

  if (ext === '.md' || ext === '.markdown' || ext === '.txt' || ext === '.text' || ext === '.csv' || ext === '.json') {
    const text = buffer
      .toString('utf-8')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .trim();

    if (!text || text.length < 3) {
      throw new Error(`File "${fileName}" appears to be empty.`);
    }
    return text;
  }

  throw new Error(`Unsupported file type "${ext || 'unknown'}". Supported formats: .md, .txt, .pdf.`);
}

export function deriveTitleFromFilename(fileName: string): string {
  const base = path.basename(fileName, path.extname(fileName));
  return base
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}
