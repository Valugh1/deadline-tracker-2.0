import { createOpenAI } from '@ai-sdk/openai';
import { generateText, tool, stepCountIs } from 'ai';
import { z } from 'zod';
import { auth } from '@/auth';
import { getCurrentUserProfile } from '@/actions/auth';
import {
  getDailyTasks,
  createDailyTask,
  updateDailyTask,
  deleteDailyTask,
} from '@/actions/daily-tasks';
import {
  getLongTermTasks,
  createLongTermTask,
  updateLongTermTask,
  deleteLongTermTask,
} from '@/actions/longterm-tasks';
import {
  buildFallbackResponseText,
  buildItalianDateContext,
  extractExecutedActions,
  normalizeDueDate,
  normalizeDueTime,
  normalizeTaskStatus,
  repairLocalToolCall,
  resolveTaskByIdOrTitle,
} from '@/lib/chat-helpers';

export const maxDuration = 45;

// Configurazione del provider LLM Locale via Tailscale (con override opzionale via env)
const localOpenAI = createOpenAI({
  name: 'llama-local',
  baseURL: process.env.LOCAL_LLM_BASE_URL || 'https://desktop-kqja2f1.tail239392.ts.net/v1',
  apiKey: process.env.LOCAL_LLM_API_KEY || 'Andrea1234.',
});

const LOCAL_MODEL = process.env.LOCAL_LLM_MODEL || 'gemma-4-e4b';

interface IncomingMessage {
  role: 'user' | 'assistant';
  content: string;
}

