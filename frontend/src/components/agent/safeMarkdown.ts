/**
 * Safe subset of markdown for an assistant reply (issue #299, follow-ups #484).
 *
 * Model text is untrusted. This parser returns data; the component turns that
 * data into React elements. It never produces HTML. A link is kept only when
 * the URL's scheme is http or https after WHATWG parsing, and the host is not
 * loopback, link-local, or private. Anything else (including raw tags) stays text.
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "break" }
  | { type: "code"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] };

export type TableAlign = "left" | "center" | "right" | null;

export type MarkdownBlock =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { type: "table"; alignments: TableAlign[]; header: Inline[][]; rows: Inline[][][] };

export type MarkdownParseCache = {
  source: string;
  frozen: string;
  frozenBlocks: MarkdownBlock[];
  blocks: MarkdownBlock[];
};

const LIST_RE = /^( {0,3})(?:([-*+])|(\d{1,9})[.)])\s+(\S.*)$/;
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const HEADING_RE = /^ {0,3}#{1,6}\s+(\S.*)$/;
// Table lines are split by hand (trim + split), not by a regex over the whole
// line, so a long hostile line stays linear.
const TABLE_SEP_CELL_RE = /^:?-+:?$/;
const ESCAPABLE = /[\\`*_{}[\]()#+\-.!]/;
const WORD = /[A-Za-z0-9]/;
const LABEL_MAX = 1000;
const DEST_MAX = 2048;
const EMPHASIS_MAX = 2000;
const DEPTH_MAX = 6;

/** Spaces, quotes, angles, backslash, and controls that can break out of a URL. */
function hasUnsafeUrlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029) return true;
    const ch = value[i];
    if (ch === '"' || ch === "'" || ch === "<" || ch === ">" || ch === "\\") return true;
  }
  return false;
}

function parseIpv4Parts(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const part of parts) {
    if (!part || !/^[0-9]+$/.test(part)) return null;
    // Leading zero → octal in legacy parsers; reject non-decimal forms outright.
    if (part.length > 1 && part.startsWith("0")) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true; // multicast / reserved — not a public page target
  return false;
}

function parseIpv4FromHostname(host: string): number[] | null {
  const dotted = parseIpv4Parts(host);
  if (dotted) return dotted;

  // Single-number / hex / octal host tricks (e.g. 2130706433, 0x7f000001).
  if (/^0x[0-9a-f]+$/i.test(host)) {
    const n = Number.parseInt(host, 16);
    if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) return null;
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  }
  if (/^0[0-7]+$/.test(host)) {
    const n = Number.parseInt(host, 8);
    if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) return null;
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  }
  if (/^[1-9][0-9]*$/.test(host)) {
    const n = Number(host);
    if (!Number.isFinite(n) || n < 0 || n > 0xffffffff) return null;
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  }
  // Dotted with octal/hex segments (0177.0.0.1).
  if (host.includes(".")) {
    const parts = host.split(".");
    if (parts.length !== 4) return null;
    const out: number[] = [];
    for (const part of parts) {
      let n: number;
      if (/^0x[0-9a-f]+$/i.test(part)) n = Number.parseInt(part, 16);
      else if (/^0[0-7]*$/.test(part)) n = part === "0" ? 0 : Number.parseInt(part, 8);
      else if (/^[1-9][0-9]*$/.test(part)) n = Number(part);
      else return null;
      if (!Number.isInteger(n) || n < 0 || n > 255) return null;
      out.push(n);
    }
    return out;
  }
  return null;
}

