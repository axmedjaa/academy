import { describe, expect, it } from "vitest";
import { contentDisposition } from "./client";

describe("contentDisposition", () => {
  it("keeps a plain name", () => {
    expect(contentDisposition({ name: "Student Handbook.pdf", disposition: "attachment" })).toBe(
      `attachment; filename="Student Handbook.pdf"; filename*=UTF-8''Student%20Handbook.pdf`,
    );
  });

  it("keeps an Arabic name and never lets a name break out of the header", () => {
    const value = contentDisposition({ name: 'دليل"; x=\r\n.pdf', disposition: "inline" });
    expect(value).toMatch(/^inline; filename="[\x20-\x7e]*"; filename\*=UTF-8''[\w%.\-~!]+$/);
    expect(decodeURIComponent(value.split("UTF-8''")[1])).toBe('دليل"; x=\r\n.pdf');
  });
});
