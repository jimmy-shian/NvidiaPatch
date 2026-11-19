import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import path from 'path';
import fs from 'fs';
const { initDatabase, closeDatabase } = require('../../database/database');
const { createGatewayApp, closeGatewayResources, startGatewayResources } = require('../../gateway');
const adminRouter = require('../../gateway/routes/adminRoutes');
const eventManager = require('../../gateway/sse/eventManager');

const TEST_DB = path.join(__dirname, 'lifecycle-test.db');
const TEST_PORT = 4199;

async function waitForCondition(predicate, timeoutMs = 1000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start >= timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return true;
}

function openSseClient(url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.get(url, { agent: false }, (res) => {
      res.on('error', () => {});
      if (res.statusCode !== 200) {
        settled = true;
        reject(new Error(`Unexpected SSE status: ${res.statusCode}`));
        return;
      }
      res.once('data', () => {
        if (!settled) {
          settled = true;
          resolve({ req, res });
        }
      });
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, { agent: false }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

describe('Gateway Server Lifecycle Integration Tests', () => {
  beforeAll(() => {
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    initDatabase(TEST_DB);
  });

  afterAll(() => {
    closeGatewayResources();
    closeDatabase();
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${TEST_DB}${suffix}`;
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
  });

  it('should start gateway server and accept HTTP requests', async () => {
    startGatewayResources();
    const app = createGatewayApp();
    
    let server = null;
    await new Promise((resolve, reject) => {
      server = app.listen(TEST_PORT, '127.0.0.1', () => {
        resolve();
      });
      server.once('error', reject);
    });

    expect(server.listening).toBe(true);

    // Make an HTTP request to verify
    const responseBody = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${TEST_PORT}/`, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve(JSON.parse(data)));
      }).on('error', reject);
    });

    expect(responseBody.status).toBe('running');

    // Close server and release port
    await new Promise((resolve) => {
      closeGatewayResources();
      server.close(() => resolve());
    });

    expect(server.listening).toBe(false);
  });

  it('should release port completely so a new server can bind to the same port', async () => {
    // 1. Start First Server on TEST_PORT
    startGatewayResources();
    const app1 = createGatewayApp();
    let server1 = null;
    await new Promise((resolve, reject) => {
      server1 = app1.listen(TEST_PORT, '127.0.0.1', () => resolve());
      server1.once('error', reject);
    });
    expect(server1.listening).toBe(true);

    // 2. Stop First Server
    await new Promise((resolve) => {
      closeGatewayResources();
      server1.close(() => resolve());
    });

    // 3. Start Second Server on the exact same port without EADDRINUSE
    startGatewayResources();
    const app2 = createGatewayApp();
    let server2 = null;
    await new Promise((resolve, reject) => {
      server2 = app2.listen(TEST_PORT, '127.0.0.1', () => resolve());
      server2.once('error', reject);
    });
    expect(server2.listening).toBe(true);

    // 4. Clean up second server
    await new Promise((resolve) => {
      closeGatewayResources();
      server2.close(() => resolve());
    });
    expect(server2.listening).toBe(false);
  });

  it('should allow syncing, switching model groups, updating priorities and viewing models via handleLocalAdminRequest while HTTP port is stopped', async () => {
    const origFetch = global.fetch;
    let activeServer = null;

    const closeActiveServer = async () => {
      if (!activeServer) return;
      const srv = activeServer;
      activeServer = null;
      await new Promise((resolve) => {
        closeGatewayResources();
        srv.close(() => resolve());
      });
    };

    try {
      // 1. Start Gateway HTTP Server and configure Group 1 & Group 2
      startGatewayResources();
      const app1 = createGatewayApp();
      await new Promise((resolve, reject) => {
        activeServer = app1.listen(TEST_PORT, '127.0.0.1', () => resolve());
        activeServer.once('error', reject);
      });
      expect(activeServer.listening).toBe(true);

      const saveG1 = await adminRouter.handleLocalAdminRequest({
        method: 'POST',
        path: '/api/models',
        body: { groupId: 1, models: ['meta/llama-3.1-8b-instruct'] }
      });
      expect(saveG1.ok).toBe(true);

      const saveG2 = await adminRouter.handleLocalAdminRequest({
        method: 'POST',
        path: '/api/models',
        body: { groupId: 2, models: ['deepseek-ai/deepseek-r1', 'qwen/qwen2.5-72b-instruct'] }
      });
      expect(saveG2.ok).toBe(true);

      // 2. Stop Gateway HTTP Server completely and verify TCP port refuses connections
      await closeActiveServer();
      await expect(httpGetJson(`http://127.0.0.1:${TEST_PORT}/api/models`)).rejects.toThrow();

      // 3. Verify local admin endpoints work while HTTP server is stopped
      const modelsRes = await adminRouter.handleLocalAdminRequest({ method: 'GET', path: '/api/models' });
      expect(modelsRes.ok).toBe(true);
      expect(modelsRes.data.map(m => m.model_id)).toEqual(['meta/llama-3.1-8b-instruct']);

      const groupsRes = await adminRouter.handleLocalAdminRequest({ method: 'GET', path: '/api/models/groups' });
      expect(groupsRes.ok).toBe(true);
      expect(groupsRes.data.activeGroup).toBe(1);
      expect(groupsRes.data.groups).toHaveLength(3);

      const settingsRes = await adminRouter.handleLocalAdminRequest({ method: 'GET', path: '/api/settings' });
      expect(settingsRes.ok).toBe(true);
      expect(settingsRes.data.PORT).toBeDefined();

      const statsRes = await adminRouter.handleLocalAdminRequest({ method: 'GET', path: '/api/stats' });
      expect(statsRes.ok).toBe(true);
      expect(statsRes.data.modelsCount).toBe(1);

      // 4. Switch active model group to Group 2 while HTTP server is stopped
      const switchRes = await adminRouter.handleLocalAdminRequest({
        method: 'POST',
        path: '/api/models/groups/active',
        body: { groupId: 2 }
      });
      expect(switchRes.ok).toBe(true);
      expect(switchRes.data.activeGroup).toBe(2);

      const g2ModelsRes = await adminRouter.handleLocalAdminRequest({ method: 'GET', path: '/api/models?groupId=2' });
      expect(g2ModelsRes.ok).toBe(true);
      expect(g2ModelsRes.data.map(m => m.model_id)).toEqual([
        'deepseek-ai/deepseek-r1',
        'qwen/qwen2.5-72b-instruct'
      ]);

      // 5. Modify priority list while HTTP server is stopped
      const reorderRes = await adminRouter.handleLocalAdminRequest({
        method: 'POST',
        path: '/api/models',
        body: { groupId: 2, models: ['qwen/qwen2.5-72b-instruct', 'deepseek-ai/deepseek-r1'] }
      });
      expect(reorderRes.ok).toBe(true);

      const updatedG2 = await adminRouter.handleLocalAdminRequest({ method: 'GET', path: '/api/models' });
      expect(updatedG2.ok).toBe(true);
      expect(updatedG2.data.map(m => m.model_id)).toEqual([
        'qwen/qwen2.5-72b-instruct',
        'deepseek-ai/deepseek-r1'
      ]);

      // 6. Sync models while HTTP server is stopped (mocked custom endpoint)
      const updateUrlRes = await adminRouter.handleLocalAdminRequest({
        method: 'POST',
        path: '/api/settings',
        body: { NVIDIA_API_URL: 'http://127.0.0.1:9988/v1' }
      });
      expect(updateUrlRes.ok).toBe(true);

      global.fetch = async (url) => {
        expect(url).toBe('http://127.0.0.1:9988/v1/models');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { id: 'synced/offline-model-a', name: 'Offline Model A', created: 1700000100 },
              { id: 'synced/offline-model-b', name: 'Offline Model B', created: 1700000101 }
            ]
          })
        };
      };

      const syncRes = await adminRouter.handleLocalAdminRequest({
        method: 'POST',
        path: '/api/models/sync'
      });
      expect(syncRes.ok).toBe(true);
      expect(syncRes.data.savedCount).toBe(2);

      const availRes = await adminRouter.handleLocalAdminRequest({
        method: 'GET',
        path: '/api/models/available'
      });
      expect(availRes.ok).toBe(true);
      expect(availRes.data.models.map(m => m.id)).toEqual([
        'synced/offline-model-a',
        'synced/offline-model-b'
      ]);

      // 7. Restart Gateway HTTP server and verify /v1/models reflects Group 2 and its updated priority
      startGatewayResources();
      const app2 = createGatewayApp();
      await new Promise((resolve, reject) => {
        activeServer = app2.listen(TEST_PORT, '127.0.0.1', () => resolve());
        activeServer.once('error', reject);
      });
      expect(activeServer.listening).toBe(true);

      const v1Models = await httpGetJson(`http://127.0.0.1:${TEST_PORT}/v1/models`);
      expect(v1Models.gateway_model_group).toBe(2);
      expect(v1Models.data.map(m => m.id)).toEqual([
        'patcher-main',
        'qwen/qwen2.5-72b-instruct',
        'deepseek-ai/deepseek-r1'
      ]);
    } finally {
      global.fetch = origFetch;
      await adminRouter.handleLocalAdminRequest({
        method: 'POST',
        path: '/api/settings',
        body: { NVIDIA_API_URL: 'https://integrate.api.nvidia.com/v1' }
      }).catch(() => {});
      await closeActiveServer();
    }
  });

  it('should run zero background timers when stopped or with zero SSE clients, and clean up timers on SSE disconnect/closeGatewayResources', async () => {
    closeGatewayResources();
    expect(adminRouter.isHealthBroadcastActive()).toBe(false);
    expect(eventManager.heartbeatTimer).toBeNull();

    // Local admin IPC requests while stopped must not start background broadcast/heartbeat timers
    const settingsRes = await adminRouter.handleLocalAdminRequest({ method: 'GET', path: '/api/settings' });
    expect(settingsRes.ok).toBe(true);
    expect(adminRouter.isHealthBroadcastActive()).toBe(false);
    expect(eventManager.heartbeatTimer).toBeNull();

    let server = null;
    let sseReq = null;

    try {
      startGatewayResources();
      const app = createGatewayApp();
      await new Promise((resolve, reject) => {
        server = app.listen(TEST_PORT, '127.0.0.1', () => resolve());
        server.once('error', reject);
      });

      // Starting HTTP gateway alone with 0 SSE clients still keeps 0 background broadcast timers
      expect(adminRouter.isHealthBroadcastActive()).toBe(false);
      expect(eventManager.heartbeatTimer).toBeNull();

      // Connect an SSE client to /api/events
      const sseConn1 = await openSseClient(`http://127.0.0.1:${TEST_PORT}/api/events`);
      sseReq = sseConn1.req;

      const active = await waitForCondition(
        () => adminRouter.isHealthBroadcastActive() && eventManager.heartbeatTimer !== null
      );
      expect(active).toBe(true);
      expect(eventManager.connections.size).toBe(1);

      // Disconnect SSE client -> timers must automatically stop
      sseReq.destroy();
      sseReq = null;

      const clearedAfterDisconnect = await waitForCondition(
        () => eventManager.connections.size === 0 && !adminRouter.isHealthBroadcastActive() && eventManager.heartbeatTimer === null
      );
      expect(clearedAfterDisconnect).toBe(true);

      // Reconnect SSE client and verify closeGatewayResources() stops all timers
      const sseConn2 = await openSseClient(`http://127.0.0.1:${TEST_PORT}/api/events`);
      sseReq = sseConn2.req;
      const activeAgain = await waitForCondition(
        () => adminRouter.isHealthBroadcastActive() && eventManager.heartbeatTimer !== null
      );
      expect(activeAgain).toBe(true);

      closeGatewayResources();
      expect(adminRouter.isHealthBroadcastActive()).toBe(false);
      expect(eventManager.heartbeatTimer).toBeNull();
      expect(eventManager.connections.size).toBe(0);
      sseReq.destroy();
      sseReq = null;
    } finally {
      if (sseReq) {
        try { sseReq.destroy(); } catch (_) {}
      }
      closeGatewayResources();
      if (server) {
        await new Promise((resolve) => server.close(() => resolve()));
      }
    }
  });
});