function expandIpv6(host: string): number[] | null {
  let raw = host.toLowerCase();
  if (raw.startsWith("[") && raw.endsWith("]")) raw = raw.slice(1, -1);
  // IPv4-mapped: ::ffff:127.0.0.1
  const v4mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(raw);
  if (v4mapped) {
    const octets = parseIpv4Parts(v4mapped[1]);
    if (!octets) return null;
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, ...octets];
  }
  if (!raw.includes(":")) return null;
  const [head, tail] = raw.split("::");
  const parseSide = (side: string | undefined): number[] => {
    if (!side) return [];
    return side.split(":").filter(Boolean).map((h) => Number.parseInt(h, 16));
  };
  let parts: number[];
  if (raw.includes("::")) {
    const left = parseSide(head);
    const right = parseSide(tail);
    if (left.some((n) => !Number.isFinite(n)) || right.some((n) => !Number.isFinite(n))) return null;
    const fill = 8 - left.length - right.length;
    if (fill < 0) return null;
    parts = [...left, ...Array(fill).fill(0), ...right];
  } else {
    parts = parseSide(raw);
  }
  if (parts.length !== 8 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return parts;
}

function isPrivateIpv6(parts: number[]): boolean {
  // ::1
  if (parts.every((p, i) => (i === 7 ? p === 1 : p === 0))) return true;
  // :: (unspecified)
  if (parts.every((p) => p === 0)) return true;
  // fe80::/10 link-local
  if ((parts[0] & 0xffc0) === 0xfe80) return true;
  // fc00::/7 unique local
  if ((parts[0] & 0xfe00) === 0xfc00) return true;
  // IPv4-mapped
  if (
    parts[0] === 0 &&
    parts[1] === 0 &&
    parts[2] === 0 &&
    parts[3] === 0 &&
    parts[4] === 0 &&
    parts[5] === 0xffff
  ) {
    return isPrivateIpv4([(parts[6] >> 8) & 255, parts[6] & 255, (parts[7] >> 8) & 255, parts[7] & 255]);
  }
  return false;
}

/** True when the host must not become a clickable assistant link. */
export function isBlockedMarkdownHost(hostname: string): boolean {
  let host = hostname.trim().toLowerCase();
  if (!host) return true;
  while (host.endsWith(".")) host = host.slice(0, -1);
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost")) return true;

  if (host.includes(":")) {
    const parts = expandIpv6(host);
    if (!parts) return true;
    return isPrivateIpv6(parts);
  }

  const ipv4 = parseIpv4FromHostname(host);
  if (ipv4) return isPrivateIpv4(ipv4);

  // Bare single-label hosts (intranet, printer) — no public DNS name.
  if (!host.includes(".")) return true;
  return false;
}

/** http(s) only, normalized by the URL parser. Rejects spaces, quotes, other schemes, and private hosts. */
export function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > DEST_MAX) return null;
  if (hasUnsafeUrlChar(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!/^https?:\/\//.test(url.href)) return null;
  if (hasUnsafeUrlChar(url.href)) return null;
  if (isBlockedMarkdownHost(url.hostname)) return null;
  return url.href;
}

function isFence(line: string): boolean {
  const match = FENCE_RE.exec(line);
  if (!match) return false;
  return !(match[2][0] === "`" && match[3].includes("`"));
}

function isHeading(line: string): boolean {
  return HEADING_RE.test(line);
}

function listMatch(line: string): { ordered: boolean; number: number; text: string } | null {
  const match = LIST_RE.exec(line);
  if (!match) return null;
  return {
    ordered: match[3] !== undefined,
    number: match[3] !== undefined ? Number(match[3]) : 1,
    text: match[4],
  };
}

function separatorCells(line: string): string[] | null {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|")) body = body.slice(0, -1);
  const cells = body.split("|").map((cell) => cell.trim());
  if (cells.length < 2) return null;
  return cells.every((cell) => TABLE_SEP_CELL_RE.test(cell)) ? cells : null;
}

function isTableSep(line: string): boolean {
  return separatorCells(line) !== null;
}

function splitTableRow(line: string): string[] | null {
  const body = line.trim();
  if (body.length < 3 || !body.startsWith("|") || !body.endsWith("|")) return null;
  return body.slice(1, -1).split("|").map((cell) => cell.trim());
}

function parseAlignments(sep: string, columns: number): TableAlign[] | null {
  const parts = separatorCells(sep);
  if (!parts || parts.length < columns) return null;
  const aligns: TableAlign[] = [];
  for (let i = 0; i < columns; i += 1) {
    const cell = parts[i];
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) aligns.push("center");
    else if (right) aligns.push("right");
    else if (left) aligns.push("left");
    else aligns.push(null);
  }
  return aligns;
}

