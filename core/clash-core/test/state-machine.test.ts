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

  it('handles authorization cancel, establish failure, system termination and retry', () => {
    const denied = applyVpnEvent(
      applyVpnEvent(INITIAL_VPN_STATE, { type: 'connect', at: 1 }),
      { type: 'failed', message: '用户拒绝了 VPN 授权' },
    );
    expect(denied.phase).toBe('failed');
    expect(denied.connectedAt).toBeNull();

    const preparing = applyVpnEvent(denied, { type: 'connect', at: 2 });
    const establishFailed = applyVpnEvent(preparing, { type: 'failed', message: '内核启动失败' });
    expect(establishFailed.phase).toBe('failed');

    const connected = applyVpnEvent(
      applyVpnEvent(INITIAL_VPN_STATE, { type: 'connect', at: 3 }),
      { type: 'connected', at: 4 },
    );
    const terminated = applyVpnEvent(connected, { type: 'channel_terminated' });
    expect(terminated.phase).toBe('failed');
    expect(terminated.lastError).toContain('系统终止');
    expect(terminated.connectedAt).toBeNull();
    expect(applyVpnEvent(terminated, { type: 'connect', at: 5 }).phase).toBe('preparing');
  });

  it('ignores termination while stopping and converges to disconnected', () => {
    const connected = applyVpnEvent(
      applyVpnEvent(INITIAL_VPN_STATE, { type: 'connect', at: 1 }),
      { type: 'connected', at: 2 },
    );
    const stopping = applyVpnEvent(connected, { type: 'disconnect' });
    expect(isBusy(stopping.phase)).toBe(true);
    expect(applyVpnEvent(stopping, { type: 'channel_terminated' })).toBe(stopping);
    expect(applyVpnEvent(stopping, { type: 'disconnected' })).toEqual(INITIAL_VPN_STATE);
  });

  it('keeps connected state stable across background/foreground and failed state across stale events', () => {
    const connected = applyVpnEvent(
      applyVpnEvent(INITIAL_VPN_STATE, { type: 'connect', at: 1 }),
      { type: 'connected', at: 2 },
    );
    // 前后台切换不改变 VPN 状态
    expect(connected.phase).toBe('connected');
    expect(applyVpnEvent(connected, { type: 'connected', at: 3 })).toBe(connected);
    expect(applyVpnEvent(connected, { type: 'disconnect' }).phase).toBe('stopping');
    const failed = applyVpnEvent(connected, { type: 'failed', message: '内核异常退出' });
    expect(applyVpnEvent(failed, { type: 'disconnected' })).toEqual(INITIAL_VPN_STATE);
  });
});
