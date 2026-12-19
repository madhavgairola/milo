import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export type NoteSourceType = 'upload' | 'local-folder' | 'google-drive' | 'paste' | 'screen-capture';

export interface NoteDocument {
  id: string;
  title: string;
  fileName: string;
  sourceType: NoteSourceType;
  sourcePath?: string;
  driveUrl?: string;
  contentHash: string;
  rawText: string;
  summary: string;
  concepts: string[];
  wordCount: number;
  createdAt: string;
  updatedAt: string;
  lastStudiedAt?: string;
  masteryScore?: number;
}

export interface SyncedFolder {
  id: string;
  folderPath: string;
  lastSyncedAt: string;
  fileCount: number;
}

export interface WeakSpot {
  concept: string;
  reason: string;
  sourceNoteTitle: string;
  addedAt: string;
  status: 'active' | 'resolved';
}

export type StudyMode = 'quick-drill' | 'deep-dive' | 'teach-milo' | 'screen-buddy';
export type StageType = 'mcq' | 'viva' | 'probe' | 'whiteboard' | 'synthesis' | 'teach' | 'screen';
export type MiloMood = 'listening' | 'thinking' | 'speaking' | 'impressed' | 'curious' | 'skeptical';
export type LivePulse = 'Crushing It' | 'Steady' | 'Needs Polish';

export interface ScreenInsight {
  id: string;
  intent: 'explain-20s' | 'quiz' | 'passive-watch' | 'take-notes';
  timestamp: string;
  whatIsOnScreen: string;
  heardSummary?: string;
  explanation: string;
  relatedConcepts: string[];
  bridgedNoteTitle?: string;
  savedNote?: {
    id: string;
    title: string;
    concepts: string[];
    appended?: boolean;
  };
  generatedMcq?: {
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    explanation: string;
    concept: string;
  };
}

export interface TeachCheckpoint {
  id: string;
  label: string;
  cleared: boolean;
}

export interface StudyStage {
  id: string;
  index: number;
  title: string;
  type: StageType;
  concept: string;
  prompt: string;
  bridgedFromNote?: string;
  mcqOptions?: string[];
  correctOptionIndex?: number;
  explanation?: string;
  checkpoints?: TeachCheckpoint[];
  rubricPoints: string[];
}

export interface TurnRecord {
  id: string;
  stageId: string;
  speaker: 'user' | 'milo';
  text: string;
  timestamp: string;
  boardSnapshot?: string;
  turnScore?: number;
  depthLabel?: 'Strong' | 'Partial' | 'Vague' | 'Incorrect';
  feedback?: string;
}

export interface StageResult {
  score: number;
  completed: boolean;
  selectedOption?: number;
  boardSnapshot?: string;
  feedback?: string;
}

export interface SessionReport {
  sessionId: string;
  overallScore: number;
  verdict: string;
  miloDebrief: string;
  conceptRadar: Array<{ concept: string; score: number }>;
  mastered: string[];
  shaky: string[];
  needsRevision: Array<{
    concept: string;
    takeaway: string;
    sourceNote?: string;
  }>;
  crossTopicConnections: Array<{
    fromTopic: string;
    toTopic: string;
    status: 'bridged' | 'missed';
    note: string;
  }>;
  summaryDiff: {
    added: string[];
    updated: string[];
  };
  generatedAt: string;
}

export interface StudySession {
  id: string;
  title: string;
  mode: StudyMode;
  channel: 'voice-text' | 'text-only';
  noteIds: string[];
  noteTitles: string[];
  status: 'active' | 'completed';
  stages: StudyStage[];
  currentStageIndex: number;
  progressPercent: number;
  livePulse: LivePulse;
  miloMood: MiloMood;
  hintsUsed: number;
  revisionWatchlist: Array<{ concept: string; reason: string }>;
  turns: TurnRecord[];
  stageResults: Record<string, StageResult>;
  report?: SessionReport;
  createdAt: string;
  completedAt?: string;
}

export type GraphNodeStatus = 'verified' | 'unverified' | 'broken';

export interface GraphNode {
  id: string;
  label: string;
  noteId: string;
  noteTitle: string;
  status: GraphNodeStatus;
  score?: number;
  reason?: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  isCrossNote: boolean;
}

export interface KnowledgeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  updatedAt: string;
}

export interface BoardRepairSpec {
  summary: string;
  nodes: Array<{
    id: string;
    label: string;
    sublabel?: string;
    tone: 'amber' | 'emerald' | 'rose';
  }>;
  edges: Array<{
    from: string;
    to: string;
    label?: string;
  }>;
}

