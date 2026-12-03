/**
 * The number of pages in a PDF, read in the browser before upload. Display
 * only ("24 pages" on a Resources card), so it reads just the page tree's
 * root `/Count` instead of pulling in a full PDF parser. Returns null when
 * the count can't be found (for example an encrypted file); the card then
 * shows the size alone.
 */

const latin1 = new TextDecoder("latin1");

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += latin1.decode(value);
    }
  } catch {
    // The line break before `endstream` counts as trailing data and ends the
    // stream with an error; everything before it has already been read.
  }
  return text;
}

/** The `<< ... >>` dictionary around position `at`. */
function dictionaryAround(text: string, at: number): string {
  let start = at;
  for (let depth = 0; start >= 0; start--) {
    if (text.startsWith(">>", start)) {
      depth++;
      start--;
    } else if (text.startsWith("<<", start)) {
      if (depth === 0) break;
      depth--;
      start--;
    }
  }
  let end = at;
  for (let depth = 0; end < text.length; end++) {
    if (text.startsWith("<<", end)) {
      depth++;
      end++;
    } else if (text.startsWith(">>", end)) {
      if (depth === 0) break;
      depth--;
      end++;
    }
  }
  return text.slice(Math.max(0, start), end);
}

/** The page tree's root is the `/Pages` node with no `/Parent`. A file saved
 * several times holds several; the last one is current. */
function rootPageCount(text: string): number | null {
  let count: number | null = null;
  for (const match of text.matchAll(/\/Type\s*\/Pages\b/g)) {
    const dictionary = dictionaryAround(text, match.index);
    if (/\/Parent\b/.test(dictionary)) continue;
    const found = /\/Count\s+(\d+)(?!\d|\s+\d+\s+R)/.exec(dictionary);
    if (found && Number(found[1]) > 0) count = Number(found[1]);
  }
  return count;
}

export async function countPdfPages(file: Blob): Promise<number | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = latin1.decode(bytes);
    let count = rootPageCount(text);
    // PDF 1.5+ usually keeps the page tree inside compressed object streams.
    for (const match of text.matchAll(/\/Type\s*\/ObjStm\b/g)) {
      const marker = text.indexOf("stream", match.index);
      const end = text.indexOf("endstream", marker);
      if (marker === -1 || end === -1) continue;
      const start = marker + "stream".length + (text[marker + "stream".length] === "\r" ? 2 : 1);
      count = rootPageCount(await inflate(bytes.slice(start, end))) ?? count;
    }
    return count;
  } catch {
    return null;
  }
}
