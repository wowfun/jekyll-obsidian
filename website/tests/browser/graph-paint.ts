interface PaintedLabel {
  text: string;
  x: number;
  y: number;
  alpha: number;
  font: string;
  align: CanvasTextAlign;
}
declare global {
  interface Window {
    graphPaint(canvas: HTMLCanvasElement): PaintedLabel[];
    firstGraphLabelAlpha(canvas: HTMLCanvasElement): number | undefined;
  }
}

// Read actual label paints in CSS coordinates, including the opacity used for each title.
export async function observeGraphPaint(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    const ctx = CanvasRenderingContext2D.prototype;
    const clear = ctx.clearRect;
    const fill = ctx.fillText;
    const labels = new WeakMap<HTMLCanvasElement, PaintedLabel[]>();
    const firstAlpha = new WeakMap<HTMLCanvasElement, number>();
    window.graphPaint = canvas => labels.get(canvas) ?? [];
    window.firstGraphLabelAlpha = canvas => firstAlpha.get(canvas);
    ctx.clearRect = function (...args) {
      if (this.canvas.classList.contains("aui-graph__canvas")) labels.set(this.canvas, []);
      return clear.apply(this, args);
    };
    ctx.fillText = function (text, x, y, maxWidth) {
      if (labels.has(this.canvas) && !firstAlpha.has(this.canvas)) firstAlpha.set(this.canvas, this.globalAlpha);
      labels.get(this.canvas)?.push({text, x, y, alpha: this.globalAlpha, font: this.font, align: this.textAlign});
      if (maxWidth === undefined) fill.call(this, text, x, y);
      else fill.call(this, text, x, y, maxWidth);
    };
  });
}

export async function graphGeometry(view: import("@playwright/test").Locator) {
  return view.evaluate(container => {
    const canvas = container.querySelector("canvas")!;
    const status = container.querySelector<HTMLElement>("[data-graph-status]")!;
    const rect = canvas.getBoundingClientRect();
    const labels = window.graphPaint(canvas);
    const ctx = canvas.getContext("2d")!;
    ctx.save();
    const boxes = labels.map(label => {
      ctx.font = label.font;
      const halfWidth = ctx.measureText(label.text).width / 2;
      const height = Number(label.font.match(/([\d.]+)px/)![1]);
      return { text: label.text, left: label.x - halfWidth, right: label.x + halfWidth, top: label.y, bottom: label.y + height };
    });
    ctx.restore();
    const clippedTitles = boxes.filter(box => box.left < -1 || box.right > rect.width + 1).map(box => box.text);
    const overlappingTitles = boxes.flatMap((box, i) => boxes.slice(i + 1)
      .filter(other => box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom)
      .map(other => [box.text, other.text]));
    const nodes = [...container.querySelectorAll<HTMLElement>(".aui-graph__node-link")];
    return {
      count: labels.length,
      clippedTitles,
      overlappingTitles,
      allBelowNodes: nodes.every(node => {
        const box = node.getBoundingClientRect();
        const x = box.left + box.width / 2 - rect.left;
        const y = box.top + box.height / 2 - rect.top;
        return labels.some(label => label.text === node.title && label.align === "center" &&
          Math.abs(label.x - x) < 1 && label.y > y && label.alpha > 0);
      }),
      statusClear: rect.bottom <= status.getBoundingClientRect().top + 1,
      resolutionMatches: Math.abs(canvas.width - canvas.clientWidth * Math.min(2, devicePixelRatio)) <= 2,
    };
  });
}
