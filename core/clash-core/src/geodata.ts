/** 兼容处理：跳过依赖本机 GeoIP/GeoSite 数据库但数据库缺失的规则。 */

export interface GeodataSanitizeResult {
  readonly content: string;
  readonly removed: number;
  readonly changed: boolean;
}

export interface GeodataAvailability {
  readonly mmdb: boolean;
  readonly geosite: boolean;
}

const GEOIP_TOKEN = /(?:^|[\s,(\['"])geoip(?=[\s,)\]]|$)/i;
const GEOSITE_TOKEN = /(?:^|[\s,(\['"])geosite(?=[\s,)\]]|$)/i;

function needsUnavailableData(rule: string, availability: GeodataAvailability): boolean {
  if (!availability.mmdb && GEOIP_TOKEN.test(rule)) return true;
  if (!availability.geosite && GEOSITE_TOKEN.test(rule)) return true;
  return false;
}

/** 按规则类型判断是否需要缺失的数据库；默认两者都按缺失处理。 */
function ruleAvailability(availability?: GeodataAvailability): GeodataAvailability {
  return availability ?? { mmdb: false, geosite: false };
}

/** GEOIP/GEOSITE 作为规则类型或逻辑子规则出现时，内核需要 Country.mmdb / geosite.dat。 */
const GEO_RULE_TOKEN = /(?:^|[\s,(\['"])geo(?:ip|site)(?=[\s,)\]]|$)/i;

function indentOf(line: string): number {
  let indent = 0;
  for (const char of line) {
    if (char === ' ') indent += 1;
    else break;
  }
  return indent;
}

function isRuleItem(line: string): string | null {
  const match = /^\s*-\s*(.*)$/.exec(line);
  return match === null ? null : match[1];
}

/** 把本地 Country.mmdb 路径写入配置的 `geodata.mmdb-path`，不依赖进程 HOME 目录解析。 */
export function applyGeodataMmdbPath(content: string, mmdbPath: string): string {
  if (mmdbPath.trim().length === 0) return content;
  const escaped = mmdbPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const lineValue = `  mmdb-path: "${escaped}"`;
  const lines = content.split(/\r?\n/);
  const output: string[] = [];
  let inserted = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    output.push(line);
    if (!inserted && /^geodata:\s*(?:#.*)?$/.test(line.trim()) && indentOf(line) === 0) {
      let hasPath = false;
      for (let j = i + 1; j < lines.length; j += 1) {
        const next = lines[j];
        const trimmedNext = next.trim();
        if (trimmedNext.length === 0 || trimmedNext.startsWith('#')) continue;
        if (indentOf(next) === 0) break;
        if (/^mmdb-path\s*:/.test(trimmedNext)) {
          hasPath = true;
          break;
        }
      }
      if (!hasPath) output.push(lineValue);
      inserted = true;
    }
  }
  if (!inserted) {
    output.unshift('geodata:', lineValue);
  }
  return output.join('\n');
}

/**
 * 从 rules/sub-rules 列表里移除 GEOIP/GEOSITE 规则，避免内核因数据库不存在拒绝加载整份配置。
 * 若规则列表因此为空，补回 `MATCH,PROXY` 作为兜底。
 */
export function stripUnavailableGeodataRules(
  content: string,
  availability?: GeodataAvailability,
): GeodataSanitizeResult {
  const available = ruleAvailability(availability);
  const lines = content.split(/\r?\n/);
  const output: string[] = [];
  let section: '' | 'rules' | 'sub-rules' = '';
  let sectionIndent = 0;
  let rulesHeaderIndex = -1;
  let removed = 0;
  let topLevelRulesKept = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const indent = indentOf(line);

    if (/^rules:\s*(?:#.*)?$/.test(trimmed)) {
      section = 'rules';
      sectionIndent = indent;
      output.push(line);
      rulesHeaderIndex = output.length - 1;
      continue;
    }
    if (/^sub-rules:\s*(?:#.*)?$/.test(trimmed)) {
      section = 'sub-rules';
      sectionIndent = indent;
      output.push(line);
      continue;
    }
    if (/^rules:\s*\[/.test(trimmed) && needsUnavailableData(trimmed, available)) {
      section = '';
      const removedInline = Math.max(1, (trimmed.match(GEO_RULE_TOKEN) ?? []).length);
      removed += removedInline;
      output.push('rules:');
      rulesHeaderIndex = output.length - 1;
      output.push('  - MATCH,PROXY');
      topLevelRulesKept = 1;
      continue;
    }

    if (
      section !== '' &&
      indent <= sectionIndent &&
      trimmed.length > 0 &&
      !trimmed.startsWith('#')
    ) {
      section = '';
    }

    if (section !== '' && indent > sectionIndent) {
      const rule = isRuleItem(line);
      const isComment = rule !== null && rule.trim().startsWith('#');
      if (rule !== null && !isComment && needsUnavailableData(rule, available)) {
        removed += 1;
        continue;
      }
      if (section === 'rules' && rule !== null && !isComment && rule.trim().length > 0) {
        topLevelRulesKept += 1;
      }
    }
    output.push(line);
  }

  if (removed > 0 && topLevelRulesKept === 0 && rulesHeaderIndex >= 0) {
    output.splice(rulesHeaderIndex + 1, 0, '  - MATCH,PROXY');
  }

  const sanitized = output.join('\n');
  return {
    content: sanitized,
    removed: removed,
    changed: sanitized !== content,
  };
}
