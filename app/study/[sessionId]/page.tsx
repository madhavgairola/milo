import React from 'react';
import Link from 'next/link';
import { getDb } from '@/lib/db';
import StudyRoomClient from './StudyRoomClient';

export const dynamic = 'force-dynamic';

export default async function StudySessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const db = getDb();
  const session = db.sessions.find((s) => s.id === sessionId);

  if (!session) {
    return (
      <div className="min-h-screen bg-obsidian text-ivory flex flex-col items-center justify-center p-6 text-center space-y-4">
        <h1 className="font-serif text-3xl">Study session not found</h1>
        <p className="text-sm text-ivory-muted">This session may have been removed or the ID is invalid.</p>
        <Link
          href="/"
          className="px-4 py-2 rounded-xl bg-amber-warm text-obsidian font-semibold text-xs"
        >
          Back to Dashboard
        </Link>
      </div>
    );
  }

  return <StudyRoomClient initialSession={session} />;
}
