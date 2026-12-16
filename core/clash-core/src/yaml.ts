/**
 * 面向 Clash 配置的 YAML 子集解析器。
 *
 * 只覆盖订阅里实际出现的结构：缩进映射、块状列表、行内 `{k: v}` / `[a, b]`、
 * 标量（字符串/数字/布尔/null）。不支持锚点、多文档、块标量 —— 这些在 Clash
 * 订阅里几乎不用，刻意保持解析器小且可测。
 */

type YamlLine = {
  readonly indent: number;
  readonly text: string;
  readonly line: number;
};

function stripComment(input: string): string {
  let quote: string | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(input[i - 1]))) {
      return input.slice(0, i).trimEnd();
    }
  }
  return input.trimEnd();
}

function tokenize(text: string): YamlLine[] {
  const lines: YamlLine[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const cleaned = stripComment(raw);
    if (cleaned.trim().length === 0) return;
    const indent = cleaned.length - cleaned.replace(/^ +/, '').length;
    lines.push({ indent, text: cleaned.slice(indent), line: index + 1 });
  });
  return lines;
}

function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  let quote: string | null = null;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{' || ch === '[') depth += 1;
    if (ch === '}' || ch === ']') depth -= 1;
    if (ch === separator && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

function findMapColon(input: string): number {
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{' || ch === '[') depth += 1;
    if (ch === '}' || ch === ']') depth -= 1;
    if (ch === ':' && depth === 0) return i;
  }
  return -1;
}

function unquote(input: string): string {
  const value = input.trim();
  if (value.length >= 2 && value[0] === value[value.length - 1]) {
    if (value[0] === '"' || value[0] === "'") {
      return value.slice(1, -1);
    }
  }
  return value;
}

function parseInlineMap(input: string): Record<string, unknown> {
  const body = input.trim().replace(/^\{/, '').replace(/\}$/, '');
  const result: Record<string, unknown> = {};
  if (body.trim().length === 0) return result;
  for (const entry of splitTopLevel(body, ',')) {
    const colon = findMapColon(entry);
    if (colon < 0) continue;
    const key = unquote(entry.slice(0, colon));
    result[key] = parseScalar(entry.slice(colon + 1));
  }
  return result;
}

function parseInlineList(input: string): unknown[] {
  const body = input.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (body.trim().length === 0) return [];
  return splitTopLevel(body, ',').map((entry) => parseScalar(entry));
}

function parseScalar(input: string): unknown {
  const value = input.trim();
  if (value.length === 0) return '';
  if (value.startsWith('{') && value.endsWith('}')) return parseInlineMap(value);
  if (value.startsWith('[') && value.endsWith(']')) return parseInlineList(value);
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return unquote(value);
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null' || value === '~') return null;
  if (/^-?\d+$/.test(value)) return Number.parseInt(value, 10);
  if (/^-?\d+\.\d+$/.test(value)) return Number.parseFloat(value);
  return value;
}

type ParseResult = { readonly value: unknown; readonly next: number };

function parseBlock(lines: readonly YamlLine[], start: number, indent: number): ParseResult {
  if (start >= lines.length || lines[start].indent < indent) {
    return { value: null, next: start };
  }

  if (lines[start].text.startsWith('- ')) {
    const list: unknown[] = [];
    let index = start;
    while (index < lines.length && lines[index].indent === indent && lines[index].text.startsWith('- ')) {
      const item = lines[index].text.slice(2).trim();
      if (item.length === 0) {
        const child = parseBlock(lines, index + 1, indent + 2);
        list.push(child.value);
        index = child.next;
        continue;
      }
      const colon = findMapColon(item);
      if (colon > 0) {
        // 块状列表里的首个键：`- name: ss1` 后接 `    type: ss`。
        const map: Record<string, unknown> = {};
        map[unquote(item.slice(0, colon))] = parseScalar(item.slice(colon + 1));
        index += 1;
        const childIndent = index < lines.length && lines[index].indent > indent ? lines[index].indent : -1;
        if (childIndent > 0) {
          const child = parseBlock(lines, index, childIndent);
          if (child.value !== null && typeof child.value === 'object' && !Array.isArray(child.value)) {
            Object.assign(map, child.value);
          }
          index = child.next;
        }
        list.push(map);
        continue;
      }
      list.push(parseScalar(item));
      index += 1;
    }
    return { value: list, next: index };
  }

  const map: Record<string, unknown> = {};
  let index = start;
  while (index < lines.length && lines[index].indent === indent && !lines[index].text.startsWith('- ')) {
    const line = lines[index];
    const colon = findMapColon(line.text);
    if (colon < 0) {
      index += 1;
      continue;
    }
    const key = unquote(line.text.slice(0, colon));
    const rest = line.text.slice(colon + 1).trim();
    if (rest.length > 0) {
      map[key] = parseScalar(rest);
      index += 1;
      continue;
    }
    if (index + 1 < lines.length && lines[index + 1].indent > indent) {
      const child = parseBlock(lines, index + 1, lines[index + 1].indent);
      map[key] = child.value;
      index = child.next;
      continue;
    }
    map[key] = null;
    index += 1;
  }
  return { value: map, next: index };
}

export function parseYaml(text: string): unknown {
  const lines = tokenize(text);
  if (lines.length === 0) return {};
  return parseBlock(lines, 0, lines[0].indent).value;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return Number.parseFloat(value) || 0;
  return 0;
}
