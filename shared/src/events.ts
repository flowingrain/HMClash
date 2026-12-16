/**
 * VPN Extension 与主 UI 进程之间的跨进程事件名。
 * VpnExtensionAbility 运行在独立的 `:vpn` 进程，不能用同进程的 emitter。
 */
export const VPN_STATUS_EVENT = 'com.hmclash.app.VPN_STATUS';
export const VPN_TRAFFIC_EVENT = 'com.hmclash.app.VPN_TRAFFIC';
export const VPN_DELAY_REQUEST_EVENT = 'com.hmclash.app.VPN_DELAY_REQUEST';
export const VPN_DELAY_RESULT_EVENT = 'com.hmclash.app.VPN_DELAY_RESULT';
export const VPN_CONNECTIONS_REQUEST_EVENT = 'com.hmclash.app.VPN_CONNECTIONS_REQUEST';
export const VPN_CONNECTIONS_RESULT_EVENT = 'com.hmclash.app.VPN_CONNECTIONS_RESULT';
export const VPN_GROUPS_REQUEST_EVENT = 'com.hmclash.app.VPN_GROUPS_REQUEST';
export const VPN_GROUPS_RESULT_EVENT = 'com.hmclash.app.VPN_GROUPS_RESULT';
/** 每次连接尝试的唯一标识，用于丢弃已销毁扩展迟到的状态事件（重连竞态）。 */
export const VPN_SESSION_PARAM = 'clashSession';
