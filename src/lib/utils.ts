import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { differenceInCalendarDays, format } from 'date-fns';
import { it } from 'date-fns/locale';
import { DeadlineState, TaskStatus } from '@/types';
import { diffDays, dueDateToDay, getZonedNow, parseTimeToMinutes } from '@/lib/timezone';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function calculateDaysRemaining(dueDate: Date | string): number {
  const targetDate = typeof dueDate === 'string' ? new Date(dueDate) : dueDate;
  const now = new Date();
  return differenceInCalendarDays(targetDate, now);
}

export function getDeadlineInfo(
  dueDate: Date | string,
  advanceNoticeDays: number,
  todayYmd?: string
): {
  daysRemaining: number;
  state: DeadlineState;
  label: string;
} {
  const targetDate = typeof dueDate === 'string' ? new Date(dueDate) : dueDate;
  const days = todayYmd
    ? diffDays(dueDateToDay(targetDate), todayYmd)
    : calculateDaysRemaining(targetDate);

  if (days < 0) {
    return {
      daysRemaining: days,
      state: 'expired',
      label: 'Scaduto',
    };
  }

  if (days === 0) {
    return {
      daysRemaining: 0,
      state: 'warning',
      label: 'Scade oggi',
    };
  }

  if (days <= advanceNoticeDays) {
    return {
      daysRemaining: days,
      state: 'warning',
      label: 'In scadenza',
    };
  }

  return {
    daysRemaining: days,
    state: 'on_track',
    label: 'In orario',
  };
}

export function isDailyTaskTimePassed(
  dueTime: string | null | undefined,
  nowMinutes: number
): boolean {
  const dueMinutes = parseTimeToMinutes(dueTime);
  return dueMinutes !== null && nowMinutes > dueMinutes;
}

/**
 * Resolves the effective two-state status for a daily task, normalizing legacy DB values
 * ('todo', 'in_progress', 'done') and auto-expiring tasks whose dueTime has passed today
 * unless the user manually restored them to 'active' after dueTime.
 */
export function resolveEffectiveDailyStatus(
  rawStatus: string,
  dueTime: string | null | undefined,
  updatedAt: Date,
  timezone: string
): TaskStatus {
  const { date: today, minutes: nowMinutes } = getZonedNow(timezone);
  const passed = isDailyTaskTimePassed(dueTime, nowMinutes);

  if (rawStatus === 'expired') return 'expired';
  if (rawStatus !== 'active') {
    return passed ? 'expired' : 'active';
  }

  if (passed) {
    const dueMinutes = parseTimeToMinutes(dueTime)!;
    const updatedZoned = getZonedNow(timezone, updatedAt);
    if (updatedZoned.date < today || updatedZoned.minutes <= dueMinutes) {
      return 'expired';
    }
  }

  return 'active';
}

/**
 * Resolves the effective two-state status for a long-term task, normalizing legacy DB values
 * and auto-expiring tasks past dueDate unless manually restored to 'active' after expiration.
 */
export function resolveEffectiveLongTermStatus(
  rawStatus: string,
  dueDate: Date,
  updatedAt: Date,
  timezone: string
): TaskStatus {
  const today = getZonedNow(timezone).date;
  const dueDay = dueDateToDay(dueDate);
  const days = diffDays(dueDay, today);

  if (rawStatus === 'expired') return 'expired';
  if (rawStatus !== 'active') {
    return days < 0 ? 'expired' : 'active';
  }

  if (days < 0) {
    const updatedDay = getZonedNow(timezone, updatedAt).date;
    if (updatedDay <= dueDay) {
      return 'expired';
    }
  }

  return 'active';
}

export function formatDeadlineText(daysRemaining: number): string {
  if (daysRemaining > 0) {
    return `${daysRemaining} ${daysRemaining === 1 ? 'giorno rimanente' : 'giorni rimanenti'}`;
  }
  if (daysRemaining === 0) {
    return 'Scade oggi';
  }
  const positiveDays = Math.abs(daysRemaining);
  return `Scaduto da ${positiveDays} ${positiveDays === 1 ? 'giorno' : 'giorni'}`;
}

export function formatDisplayDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return format(d, 'd MMM yyyy', { locale: it });
}
