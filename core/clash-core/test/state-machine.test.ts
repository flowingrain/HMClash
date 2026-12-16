import { describe, expect, it } from 'vitest';
import { applyVpnEvent, INITIAL_VPN_STATE, isBusy } from '../src/state-machine';

describe('applyVpnEvent', () => {
  it('walks connect -> connected -> disconnect -> disconnected', () => {
    const preparing = applyVpnEvent(INITIAL_VPN_STATE, { type: 'connect', at: 100 });
    expect(preparing.phase).toBe('preparing');
    expect(isBusy(preparing.phase)).toBe(true);

    const connected = applyVpnEvent(preparing, { type: 'connected', at: 200 });
    expect(connected.phase).toBe('connected');
    expect(connected.connectedAt).toBe(200);

    const stopping = applyVpnEvent(connected, { type: 'disconnect' });
    expect(stopping.phase).toBe('stopping');

    const idle = applyVpnEvent(stopping, { type: 'disconnected' });
    expect(idle).toEqual(INITIAL_VPN_STATE);
  });

  it('ignores duplicate connect', () => {
    const preparing = applyVpnEvent(INITIAL_VPN_STATE, { type: 'connect', at: 1 });
    expect(applyVpnEvent(preparing, { type: 'connect', at: 2 })).toBe(preparing);
  });

  it('records failures and allows reconnect', () => {
    const failed = applyVpnEvent(INITIAL_VPN_STATE, { type: 'failed', message: 'VPN 授权被拒绝' });
    expect(failed.phase).toBe('failed');
    expect(failed.lastError).toBe('VPN 授权被拒绝');

    const retry = applyVpnEvent(failed, { type: 'connect', at: 3 });
    expect(retry.phase).toBe('preparing');
    expect(retry.lastError).toBeNull();
  });
});
