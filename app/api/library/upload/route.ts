import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { computeHash, getDb, getUploadsDir, NoteDocument, saveDb } from '@/lib/db';
import { deriveTitleFromFilename, extractTextFromFileBuffer } from '@/lib/ingestion/extract';
import { extractNoteMetadata, resynthesizeSummaryMd } from '@/lib/memory/synthesizer';

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';
    const db = getDb();
    const uploadsDir = getUploadsDir();
    const added: NoteDocument[] = [];
    const updated: NoteDocument[] = [];

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const files = formData.getAll('files').filter((f): f is File => f instanceof File);

      if (files.length === 0) {
        const single = formData.get('file');
        if (single instanceof File) files.push(single);
      }

      if (files.length === 0) {
        return NextResponse.json({ error: 'No files provided' }, { status: 400 });
      }

      for (const file of files) {
        const arrayBuffer = await file.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        const rawText = await extractTextFromFileBuffer(buffer, file.name);
        const contentHash = computeHash(rawText);

        // Save physical copy inside internal library/uploads/
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const storedPath = path.join(uploadsDir, `${Date.now()}_${safeName}`);
        fs.writeFileSync(storedPath, buffer);

        const title = deriveTitleFromFilename(file.name);
        const existingIdx = db.notes.findIndex(
          (n) => n.contentHash === contentHash || (n.fileName === file.name && n.sourceType === 'upload')
        );

        const meta = await extractNoteMetadata(title, rawText);
        const now = new Date().toISOString();

        if (existingIdx !== -1) {
          const existing = db.notes[existingIdx];
          const updatedNote: NoteDocument = {
            ...existing,
            title,
            contentHash,
            rawText,
            summary: meta.summary,
            concepts: meta.concepts,
            wordCount: rawText.split(/\s+/).length,
            updatedAt: now,
          };
          db.notes[existingIdx] = updatedNote;
          updated.push(updatedNote);
        } else {
          const newNote: NoteDocument = {
            id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            title,
            fileName: file.name,
            sourceType: 'upload',
            sourcePath: storedPath,
            contentHash,
            rawText,
            summary: meta.summary,
            concepts: meta.concepts,
            wordCount: rawText.split(/\s+/).length,
            createdAt: now,
            updatedAt: now,
          };
          db.notes.push(newNote);
          added.push(newNote);
        }
      }
    } else {
      // JSON pasted note
      const body = await req.json();
      const title = String(body?.title || 'Quick Study Note').trim();
      const rawText = String(body?.content || body?.text || '').trim();
      if (!rawText || rawText.length < 10) {
        return NextResponse.json({ error: 'Please paste at least a few words of study notes.' }, { status: 400 });
      }

      const fileName = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
      const storedPath = path.join(uploadsDir, `${Date.now()}_${fileName}`);
      fs.writeFileSync(storedPath, rawText, 'utf-8');

      const meta = await extractNoteMetadata(title, rawText);
      const now = new Date().toISOString();
      const newNote: NoteDocument = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title,
        fileName,
        sourceType: 'paste',
        sourcePath: storedPath,
        contentHash: computeHash(rawText),
        rawText,
        summary: meta.summary,
        concepts: meta.concepts,
        wordCount: rawText.split(/\s+/).length,
        createdAt: now,
        updatedAt: now,
      };
      db.notes.push(newNote);
      added.push(newNote);
    }

    saveDb(db);
    const summaryMd = await resynthesizeSummaryMd(db);

    return NextResponse.json({
      added,
      updated,
      notes: db.notes,
      summaryMd,
    });
  } catch (err: any) {
    console.error('[api/library/upload]', err);
    return NextResponse.json({ error: err?.message || 'Failed to upload notes' }, { status: 500 });
  }
}
