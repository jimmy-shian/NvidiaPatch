import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
const eventManager = require('../../gateway/sse/eventManager');

describe('SseConnectionPool', () => {
  beforeEach(() => {
    eventManager.closeAll();
  });

  afterEach(() => {
    eventManager.closeAll();
  });

  it('should have no heartbeatTimer when idle and start/stop it on subscribe/disconnect', () => {
    expect(eventManager.connections.size).toBe(0);
    expect(eventManager.heartbeatTimer).toBeNull();

    const mockRes = {
      writableEnded: false,
      write: vi.fn(),
      end: vi.fn(),
      on: (event, cb) => {
        if (event === 'close') {
          mockRes._closeCb = cb;
        }
      }
    };

    const id = eventManager.subscribe(mockRes, { ip: '127.0.0.1' });
    expect(id).toBeDefined();
    expect(eventManager.connections.has(id)).toBe(true);
    expect(eventManager.heartbeatTimer).not.toBeNull();

    // Broadcast test
    eventManager.broadcast('custom-event', { foo: 'bar' });
    expect(mockRes.write).toHaveBeenCalledWith(expect.stringContaining('event: custom-event'));

    // Heartbeat test
    eventManager.heartbeat();
    expect(mockRes.write).toHaveBeenCalledWith(': heartbeat\n\n');

    // Simulate client disconnect -> timer should stop immediately
    mockRes._closeCb();
    expect(eventManager.connections.has(id)).toBe(false);
    expect(eventManager.heartbeatTimer).toBeNull();
  });

  it('should gracefully close all connections and restart heartbeat on subsequent subscribe()', () => {
    const mockRes1 = {
      writableEnded: false,
      write: vi.fn(),
      end: vi.fn(),
      on: vi.fn()
    };

    eventManager.subscribe(mockRes1, { ip: '127.0.0.1' });
    expect(eventManager.connections.size).toBeGreaterThan(0);
    expect(eventManager.heartbeatTimer).not.toBeNull();

    eventManager.closeAll();
    expect(eventManager.connections.size).toBe(0);
    expect(eventManager.heartbeatTimer).toBeNull();
    expect(mockRes1.write).toHaveBeenCalledWith(expect.stringContaining('event: shutdown'));
    expect(mockRes1.end).toHaveBeenCalled();

    const mockRes2 = {
      writableEnded: false,
      write: vi.fn(),
      end: vi.fn(),
      on: vi.fn()
    };
    const id2 = eventManager.subscribe(mockRes2, { ip: '127.0.0.1' });
    expect(eventManager.connections.has(id2)).toBe(true);
    expect(eventManager.heartbeatTimer).not.toBeNull();
  });
});
