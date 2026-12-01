/**
 * NativeStreamClient - Bridges SSE stream reading between Android Java & Web JS
 * Bypasses WebView CORS completely on Android and provides real-time SSE streaming.
 */
export const NativeStreamClient = {
  isAvailable() {
    return typeof window !== 'undefined' && Boolean(window.NativeStreamBridge);
  },

  startBackgroundExecution(reason = 'background_task') {
    if (this.isAvailable() && typeof window.NativeStreamBridge.startBackgroundExecution === 'function') {
      try {
        window.NativeStreamBridge.startBackgroundExecution(reason);
      } catch (e) {
        console.warn('[NativeStreamClient] startBackgroundExecution failed:', e);
      }
    }
  },

  updateBackgroundNotification(statusText) {
    if (!statusText || typeof statusText !== 'string') return;
    if (this.isAvailable() && typeof window.NativeStreamBridge.updateBackgroundNotification === 'function') {
      try {
        window.NativeStreamBridge.updateBackgroundNotification(statusText);
      } catch (e) {
        console.warn('[NativeStreamClient] updateBackgroundNotification failed:', e);
      }
    }
  },

  stopBackgroundExecution(completionText = '') {
    if (!this.isAvailable()) return;
    const cleanText = typeof completionText === 'string' ? completionText.trim() : '';
    if (cleanText && typeof window.NativeStreamBridge.stopBackgroundExecutionWithStatus === 'function') {
      try {
        window.NativeStreamBridge.stopBackgroundExecutionWithStatus(cleanText);
        return;
      } catch (e) {
        console.warn('[NativeStreamClient] stopBackgroundExecutionWithStatus failed:', e);
      }
    }
    if (cleanText) {
      this.updateBackgroundNotification(cleanText);
    }
    if (typeof window.NativeStreamBridge.stopBackgroundExecution === 'function') {
      try {
        window.NativeStreamBridge.stopBackgroundExecution();
      } catch (e) {
        console.warn('[NativeStreamClient] stopBackgroundExecution failed:', e);
      }
    }
  },

  async *stream({ url, headers = {}, body = {}, signal = null, silent = false }) {
    if (!this.isAvailable()) {
      throw new Error('NativeStreamBridge not available');
    }

    const streamId = 'stream_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    const queue = [];
    let isFinished = false;
    let streamError = null;
    let resolver = null;

    const notify = () => {
      if (resolver) {
        const r = resolver;
        resolver = null;
        r();
      }
    };

    if (!window.__streamHandlers) {
      window.__streamHandlers = new Map();
      window.__onNativeStreamChunk = (id, line) => {
        const handler = window.__streamHandlers.get(id);
        if (handler) handler.onChunk(line);
      };
      window.__onNativeStreamDone = (id) => {
        const handler = window.__streamHandlers.get(id);
        if (handler) handler.onDone();
      };
      window.__onNativeStreamError = (id, err) => {
        const handler = window.__streamHandlers.get(id);
        if (handler) handler.onError(err);
      };
    }

    window.__streamHandlers.set(streamId, {
      onChunk: (line) => {
        queue.push({ type: 'chunk', line });
        notify();
      },
      onDone: () => {
        isFinished = true;
        notify();
      },
      onError: (err) => {
        streamError = err;
        isFinished = true;
        notify();
      }
    });

    if (signal) {
      signal.addEventListener('abort', () => {
        try {
          window.NativeStreamBridge.abortStream(streamId);
        } catch (_) {}
      });
    }

    const payloadStr = typeof body === 'string' ? body : JSON.stringify(body);
    if (silent && typeof window.NativeStreamBridge.startStreamSilent === 'function') {
      window.NativeStreamBridge.startStreamSilent(
        streamId,
        url,
        JSON.stringify(headers),
        payloadStr
      );
    } else {
      window.NativeStreamBridge.startStream(
        streamId,
        url,
        JSON.stringify(headers),
        payloadStr
      );
    }

    try {
      while (true) {
        if (queue.length > 0) {
          const item = queue.shift();
          yield item.line;
        } else if (isFinished) {
          if (streamError) {
            throw new Error(streamError);
          }
          break;
        } else {
          await new Promise(r => { resolver = r; });
        }
      }
    } finally {
      window.__streamHandlers.delete(streamId);
    }
  }
};
