import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { computeHash, getDb, getUploadsDir, NoteDocument, saveDb } from '@/lib/db';
import { fetchGoogleDriveNote } from '@/lib/ingestion/drive';
import { deriveTitleFromFilename } from '@/lib/ingestion/extract';
import { extractNoteMetadata, resynthesizeSummaryMd } from '@/lib/memory/synthesizer';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const url = String(body?.url || '').trim();
    const customTitle = body?.title ? String(body.title).trim() : undefined;

    if (!url) {
      return NextResponse.json({ error: 'Please enter a Google Drive or Google Docs share URL.' }, { status: 400 });
    }

    const downloaded = await fetchGoogleDriveNote(url, customTitle);
    const title = customTitle || deriveTitleFromFilename(downloaded.fileName);

    const uploadsDir = getUploadsDir();
    const safeName = downloaded.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storedPath = path.join(uploadsDir, `${Date.now()}_${safeName}`);
    fs.writeFileSync(storedPath, downloaded.buffer);

    const db = getDb();
    const meta = await extractNoteMetadata(title, downloaded.extractedText);
    const now = new Date().toISOString();

    const newNote: NoteDocument = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title,
      fileName: downloaded.fileName,
      sourceType: 'google-drive',
      sourcePath: storedPath,
      driveUrl: url,
      contentHash: computeHash(downloaded.extractedText),
      rawText: downloaded.extractedText,
      summary: meta.summary,
      concepts: meta.concepts,
      wordCount: downloaded.extractedText.split(/\s+/).length,
      createdAt: now,
      updatedAt: now,
    };

    db.notes.push(newNote);
    saveDb(db);
    const summaryMd = await resynthesizeSummaryMd(db);

    return NextResponse.json({
      note: newNote,
      notes: db.notes,
      summaryMd,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Google Drive import failed' }, { status: 400 });
  }
}
