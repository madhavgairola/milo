import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { computeHash, getDb, getUploadsDir, NoteDocument, saveDb } from '@/lib/db';
import { extractNoteMetadata, resynthesizeSummaryMd } from '@/lib/memory/synthesizer';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const title = String(body?.title || 'Screen Study Capture').trim();
    const whatIsOnScreen = String(body?.whatIsOnScreen || '').trim();
    const heardSummary = body?.heardSummary ? String(body.heardSummary).trim() : '';
    const explanation = String(body?.explanation || '').trim();
    const markdownBody = body?.markdownBody ? String(body.markdownBody).trim() : '';
    const conceptsInput: string[] = Array.isArray(body?.concepts) ? body.concepts.map(String) : [];

    const rawText = markdownBody
      ? markdownBody.startsWith('#')
        ? markdownBody
        : `# ${title}\n\n${markdownBody}`
      : [
          `# ${title}`,
          whatIsOnScreen ? `\n## Screen Context\n- ${whatIsOnScreen}` : '',
          heardSummary ? `\n## Audio Summary\n- ${heardSummary}` : '',
          explanation ? `\n## Key Explanation\n${explanation}` : '',
        ]
          .filter(Boolean)
          .join('\n');

    if (rawText.length < 15) {
      return NextResponse.json({ error: 'Not enough captured screen content to save.' }, { status: 400 });
    }

    const db = getDb();
    const uploadsDir = getUploadsDir();
    const safeSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'screen-note';
    const fileName = `${safeSlug}.md`;
    const storedPath = path.join(uploadsDir, `${Date.now()}_${fileName}`);
    fs.writeFileSync(storedPath, rawText, 'utf-8');

    const meta = await extractNoteMetadata(title, rawText);
    const now = new Date().toISOString();
    const mergedConcepts = Array.from(new Set([...conceptsInput, ...meta.concepts])).slice(0, 6);

    const newNote: NoteDocument = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title,
      fileName,
      sourceType: 'screen-capture',
      sourcePath: storedPath,
      contentHash: computeHash(rawText),
      rawText,
      summary: meta.summary,
      concepts: mergedConcepts,
      wordCount: rawText.split(/\s+/).length,
      createdAt: now,
      updatedAt: now,
    };

    db.notes.push(newNote);
    saveDb(db);
    await resynthesizeSummaryMd(db);

    return NextResponse.json({
      note: newNote,
      knowledgeGraph: db.knowledgeGraph,
    });
  } catch (err: any) {
    console.error('[api/library/save-screen]', err);
    return NextResponse.json({ error: err?.message || 'Failed to save screen note' }, { status: 500 });
  }
}
