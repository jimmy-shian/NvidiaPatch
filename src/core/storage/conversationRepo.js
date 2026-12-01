/**
 * Conversation, message, and context compression summary persistence repository.
 */
import { getDatabase, memStores } from './dbClient';

function isOrphanedMessage(m) {
  return (
    m.role === 'tool' ||
    (m.role === 'assistant' &&
      !m.content?.trim() &&
      !m.thinkingContent?.trim() &&
      (!m.toolExecutions || m.toolExecutions.length === 0))
  );
}

export const conversationRepo = {
  // --- Conversations ---
  async getConversations() {
    const db = await getDatabase();
    if (!db) {
      const list = Array.from(memStores.conversations.values());
      return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
    const list = await db.getAllFromIndex('conversations', 'updatedAt');
    return list.reverse();
  },

  async getConversation(id) {
    const db = await getDatabase();
    if (!db) return memStores.conversations.get(id) || null;
    return db.get('conversations', id);
  },

  async saveConversation(conv) {
    const existing = await this.getConversation(conv.id);
    const updated = {
      ...(existing || {}),
      ...conv,
      updatedAt: conv.updatedAt || Date.now()
    };
    const db = await getDatabase();
    if (!db) {
      memStores.conversations.set(updated.id, updated);
      return updated;
    }
    await db.put('conversations', updated);
    return updated;
  },

  async deleteConversation(id) {
    const db = await getDatabase();
    if (!db) {
      memStores.conversations.delete(id);
      memStores.conversation_summaries.delete(id);
      for (const [k, v] of memStores.messages.entries()) {
        if (v.conversationId === id) memStores.messages.delete(k);
      }
      return;
    }
    const tx = db.transaction(['conversations', 'messages', 'conversation_summaries'], 'readwrite');
    await tx.objectStore('conversations').delete(id);
    await tx.objectStore('conversation_summaries').delete(id);

    const msgIndex = tx.objectStore('messages').index('conversationId');
    let cursor = await msgIndex.openCursor(IDBKeyRange.only(id));
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  },

  // --- Messages ---
  async getMessages(conversationId) {
    const db = await getDatabase();
    let list = [];
    if (!db) {
      list = Array.from(memStores.messages.values()).filter(m => m.conversationId === conversationId);
    } else {
      list = await db.getAllFromIndex('messages', 'conversationId', conversationId);
    }
    return list.sort((a, b) => {
      if (a.createdAt !== b.createdAt) {
        return a.createdAt - b.createdAt;
      }
      return (a.ordinal || 0) - (b.ordinal || 0);
    });
  },

  async saveMessage(msg) {
    const toSave = {
      id: msg.id || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: msg.createdAt || Date.now(),
      ordinal: msg.ordinal || 0,
      ...msg
    };
    const db = await getDatabase();
    if (!db) {
      memStores.messages.set(toSave.id, toSave);
      return toSave;
    }
    await db.put('messages', toSave);
    return toSave;
  },

  async saveMessages(msgs = []) {
    if (!msgs || msgs.length === 0) return [];
    const db = await getDatabase();
    const saved = [];
    if (!db) {
      msgs.forEach((m, i) => {
        const toSave = {
          id: m.id || `msg_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
          createdAt: m.createdAt || Date.now(),
          ordinal: m.ordinal ?? i,
          ...m
        };
        memStores.messages.set(toSave.id, toSave);
        saved.push(toSave);
      });
      return saved;
    }
    const tx = db.transaction('messages', 'readwrite');
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      const toSave = {
        id: m.id || `msg_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: m.createdAt || Date.now(),
        ordinal: m.ordinal ?? i,
        ...m
      };
      await tx.store.put(toSave);
      saved.push(toSave);
    }
    await tx.done;
    return saved;
  },

  async updateMessage(id, updates) {
    const db = await getDatabase();
    if (!db) {
      const existing = memStores.messages.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...updates };
      memStores.messages.set(id, updated);
      return updated;
    }
    const existing = await db.get('messages', id);
    if (!existing) return null;
    const updated = { ...existing, ...updates };
    await db.put('messages', updated);
    return updated;
  },

  async deleteMessage(id) {
    const db = await getDatabase();
    if (!db) {
      memStores.messages.delete(id);
      return;
    }
    await db.delete('messages', id);
  },

  async deleteMessagesAfter(conversationId, targetCreatedAt) {
    const db = await getDatabase();
    if (!db) {
      for (const [k, v] of memStores.messages.entries()) {
        if (v.conversationId === conversationId && v.createdAt > targetCreatedAt) {
          memStores.messages.delete(k);
        }
      }
      return;
    }
    const tx = db.transaction('messages', 'readwrite');
    const msgIndex = tx.store.index('conversationId');
    let cursor = await msgIndex.openCursor(IDBKeyRange.only(conversationId));
    while (cursor) {
      if (cursor.value.createdAt > targetCreatedAt) {
        await cursor.delete();
      }
      cursor = await cursor.continue();
    }
    await tx.done;
  },

  async cleanupOrphanedToolMessages(conversationId) {
    const db = await getDatabase();
    if (!db) {
      for (const [k, v] of memStores.messages.entries()) {
        if (v.conversationId === conversationId && isOrphanedMessage(v)) {
          memStores.messages.delete(k);
        }
      }
      return;
    }
    const tx = db.transaction('messages', 'readwrite');
    const msgIndex = tx.store.index('conversationId');
    let cursor = await msgIndex.openCursor(IDBKeyRange.only(conversationId));
    while (cursor) {
      if (isOrphanedMessage(cursor.value)) {
        await cursor.delete();
      }
      cursor = await cursor.continue();
    }
    await tx.done;
  },

  // --- Context Summaries (Compression) ---
  async getConversationSummary(conversationId) {
    const db = await getDatabase();
    if (!db) return memStores.conversation_summaries.get(conversationId) || null;
    return db.get('conversation_summaries', conversationId);
  },

  async saveConversationSummary(summaryObj) {
    const record = {
      createdAt: Date.now(),
      ...summaryObj
    };
    const db = await getDatabase();
    if (!db) {
      memStores.conversation_summaries.set(summaryObj.conversationId, record);
      return;
    }
    await db.put('conversation_summaries', record);
  },

  async deleteConversationSummary(conversationId) {
    const db = await getDatabase();
    if (!db) {
      memStores.conversation_summaries.delete(conversationId);
      return;
    }
    await db.delete('conversation_summaries', conversationId);
  }
};
