/** 订阅链接的纯逻辑：URL 识别、拉取端口与内容校验，不依赖平台 API。 */

/** 由平台层实现的订阅内容拉取端口。 */
export interface SubscriptionFetcher {
  fetchText(url: string): Promise<string>;
}

const SUBSCRIPTION_URL = /^https?:\/\/[^\s]+$/i;

/** 识别并规整 http(s) 订阅链接；不是订阅链接时返回 null。 */
export function parseSubscriptionUrl(input: string): string | null {
  const trimmed = input.trim();
  return SUBSCRIPTION_URL.test(trimmed) ? trimmed : null;
}

/** 校验链接后通过端口拉取订阅原文；失败时抛出可读错误。 */
export async function loadSubscription(
  input: string,
  fetcher: SubscriptionFetcher,
): Promise<string> {
  const url = parseSubscriptionUrl(input);
  if (url === null) throw new Error('请输入以 http:// 或 https:// 开头的订阅链接');
  const content = await fetcher.fetchText(url);
  if (content.trim().length === 0) throw new Error('订阅内容为空');
  return content;
}
