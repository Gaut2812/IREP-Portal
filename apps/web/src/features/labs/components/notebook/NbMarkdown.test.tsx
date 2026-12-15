// @vitest-environment jsdom
/** Notebook Markdown: elements, never inserted HTML; safe links and images only; maths loads KaTeX on demand. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import NbMarkdown from "./NbMarkdown";

afterEach(cleanup);

describe("NbMarkdown", () => {
  it("drops raw HTML and script links, opens safe links in a new tab", () => {
    const { container } = render(<NbMarkdown text={'# Title\n\n<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>\n\n[bad](javascript:alert(1)) [docs](https://pandas.pydata.org)\n\n| a | b |\n|---|---|\n| 1 | 2 |'} />);
    expect(screen.getByRole("heading", { name: "Title" })).toBeTruthy();
    expect(container.querySelector("script, img")).toBeNull();
    const links = [...container.querySelectorAll("a")];
    expect(links.find((a) => a.textContent === "bad")?.getAttribute("href") ?? "").not.toMatch(/javascript/i);
    const docs = links.find((a) => a.textContent === "docs")!;
    expect(docs.getAttribute("target")).toBe("_blank");
    expect(docs.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(container.querySelectorAll("td")).toHaveLength(2);
  });

  it("shows attached images and inline image data, not other image addresses", () => {
    const { container } = render(<NbMarkdown text={"![plot](attachment:p.png) ![x](javascript:alert(1)) ![d](data:image/png;base64,AAAA)"} attachments={{ "p.png": { "image/png": "iVBOR" } }} />);
    const srcs = [...container.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual(["data:image/png;base64,iVBOR", "data:image/png;base64,AAAA"]);
  });

  it("draws maths with KaTeX once it has loaded", async () => {
    const { container } = render(<NbMarkdown text={"F1 is $\\frac{2PR}{P+R}$."} />);
    await waitFor(() => expect(container.querySelector(".katex")).toBeTruthy(), { timeout: 4000 });
  });
});
