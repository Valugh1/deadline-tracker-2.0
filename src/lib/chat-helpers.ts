import { TaskStatus } from '@/types';
import { addDays, getZonedNow } from '@/lib/timezone';

export interface ChatActionSummary {
  toolCallId: string;
  toolName: string;
  success: boolean;
  summary: string;
  mutated: boolean;
}

export interface ItalianDateContext {
  today: string;
  tomorrow: string;
  nowTime: string;
  calendarBlock: string;
}

const ITALIAN_RELATIVE_LABELS: Record<number, string> = {
  0: 'Oggi',
  1: 'Domani',
  2: 'Dopodomani',
};

function formatItalianWeekdayDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const formatted = dt.toLocaleDateString('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

/**
 * Builds an explicit Italian calendar reference block for the next 7 days in the user's timezone
 * so small local models resolve relative date expressions ("domani", "venerdì", "tra 3 giorni") accurately.
 */
export function buildItalianDateContext(timezone: string, now: Date = new Date()): ItalianDateContext {
  const { date: today, minutes } = getZonedNow(timezone, now);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  const nowTime = `${hh}:${mm}`;
  const tomorrow = addDays(today, 1);

  const lines: string[] = [];
  for (let offset = 0; offset <= 7; offset++) {
    const ymd = addDays(today, offset);
    const label = ITALIAN_RELATIVE_LABELS[offset];
    const readable = formatItalianWeekdayDate(ymd);
    lines.push(label ? `- ${label} (${readable}): ${ymd}` : `- +${offset} giorni (${readable}): ${ymd}`);
  }

  const calendarBlock = [
    `Fuso orario utente: ${timezone}`,
    `Data e ora attuali: ${formatItalianWeekdayDate(today)} (${today}), ore ${nowTime}`,
    'Calendario prossimi 7 giorni (usa SEMPRE il formato YYYY-MM-DD):',
    ...lines,
  ].join('\n');

  return { today, tomorrow, nowTime, calendarBlock };
}

/**
 * Normalizes time strings ("15.30", "9:5", "alle 18", "18", "18:00:00") into zero-padded "HH:mm".
 */
export function normalizeDueTime(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  let cleaned = raw.trim().toLowerCase();
  if (!cleaned) return undefined;

  cleaned = cleaned.replace(/^alle\s+/, '').replace(/^ore\s+/, '').trim();

  // Match HH:mm, HH.mm, HH:mm:ss
  const hmMatch = /^(\d{1,2})[:.](\d{1,2})(?::\d{1,2})?$/.exec(cleaned);
  if (hmMatch) {
    const h = Number(hmMatch[1]);
    const m = Number(hmMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return undefined;
  }

  // Match bare hour "18" or "9"
  const hourOnly = /^(\d{1,2})$/.exec(cleaned);
  if (hourOnly) {
    const h = Number(hourOnly[1]);
    if (h >= 0 && h <= 23) {
      return `${String(h).padStart(2, '0')}:00`;
    }
  }

  return undefined;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Normalizes date expressions ("2026-12-05", "2026-12-05T10:00:00Z", "05/12/2026",
 * "oggi", "domani", "dopodomani", "tra N giorni") into "YYYY-MM-DD", or null if invalid.
 */
export function normalizeDueDate(raw?: string | null, todayYmd?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  if (todayYmd) {
    if (cleaned === 'oggi') return todayYmd;
    if (cleaned === 'domani') return addDays(todayYmd, 1);
    if (cleaned === 'dopodomani') return addDays(todayYmd, 2);
    const inDaysMatch = /^(?:tra|fra)\s+(\d+)\s+giorn[oi]$/.exec(cleaned);
    if (inDaysMatch) {
      return addDays(todayYmd, Number(inDaysMatch[1]));
    }
  }

  // ISO YYYY-MM-DD (optionally followed by T...)
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(raw.trim());
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
    return null;
  }

  // Italian DD/MM/YYYY or DD-MM-YYYY
  const itMatch = /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$/.exec(raw.trim());
  if (itMatch) {
    const d = Number(itMatch[1]);
    const m = Number(itMatch[2]);
    const y = Number(itMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  return null;
}

export function normalizeTaskStatus(raw?: string | null): TaskStatus | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  if (['active', 'attiva', 'attivo', 'non scaduto', 'non scaduta', 'in tempo', 'todo', 'in_progress'].includes(v)) {
    return 'active';
  }
  if (['expired', 'scaduto', 'scaduta'].includes(v)) {
    return 'expired';
  }
  return undefined;
}

export function normalizeTaskType(raw?: string | null): 'daily' | 'longterm' | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  if (['daily', 'giornaliera', 'giornaliero', 'daily_task'].includes(v)) {
    return 'daily';
  }
  if (['longterm', 'long_term', 'long-term', 'lungo termine', 'scadenza', 'long_term_task'].includes(v)) {
    return 'longterm';
  }
  return undefined;
}

/**
 * Resolves a task by exact UUID/ID, exact case-insensitive title, or unique substring match.
 */
export function resolveTaskByIdOrTitle<T extends { id: string; title: string }>(
  idOrTitle: string,
  list: T[]
): T | null {
  const target = idOrTitle.trim();
  if (!target) return null;

  const byId = list.find((t) => t.id === target);
  if (byId) return byId;

  const lower = target.toLowerCase();
  const exactTitle = list.find((t) => t.title.trim().toLowerCase() === lower);
  if (exactTitle) return exactTitle;

  const partialMatches = list.filter((t) => t.title.toLowerCase().includes(lower));
  if (partialMatches.length === 1) return partialMatches[0];

  return null;
}

const TOOL_NAME_ALIASES: Record<string, string> = {
  createdailytask: 'createDailyTask',
  create_daily_task: 'createDailyTask',
  createlongtermtask: 'createLongTermTask',
  create_long_term_task: 'createLongTermTask',
  createtask: 'createTask',
  create_task: 'createTask',
  addtask: 'createTask',
  add_task: 'createTask',
  nuovaattivita: 'createTask',
  updatetask: 'updateTask',
  update_task: 'updateTask',
  edittask: 'updateTask',
  edit_task: 'updateTask',
  modificaattivita: 'updateTask',
  deletetask: 'deleteTask',
  delete_task: 'deleteTask',
  removetask: 'deleteTask',
  remove_task: 'deleteTask',
  eliminaattivita: 'deleteTask',
};

/**
 * Repairs malformed tool calls emitted by small local LLMs (e.g. markdown-fenced JSON,
 * null optional fields, legacy tool names, Italian status/type labels, unformatted dates/times).
 */
export function repairLocalToolCall<
  T extends { type: 'tool-call'; toolCallId: string; toolName: string; input: string },
>(toolCall: T, todayYmd: string): T | null {
  let rawJson = (toolCall.input || '{}').trim();

  // Strip markdown code fences if present
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(rawJson);
  if (fenceMatch) {
    rawJson = fenceMatch[1].trim();
  }

  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(rawJson);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return null;
    }
    parsed = { ...(obj as Record<string, unknown>) };
  } catch {
    return null;
  }

  // Remap tool name aliases
  const lookupKey = toolCall.toolName.trim().toLowerCase();
  let repairedName = TOOL_NAME_ALIASES[lookupKey] || toolCall.toolName;

  if (repairedName === 'createTask') {
    const inferredType = normalizeTaskType(typeof parsed.type === 'string' ? parsed.type : undefined);
    const hasDueDate = typeof parsed.dueDate === 'string' && parsed.dueDate.trim().length > 0;
    repairedName = inferredType === 'longterm' || hasDueDate ? 'createLongTermTask' : 'createDailyTask';
    delete parsed.type;
  }

  // Alias taskId -> id
  if (!parsed.id && typeof parsed.taskId === 'string') {
    parsed.id = parsed.taskId;
    delete parsed.taskId;
  }

  // Strip null, undefined, and empty strings on optional properties
  for (const key of Object.keys(parsed)) {
    const val = parsed[key];
    if (val === null || val === undefined || (typeof val === 'string' && val.trim() === '')) {
      delete parsed[key];
    }
  }

  // Normalize common fields
  if (typeof parsed.dueTime === 'string') {
    const normTime = normalizeDueTime(parsed.dueTime);
    if (normTime) parsed.dueTime = normTime;
    else delete parsed.dueTime;
  }

  if (typeof parsed.dueDate === 'string') {
    const normDate = normalizeDueDate(parsed.dueDate, todayYmd);
    if (normDate) parsed.dueDate = normDate;
  }

  if (typeof parsed.status === 'string') {
    const normStatus = normalizeTaskStatus(parsed.status);
    if (normStatus) parsed.status = normStatus;
  }

  if (typeof parsed.type === 'string') {
    const normType = normalizeTaskType(parsed.type);
    if (normType) parsed.type = normType;
  }

  if (parsed.advanceNoticeDays !== undefined) {
    const num = Number(parsed.advanceNoticeDays);
    if (Number.isFinite(num)) {
      parsed.advanceNoticeDays = Math.max(0, Math.min(365, Math.round(num)));
    } else {
      delete parsed.advanceNoticeDays;
    }
  }

  return {
    ...toolCall,
    toolName: repairedName,
    input: JSON.stringify(parsed),
  };
}

