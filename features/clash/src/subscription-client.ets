import { http } from '@kit.NetworkKit';
import type { SubscriptionFetcher } from '@hmclash/clash-core';

/** 用 OHOS http 能力拉取订阅内容，平台相关代码只留在 features 层。 */
export class HttpSubscriptionFetcher implements SubscriptionFetcher {
  async fetchText(url: string): Promise<string> {
    let request: http.HttpRequest | null = null;
    try {
      request = http.createHttp();
      const response = await request.request(url, {
        method: http.RequestMethod.GET,
        expectDataType: http.HttpDataType.STRING,
        connectTimeout: 15000,
        readTimeout: 15000,
        // 机场按 User-Agent 区分返回格式；不带 Clash UA 常返回 base64
        // 节点分享链接列表，界面与内核都无法解析为 Clash YAML。
        header: {
          'User-Agent': 'clash.meta/1.19.0',
        },
      });
      const code = Number(response.responseCode);
      if (!Number.isFinite(code) || code < 200 || code >= 300) {
        throw new Error(`订阅拉取失败：HTTP ${String(code)}`);
      }
      const result = response.result;
      if (typeof result !== 'string') {
        throw new Error('订阅内容格式不正确');
      }
      return result;
    } finally {
      if (request !== null) request.destroy();
    }
  }
}