function isBlockStart(line: string): boolean {
  return isFence(line) || isHeading(line) || listMatch(line) !== null;
}

function headingText(line: string): string | null {
  const match = HEADING_RE.exec(line);
  if (!match) return null;
  const text = match[1].replace(/\s+#+\s*$/, "").trim();
  return text.length > 0 ? text : null;
}

function joinLines(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((line, index) => {
    if (index > 0) out.push({ type: "break" });
    out.push(...parseInlines(line));
  });
  return out;
}

interface ReadLink { label: string; dest: string; end: number }

function readLink(input: string, start: number): ReadLink | null {
  if (input[start] !== "[") return null;
  let i = start + 1;
  const labelStart = i;
  const labelLimit = Math.min(input.length, start + 1 + LABEL_MAX);
  let depth = 1;
  while (i < labelLimit && depth > 0) {
    if (input[i] === "\\") {
      i += 2;
      continue;
    }
    if (input[i] === "[") depth += 1;
    else if (input[i] === "]") depth -= 1;
    if (depth > 0) i += 1;
  }
  if (depth !== 0 || input[i] !== "]") return null;
  const label = input.slice(labelStart, i);
  i += 1;
  if (input[i] !== "(") return null;
  i += 1;

  if (input[i] === "<") {
    const close = input.indexOf(">", i + 1);
    if (close === -1 || close - i > DEST_MAX || input[close + 1] !== ")") return null;
    return { label, dest: input.slice(i + 1, close), end: close + 2 };
  }

  const destStart = i;
  const destLimit = Math.min(input.length, i + DEST_MAX);
  let paren = 0;
  while (i < destLimit) {
    const ch = input[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") {
      if (paren === 0) break;
      paren -= 1;
    } else if (ch === " " || ch === "\n" || ch === "\t" || ch === '"' || ch === "'") break;
    i += 1;
  }
  if (i >= input.length || (i === destStart && input[i] !== ")")) return null;
  const dest = input.slice(destStart, i);
  if (input[i] === ")") return { label, dest, end: i + 1 };
  if (input[i] !== " " && input[i] !== "\t") return null;
  while (input[i] === " " || input[i] === "\t") i += 1;
  const quote = input[i];
  if (quote !== '"' && quote !== "'") return null;
  const titleEnd = input.indexOf(quote, i + 1);
  if (titleEnd === -1 || titleEnd - i > LABEL_MAX || input[titleEnd + 1] !== ")") return null;
  return { label, dest, end: titleEnd + 2 };
}

function linkNode(label: string, href: string, depth: number): Inline {
  const children = parseInlines(label, depth + 1);
  return { type: "link", href, children: children.length > 0 ? children : [{ type: "text", text: href }] };
}

function matchEmphasis(input: string, i: number, marker: string, len: number, depth: number): { node: Inline; end: number } | null {
  if (depth > DEPTH_MAX) return null;
  const after = input[i + len];
  if (after === undefined || /\s/.test(after)) return null;
  if (marker === "_" && i > 0 && WORD.test(input[i - 1])) return null;
  const from = i + len;
  const limit = Math.min(input.length, from + EMPHASIS_MAX);
  for (let j = from; j < limit; j += 1) {
    if (input[j] === "\\") {
      j += 1;
      continue;
    }
    if (input[j] !== marker) continue;
    let run = 0;
    while (input[j + run] === marker) run += 1;
    if (run !== len) {
      j += run - 1;
      continue;
    }
    const before = input[j - 1];
    if (before === undefined || /\s/.test(before)) {
      j += run - 1;
      continue;
    }
    const next = input[j + run];
    if (marker === "_" && next !== undefined && WORD.test(next)) {
      j += run - 1;
      continue;
    }
    const inner = input.slice(from, j);
    if (!inner) return null;
    const children = parseInlines(inner, depth + 1);
    return { node: { type: len === 2 ? "strong" : "em", children }, end: j + run };
  }
  return null;
}

function parseInlines(input: string, depth = 0): Inline[] {
  if (!input) return [];
  if (depth > DEPTH_MAX) return [{ type: "text", text: input }];
  const out: Inline[] = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      out.push({ type: "text", text: buf });
      buf = "";
    }
  };
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "\\" && input[i + 1] && ESCAPABLE.test(input[i + 1])) {
      buf += input[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      let len = 0;
      while (input[i + len] === "`") len += 1;
      const closer = input.indexOf("`".repeat(len), i + len);
      if (closer !== -1 && input[closer + len] !== "`") {
        flush();
        let code = input.slice(i + len, closer);
        if (code.startsWith(" ") && code.endsWith(" ") && code.trim().length > 0) code = code.slice(1, -1);
        out.push({ type: "code", text: code });
        i = closer + len;
        continue;
      }
      buf += "`".repeat(len);
      i += len;
      continue;
    }
    if (ch === "<" && /^https?:\/\//i.test(input.slice(i + 1, i + 10))) {
      const end = input.indexOf(">", i + 1);
      if (end !== -1 && end - i <= DEST_MAX) {
        const href = safeHref(input.slice(i + 1, end));
        if (href) {
          flush();
          out.push({ type: "link", href, children: [{ type: "text", text: href }] });
          i = end + 1;
          continue;
        }
      }
    }
    if (ch === "!" && input[i + 1] === "[") {
      const link = readLink(input, i + 1);
      if (link) {
        const href = safeHref(link.dest);
        if (href) {
          flush();
          out.push(linkNode(link.label, href, depth));
          i = link.end;
          continue;
        }
      }
    }
    if (ch === "[") {
      const link = readLink(input, i);
      if (link) {
        const href = safeHref(link.dest);
        if (href) {
          flush();
          out.push(linkNode(link.label, href, depth));
          i = link.end;
          continue;
        }
      }
    }
    if (ch === "*" || ch === "_") {
      let run = 0;
      while (input[i + run] === ch) run += 1;
      if (run < 3) {
        const emph = matchEmphasis(input, i, ch, run, depth);
        if (emph) {
          flush();
          out.push(emph.node);
          i = emph.end;
          continue;
        }
      }
      buf += ch.repeat(run);
      i += run;
      continue;
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

function parseFence(lines: string[], start: number): { block: MarkdownBlock; next: number } | null {
  const open = FENCE_RE.exec(lines[start]);
  if (!open || (open[2][0] === "`" && open[3].includes("`"))) return null;
  const marker = open[2][0];
  const min = open[2].length;
  const body: string[] = [];
  let i = start + 1;
  while (i < lines.length) {
    const close = FENCE_CLOSE_RE.exec(lines[i]);
    if (close && close[1][0] === marker && close[1].length >= min) {
      i += 1;
      break;
    }
    body.push(lines[i]);
    i += 1;
  }
  return { block: { type: "code", text: body.join("\n") }, next: i };
}

function parseList(lines: string[], start: number): { block: MarkdownBlock; next: number } | null {
  const first = listMatch(lines[start]);
  if (!first) return null;
  const items: Inline[][] = [];
  let i = start;
  let startNum = first.number;
  while (i < lines.length) {
    const item = listMatch(lines[i]);
    if (!item || item.ordered !== first.ordered) break;
    if (items.length === 0) startNum = item.number;
    const parts = [item.text];
    i += 1;
    while (i < lines.length && /^ {2,}\S/.test(lines[i]) && !isBlockStart(lines[i])) {
      parts.push(lines[i].replace(/^ +/, ""));
      i += 1;
    }
    items.push(joinLines(parts));
  }
  return { block: { type: "list", ordered: first.ordered, start: startNum, items }, next: i };
}

function parseTable(lines: string[], start: number): { block: MarkdownBlock; next: number } | null {
  const headerCells = splitTableRow(lines[start]);
  if (!headerCells || headerCells.length === 0) return null;
  if (start + 1 >= lines.length || !isTableSep(lines[start + 1])) return null;
  const alignments = parseAlignments(lines[start + 1], headerCells.length);
  if (!alignments) return null;
  const header = headerCells.map((cell) => parseInlines(cell));
  const rows: Inline[][][] = [];
  let i = start + 2;
  while (i < lines.length) {
    const cells = splitTableRow(lines[i]);
    if (!cells) break;
    const padded = [...cells];
    while (padded.length < headerCells.length) padded.push("");
    rows.push(padded.slice(0, headerCells.length).map((cell) => parseInlines(cell)));
    i += 1;
  }
  return { block: { type: "table", alignments, header, rows }, next: i };
}

/** Parse an assistant reply. An unclosed fence (a stream still in progress) is a code block. */
export function parseAssistantMarkdown(source: string): MarkdownBlock[] {
  if (!source || !source.trim()) return [];
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() === "") {
      i += 1;
      continue;
    }
    if (isFence(lines[i])) {
      const fence = parseFence(lines, i);
      if (!fence) {
        i += 1;
        continue;
      }
      blocks.push(fence.block);
      i = fence.next;
      continue;
    }
    if (isHeading(lines[i])) {
      const heading = headingText(lines[i]);
      if (heading) blocks.push({ type: "heading", children: parseInlines(heading) });
      i += 1;
      continue;
    }
    const table = parseTable(lines, i);
    if (table) {
      blocks.push(table.block);
      i = table.next;
      continue;
    }
    const list = parseList(lines, i);
    if (list) {
      blocks.push(list.block);
      i = list.next;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i])) {
      // A table starting mid-paragraph ends the paragraph.
      if (i + 1 < lines.length && splitTableRow(lines[i]) && isTableSep(lines[i + 1])) break;
      para.push(lines[i]);
      i += 1;
    }
    if (para.length > 0) blocks.push({ type: "paragraph", children: joinLines(para) });
  }
  return blocks;
}

