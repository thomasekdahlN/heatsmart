import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('https', () => ({ default: { get: (...args: unknown[]) => get(...args) } }));

import { httpsJson } from '../lib/climate/met';

function fakeRequest(onResponse: (res: EventEmitter & Record<string, unknown>) => void) {
  get.mockImplementation((_url: string, _opts: unknown, cb: (res: unknown) => void) => {
    const req = Object.assign(new EventEmitter(), { destroy: (err?: Error) => err && req.emit('error', err) });
    const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, setEncoding: () => {}, resume: () => {} });
    setImmediate(() => {
      cb(res);
      onResponse(res);
    });
    return req;
  });
}

describe('httpsJson', () => {
  it('answers with the parsed body', async () => {
    fakeRequest((res) => {
      res.emit('data', '{"a":1}');
      res.emit('end');
    });
    await expect(httpsJson('https://example.test/x', {})).resolves.toEqual({ a: 1 });
  });

  it('gives up when the connection drops in the middle of the answer instead of waiting for ever', async () => {
    fakeRequest((res) => {
      res.emit('data', '{"a":');
      res.emit('aborted');
    });
    await expect(httpsJson('https://example.test/x', {})).rejects.toThrow(/closed/);
  });

  it('gives up on an error on the answer itself', async () => {
    fakeRequest((res) => {
      res.emit('error', new Error('ECONNRESET'));
    });
    await expect(httpsJson('https://example.test/x', {})).rejects.toThrow(/ECONNRESET/);
  });
});
