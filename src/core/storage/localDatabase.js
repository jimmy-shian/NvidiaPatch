/**
 * Local-first IndexedDB Database with In-Memory fallback for Node/Unit Tests
 * Facade combining domain repositories while preserving full LocalDB & getDatabase API compatibility.
 */
import { getDatabase } from './dbClient';
import { conversationRepo } from './conversationRepo';
import { settingsRepo } from './settingsRepo';
import { scheduleRepo } from './scheduleRepo';

export { getDatabase };
export { conversationRepo } from './conversationRepo';
export { settingsRepo } from './settingsRepo';
export { scheduleRepo } from './scheduleRepo';

export const LocalDB = {
  ...conversationRepo,
  ...settingsRepo,
  ...scheduleRepo
};
