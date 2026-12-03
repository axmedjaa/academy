import { deflateSync } from "node:zlib";
import { createElement } from "react";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";
import { countPdfPages } from "./pdf-page-count";

const blob = (...parts: (string | Buffer)[]) => new Blob(parts.map((part) => new Uint8Array(Buffer.from(part as string))));

describe("countPdfPages", () => {
  it("counts the pages of a real generated PDF", async () => {
    const pages = [1, 2, 3].map((n) => createElement(Page, { key: n }, createElement(Text, null, `Page ${n}`)));
    const buffer = await renderToBuffer(createElement(Document, null, pages));
    expect(await countPdfPages(blob(buffer))).toBe(3);
  });

  it("uses the root of a nested page tree, not one of its branches", async () => {
    const pdf =
      "%PDF-1.4\n1 0 obj\n<< /Type /Pages /Kids [2 0 R 3 0 R] /Count 48 /Resources << /Font << >> >> >>\nendobj\n" +
      "2 0 obj\n<< /Type /Pages /Parent 1 0 R /Count 40 >>\nendobj\n";
    expect(await countPdfPages(blob(pdf))).toBe(48);
  });

  it("reads a page tree kept in a compressed object stream", async () => {
    const stream = deflateSync("1 0 2 30 << /Type /Catalog /Pages 2 0 R >> << /Type /Pages /Kids [3 0 R] /Count 7 >>");
    const pdf = blob(
      `%PDF-1.5\n5 0 obj\n<< /Type /ObjStm /N 2 /First 9 /Filter /FlateDecode /Length ${stream.length} >>\nstream\r\n`,
      stream,
      "\r\nendstream\nendobj\n",
    );
    expect(await countPdfPages(pdf)).toBe(7);
  });

  it("returns null when there is no readable page tree", async () => {
    expect(await countPdfPages(blob("%PDF-1.7\nnothing here"))).toBeNull();
  });
});
