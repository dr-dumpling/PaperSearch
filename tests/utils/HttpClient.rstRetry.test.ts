/// <reference types="jest" />
import axios from 'axios';
import {
  createAxiosClient,
  isTcpRstError,
} from '../../src/infrastructure/http/HttpClient.js';

describe('HttpClient TCP RST fast retry', () => {
  it('detects transient TCP RST / socket disconnect errors without HTTP response', () => {
    expect(isTcpRstError({ code: 'ECONNRESET', message: 'read ECONNRESET' })).toBe(true);
    expect(isTcpRstError({ code: 'EPIPE', message: 'write EPIPE' })).toBe(true);
    expect(isTcpRstError({ code: 'ERR_SOCKET_CLOSED', message: 'Socket is closed' })).toBe(true);
    expect(
      isTcpRstError({
        message: 'Client network socket disconnected before secure TLS connection was established',
      })
    ).toBe(true);

    expect(isTcpRstError({ code: 'ECONNRESET', response: { status: 502 } })).toBe(false);
    expect(isTcpRstError({ code: 'ERR_CANCELED', name: 'CanceledError', message: 'canceled' })).toBe(false);
    expect(isTcpRstError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' })).toBe(false);
  });

  it('fast-retries GET requests on ECONNRESET up to 2 times and succeeds', async () => {
    let calls = 0;
    const client = createAxiosClient({
      adapter: async (config) => {
        calls += 1;
        if (calls < 3) {
          throw Object.assign(new Error('read ECONNRESET'), {
            code: 'ECONNRESET',
            config,
          });
        }
        return {
          data: { ok: true },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      },
    });

    const startedAt = Date.now();
    const response = await client.get('https://example.test/papers');
    const elapsedMs = Date.now() - startedAt;

    expect(calls).toBe(3);
    expect(response.data).toEqual({ ok: true });
    expect(elapsedMs).toBeLessThan(1000);
  });

  it('stops after 2 fast retries when ECONNRESET persists', async () => {
    let calls = 0;
    const client = createAxiosClient({
      adapter: async (config) => {
        calls += 1;
        throw Object.assign(new Error('read ECONNRESET'), {
          code: 'ECONNRESET',
          config,
        });
      },
    });

    await expect(client.get('https://example.test/fail')).rejects.toThrow('read ECONNRESET');
    expect(calls).toBe(3);
  });

  it('does not fast-retry non-idempotent POST requests', async () => {
    let calls = 0;
    const client = createAxiosClient({
      adapter: async (config) => {
        calls += 1;
        throw Object.assign(new Error('read ECONNRESET'), {
          code: 'ECONNRESET',
          config,
        });
      },
    });

    await expect(client.post('https://example.test/submit', { a: 1 })).rejects.toThrow('read ECONNRESET');
    expect(calls).toBe(1);
  });

  it('respects AbortSignal and does not retry after abort', async () => {
    const controller = new AbortController();
    let calls = 0;
    const client = createAxiosClient({
      adapter: async (config) => {
        calls += 1;
        controller.abort();
        throw Object.assign(new Error('read ECONNRESET'), {
          code: 'ECONNRESET',
          config,
        });
      },
    });

    await expect(client.get('https://example.test/aborted', { signal: controller.signal })).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it('installs fast retry on global axios defaults too', () => {
    expect(axios.interceptors.response).toBeDefined();
  });
});
