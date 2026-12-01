/**
 * User skills, personal context settings, provider configs, and MCP servers repository.
 */
import { getDatabase, memStores } from './dbClient';

export const settingsRepo = {
  // --- Custom Skills ---
  async getUserSkills() {
    const db = await getDatabase();
    if (!db) return Array.from(memStores.user_skills.values());
    return db.getAll('user_skills');
  },

  async saveUserSkill(skill) {
    const toSave = {
      ...skill,
      updatedAt: Date.now()
    };
    const db = await getDatabase();
    if (!db) {
      memStores.user_skills.set(toSave.id, toSave);
      return toSave;
    }
    await db.put('user_skills', toSave);
    return toSave;
  },

  async deleteUserSkill(id) {
    const db = await getDatabase();
    if (!db) {
      memStores.user_skills.delete(id);
      return;
    }
    await db.delete('user_skills', id);
  },

  // --- Personal Context ---
  async getContextSetting(key, defaultValue = '') {
    const db = await getDatabase();
    if (!db) {
      return memStores.personal_context.get(key)?.value ?? defaultValue;
    }
    const row = await db.get('personal_context', key);
    return row ? row.value : defaultValue;
  },

  async getAllContextSettings() {
    const db = await getDatabase();
    if (!db) {
      const result = {};
      for (const [k, v] of memStores.personal_context.entries()) {
        result[k] = v.value;
      }
      return result;
    }
    const rows = await db.getAll('personal_context');
    const result = {};
    for (const r of rows) {
      result[r.key] = r.value;
    }
    return result;
  },

  async saveContextSetting(key, value) {
    const db = await getDatabase();
    if (!db) {
      memStores.personal_context.set(key, { key, value });
      return;
    }
    await db.put('personal_context', { key, value });
  },

  async saveAllContextSettings(settingsObj) {
    const db = await getDatabase();
    if (!db) {
      for (const [key, value] of Object.entries(settingsObj)) {
        memStores.personal_context.set(key, { key, value });
      }
      return;
    }
    const tx = db.transaction('personal_context', 'readwrite');
    for (const [key, value] of Object.entries(settingsObj)) {
      await tx.store.put({ key, value });
    }
    await tx.done;
  },

  // --- Provider Configs ---
  async getProviderConfigs() {
    const db = await getDatabase();
    if (!db) return Array.from(memStores.provider_configs.values());
    return db.getAll('provider_configs');
  },

  async saveProviderConfig(config) {
    const db = await getDatabase();
    if (!db) {
      memStores.provider_configs.set(config.id, config);
      return;
    }
    await db.put('provider_configs', config);
  },

  // --- MCP Servers ---
  async getMcpServers() {
    const db = await getDatabase();
    if (!db) {
      const list = Array.from(memStores.mcp_servers.values());
      return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
    const list = await db.getAll('mcp_servers');
    return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },

  async getMcpServer(id) {
    const db = await getDatabase();
    if (!db) return memStores.mcp_servers.get(id) || null;
    return db.get('mcp_servers', id);
  },

  async saveMcpServer(server) {
    const toSave = {
      ...server,
      updatedAt: Date.now(),
      createdAt: server.createdAt || Date.now()
    };
    const db = await getDatabase();
    if (!db) {
      memStores.mcp_servers.set(toSave.id, toSave);
      return toSave;
    }
    await db.put('mcp_servers', toSave);
    return toSave;
  },

  async deleteMcpServer(id) {
    const db = await getDatabase();
    if (!db) {
      memStores.mcp_servers.delete(id);
      return;
    }
    await db.delete('mcp_servers', id);
  },

  async toggleMcpServer(id, enabled) {
    const server = await this.getMcpServer(id);
    if (!server) return null;
    server.enabled = Boolean(enabled);
    return this.saveMcpServer(server);
  }
};