function sanitizeMessages(raw: unknown): IncomingMessage[] {
  if (!Array.isArray(raw)) return [];
  const valid: IncomingMessage[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if ((role === 'user' || role === 'assistant') && typeof content === 'string' && content.trim()) {
      valid.push({ role, content: content.trim() });
    }
  }

  return valid.slice(-12);
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: 'Non autorizzato. Effettua nuovamente il login.' }, { status: 401 });
  }

  let body: { messages?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Richiesta JSON non valida.' }, { status: 400 });
  }

  const messages = sanitizeMessages(body.messages);
  if (messages.length === 0) {
    return Response.json({ error: 'Inserisci un messaggio valido.' }, { status: 400 });
  }

  // Carica profilo e attività dell'utente in parallelo
  const [userProfile, dailyTasks, longTermTasks] = await Promise.all([
    getCurrentUserProfile(),
    getDailyTasks(),
    getLongTermTasks(),
  ]);

  const userName =
    userProfile?.name || session.user.name || session.user.email?.split('@')[0] || 'Utente';
  const timezone = userProfile?.timezone || 'Europe/Rome';
  const dateCtx = buildItalianDateContext(timezone);

  const formattedDailyTasks = dailyTasks
    .map((t) => {
      const statusLabel = t.status === 'expired' ? 'Scaduta' : 'Attiva';
      const timePart = t.dueTime ? ` | Entro: ${t.dueTime}` : '';
      const notesPart = t.notes ? ` | Note: ${t.notes}` : '';
      return `[ID: ${t.id} | Titolo: "${t.title}" | Stato: ${statusLabel}${timePart}${notesPart}]`;
    })
    .join('\n');

  const formattedLongTermTasks = longTermTasks
    .map((t) => {
      const statusLabel = t.status === 'expired' ? 'Scaduta' : 'Attiva';
      const dueIso = new Date(t.dueDate).toISOString().slice(0, 10);
      const notesPart = t.notes ? ` | Note: ${t.notes}` : '';
      return `[ID: ${t.id} | Titolo: "${t.title}" | Stato: ${statusLabel} | Scadenza: ${dueIso} (${t.deadlineLabel}, ${t.daysRemaining} gg)${notesPart}]`;
    })
    .join('\n');

  const systemPrompt = `Sei Kairon, un assistente intelligente per la gestione di attività e scadenze.
Stai parlando con ${userName} in italiano.

### RIFERIMENTO TEMPORALE ATTUALE
${dateCtx.calendarBlock}

### REGOLE SUI DUE TIPI DI ATTIVITÀ E SUI DUE STATI
1. **Attività Giornaliere** (\`createDailyTask\`): attività ricorrenti che si resettano ogni giorno a mezzanotte. Hanno un orario opzionale \`dueTime\` (formato \`HH:mm\`). Usa questo tool per impegni di oggi, abitudini o cose con un orario specifico senza data futura.
2. **Attività a Lungo Termine / Scadenze** (\`createLongTermTask\`): attività con una data di scadenza precisa \`dueDate\` (formato \`YYYY-MM-DD\`) e preavviso opzionale \`advanceNoticeDays\` (numero intero, default 0). Se l'utente dice "scadenza", "entro venerdì", "il 15 dicembre", "domani", usa \`createLongTermTask\`. Se l'utente chiede una scadenza a lungo termine senza indicare alcuna data, chiedigli brevemente per quale giorno vuole impostarla invece di inventarla.
3. **Solo 2 stati possibili**:
   - \`active\` (**Attiva**)
   - \`expired\` (**Scaduta**)
   Non esistono più "todo", "in_progress" o "done".

### ATTIVITÀ CORRENTI NEL DATABASE
--- ATTIVITÀ GIORNALIERE ---
${formattedDailyTasks || 'Nessuna attività giornaliera.'}

--- ATTIVITÀ A LUNGO TERMINE ---
${formattedLongTermTasks || 'Nessuna attività a lungo termine.'}

### ISTRUZIONI OPERATIVE
- Se l'utente vuole creare, modificare, cambiare stato o eliminare un'attività, DEVI invocare il tool appropriato. Non rispondere mai di averlo fatto senza aver chiamato il tool.
- Per modificare o eliminare un'attività esistente usa l'ID esatto dall'elenco sopra. Non inventare mai ID inesistenti.
- Dopo l'esecuzione del tool, rispondi in modo conciso e chiaro in italiano confermando il titolo e i dettagli salvati.`;

  try {
    const result = await generateText({
      model: localOpenAI.chat(LOCAL_MODEL),
      system: systemPrompt,
      messages,
      temperature: 0.2,
      maxRetries: 1,
      timeout: 35000,
      stopWhen: stepCountIs(5),
      repairToolCall: async ({ toolCall }) => repairLocalToolCall(toolCall, dateCtx.today),
      tools: {
        createDailyTask: tool({
          description:
            'Crea una nuova attività giornaliera (ricorrente, reset a mezzanotte). Usa quando non c’è una data futura specifica o è un task di oggi.',
          strict: false,
          inputSchema: z.object({
            title: z.string().min(1).describe('Titolo chiaro e conciso dell’attività giornaliera'),
            dueTime: z
              .string()
              .optional()
              .describe('Orario limite opzionale in formato HH:mm (es. "14:30", "18:00")'),
            notes: z.string().optional().describe('Eventuali note aggiuntive'),
          }),
          execute: async ({ title, dueTime, notes }) => {
            const cleanTime = normalizeDueTime(dueTime);
            const res = await createDailyTask({
              title,
              dueTime: cleanTime,
              notes,
            });
            if (res.error) return { success: false, error: res.error };
            const timeSuffix = cleanTime ? ` (entro le ${cleanTime})` : '';
            return {
              success: true,
              message: `Attività giornaliera "${title.trim()}" creata${timeSuffix}`,
              task: res.task,
            };
          },
        }),

        createLongTermTask: tool({
          description:
            'Crea una nuova attività a lungo termine con data di scadenza specifica (es. bollette, consegne, appuntamenti futuri).',
          strict: false,
          inputSchema: z.object({
            title: z.string().min(1).describe('Titolo chiaro e conciso della scadenza'),
            dueDate: z
              .string()
              .describe('Data di scadenza in formato YYYY-MM-DD (usa il calendario nel prompt)'),
            advanceNoticeDays: z
              .number()
              .optional()
              .describe('Giorni di preavviso prima della scadenza (intero >= 0, opzionale)'),
            notes: z.string().optional().describe('Eventuali note aggiuntive'),
          }),
          execute: async ({ title, dueDate, advanceNoticeDays, notes }) => {
            const cleanDate = normalizeDueDate(dueDate, dateCtx.today);
            if (!cleanDate) {
              return {
                success: false,
                error: `Data di scadenza "${dueDate}" non valida. Usa il formato YYYY-MM-DD (es. ${dateCtx.tomorrow}).`,
              };
            }
            const safeNotice =
              typeof advanceNoticeDays === 'number' && Number.isFinite(advanceNoticeDays)
                ? Math.max(0, Math.min(365, Math.round(advanceNoticeDays)))
                : 0;

            const res = await createLongTermTask({
              title,
              dueDate: cleanDate,
              advanceNoticeDays: safeNotice,
              notes,
            });
            if (res.error) return { success: false, error: res.error };
            return {
              success: true,
              message: `Scadenza "${title.trim()}" creata per il ${cleanDate}`,
              task: res.task,
            };
          },
        }),

        updateTask: tool({
          description:
            'Modifica un’attività esistente (titolo, stato "active" o "expired", orario, data di scadenza, preavviso o note).',
          strict: false,
          inputSchema: z.object({
            id: z.string().describe('ID dell’attività da modificare'),
            type: z
              .enum(['daily', 'longterm'])
              .describe('Tipo attività: "daily" o "longterm"'),
            title: z.string().optional().describe('Nuovo titolo'),
            status: z
              .enum(['active', 'expired'])
              .optional()
              .describe('Nuovo stato: "active" (Attiva) o "expired" (Scaduta)'),
            dueTime: z.string().optional().describe('Nuovo orario HH:mm (solo per daily)'),
            dueDate: z
              .string()
              .optional()
              .describe('Nuova data di scadenza YYYY-MM-DD (solo per longterm)'),
            advanceNoticeDays: z
              .number()
              .optional()
              .describe('Nuovi giorni di preavviso (solo per longterm)'),
            notes: z.string().optional().describe('Nuove note'),
          }),
          execute: async ({ id, type, title, status, dueTime, dueDate, advanceNoticeDays, notes }) => {
            const normalizedStatus = status ? normalizeTaskStatus(status) : undefined;

            if (type === 'daily') {
              const target = resolveTaskByIdOrTitle(id, dailyTasks);
              if (!target) {
                return { success: false, error: `Attività giornaliera "${id}" non trovata.` };
              }
              const cleanTime = dueTime !== undefined ? normalizeDueTime(dueTime) : undefined;
              const res = await updateDailyTask(target.id, {
                title,
                status: normalizedStatus,
                dueTime: cleanTime,
                notes,
              });
              if (res.error) return { success: false, error: res.error };
              return {
                success: true,
                message: `Attività giornaliera "${title?.trim() || target.title}" aggiornata`,
              };
            } else {
              const target = resolveTaskByIdOrTitle(id, longTermTasks);
              if (!target) {
                return { success: false, error: `Scadenza "${id}" non trovata.` };
              }
              let cleanDate: string | undefined;
              if (dueDate !== undefined) {
                const parsed = normalizeDueDate(dueDate, dateCtx.today);
                if (!parsed) {
                  return { success: false, error: `Data "${dueDate}" non valida. Usa YYYY-MM-DD.` };
                }
                cleanDate = parsed;
              }
              const res = await updateLongTermTask(target.id, {
                title,
                status: normalizedStatus,
                dueDate: cleanDate,
                advanceNoticeDays,
                notes,
              });
              if (res.error) return { success: false, error: res.error };
              return {
                success: true,
                message: `Scadenza "${title?.trim() || target.title}" aggiornata`,
              };
            }
          },
        }),

        deleteTask: tool({
          description: 'Elimina definitivamente un’attività dal database.',
          strict: false,
          inputSchema: z.object({
            id: z.string().describe('ID dell’attività da eliminare'),
            type: z
              .enum(['daily', 'longterm'])
              .describe('Tipo attività: "daily" o "longterm"'),
          }),
          execute: async ({ id, type }) => {
            if (type === 'daily') {
              const target = resolveTaskByIdOrTitle(id, dailyTasks);
              if (!target) {
                return { success: false, error: `Attività giornaliera "${id}" non trovata.` };
              }
              const res = await deleteDailyTask(target.id);
              if (res.error) return { success: false, error: res.error };
              return {
                success: true,
                message: `Attività giornaliera "${target.title}" eliminata`,
              };
            } else {
              const target = resolveTaskByIdOrTitle(id, longTermTasks);
              if (!target) {
                return { success: false, error: `Scadenza "${id}" non trovata.` };
              }
              const res = await deleteLongTermTask(target.id);
              if (res.error) return { success: false, error: res.error };
              return {
                success: true,
                message: `Scadenza "${target.title}" eliminata`,
              };
            }
          },
        }),
      },
    });

    const actions = extractExecutedActions(result.steps);
    const mutated = actions.some((a) => a.mutated);
    const finalText = result.text.trim() || buildFallbackResponseText(actions);

    return Response.json({
      text: finalText,
      actions,
      toolCalls: actions.map((a) => ({
        toolCallId: a.toolCallId,
        toolName: a.toolName,
      })),
      mutated,
    });
  } catch (error: unknown) {
    console.error('[api/chat] Error calling local LLM:', error);
    const errMsg = error instanceof Error ? error.message : String(error);
    const isTimeout =
      errMsg.toLowerCase().includes('timeout') || errMsg.toLowerCase().includes('abort');
    const isUnreachable =
      errMsg.includes('ECONNREFUSED') ||
      errMsg.includes('ENOTFOUND') ||
      errMsg.includes('fetch failed');

    if (isTimeout) {
      return Response.json(
        { error: 'Il modello AI locale ha impiegato troppo tempo a rispondere. Riprova.' },
        { status: 504 }
      );
    }

    if (isUnreachable) {
      return Response.json(
        { error: 'Il server AI locale risulta irraggiungibile al momento.' },
        { status: 502 }
      );
    }

    return Response.json(
      { error: 'Si è verificato un errore durante l’elaborazione della richiesta AI.' },
      { status: 500 }
    );
  }
}
