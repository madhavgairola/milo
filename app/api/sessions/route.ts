import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

export async function GET() {
  try {
    const db = getDb();
    const studySessions = db.sessions.filter((s) => s.mode !== 'screen-buddy');
    const completed = studySessions.filter((s) => s.status === 'completed' && s.report);
    const avgMastery =
      completed.length > 0
        ? Math.round(
            completed.reduce((acc, s) => acc + (s.report?.overallScore ?? 0), 0) / completed.length
          )
        : null;

    const sortedSessions = [...studySessions].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return NextResponse.json({
      sessions: sortedSessions,
      stats: {
        totalNotes: db.notes.length,
        completedSessions: completed.length,
        avgMastery,
        activeWeakSpots: db.weakSpots.filter((w) => w.status === 'active').length,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to list sessions' }, { status: 500 });
  }
}
