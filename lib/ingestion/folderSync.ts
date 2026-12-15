import fs from 'fs';
import path from 'path';
import { computeHash, getDb, NoteDocument, saveDb, SyncedFolder } from '@/lib/db';
import { deriveTitleFromFilename, extractTextFromFileBuffer } from './extract';
import { extractNoteMetadata } from '@/lib/memory/synthesizer';

const SUPPORTED_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.pdf']);
const IGNORED_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '__pycache__', '.venv']);

function collectFilesRecursive(dir: string, depth: number = 0, maxDepth: number = 3): string[] {
  if (depth > maxDepth) return [];
  const results: string[] = [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        results.push(...collectFilesRecursive(fullPath, depth + 1, maxDepth));
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SUPPORTED_EXTENSIONS.has(ext)) {
        results.push(fullPath);
      }
    }
  }

  return results;
}

export interface FolderSyncResult {
  folder: SyncedFolder;
  added: NoteDocument[];
  updated: NoteDocument[];
  skipped: number;
  errors: Array<{ file: string; error: string }>;
}

/**
 * Scans a local folder on disk (depth <= 3), extracts .md/.txt/.pdf notes,
 * deduplicates via content hash, and updates Milo's database.
 */
export async function syncLocalFolder(folderPathInput: string): Promise<FolderSyncResult> {
  const resolvedPath = path.resolve(folderPathInput.trim());

  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Folder does not exist: ${resolvedPath}`);
  }
  const stat = fs.statSync(resolvedPath);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolvedPath}`);
  }

  const filePaths = collectFilesRecursive(resolvedPath);
  if (filePaths.length === 0) {
    throw new Error(`No supported note files (.md, .txt, .pdf) found in ${resolvedPath}`);
  }

  // Cap single sync at 25 files to stay fast and responsive for hackathons
  const filesToProcess = filePaths.slice(0, 25);
  const db = getDb();
  const added: NoteDocument[] = [];
  const updated: NoteDocument[] = [];
  const errors: Array<{ file: string; error: string }> = [];
  let skipped = 0;

  for (const filePath of filesToProcess) {
    try {
      const buffer = fs.readFileSync(filePath);
      const fileName = path.basename(filePath);
      const rawText = await extractTextFromFileBuffer(buffer, fileName);
      const contentHash = computeHash(rawText);

      const existingIdx = db.notes.findIndex(
        (n) =>
          (n.sourcePath && path.resolve(n.sourcePath) === path.resolve(filePath)) ||
          (n.fileName === fileName && n.sourceType === 'local-folder')
      );

      if (existingIdx !== -1) {
        const existing = db.notes[existingIdx];
        if (existing.contentHash === contentHash) {
          skipped++;
          continue;
        }
        const meta = await extractNoteMetadata(existing.title, rawText);
        const updatedNote: NoteDocument = {
          ...existing,
          contentHash,
          rawText,
          summary: meta.summary,
          concepts: meta.concepts,
          wordCount: rawText.split(/\s+/).length,
          updatedAt: new Date().toISOString(),
        };
        db.notes[existingIdx] = updatedNote;
        updated.push(updatedNote);
      } else {
        const title = deriveTitleFromFilename(fileName);
        const meta = await extractNoteMetadata(title, rawText);
        const now = new Date().toISOString();
        const newNote: NoteDocument = {
          id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          title,
          fileName,
          sourceType: 'local-folder',
          sourcePath: filePath,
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
    } catch (err: any) {
      errors.push({ file: path.basename(filePath), error: err?.message || 'Failed to read file' });
    }
  }

  const now = new Date().toISOString();
  const folderIdx = db.syncedFolders.findIndex(
    (f) => path.resolve(f.folderPath) === resolvedPath
  );
  const folderRecord: SyncedFolder = {
    id: folderIdx !== -1 ? db.syncedFolders[folderIdx].id : `folder_${Date.now()}`,
    folderPath: resolvedPath,
    lastSyncedAt: now,
    fileCount: filesToProcess.length - errors.length,
  };

  if (folderIdx !== -1) {
    db.syncedFolders[folderIdx] = folderRecord;
  } else {
    db.syncedFolders.push(folderRecord);
  }

  saveDb(db);

  return {
    folder: folderRecord,
    added,
    updated,
    skipped,
    errors,
  };
}
