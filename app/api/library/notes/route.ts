import { NextRequest, NextResponse } from 'next/server';
import { getDb, saveDb, seedDemoNotesIfRequested } from '@/lib/db';
import { rebuildKnowledgeGraph, resynthesizeSummaryMd } from '@/lib/memory/synthesizer';

export async function GET() {
  try {
    const db = getDb();
    if (db.notes.length > 0 && (!db.knowledgeGraph || db.knowledgeGraph.nodes.length === 0)) {
      await rebuildKnowledgeGraph(db);
      saveDb(db);
    }
    return NextResponse.json({
      notes: db.notes,
      syncedFolders: db.syncedFolders,
      weakSpots: db.weakSpots,
      knowledgeGraph: db.knowledgeGraph,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to list notes' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (body?.action === 'seed-demo') {
      const result = seedDemoNotesIfRequested();
      return NextResponse.json({
        seeded: result.seeded,
        notes: result.db.notes,
        weakSpots: result.db.weakSpots,
        knowledgeGraph: result.db.knowledgeGraph,
      });
    }
    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to process request' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Missing note id' }, { status: 400 });
    }

    const db = getDb();
    const before = db.notes.length;
    db.notes = db.notes.filter((n) => n.id !== id);
    if (db.notes.length === before) {
      return NextResponse.json({ error: 'Note not found' }, { status: 404 });
    }

    saveDb(db);
    await resynthesizeSummaryMd(db);
    return NextResponse.json({
      deleted: true,
      remainingCount: db.notes.length,
      knowledgeGraph: db.knowledgeGraph,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete note' }, { status: 500 });
  }
}
