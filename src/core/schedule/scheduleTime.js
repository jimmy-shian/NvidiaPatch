/**
 * Pure schedule timing, run-title formatting, and schedule conversation identification helpers.
 */

/**
 * Identifies whether a conversation belongs to scheduled tasks rather than general user chat.
 */
export function isScheduleConversation(conv) {
  if (!conv || typeof conv !== 'object') return false;
  if (conv.type === 'schedule') return true;
  if (conv.scheduleId || conv.taskId) return true;
  if (typeof conv.id === 'string' && (conv.id.startsWith('conv_task_') || conv.id.startsWith('conv_native_'))) {
    return true;
  }
  return false;
}

/**
 * Formats a schedule run title with date and time so historical records are clearly distinguishable.
 */
export function formatScheduleRunTitle(taskName, timestamp = Date.now()) {
  const baseName = (typeof taskName === 'string' && taskName.trim()) ? taskName.trim() : '排程任務';
  const d = new Date(timestamp || Date.now());
  if (Number.isNaN(d.getTime())) return baseName;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hour = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const dateSuffix = `${year}-${month}-${day} ${hour}:${min}`;
  if (baseName.includes(dateSuffix)) return baseName;
  return `${baseName} (${dateSuffix})`;
}

/**
 * Calculates the next timestamp for a given time "HH:mm" and repeat rule
 * @param {string} timeStr - "HH:mm" e.g. "07:30"
 * @param {string} repeat - 'daily' | 'once' | 'weekly:1,3,5'
 * @param {Date} [fromTime=new Date()]
 * @returns {number} Timestamp in ms
 */
export function calculateNextRunTime(timeStr, repeat = 'daily', fromTime = new Date()) {
  const [hourStr, minuteStr] = (timeStr || '08:00').split(':');
  const targetHour = parseInt(hourStr, 10) || 0;
  const targetMinute = parseInt(minuteStr, 10) || 0;

  const candidate = new Date(fromTime.getTime());
  candidate.setHours(targetHour, targetMinute, 0, 0);

  // If time has already passed today, advance day
  if (candidate.getTime() <= fromTime.getTime()) {
    candidate.setDate(candidate.getDate() + 1);
  }

  if (repeat === 'daily' || repeat === 'once') {
    return candidate.getTime();
  }

  if (repeat.startsWith('weekly:')) {
    // parse days, e.g. "weekly:1,3,5" (0=Sun, 1=Mon, ..., 6=Sat)
    const allowedDays = repeat.replace('weekly:', '').split(',').map(d => parseInt(d.trim(), 10));
    // Find next matching day of week
    for (let i = 0; i < 7; i++) {
      if (allowedDays.includes(candidate.getDay())) {
        return candidate.getTime();
      }
      candidate.setDate(candidate.getDate() + 1);
    }
  }

  return candidate.getTime();
}
