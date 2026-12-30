import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

describe('offline startup worker', () => {
  const source = readFileSync(join(process.cwd(), 'public/sw.js'), 'utf8');
  const origin = 'https://www.smartduka.org';
  let listeners: Record<string, (event: any) => void>;
  let network: jest.Mock, match: jest.Mock, add: jest.Mock, remove: jest.Mock;
  let claim: jest.Mock, notify: jest.Mock, skipWaiting: jest.Mock;
  const offlineResponse = new Response('Offline recovery');
  beforeEach(() => {
    listeners = {};
    network = jest.fn().mockRejectedValue(new Error('offline'));
    match = jest.fn().mockResolvedValue(offlineResponse);
    add = jest.fn().mockResolvedValue(undefined);
    remove = jest.fn().mockResolvedValue(true);
    claim = jest.fn().mockResolvedValue(undefined);
    skipWaiting = jest.fn().mockResolvedValue(undefined);
    notify = jest.fn();
    runInNewContext(source, {
      URL, Response, Request: class { constructor(public url: string, public options: unknown) {} },
      fetch: network,
      caches: { open: jest.fn().mockResolvedValue({ match, add }), delete: remove },
      self: {
        location: { origin },
        addEventListener: (name: string, handler: (event: any) => void) => { listeners[name] = handler; },
        skipWaiting,
        clients: { claim, matchAll: jest.fn().mockResolvedValue([{ postMessage: notify }]) },
      },
    });
  });
  async function lifetime(type: string, fields = {}) {
    const waitUntil = jest.fn();
    listeners[type]({ ...fields, waitUntil });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0][0];
  }
  function navigate(path: string, overrides = {}) {
    const respondWith = jest.fn();
    listeners.fetch({ request: { url: origin + path, mode: 'navigate', method: 'GET', ...overrides }, respondWith });
    return respondWith;
  }
  it('installs the public recovery page before activating', async () => {
    await lifetime('install');
    expect(add).toHaveBeenCalledTimes(1);
    expect(skipWaiting).toHaveBeenCalledTimes(1);
  });
  it.each(['/', '/login', '/pos', '/admin/inventory'])('recovers failed navigation to %s', async path => {
    const respond = navigate(path);
    expect(respond).toHaveBeenCalledTimes(1);
    await expect(respond.mock.calls[0][0]).resolves.toBe(offlineResponse);
    expect(match).toHaveBeenCalledWith('/offline.html');
  });
  it('does not cache online protected HTML', async () => {
    const online = new Response('tenant data');
    network.mockResolvedValue(online);
    await expect(navigate('/pos').mock.calls[0][0]).resolves.toBe(online);
    expect(add).not.toHaveBeenCalled();
    expect(match).not.toHaveBeenCalled();
  });
  it('never intercepts API calls, POST, assets or cross-origin navigation', () => {
    expect(navigate('/api/v1/sales').mock.calls).toHaveLength(0);
    expect(navigate('/pos', { method: 'POST' }).mock.calls).toHaveLength(0);
    expect(navigate('/_next/static/a.js', { mode: 'cors' }).mock.calls).toHaveLength(0);
    expect(navigate('/', { url: 'https://api.smartduka.org/api/v1/sales' }).mock.calls).toHaveLength(0);
    expect(network).not.toHaveBeenCalled();
  });
  it('removes only named legacy caches and claims clients', async () => {
    await lifetime('activate');
    expect(remove.mock.calls.map(c => c[0]).sort()).toEqual(['smartduka-pos-api','smartduka-pos-offline','smartduka-pos-pages','smartduka-public-pages-v3']);
    expect(claim).toHaveBeenCalledTimes(1);
  });
  it('notifies the foreground instead of submitting pending sales', async () => {
    await lifetime('sync', { tag: 'sync-pending-orders' });
    expect(notify).toHaveBeenCalledWith({ type: 'sync-requested' });
    expect(network).not.toHaveBeenCalled();
  });
  it('has a minimal recovery page even when the cached fallback is missing', async () => {
    match.mockResolvedValue(undefined);
    const result = await navigate('/pos').mock.calls[0][0];
    expect(result.status).toBe(503);
    expect(await result.text()).toContain('SmartDuka is offline');
  });
});
