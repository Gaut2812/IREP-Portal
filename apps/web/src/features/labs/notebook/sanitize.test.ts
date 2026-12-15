// @vitest-environment jsdom
/**
 * Decision D6: notebook HTML is sanitised and JavaScript never runs. Known XSS payloads (OWASP cheat sheet and
 * DOMPurify's own test cases) must come out inert; a pandas DataFrame must come out readable.
 */
import { describe, expect, it } from "vitest";
import { sanitizeHtml, svgDataUrl } from "./sanitize";

const PANDAS = `<div>
<style scoped>
    .dataframe tbody tr th:only-of-type { vertical-align: middle; }
</style>
<table border="1" class="dataframe">
  <thead><tr style="text-align: right;"><th></th><th>label</th><th>text</th></tr></thead>
  <tbody><tr><th>0</th><td>ham</td><td>Are we meeting at the library at 5?</td></tr></tbody>
</table>
<p>1 rows × 2 columns</p>
</div>`;

/** Inert: no element or attribute in the result can run script or reach the network. */
function expectInert(html: string) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  for (const el of doc.body.querySelectorAll("*")) {
    expect(["SCRIPT", "IFRAME", "OBJECT", "EMBED", "FORM", "INPUT", "STYLE", "LINK", "META", "BASE", "SVG", "MATH", "TEMPLATE"]).not.toContain(el.tagName.toUpperCase());
    for (const attr of el.attributes) {
      expect(attr.name).not.toMatch(/^on/i);
      expect(["style", "class", "id", "srcset", "formaction", "action", "xlink:href"]).not.toContain(attr.name);
      if (attr.name === "href") expect(attr.value).toMatch(/^(https?:|mailto:)/i);
      if (attr.name === "src") expect(attr.value).toMatch(/^data:image\/(png|jpeg|gif|webp);base64,/i);
    }
  }
}

const PAYLOADS = [
  `<script>alert(1)</script>`,
  `<img src=x onerror=alert(1)>`,
  `<img src="javascript:alert(1)">`,
  `<a href="javascript:alert(1)">click</a>`,
  `<a href="  JaVaScRiPt:alert(1)">click</a>`,
  `<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>`,
  `<a href="vbscript:msgbox(1)">x</a>`,
  `<svg onload=alert(1)><circle r=4 /></svg>`,
  `<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>`,
  `<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>`,
  `<iframe src="https://evil.example"></iframe>`,
  `<iframe srcdoc="<script>alert(1)</script>"></iframe>`,
  `<object data="javascript:alert(1)"></object>`,
  `<embed src="javascript:alert(1)">`,
  `<form action="https://evil.example"><input name=password><button formaction="javascript:alert(1)">Sign in</button></form>`,
  `<details open ontoggle=alert(1)>x</details>`,
  `<body onload=alert(1)>`,
  `<div style="position:fixed;inset:0;background:url(javascript:alert(1))">overlay</div>`,
  `<div class="fixed inset-0 z-50 bg-surface">Your session expired. Sign in again</div>`,
  `<p id="labsApi">clobber</p><form name="getElementById"></form>`,
  `<meta http-equiv="refresh" content="0;url=https://evil.example">`,
  `<base href="https://evil.example/">`,
  `<link rel="stylesheet" href="https://evil.example/x.css">`,
  `<img src="https://tracker.example/pixel.gif" alt="t">`,
  `<img srcset="https://tracker.example/1x.png 1x">`,
  `<noscript><p title="</noscript><img src=x onerror=alert(1)>">`,
  `<template><script>alert(1)</script></template>`,
  `<table><tr><td background="javascript:alert(1)">x</td></tr></table>`,
  `<div data-x="1" aria-label="x" onclick="alert(1)">x</div>`,
  `<a href="https://ok.example" target="_self" onmouseover="alert(1)">ok</a>`,
];

describe("sanitizeHtml (D6)", () => {
  it.each(PAYLOADS)("makes %s inert", async (payload) => {
    const out = await sanitizeHtml(payload);
    expect(out.toLowerCase()).not.toContain("alert(1)\"");
    expect(out.toLowerCase()).not.toContain("javascript:");
    expectInert(out);
  });

  it("keeps a pandas DataFrame readable: table, header and cells, without its style block or classes", async () => {
    const out = await sanitizeHtml(PANDAS);
    expectInert(out);
    const doc = new DOMParser().parseFromString(out, "text/html");
    expect(doc.querySelector("table")?.getAttribute("border")).toBe("1");
    expect([...doc.querySelectorAll("th")].map((t) => t.textContent)).toEqual(["", "label", "text", "0"]);
    expect(doc.querySelector("td:last-child")?.textContent).toBe("Are we meeting at the library at 5?");
    expect(out).not.toContain("vertical-align");
    expect(doc.querySelector("p")?.textContent).toBe("1 rows × 2 columns");
  });

  it("drops images whose address was refused, rather than drawing a broken image", async () => {
    expect(await sanitizeHtml(`<b>bold</b><img src=x onerror="alert(1)"><img src="https://t.example/p.gif">`)).toBe("<b>bold</b>");
  });

  it("keeps safe links, opened in a new tab without access to this one, and inline images", async () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    const out = await sanitizeHtml(`<a href="https://scikit-learn.org">docs</a> <a href="mailto:t@x.in">mail</a> <img src="${png}" alt="plot">`);
    const doc = new DOMParser().parseFromString(out, "text/html");
    const [a] = doc.querySelectorAll("a");
    expect(a.getAttribute("href")).toBe("https://scikit-learn.org");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(doc.querySelector("img")?.getAttribute("src")).toBe(png);
  });
});

describe("svgDataUrl", () => {
  it("gives an image data URL with the script gone", async () => {
    const url = await svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><circle r="4"/></svg>`);
    expect(url).toMatch(/^data:image\/svg\+xml;base64,/);
    const svg = new TextDecoder().decode(Uint8Array.from(atob(url.split(",")[1]), (ch) => ch.charCodeAt(0)));
    expect(svg).toContain("<circle");
    expect(svg).not.toMatch(/script|onload|alert/);
  });
});
