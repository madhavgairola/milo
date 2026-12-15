import { extractTextFromPdfBuffer } from './extract';

/**
 * Extracts Google Drive file ID from standard shareable links.
 * Reused & adapted from EchoSphere's lib/drive/index.ts.
 */
export function parseGoogleDriveUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const clean = rawUrl.trim();

  const fileDMatch = clean.match(/\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (fileDMatch) return fileDMatch[1];

  const docDMatch = clean.match(/\/document\/d\/([a-zA-Z0-9_-]+)/i);
  if (docDMatch) return docDMatch[1];

  const idQueryMatch = clean.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
  if (idQueryMatch) return idQueryMatch[1];

  if (/^[a-zA-Z0-9_-]{25,}$/.test(clean)) {
    return clean;
  }

  return null;
}

export interface DriveDownloadResult {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  extractedText: string;
}

/**
 * Downloads a publicly shared Google Drive file or Google Doc and extracts text.
 */
export async function fetchGoogleDriveNote(rawUrl: string, customTitle?: string): Promise<DriveDownloadResult> {
  const fileId = parseGoogleDriveUrl(rawUrl);
  if (!fileId) {
    throw new Error('Invalid Google Drive or Google Docs URL. Paste a shareable link containing /file/d/... or /document/d/...');
  }

  const privateFileError =
    "The Google Drive file appears private or inaccessible. Set sharing to 'Anyone with the link can view' and try again.";

  const isGoogleDoc = rawUrl.includes('/document/d/');
  const candidateEndpoints = isGoogleDoc
    ? [
        `https://docs.google.com/document/d/${fileId}/export?format=txt`,
        `https://docs.google.com/document/d/${fileId}/export?format=pdf`,
      ]
    : [
        `https://drive.usercontent.google.com/download?id=${fileId}&export=download&authuser=0`,
        `https://drive.google.com/uc?export=download&id=${fileId}`,
        `https://docs.google.com/document/d/${fileId}/export?format=txt`,
        `https://docs.google.com/document/d/${fileId}/export?format=pdf`,
      ];

  let isPrivateDetected = false;
  let isNotFoundDetected = false;

  for (const endpoint of candidateEndpoints) {
    try {
      const res = await fetch(endpoint, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: '*/*',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });

      if (res.status === 404) {
        isNotFoundDetected = true;
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        isPrivateDetected = true;
        continue;
      }

      const contentType = res.headers.get('content-type') || '';
      const disposition = res.headers.get('content-disposition') || '';
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length === 0) continue;

      const preview = buffer.subarray(0, 1000).toString('utf-8');
      const isHtml = contentType.includes('text/html') || preview.includes('<!DOCTYPE') || preview.includes('<html');

      let resolvedBuffer = buffer;
      let resolvedMime = contentType;

      if (isHtml) {
        const confirmMatch =
          preview.match(/confirm=([0-9A-Za-z_-]+)/i) ||
          preview.match(/name="confirm"\s+value="([0-9A-Za-z_-]+)"/i);

        if (confirmMatch) {
          const confirmUrl = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=${confirmMatch[1]}&authuser=0`;
          const confirmRes = await fetch(confirmUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            redirect: 'follow',
            signal: AbortSignal.timeout(15000),
          });
          if (confirmRes.ok) {
            const confBuf = Buffer.from(await confirmRes.arrayBuffer());
            const confPrev = confBuf.subarray(0, 120).toString('utf-8');
            if (!confPrev.includes('<html') && !confPrev.includes('<!DOCTYPE')) {
              resolvedBuffer = confBuf;
              resolvedMime = confirmRes.headers.get('content-type') || 'application/pdf';
            } else {
              continue;
            }
          }
        } else {
          if (preview.toLowerCase().includes('sign in') || preview.toLowerCase().includes('request access')) {
            isPrivateDetected = true;
          }
          continue;
        }
      }

      // Extract filename from header if present
      const filenameMatch = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
      const rawFileName = filenameMatch ? decodeURIComponent(filenameMatch[1]) : customTitle ? `${customTitle}.pdf` : `drive-${fileId.slice(0, 8)}.pdf`;

      let extractedText = '';
      if (resolvedMime.includes('text/plain') || rawFileName.toLowerCase().endsWith('.txt') || rawFileName.toLowerCase().endsWith('.md')) {
        extractedText = resolvedBuffer.toString('utf-8').trim();
      } else if (resolvedBuffer.subarray(0, 4).toString('utf-8') === '%PDF' || resolvedMime.includes('pdf')) {
        extractedText = await extractTextFromPdfBuffer(resolvedBuffer);
      } else {
        // Try UTF-8 fallback, then PDF fallback
        const utf8 = resolvedBuffer.toString('utf-8').trim();
        if (utf8.length > 20 && !utf8.includes('\uFFFD\uFFFD\uFFFD')) {
          extractedText = utf8;
        } else {
          extractedText = await extractTextFromPdfBuffer(resolvedBuffer);
        }
      }

      return {
        buffer: resolvedBuffer,
        fileName: rawFileName,
        mimeType: resolvedMime || 'text/plain',
        extractedText,
      };
    } catch {
      continue;
    }
  }

  if (isPrivateDetected) throw new Error(privateFileError);
  if (isNotFoundDetected) throw new Error('Google Drive file not found (404). Check that the URL is correct.');
  throw new Error(privateFileError);
}
