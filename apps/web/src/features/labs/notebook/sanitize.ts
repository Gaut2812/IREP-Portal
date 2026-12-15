/**
 * Decision D6 (owner, 2026-12-14): notebook HTML is sanitised and JavaScript never runs, in practice, in assessments
 * and in the trainer's view. Only tables and simple text tags survive (a pandas DataFrame, a styled message).
 *
 * Also dropped, beyond scripts and event handlers:
 * - `class`, `id` and `style`: the portal's own CSS classes could draw a fake sign-in box over the page, and ids can
 *   clobber globals;
 * - forms, inputs, frames, objects, SVG and MathML inside HTML (SVG output is shown as an image instead);
 * - images that are not inline data (no remote fetches from an output); links other than http(s) and mailto, which
 *   open in a new tab without access to this one.
 *
 * DOMPurify (about 20 KB) is loaded the first time an HTML output is shown.
 */
import type { DOMPurify as Purifier } from "dompurify";

export const HTML_TAGS = [
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup", "col",
  "div", "span", "p", "br", "hr", "b", "i", "u", "s", "em", "strong", "small", "sub", "sup", "mark",
  "code", "pre", "kbd", "samp", "blockquote", "ul", "ol", "li", "dl", "dt", "dd",
  "h1", "h2", "h3", "h4", "h5", "h6", "a", "img", "details", "summary",
];
export const HTML_ATTRS = ["colspan", "rowspan", "align", "valign", "border", "title", "href", "src", "alt", "width", "height", "start", "open"];

const SAFE_LINK = /^(?:https?:|mailto:)/i;
const SAFE_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;

let purifier: Purifier | undefined;

function configure(p: Purifier): Purifier {
  p.addHook("uponSanitizeAttribute", (node, data) => {
    if (data.attrName === "href" && !SAFE_LINK.test(data.attrValue.trim())) data.keepAttr = false;
    if (data.attrName === "src" && !SAFE_IMAGE.test(data.attrValue.trim())) data.keepAttr = false;
  });
  p.addHook("afterSanitizeAttributes", (node) => {
    // an image whose address was refused would only draw a broken-image icon
    if (node.tagName === "IMG" && !node.hasAttribute("src")) { node.remove(); return; }
    if (node.tagName === "A" && node.hasAttribute("href")) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer nofollow");
    }
  });
  return p;
}

const HTML_CONFIG = {
  ALLOWED_TAGS: HTML_TAGS,
  ALLOWED_ATTR: [...HTML_ATTRS, "target", "rel"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  KEEP_CONTENT: true,
  FORBID_CONTENTS: ["style", "script", "template", "noscript", "title", "textarea", "option", "select"],
};

export async function loadSanitizer(): Promise<Purifier> {
  if (!purifier) {
    const mod = await import("dompurify");
    purifier = configure(mod.default);
  }
  return purifier;
}

/** Sanitised HTML for a `text/html` output: safe to put in the page. */
export async function sanitizeHtml(html: string): Promise<string> {
  const p = await loadSanitizer();
  return p.sanitize(html, { ...HTML_CONFIG, RETURN_TRUSTED_TYPE: false }) as string;
}

/**
 * An `image/svg+xml` output as a data URL for an `<img>`: a browser never runs script or loads anything from an SVG
 * shown as an image, and the SVG is sanitised as well.
 */
export async function svgDataUrl(svg: string): Promise<string> {
  const p = await loadSanitizer();
  const clean = p.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, RETURN_TRUSTED_TYPE: false }) as string;
  const bytes = new TextEncoder().encode(clean);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}
