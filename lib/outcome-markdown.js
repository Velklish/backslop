import { RU } from './i18n.js';
import { blankContainedFences, MARKDOWN_CONTAINER, splitLines } from './text.js';

export const OUTCOME_SECTIONS = Object.freeze({ criteria: 'Outcome criteria', gaps: 'Unresolved gaps' });
const HEADINGS = new Map(Object.entries(OUTCOME_SECTIONS).flatMap(([key, en]) => [
  [`## ${en}`, key], [`## ${RU.sectionNames[key]}`, key],
]));
const ATX = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_MARK = /^ {0,3}(?:[-*+]|(\d{1,9})[.)])(?=[ \t]|$)/;
const QUOTE = /^ {0,3}>/;

export function outcomeSectionHeading(line) {
  return HEADINGS.get(line) ?? null;
}

export function outcomeLines(text) {
  return splitLines(blankContainedFences(text ?? ''));
}

export function outcomeSectionBoundaries(lines) {
  const boundaries = new Set();
  const items = [];
  let paragraph = null;
  let itemParagraph = false;
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) {
      paragraph = null;
      itemParagraph = false;
      continue;
    }
    const indent = columns(line.match(/^[ \t]*/)[0]);
    let depth = items.length;
    while (depth && indent < items[depth - 1].indent) depth -= 1;
    const base = items[depth - 1]?.indent ?? 0;
    const content = afterIndent(line, base);
    const atx = content.match(ATX);
    const thematic = BREAK.test(content);
    const candidate = thematic ? null : content.match(LIST_MARK);
    const activeParagraph = items.length ? itemParagraph : paragraph !== null;
    const marker = itemMarker(candidate, content, activeParagraph, items[depth]);
    const interrupts = atx || marker || QUOTE.test(content) || thematic;

    // A lazy line stays in the deepest paragraph; otherwise only the indented items survive.
    if (depth < items.length) {
      if (itemParagraph && !interrupts) continue;
      items.length = depth;
      itemParagraph = false;
    }
    if (depth) {
      if (itemParagraph && SETEXT.test(content)) itemParagraph = false;
      else if (marker) itemParagraph = openItems(items, content, marker);
      else if (interrupts || !itemParagraph) itemParagraph = startsParagraph(content);
      continue;
    }
    if (atx) {
      if (atx[1].length <= 2) boundaries.add(i);
      paragraph = null;
    } else if (paragraph !== null && SETEXT.test(line)) {
      for (let at = paragraph; at <= i; at += 1) boundaries.add(at);
      paragraph = null;
    } else if (marker) {
      itemParagraph = openItems(items, content, marker);
      paragraph = null;
    } else if (interrupts) {
      paragraph = null;
    } else if (paragraph !== null || indent < 4) {
      paragraph ??= i;
    }
  }
  return boundaries;
}

function columns(s, start = 0) {
  let col = start;
  for (const char of s) col += char === '\t' ? 4 - col % 4 : 1;
  return col;
}

function afterIndent(line, indent) {
  let at = 0;
  let col = 0;
  while (col < indent) col = columns(line[at++], col);
  return ' '.repeat(col - indent) + line.slice(at);
}

function itemMarker(candidate, content, activeParagraph, sibling) {
  if (!candidate) return null;
  const [marker, start] = candidate;
  // An existing list can take a sibling; a new list cannot start through every paragraph.
  if (!activeParagraph || sibling?.kind === marker.at(-1)) return marker;
  return content.slice(marker.length).trim() && (start === undefined || Number(start) === 1) ? marker : null;
}

function openItems(items, content, marker) {
  while (marker) {
    const end = (items.at(-1)?.indent ?? 0) + marker.length;
    const tail = content.slice(marker.length);
    const padding = tail.match(/^[ \t]*/)[0];
    const col = columns(padding, end);
    const normalPadding = tail.trim() && col - end <= 4;
    items.push({ indent: normalPadding ? col : end + 1, kind: marker.at(-1) });
    content = normalPadding ? tail.slice(padding.length) : '';
    marker = BREAK.test(content) ? null : content.match(LIST_MARK)?.[0];
  }
  return startsParagraph(content);
}

function startsParagraph(line) {
  while (line.trim() && !BREAK.test(line)) {
    if (ATX.test(line) || columns(line.match(/^[ \t]*/)[0]) >= 4) return false;
    const [container] = line.match(MARKDOWN_CONTAINER);
    if (!container) return !LIST_MARK.test(line);
    line = line.slice(container.length);
  }
  return false;
}