export interface MiloDb {
  notes: NoteDocument[];
  syncedFolders: SyncedFolder[];
  weakSpots: WeakSpot[];
  sessions: StudySession[];
  knowledgeGraph?: KnowledgeGraph;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const LIBRARY_DIR = path.join(DATA_DIR, 'library');
const UPLOADS_DIR = path.join(LIBRARY_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'milo.json');
const SUMMARY_MD_PATH = path.join(DATA_DIR, 'summary.md');

export const INITIAL_SUMMARY_MD = `# Milo Learner Brain — Summary & Context

## Learner Focus & Trajectory
No notes indexed yet. Upload study notes, paste a Google Drive link, or connect a local folder to build your persistent knowledge map.

## Notes Library Index
_Empty — waiting for your first note._

## Cross-Topic Connections
_Connections will appear automatically as you add notes across related subjects._

## Mastery & Active Weak Spots
- **Mastered**: None recorded yet.
- **Active Weak Spots**: None recorded yet.
`;

export function ensureDataDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(LIBRARY_DIR)) fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (!fs.existsSync(SUMMARY_MD_PATH)) {
    fs.writeFileSync(SUMMARY_MD_PATH, INITIAL_SUMMARY_MD, 'utf-8');
  }
}

export function getUploadsDir(): string {
  ensureDataDirs();
  return UPLOADS_DIR;
}

export function getLibraryDir(): string {
  ensureDataDirs();
  return LIBRARY_DIR;
}

export function getSummaryMdPath(): string {
  ensureDataDirs();
  return SUMMARY_MD_PATH;
}

