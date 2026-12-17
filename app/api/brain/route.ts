import { NextRequest, NextResponse } from 'next/server';
import { getDb, readSummaryMd, saveDb, writeSummaryMd } from '@/lib/db';
import { rebuildKnowledgeGraph, resynthesizeSummaryMd } from '@/lib/memory/synthesizer';

export async function GET() {
  try {
    const db = getDb();
    const summaryMd = readSummaryMd();

    if (db.notes.length > 0 && (!db.knowledgeGraph || db.knowledgeGraph.nodes.length === 0)) {
      await rebuildKnowledgeGraph(db);
      saveDb(db);
    }

    return NextResponse.json({
      summaryMd,
      weakSpots: db.weakSpots,
      noteCount: db.notes.length,
      sessionCount: db.sessions.length,
      knowledgeGraph: db.knowledgeGraph,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to read brain' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const summaryMd = String(body?.summaryMd ?? '');
    writeSummaryMd(summaryMd);
    return NextResponse.json({ saved: true, summaryMd });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save summary.md' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const db = getDb();

    if (body?.action === 'resolve-weakspot' && body?.concept) {
      const ws = db.weakSpots.find((w) => w.concept === body.concept);
      if (ws) {
        ws.status = 'resolved';
        saveDb(db);
      }
    }

    const summaryMd = await resynthesizeSummaryMd(db);
    return NextResponse.json({
      summaryMd,
      weakSpots: db.weakSpots,
      knowledgeGraph: db.knowledgeGraph,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to resynthesize brain' }, { status: 500 });
  }
}
