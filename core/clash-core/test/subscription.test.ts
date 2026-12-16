import { describe, expect, it } from 'vitest';
import {
  loadSubscription,
  parseSubscriptionUrl,
  type SubscriptionFetcher,
} from '../src/subscription';
import { isShareLinkSubscription } from '../src/share-links';

class StubFetcher implements SubscriptionFetcher {
  readonly calls: string[] = [];

  constructor(private readonly result: string = 'port: 7890\n') {}

  async fetchText(url: string): Promise<string> {
    this.calls.push(url);
    return this.result;
  }
}

class FailingFetcher implements SubscriptionFetcher {
  async fetchText(): Promise<string> {
    throw new Error('network down');
  }
}

describe('parseSubscriptionUrl', () => {
  it('trims and accepts http/https links', () => {
    expect(parseSubscriptionUrl('  https://example.com/sub?token=abc  ')).toBe(
      'https://example.com/sub?token=abc',
    );
    expect(parseSubscriptionUrl('http://127.0.0.1:7890/profile')).toBe(
      'http://127.0.0.1:7890/profile',
    );
  });

  it('rejects non-http(s) and empty input', () => {
    expect(parseSubscriptionUrl('')).toBeNull();
    expect(parseSubscriptionUrl('mode: rule')).toBeNull();
    expect(parseSubscriptionUrl('ss://YWJj')).toBeNull();
    expect(parseSubscriptionUrl('file:///etc/passwd')).toBeNull();
  });
});

describe('loadSubscription', () => {
  it('fetches and returns raw subscription content', async () => {
    const fetcher = new StubFetcher('mode: rule\nproxies: []\n');
    const content = await loadSubscription(' https://example.com/sub ', fetcher);
    expect(content).toBe('mode: rule\nproxies: []\n');
    expect(fetcher.calls).toEqual(['https://example.com/sub']);
  });

  it('rejects invalid links without fetching', async () => {
    const fetcher = new StubFetcher();
    await expect(loadSubscription('just some yaml', fetcher)).rejects.toThrow('http');
    expect(fetcher.calls).toEqual([]);
  });

  it('propagates fetch failures', async () => {
    await expect(loadSubscription('https://example.com/sub', new FailingFetcher())).rejects.toThrow(
      'network down',
    );
  });

  it('rejects empty subscription content', async () => {
    await expect(
      loadSubscription('https://example.com/sub', new StubFetcher('   \n')),
    ).rejects.toThrow('订阅内容为空');
  });
});

describe('isShareLinkSubscription', () => {
  it('detects plain and base64 share-link lists', () => {
    const links = 'vless://uuid@example.com:443?security=reality#HK\r\nss://YWVz@example.com:8388#JP\r\n';
    expect(isShareLinkSubscription(links)).toBe(true);
    expect(isShareLinkSubscription(Buffer.from(links, 'utf8').toString('base64'))).toBe(true);
  });

  it('does not flag a Clash YAML config', () => {
    const yaml = 'mode: rule\nproxies:\n  - name: hk\n    type: ss\n    server: hk.example.com\n    port: 8388\n';
    expect(isShareLinkSubscription(yaml)).toBe(false);
    expect(isShareLinkSubscription('   ')).toBe(false);
  });
});