export function getDb(): MiloDb {
  ensureDataDirs();
  if (!fs.existsSync(DB_PATH)) {
    const empty: MiloDb = {
      notes: [],
      syncedFolders: [],
      weakSpots: [],
      sessions: [],
      knowledgeGraph: { nodes: [], edges: [], updatedAt: new Date().toISOString() },
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(empty, null, 2), 'utf-8');
    return empty;
  }

  try {
    const raw = fs.readFileSync(DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<MiloDb>;
    return {
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      syncedFolders: Array.isArray(parsed.syncedFolders) ? parsed.syncedFolders : [],
      weakSpots: Array.isArray(parsed.weakSpots) ? parsed.weakSpots : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      knowledgeGraph:
        parsed.knowledgeGraph && Array.isArray(parsed.knowledgeGraph.nodes)
          ? parsed.knowledgeGraph
          : { nodes: [], edges: [], updatedAt: new Date().toISOString() },
    };
  } catch (err) {
    console.error('[db.getDb] Failed to parse milo.json:', err);
    return {
      notes: [],
      syncedFolders: [],
      weakSpots: [],
      sessions: [],
      knowledgeGraph: { nodes: [], edges: [], updatedAt: new Date().toISOString() },
    };
  }
}

export function saveDb(db: MiloDb): void {
  ensureDataDirs();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf-8');
}

export function readSummaryMd(): string {
  ensureDataDirs();
  try {
    return fs.readFileSync(SUMMARY_MD_PATH, 'utf-8');
  } catch {
    return INITIAL_SUMMARY_MD;
  }
}

export function writeSummaryMd(markdown: string): void {
  ensureDataDirs();
  fs.writeFileSync(SUMMARY_MD_PATH, markdown, 'utf-8');
}

export function computeHash(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
}

/**
 * Seeds 2 realistic AI/LLM study notes + an interconnected summary.md
 * so users or judges can demo Milo's cross-topic memory immediately.
 */
export function seedDemoNotesIfRequested(): { seeded: boolean; db: MiloDb } {
  const db = getDb();
  if (db.notes.length > 0) {
    return { seeded: false, db };
  }

  const now = new Date().toISOString();
  const earlier = new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString();

  const llmFundamentalsText = `# Fundamentals of Large Language Models (LLMs)

## 1. Tokenization & Embeddings
- Language models do not read raw characters directly; text is split into subword **tokens** (via BPE or SentencePiece).
- Each token ID maps to a dense vector **embedding** capturing semantic similarity in high-dimensional space.

## 2. Autoregressive Next-Token Prediction
- Decoder-only LLMs predict P(token_t | token_1 ... token_{t-1}) one token at a time.
- **Context Window**: Maximum number of tokens the model can attend to simultaneously. Early RNNs struggled with long-range dependencies due to vanishing gradients and sequential bottlenecks.

## 3. Decoding & Sampling Controls
- **Temperature (T)**: Scales logits before softmax. Lower T makes output deterministic/focused; higher T flattens the distribution for creativity.
- **Top-K / Top-P (Nucleus) Sampling**: Truncates the probability tail to avoid incoherent low-probability tokens while keeping diversity.`;

  const transformersText = `# Attention Mechanisms & Transformer Architecture

## 1. Why Self-Attention Replaced RNNs
- RNNs process tokens sequentially O(n) steps, preventing parallel training and losing information over long sequences.
- Self-attention connects every token to every other token in O(1) path length, enabling parallel matrix multiplications.

## 2. Scaled Dot-Product Attention: Q, K, V
- Each token embedding is projected into **Query (Q)**, **Key (K)**, and **Value (V)** vectors.
- Formula: Attention(Q, K, V) = softmax((Q * K^T) / sqrt(d_k)) * V.
- **Why divide by sqrt(d_k)?** When d_k is large, dot products grow in magnitude, pushing softmax into regions with tiny gradients (saturation). Scaling keeps variance at 1.
- **Quadratic Memory Cost**: Computing Q * K^T requires O(n^2) memory with respect to sequence length n, which directly limits LLM context window sizes.

## 3. Multi-Head Attention & Positional Encoding
- **Multi-Head Attention** runs multiple projections in parallel so different heads track syntax, coreference, or semantics simultaneously.
- **Positional Encoding** injects token order information because pure self-attention is permutation-invariant.
- **Encoder vs Decoder Masking**: Encoders (BERT) use bidirectional attention; Decoders (GPT) apply a causal mask so token t cannot peek at future tokens t+1.`;

  const note1: NoteDocument = {
    id: 'note_llm_fundamentals',
    title: 'Fundamentals of LLMs',
    fileName: 'fundamentals-of-llms.md',
    sourceType: 'upload',
    contentHash: computeHash(llmFundamentalsText),
    rawText: llmFundamentalsText,
    summary:
      'Covers subword tokenization (BPE), dense embeddings, autoregressive next-token prediction, context windows, RNN long-range limits, and sampling hyperparameters (Temperature, Top-K, Top-P).',
    concepts: [
      'Subword Tokenization & Embeddings',
      'Autoregressive Next-Token Prediction',
      'Context Windows & RNN Bottlenecks',
      'Temperature & Top-P Sampling',
    ],
    wordCount: llmFundamentalsText.split(/\s+/).length,
    createdAt: earlier,
    updatedAt: earlier,
    lastStudiedAt: earlier,
    masteryScore: 86,
  };

  const note2: NoteDocument = {
    id: 'note_transformers_attention',
    title: 'Attention & Transformers',
    fileName: 'attention-and-transformers.md',
    sourceType: 'upload',
    contentHash: computeHash(transformersText),
    rawText: transformersText,
    summary:
      'Explains how self-attention solves RNN sequential bottlenecks, Scaled Dot-Product Attention (Q, K, V, and sqrt(d_k) scaling), O(n^2) context-window scaling cost, Multi-Head Attention, Positional Encoding, and Causal Masking.',
    concepts: [
      'Scaled Dot-Product Attention (Q, K, V)',
      'Softmax Saturation & sqrt(d_k) Scaling',
      'Quadratic O(n^2) Context Cost',
      'Positional Encoding & Causal Masking',
    ],
    wordCount: transformersText.split(/\s+/).length,
    createdAt: now,
    updatedAt: now,
    lastStudiedAt: undefined,
    masteryScore: undefined,
  };

  // Write physical files into data/library/uploads/ so everything stays consistent on disk
  fs.writeFileSync(path.join(UPLOADS_DIR, note1.fileName), llmFundamentalsText, 'utf-8');
  fs.writeFileSync(path.join(UPLOADS_DIR, note2.fileName), transformersText, 'utf-8');

  db.notes.push(note1, note2);
  db.weakSpots.push({
    concept: 'Quadratic O(n^2) Context Cost',
    reason: 'Needs practice connecting attention matrix scaling to why LLM context windows are expensive.',
    sourceNoteTitle: 'Attention & Transformers',
    addedAt: now,
    status: 'active',
  });

  db.knowledgeGraph = {
    updatedAt: now,
    nodes: [
      {
        id: 'n_llm_tok',
        label: 'Subword Tokenization & Embeddings',
        noteId: note1.id,
        noteTitle: note1.title,
        status: 'verified',
        score: 90,
      },
      {
        id: 'n_llm_auto',
        label: 'Autoregressive Next-Token Prediction',
        noteId: note1.id,
        noteTitle: note1.title,
        status: 'unverified',
      },
      {
        id: 'n_llm_ctx',
        label: 'Context Windows & RNN Bottlenecks',
        noteId: note1.id,
        noteTitle: note1.title,
        status: 'unverified',
      },
      {
        id: 'n_llm_samp',
        label: 'Temperature & Top-P Sampling',
        noteId: note1.id,
        noteTitle: note1.title,
        status: 'verified',
        score: 86,
      },
      {
        id: 'n_tr_qkv',
        label: 'Scaled Dot-Product Attention (Q, K, V)',
        noteId: note2.id,
        noteTitle: note2.title,
        status: 'unverified',
      },
      {
        id: 'n_tr_sqrt',
        label: 'Softmax Saturation & sqrt(d_k) Scaling',
        noteId: note2.id,
        noteTitle: note2.title,
        status: 'unverified',
      },
      {
        id: 'n_tr_quad',
        label: 'Quadratic O(n^2) Context Cost',
        noteId: note2.id,
        noteTitle: note2.title,
        status: 'broken',
        reason: 'Needs practice connecting attention matrix scaling to why LLM context windows are expensive.',
      },
      {
        id: 'n_tr_pos',
        label: 'Positional Encoding & Causal Masking',
        noteId: note2.id,
        noteTitle: note2.title,
        status: 'unverified',
      },
    ],
    edges: [
      { id: 'e_1', source: 'n_llm_tok', target: 'n_llm_auto', isCrossNote: false },
      { id: 'e_2', source: 'n_llm_auto', target: 'n_llm_ctx', isCrossNote: false },
      { id: 'e_3', source: 'n_llm_auto', target: 'n_llm_samp', isCrossNote: false },
      { id: 'e_4', source: 'n_tr_qkv', target: 'n_tr_sqrt', isCrossNote: false },
      { id: 'e_5', source: 'n_tr_qkv', target: 'n_tr_quad', isCrossNote: false },
      { id: 'e_6', source: 'n_tr_qkv', target: 'n_tr_pos', isCrossNote: false },
      { id: 'e_x1', source: 'n_llm_ctx', target: 'n_tr_quad', label: 'limits window', isCrossNote: true },
      { id: 'e_x2', source: 'n_llm_auto', target: 'n_tr_pos', label: 'enforced by', isCrossNote: true },
      { id: 'e_x3', source: 'n_llm_tok', target: 'n_tr_qkv', label: 'projected to Q,K,V', isCrossNote: true },
    ],
  };

  const seededSummary = `# Milo Learner Brain — Summary & Context

## Learner Focus & Trajectory
Building a strong foundation in modern LLM architectures—progressing from tokenization, embeddings, and sampling mechanics into Transformer self-attention and sequence scaling limits.

## Notes Library Index
- **Fundamentals of LLMs** (\`fundamentals-of-llms.md\`, Mastery: 86%) — Subword tokenization, dense embeddings, autoregressive next-token prediction, context windows, and Temperature / Top-P sampling.
- **Attention & Transformers** (\`attention-and-transformers.md\`, Not quizzed yet) — Scaled Dot-Product Attention (Q, K, V), \`sqrt(d_k)\` variance scaling, \`O(n^2)\` memory cost, multi-head attention, positional encoding, and causal masking.

## Cross-Topic Connections
- **RNN Long-Range Bottlenecks** (*Fundamentals of LLMs*) ↔ **O(1) Self-Attention Path Length** (*Attention & Transformers*)
- **Context Window Limits** (*Fundamentals of LLMs*) ↔ **Quadratic O(n^2) Q·Kᵀ Matrix Cost** (*Attention & Transformers*)
- **Autoregressive Next-Token Prediction** (*Fundamentals of LLMs*) ↔ **Causal Decoder Masking** (*Attention & Transformers*)

## Mastery & Active Weak Spots
- **Mastered**: Subword Tokenization & Embeddings, Temperature & Top-P Sampling.
- **Active Weak Spots (Prioritize in Upcoming Quizzes)**:
  - **Quadratic O(n^2) Context Cost** (*Attention & Transformers*) — Connect how \`Q * K^T\` dimensions drive memory limits in LLM context windows.
`;

  saveDb(db);
  writeSummaryMd(seededSummary);
  return { seeded: true, db };
}