/** Char offset after the last blank line that is outside a fence (stable streaming prefix). */
export function stableMarkdownPrefixLength(source: string): number {
  const normalized = source.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  let inFence = false;
  let fenceChar = "";
  let fenceMin = 0;
  let offset = 0;
  let lastCommit = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const withNl = i < lines.length - 1 ? line.length + 1 : line.length;
    if (inFence) {
      const close = FENCE_CLOSE_RE.exec(line);
      if (close && close[1][0] === fenceChar && close[1].length >= fenceMin) {
        inFence = false;
      }
      offset += withNl;
      continue;
    }
    if (isFence(line)) {
      const open = FENCE_RE.exec(line);
      if (open) {
        inFence = true;
        fenceChar = open[2][0];
        fenceMin = open[2].length;
      }
      offset += withNl;
      continue;
    }
    if (line.trim() === "") {
      lastCommit = offset + withNl;
    }
    offset += withNl;
  }
  return lastCommit;
}

/**
 * Same blocks as parseAssistantMarkdown. When `source` only grows past a frozen
 * blank-line boundary, reuses the previous frozen block objects and reparses only the tail.
 */
export function parseAssistantMarkdownStable(source: string, prev: MarkdownParseCache | null): MarkdownParseCache {
  if (prev && prev.source === source) return prev;
  const normalized = source.replace(/\r\n?/g, "\n");
  const frozenLen = stableMarkdownPrefixLength(normalized);
  const frozen = normalized.slice(0, frozenLen);
  const live = normalized.slice(frozenLen);

  let frozenBlocks: MarkdownBlock[];
  if (prev && prev.frozen === frozen) {
    frozenBlocks = prev.frozenBlocks;
  } else {
    frozenBlocks = parseAssistantMarkdown(frozen);
  }
  const liveBlocks = parseAssistantMarkdown(live);
  const blocks = frozenBlocks.length === 0 ? liveBlocks : liveBlocks.length === 0 ? frozenBlocks : frozenBlocks.concat(liveBlocks);
  return { source: normalized, frozen, frozenBlocks, blocks };
}
