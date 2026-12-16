import { describe, expect, it } from 'vitest';
import { parseClashConfig } from '../src/config';
import { convertShareLinksToClashYaml, isShareLinkSubscription } from '../src/share-links';
import { selectionGroups } from '../src/selection';

const VLESS =
  'vless://11111111-2222-3333-4444-555555555555@edge.example.com:443?mode=multi&security=reality&encryption=none&type=tcp&flow=xtls-rprx-vision&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=abcd&sni=www.example.com&fp=safari#%E8%8A%82%E7%82%B9A';

const VMESS_PAYLOAD = {
  v: '2',
  ps: '节点B',
  add: 'vm.example.com',
  port: '443',
  id: '66666666-7777-8888-9999-000000000000',
  aid: '0',
  scy: 'auto',
  net: 'ws',
  type: 'none',
  host: 'ws.example.com',
  path: '/ws',
  tls: 'tls',
  sni: 'sni.example.com',
  alpn: 'h2,http/1.1',
  fp: 'chrome',
};
const VMESS = `vmess://${Buffer.from(JSON.stringify(VMESS_PAYLOAD), 'utf8').toString('base64')}`;

const TROJAN =
  'trojan://secret-pass@tr.example.com:443?sni=tr.example.com&type=ws&path=%2Fws&host=ws.example.com#Trojan';
const SS = `ss://${Buffer.from('aes-128-gcm:ss-pass', 'utf8').toString('base64')}@ss.example.com:8388#SS`;

describe('share-link conversion', () => {
  it('detects base64 wrapped share-link subscriptions', () => {
    const wrapped = Buffer.from(`${VLESS}\n${SS}\n`, 'utf8').toString('base64');
    expect(isShareLinkSubscription(wrapped)).toBe(true);
    expect(isShareLinkSubscription('mode: rule\nproxies: []\n')).toBe(false);
  });

  it('converts vless/vmess/trojan/ss links into parseable Clash YAML', () => {
    const content = Buffer.from(`${VLESS}\n${VMESS}\n${TROJAN}\n${SS}\n`, 'utf8').toString('base64');
    const converted = convertShareLinksToClashYaml(content);
    expect(converted).not.toBeNull();
    expect(converted?.parsed).toBe(4);
    expect(converted?.skipped).toEqual([]);
    const config = parseClashConfig(converted?.yaml ?? '');
    expect(config.proxies.map((proxy) => proxy.name)).toEqual(['节点A', '节点B', 'Trojan', 'SS']);
    expect(config.proxies.map((proxy) => proxy.type)).toEqual(['vless', 'vmess', 'trojan', 'ss']);

    const vless = config.proxies[0].raw as Record<string, unknown>;
    expect(vless['tls']).toBe(true);
    expect(vless['servername']).toBe('www.example.com');
    expect(vless['flow']).toBe('xtls-rprx-vision');
    expect(vless['client-fingerprint']).toBe('safari');
    // DNS/QUIC 走 UDP；分享链接节点默认开启 UDP，否则规则模式下 YouTube 无法解析/连接。
    expect(vless['udp']).toBe(true);
    const reality = vless['reality-opts'] as Record<string, unknown>;
    expect(reality['short-id']).toBe('abcd');
    expect(reality['public-key']).toContain('AAAA');

    const vmess = config.proxies[1].raw as Record<string, unknown>;
    expect(vmess['tls']).toBe(true);
    expect(vmess['network']).toBe('ws');
    expect(vmess['udp']).toBe(true);
    expect(vmess['servername']).toBe('sni.example.com');
    expect((vmess['ws-opts'] as Record<string, unknown>)['path']).toBe('/ws');

    const trojan = config.proxies[2].raw as Record<string, unknown>;
    expect(trojan['password']).toBe('secret-pass');
    expect(trojan['sni']).toBe('tr.example.com');
    expect(trojan['network']).toBe('ws');
    expect(trojan['udp']).toBe(true);

    const ss = config.proxies[3].raw as Record<string, unknown>;
    expect(ss['cipher']).toBe('aes-128-gcm');
    expect(ss['password']).toBe('ss-pass');
    expect(ss['udp']).toBe(true);

    const groups = selectionGroups(config);
    expect(groups.map((group) => group.name)).toEqual(['PROXY']);
    expect(groups[0].options.map((option) => option.name)).toEqual([
      '节点A',
      '节点B',
      'Trojan',
      'SS',
      'DIRECT',
      'REJECT',
    ]);
    expect(config.rules[0].type).toBe('MATCH');
    expect(config.rules[0].policy).toBe('PROXY');
  });

  it('returns null when no link can be parsed and does not flag yaml', () => {
    expect(convertShareLinksToClashYaml('not a link')).toBeNull();
    expect(convertShareLinksToClashYaml('mode: rule\nproxies: []\n')).toBeNull();
    expect(isShareLinkSubscription('vless://broken')).toBe(true);
    expect(convertShareLinksToClashYaml('vless://broken')).toBeNull();
  });
});
