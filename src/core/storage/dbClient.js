/**
 * Local-first IndexedDB client & In-Memory fallback store for Node/Unit Tests.
 */
import { openDB } from 'idb';

export const DB_NAME = 'NvidiaPatchMobileDB';
export const DB_VERSION = 4;

let dbPromise = null;

// In-Memory fallback store for environments without IndexedDB (e.g. Node.js unit test runner)
export const memStores = {
  conversations: new Map(),
  messages: new Map(),
  user_skills: new Map(),
  personal_context: new Map(),
  provider_configs: new Map(),
  conversation_summaries: new Map(),
  mcp_servers: new Map(),
  scheduled_tasks: new Map()
};

const isIndexedDBAvailable = typeof indexedDB !== 'undefined';

export function getDatabase() {
  if (!isIndexedDBAvailable) {
    return null;
  }
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('conversations')) {
          const convStore = db.createObjectStore('conversations', { keyPath: 'id' });
          convStore.createIndex('updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('messages')) {
          const msgStore = db.createObjectStore('messages', { keyPath: 'id' });
          msgStore.createIndex('conversationId', 'conversationId');
          msgStore.createIndex('createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains('user_skills')) {
          db.createObjectStore('user_skills', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('personal_context')) {
          db.createObjectStore('personal_context', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('provider_configs')) {
          db.createObjectStore('provider_configs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('conversation_summaries')) {
          db.createObjectStore('conversation_summaries', { keyPath: 'conversationId' });
        }
        if (!db.objectStoreNames.contains('mcp_servers')) {
          db.createObjectStore('mcp_servers', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('scheduled_tasks')) {
          db.createObjectStore('scheduled_tasks', { keyPath: 'id' });
        }
      }
    });
  }
  return dbPromise;
}