interface StepLike {
  toolResults?: ReadonlyArray<{
    toolCallId: string;
    toolName: string;
    output: unknown;
  }>;
}

/**
 * Extracts executed tool actions across all generateText steps so multi-step
 * tool executions and board mutations are accurately reported to the client.
 */
export function extractExecutedActions(steps: ReadonlyArray<StepLike>): ChatActionSummary[] {
  const actions: ChatActionSummary[] = [];

  for (const step of steps) {
    if (!step.toolResults) continue;
    for (const tr of step.toolResults) {
      const out = (tr.output && typeof tr.output === 'object' ? tr.output : {}) as Record<string, unknown>;
      const success = Boolean(out.success);
      const summary =
        typeof out.message === 'string'
          ? out.message
          : typeof out.error === 'string'
          ? out.error
          : success
          ? 'Operazione completata'
          : 'Errore durante l’operazione';

      actions.push({
        toolCallId: tr.toolCallId,
        toolName: tr.toolName,
        success,
        summary,
        mutated: success,
      });
    }
  }

  return actions;
}

export function buildFallbackResponseText(actions: ChatActionSummary[]): string {
  if (!actions.length) {
    return 'Non ho capito come aiutarti. Puoi chiedermi di creare, aggiornare o controllare le tue attività!';
  }
  return actions.map((a) => (a.success ? `✅ ${a.summary}` : `⚠️ ${a.summary}`)).join('\n');
}
