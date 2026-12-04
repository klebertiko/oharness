/**
 * Text contrast probe shared by the e2e scripts and the audit. It walks the visible text in the page, resolves each
 * colour to sRGB through a canvas (so oklch and color-mix come out right), blends the text over the nearest opaque
 * backgrounds with every ancestor's opacity applied, and reports what falls under the WCAG ratio. Plain
 * backgrounds only: gradients and images are not measured.
 */
export const MIN_RATIO = 4.5;

/** Elements whose text is under `scope` (a selector) and reads below `min`:1 as rendered, disabled controls included. */
export async function lowContrast(page, { scope = "body", min = MIN_RATIO } = {}) {
  return page.evaluate(
    ({ scope, min }) => {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const rgba = (css) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "#000";
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      };
      const over = (top, bottom) => {
        const a = top[3] + bottom[3] * (1 - top[3]);
        if (a === 0) return [0, 0, 0, 0];
        return [0, 1, 2].map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat(a);
      };
      const lum = ([r, g, b]) => {
        const f = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const background = (el) => {
        const layers = [];
        for (let n = el; n; n = n.parentElement) {
          const bg = rgba(getComputedStyle(n).backgroundColor);
          if (bg[3] > 0) layers.push({ bg, opacity: opacityAbove(n) });
          if (bg[3] === 1 && getComputedStyle(n).opacity === "1") break;
        }
        let acc = rgba(getComputedStyle(document.documentElement).backgroundColor);
        if (acc[3] === 0) acc = [255, 255, 255, 1];
        for (const { bg, opacity } of layers.reverse()) acc = over([bg[0], bg[1], bg[2], bg[3] * opacity], acc);
        return acc;
      };
      const opacityAbove = (el) => {
        let o = 1;
        for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
        return o;
      };
      const out = [];
      for (const root of document.querySelectorAll(scope)) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const seen = new Set();
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
          const el = t.parentElement;
          if (!el || seen.has(el) || !t.textContent.trim()) continue;
          seen.add(el);
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          if (box.width < 1 || box.height < 1 || style.visibility === "hidden" || style.display === "none") continue;
          if (el.closest("script,style,[hidden],.sr-only")) continue;
          const bg = background(el);
          const fg = over([...rgba(style.color).slice(0, 3), rgba(style.color)[3] * opacityAbove(el)], bg);
          const [l1, l2] = [lum(fg), lum(bg)].sort((a, b) => b - a);
          const ratio = (l1 + 0.05) / (l2 + 0.05);
          if (ratio < min) {
            out.push({ text: t.textContent.trim().slice(0, 48), ratio: Math.round(ratio * 100) / 100, tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 80) });
          }
        }
      }
      return out;
    },
    { scope, min },
  );
}