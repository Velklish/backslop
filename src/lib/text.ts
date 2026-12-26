// Lines and line endings of a text file. A leaf: it imports nothing from src/lib/, so every parser
// can share it without an import cycle.
export function eolOf(text: string) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

export function splitLines(text: string) {
  return text.split(/\r?\n/);
}

export const MARKDOWN_QUOTE = /^( {0,3})>[ \t]?/;
export const MARKDOWN_CONTAINER = /^(?: {0,3}>[ \t]?)*( {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+)?/;
export const FENCE_OPEN = /^ {0,3}(`{3,}(?![^`]*`)|~{3,})/;

export function fenceClose(mark: string) {
  return new RegExp(`^[ \\t]*${mark[0]}{${mark.length},}[ \\t]*\\r?$`);
}

// Lines inside a fence, including its delimiters, are blanked without changing offsets.
export function blankContainedFences(text: string) {
  const lines = text.split('\n');
  let open = null;
  let listContext = false;
  for (let i = 0; i < lines.length; i += 1) {
    const prefix = lines[i].match(MARKDOWN_CONTAINER)?.[0] ?? '';
    const depth = prefix.split('>').length - 1;
    if (open !== null && depth < open.depth) open = null;
    if (open === null) {
      const body = lines[i].slice(prefix.length);
      const m = body.match(FENCE_OPEN)
        ?? (listContext ? body.match(/^ {4,}(`{3,}(?![^`]*`)|~{3,})/) : null);
      if (!m) {
        if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/.test(lines[i])) listContext = true;
        continue;
      }
      open = { mark: m[1], depth };
      listContext = true;
    } else {
      const rest = lines[i].replace(new RegExp(`^(?: {0,3}>[ \\t]?){${open.depth}}`), '');
      if (fenceClose(open.mark).test(rest)) open = null;
    }
    if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/.test(lines[i])) listContext = true;
    lines[i] = lines[i].replace(/[^\n\r]/g, ' ');
  }
  return lines.join('\n');
}
