import { RU } from './i18n.js';
import { FENCE_OPEN, MARKDOWN_CONTAINER, MARKDOWN_QUOTE, fenceClose, splitLines } from './text.js';

interface Item { indent: number; kind: string | undefined }

export const OUTCOME_SECTIONS = Object.freeze({ criteria: 'Outcome criteria', gaps: 'Unresolved gaps' });
const HEADINGS = new Map(Object.entries(OUTCOME_SECTIONS).flatMap(([key, en]) => [
  [`## ${en}`, key], [`## ${RU.sectionNames[key]}`, key],
]));
const ATX = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_MARK = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])(?=[ \t]|$)/;

export function outcomeSectionHeading(line: string) {
  return HEADINGS.get(line.trimEnd()) ?? null;
}

export function outcomeLines(text: string | null) {
  const lines = splitLines(text ?? '');
  scanOutcomeBlocks(lines, true);
  return lines;
}

export function outcomeSectionBoundaries(lines: string[]) {
  return scanOutcomeBlocks(lines, false);
}

function scanOutcomeBlocks(lines: string[], blankFences: boolean) {
  const boundaries = new Set<number>();
  // Use the same item indentation for fences and headings, with a list stack per quote depth.
  const itemScopes: Item[][] = [[]];
  let paragraph = null;
  let itemParagraph = false;
  let fence: { close: RegExp; quoteIndents: number[]; indent: number } | null = null;
  let quotes = 0;
  for (const [i, raw] of lines.entries()) {
    let line = raw;
    let quoteIndents: number[] = [];
    if (blankFences) {
      if (fence !== null) {
        const content = fenceContent(raw, fence);
        if (content !== null) {
          lines[i] = raw.replace(/[^\r]/g, ' ');
          if (fence.close.test(content)) fence = null;
          continue;
        }
        fence = null;
      }
      const scope = quoteScope(raw, itemScopes);
      line = scope.line;
      quoteIndents = scope.indents;
      if (scope.leftItem || quoteIndents.length !== quotes) {
        paragraph = null;
        itemParagraph = false;
      }
      quotes = quoteIndents.length;
    }
    const items = itemScopes[quotes] ??= [];
    if (!line.trim()) {
      paragraph = null;
      itemParagraph = false;
      continue;
    }
    const indent = columns(line.match(/^[ \t]*/)?.[0] ?? '');
    const depth = itemDepth(items, indent);
    const base = items[depth - 1]?.indent ?? 0;
    const content = afterIndent(line, base);
    const atx = content.match(ATX);
    const thematic = BREAK.test(content);
    const candidate = thematic ? null : content.match(LIST_MARK);
    const activeParagraph = items.length ? itemParagraph : paragraph !== null;
    const marker = itemMarker(candidate, content, activeParagraph, items[depth]);
    const interrupts = atx || marker || MARKDOWN_QUOTE.test(content) || thematic
      || (blankFences && FENCE_OPEN.test(content));

    // A lazy line stays in the deepest paragraph; otherwise only the indented items survive.
    if (depth < items.length) {
      if (itemParagraph && !interrupts) continue;
      items.length = depth;
      itemParagraph = false;
    }
    let body = content;
    if (depth) {
      if (itemParagraph && SETEXT.test(content)) itemParagraph = false;
      else if (marker) {
        body = openItems(items, content, marker);
        itemParagraph = startsParagraph(body);
      } else if (interrupts || !itemParagraph) itemParagraph = startsParagraph(content);
    } else if (atx) {
      if (atx[1].length <= 2) boundaries.add(i);
      paragraph = null;
    } else if (paragraph !== null && SETEXT.test(line)) {
      for (let at = paragraph; at <= i; at += 1) boundaries.add(at);
      paragraph = null;
    } else if (marker) {
      body = openItems(items, content, marker);
      itemParagraph = startsParagraph(body);
      paragraph = null;
    } else if (interrupts) {
      paragraph = null;
    } else if (paragraph !== null || indent < 4) {
      paragraph ??= i;
    }
    const opening = blankFences && body.match(FENCE_OPEN);
    if (opening) {
      fence = { quoteIndents, indent: items.at(-1)?.indent ?? 0, close: fenceClose(opening[1]) };
      lines[i] = raw.replace(/[^\r]/g, ' ');
      paragraph = null;
      itemParagraph = false;
    }
  }
  return boundaries;
}

function quoteScope(line: string, itemsByQuote: Item[][]) {
  const indents: number[] = [];
  let leftItem = false;
  for (let mark; (mark = line.match(MARKDOWN_QUOTE)); ) {
    const items = itemsByQuote[indents.length];
    if (items) {
      const depth = itemDepth(items, mark[1].length);
      if (depth < items.length) {
        items.length = depth;
        itemsByQuote.length = indents.length + 1;
        leftItem = true;
      }
    }
    indents.push(items?.at(-1)?.indent ?? 0);
    line = line.slice(mark[0].length);
  }
  itemsByQuote.length = Math.min(itemsByQuote.length, indents.length + 1);
  return { line, indents, leftItem };
}

function fenceContent(line: string, { quoteIndents, indent }: { quoteIndents: number[]; indent: number }) {
  for (const min of quoteIndents) {
    const mark = line.match(MARKDOWN_QUOTE);
    if (!mark || mark[1].length < min) return null;
    line = line.slice(mark[0].length);
  }
  if (!line.trim()) return line;
  return columns(line.match(/^[ \t]*/)?.[0] ?? '') < indent ? null : afterIndent(line, indent);
}

function itemDepth(items: Item[], indent: number) {
  let depth = items.length;
  while (depth && indent < items[depth - 1].indent) depth -= 1;
  return depth;
}

function columns(s: string, start = 0) {
  let col = start;
  for (const char of s) col += char === '\t' ? 4 - col % 4 : 1;
  return col;
}

function afterIndent(line: string, indent: number) {
  let at = 0;
  let col = 0;
  while (col < indent) col = columns(line[at++], col);
  return ' '.repeat(col - indent) + line.slice(at);
}

function itemMarker(candidate: RegExpMatchArray | null, content: string, activeParagraph: boolean, sibling: Item | undefined) {
  if (!candidate) return null;
  const [marker, start] = candidate;
  // An existing list can take a sibling; a new list cannot start through every paragraph.
  if (!activeParagraph || sibling?.kind === marker.at(-1)) return marker;
  return content.slice(marker.length).trim() && (start === undefined || Number(start) === 1) ? marker : null;
}

function openItems(items: Item[], content: string, marker: string | null | undefined) {
  while (marker) {
    const end = (items.at(-1)?.indent ?? 0) + marker.length;
    const tail = content.slice(marker.length);
    const padding = tail.match(/^[ \t]*/)?.[0] ?? '';
    const col = columns(padding, end);
    const normalPadding = tail.trim() && col - end <= 4;
    items.push({ indent: normalPadding ? col : end + 1, kind: marker.at(-1) });
    content = normalPadding ? tail.slice(padding.length) : '';
    marker = BREAK.test(content) ? null : content.match(LIST_MARK)?.[0];
  }
  return content;
}

function startsParagraph(line: string) {
  while (line.trim() && !BREAK.test(line)) {
    if (ATX.test(line) || columns(line.match(/^[ \t]*/)?.[0] ?? '') >= 4) return false;
    const container = line.match(MARKDOWN_CONTAINER)?.[0];
    if (!container) return !LIST_MARK.test(line);
    line = line.slice(container.length);
  }
  return false;
}
