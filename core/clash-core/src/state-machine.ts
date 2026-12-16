/** 连接状态机：纯函数，禁止在此引入平台 API 或副作用。 */

export type VpnPhase = 'disconnected' | 'preparing' | 'connected' | 'stopping' | 'failed';

export interface VpnState {
  readonly phase: VpnPhase;
  readonly lastError: string | null;
  readonly startedAt: number | null;
  readonly connectedAt: number | null;
}

export type VpnEvent =
  | { readonly type: 'connect'; readonly at: number }
  | { readonly type: 'connected'; readonly at: number }
  | { readonly type: 'disconnect' }
  | { readonly type: 'disconnected' }
  | { readonly type: 'failed'; readonly message: string }
  | { readonly type: 'channel_terminated'; readonly message?: string };

export const INITIAL_VPN_STATE: VpnState = {
  phase: 'disconnected',
  lastError: null,
  startedAt: null,
  connectedAt: null,
};

export function isBusy(phase: VpnPhase): boolean {
  return phase === 'preparing' || phase === 'stopping';
}

export function applyVpnEvent(state: VpnState, event: VpnEvent): VpnState {
  switch (event.type) {
    case 'connect':
      if (state.phase !== 'disconnected' && state.phase !== 'failed') return state;
      return {
        phase: 'preparing',
        lastError: null,
        startedAt: event.at,
        connectedAt: null,
      };
    case 'connected':
      if (state.phase !== 'preparing') return state;
      return {
        phase: 'connected',
        lastError: null,
        startedAt: state.startedAt,
        connectedAt: event.at,
      };
    case 'disconnect':
      if (state.phase !== 'connected') return state;
      return {
        phase: 'stopping',
        lastError: state.lastError,
        startedAt: state.startedAt,
        connectedAt: state.connectedAt,
      };
    case 'disconnected':
      if (state.phase !== 'stopping' && state.phase !== 'failed') return state;
      return INITIAL_VPN_STATE;
    case 'failed':
      return {
        phase: 'failed',
        lastError: event.message,
        startedAt: state.startedAt,
        connectedAt: null,
      };
    case 'channel_terminated':
      // 只有正在连接或已连接时系统终止才视为失效；主动断开中的 stopping 交由 disconnected 收敛。
      if (state.phase !== 'connected' && state.phase !== 'preparing') return state;
      return {
        phase: 'failed',
        lastError: event.message ?? '系统终止了 VPN 通道，请重新连接',
        startedAt: state.startedAt,
        connectedAt: null,
      };
    default:
      return state;
  }
}
