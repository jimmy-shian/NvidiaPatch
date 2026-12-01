/**
 * Scheduled tasks persistence repository.
 */
import { getDatabase, memStores } from './dbClient';
import { calculateNextRunTime } from '../schedule/scheduleTime';

export const scheduleRepo = {
  async getScheduledTasks() {
    const db = await getDatabase();
    if (!db) {
      const list = Array.from(memStores.scheduled_tasks.values());
      return list.sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0));
    }
    const list = await db.getAll('scheduled_tasks');
    return list.sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0));
  },

  async getScheduledTask(id) {
    const db = await getDatabase();
    if (!db) return memStores.scheduled_tasks.get(id) || null;
    return db.get('scheduled_tasks', id);
  },

  async saveScheduledTask(task) {
    const toSave = {
      ...task,
      updatedAt: Date.now(),
      createdAt: task.createdAt || Date.now()
    };
    const db = await getDatabase();
    if (!db) {
      memStores.scheduled_tasks.set(toSave.id, toSave);
      return toSave;
    }
    await db.put('scheduled_tasks', toSave);
    return toSave;
  },

  async deleteScheduledTask(id) {
    const db = await getDatabase();
    if (!db) {
      memStores.scheduled_tasks.delete(id);
      return;
    }
    await db.delete('scheduled_tasks', id);
  },

  async toggleScheduledTask(id, enabled, nextRunAt = undefined) {
    const task = await this.getScheduledTask(id);
    if (!task) return null;
    task.enabled = Boolean(enabled);
    if (task.enabled) {
      if (nextRunAt !== undefined) {
        task.nextRunAt = nextRunAt;
      } else if (!task.nextRunAt || task.nextRunAt <= Date.now()) {
        task.nextRunAt = calculateNextRunTime(task.time || '08:00', task.repeat || 'daily', new Date());
      }
    }
    return this.saveScheduledTask(task);
  }
};
