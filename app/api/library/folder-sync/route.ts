import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { syncLocalFolder } from '@/lib/ingestion/folderSync';
import { resynthesizeSummaryMd } from '@/lib/memory/synthesizer';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    let folderPath = String(body?.folderPath || '').trim();

    if (!folderPath && body?.folderId) {
      const db = getDb();
      const found = db.syncedFolders.find((f) => f.id === body.folderId);
      if (found) folderPath = found.folderPath;
    }

    if (!folderPath) {
      return NextResponse.json({ error: 'Please provide a valid local folder path.' }, { status: 400 });
    }

    const result = await syncLocalFolder(folderPath);
    const updatedDb = getDb();
    let summaryMd: string | undefined;
    if (result.added.length > 0 || result.updated.length > 0) {
      summaryMd = await resynthesizeSummaryMd(updatedDb);
    }

    return NextResponse.json({
      folder: result.folder,
      addedCount: result.added.length,
      updatedCount: result.updated.length,
      skippedCount: result.skipped,
      added: result.added,
      updated: result.updated,
      errors: result.errors,
      notes: updatedDb.notes,
      syncedFolders: updatedDb.syncedFolders,
      summaryMd,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Folder sync failed' }, { status: 400 });
  }
}
