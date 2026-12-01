// 打印页渲染：屏幕预览与 @media print 共用同一套 DOM。
// SVG 以 1 用户单位 = 1 毫米绘制，保证 1:1 出图；缩放只由 CSS 负责，不改几何。
import {
  A4_WIDTH_MM,
  A4_HEIGHT_MM,
  OVERLAP_MM,
  rectHeight,
  rectWidth,
  type FinalizedPlan,
  type PrintSheet,
  type RegMark,
} from './print';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface RenderSheetInput {
  sheet: PrintSheet;
  plan: FinalizedPlan;
  marginMm: number; // 实际出图边距：定稿页用 plan.spec.marginMm，拆印子页用新边距
  footerText: string;
}

function el<K extends SVGElement>(tag: string, attrs: Record<string, string | number>): K {
  const node = document.createElementNS(SVG_NS, tag) as K;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** 底样坐标 -> 纸张坐标（统一加当前安全边距）。 */
function pageX(pxMm: number, marginMm: number): number {
  return marginMm + pxMm;
}
function pageY(pyMm: number, marginMm: number): number {
  return marginMm + pyMm;
}

/** 找出本页沿某方向的搭边段（与相邻子页/邻页共享的 10 mm 条带），用于屏幕提示着色。 */
function overlapBands(sheet: PrintSheet, marginMm: number) {
  const r = sheet.rect;
  const bands: { x: number; y: number; w: number; h: number }[] = [];
  const w = rectWidth(r);
  const h = rectHeight(r);
  const hasEdge = (edge: RegMark['edge']) => sheet.marks.some((m) => m.edge === edge);
  if (hasEdge('right')) {
    bands.push({ x: pageX(r.x1 - OVERLAP_MM, marginMm), y: pageY(r.y0, marginMm), w: OVERLAP_MM, h });
  }
  if (hasEdge('left')) {
    bands.push({ x: pageX(r.x0, marginMm), y: pageY(r.y0, marginMm), w: OVERLAP_MM, h });
  }
  if (hasEdge('bottom')) {
    bands.push({ x: pageX(r.x0, marginMm), y: pageY(r.y1 - OVERLAP_MM, marginMm), w, h: OVERLAP_MM });
  }
  if (hasEdge('top')) {
    bands.push({ x: pageX(r.x0, marginMm), y: pageY(r.y0, marginMm), w, h: OVERLAP_MM });
  }
  return bands;
}

/** 在同一坐标绘制一个或多个方向的对位记号（页角两方向合并）。 */
function drawMark(svg: SVGSVGElement, marks: RegMark[], marginMm: number): void {
  const first = marks[0];
  const x = pageX(first.px, marginMm);
  const y = pageY(first.py, marginMm);
  const g = el<SVGGElement>('g', { class: 'reg-mark' });
  const title = document.createElementNS(SVG_NS, 'title');
  title.textContent = marks.map((m) => m.id).join(' / ');
  g.appendChild(title);
  // 十字
  g.appendChild(el('line', { x1: x - 3, y1: y, x2: x + 3, y2: y, class: 'reg-line' }));
  g.appendChild(el('line', { x1: x, y1: y - 3, x2: x, y2: y + 3, class: 'reg-line' }));
  // 各搭边方向的小三角（朝对应外侧）
  const tri = 3.5;
  for (const m of marks) {
    let pts = '';
    if (m.edge === 'right' || m.edge === 'left') {
      const dir = m.edge === 'right' ? 1 : -1;
      pts = `${x + dir * 1.5},${y - tri} ${x + dir * 1.5},${y + tri} ${x + dir * (tri + 1.5)},${y}`;
    } else {
      const dir = m.edge === 'bottom' ? 1 : -1;
      pts = `${x - tri},${y + dir * 1.5} ${x + tri},${y + dir * 1.5} ${x},${y + dir * (tri + 1.5)}`;
    }
    g.appendChild(el('polygon', { points: pts, class: 'reg-tri' }));
  }
  // 纸面短码；标签朝纸张内侧放置。同坐标多记号用斜杠并列并再向内错开
  const code = marks.map((m) => m.label || m.id).join('/');
  const multi = marks.length > 1;
  const edges = new Set(marks.map((m) => m.edge));
  const labelAttrs: Record<string, string | number> = { class: multi ? 'reg-label reg-label-multi' : 'reg-label' };
  // 按所在角/边统一取内偏方向
  if (edges.has('right')) {
    labelAttrs.x = x - (multi ? 6.5 : 2.5);
    labelAttrs.y = y - (multi ? 5.5 : 2);
    labelAttrs['text-anchor'] = 'end';
  } else if (edges.has('left')) {
    labelAttrs.x = x + (multi ? 6.5 : 2.5);
    labelAttrs.y = y - (multi ? 5.5 : 2);
    labelAttrs['text-anchor'] = 'start';
  } else if (edges.has('top')) {
    labelAttrs.x = x + 4.5;
    labelAttrs.y = y + (multi ? 6.5 : 3.5);
    labelAttrs['text-anchor'] = 'start';
  } else {
    labelAttrs.x = x + 4.5;
    labelAttrs.y = y - (multi ? 5.5 : 2);
    labelAttrs['text-anchor'] = 'start';
  }
  const label = el<SVGTextElement>('text', labelAttrs);
  label.textContent = code;
  g.appendChild(label);
  svg.appendChild(g);
}

/** 渲染单张 A4 竖版打印页（1 单位 = 1 mm）。 */
export function renderPrintSheet(input: RenderSheetInput): SVGSVGElement {
  const { sheet, plan, marginMm, footerText } = input;
  const { spec } = plan;
  const r = sheet.rect;
  const w = rectWidth(r);
  const h = rectHeight(r);

  const svg = el<SVGSVGElement>('svg', {
    xmlns: SVG_NS,
    width: A4_WIDTH_MM,
    height: A4_HEIGHT_MM,
    viewBox: `0 0 ${A4_WIDTH_MM} ${A4_HEIGHT_MM}`,
    class: 'print-sheet-svg',
  });

  // 纸张外框与安全边距框
  svg.appendChild(el('rect', { x: 0.5, y: 0.5, width: A4_WIDTH_MM - 1, height: A4_HEIGHT_MM - 1, class: 'paper-frame' }));
  svg.appendChild(
    el('rect', {
      x: marginMm,
      y: marginMm,
      width: A4_WIDTH_MM - 2 * marginMm,
      height: A4_HEIGHT_MM - 2 * marginMm,
      class: 'safe-frame',
    }),
  );

  // 搭边条带提示（浅灰网纹）
  for (const band of overlapBands(sheet, marginMm)) {
    svg.appendChild(
      el('rect', { x: band.x, y: band.y, width: band.w, height: band.h, class: 'overlap-band' }),
    );
  }

  const ox = pageX(r.x0, marginMm);
  const oy = pageY(r.y0, marginMm);

  // 本页承载的布片：按底样网格与本页矩形求交
  for (let row = 0; row < spec.rows; row++) {
    for (let col = 0; col < spec.cols; col++) {
      const cx0 = col * spec.sideMm;
      const cy0 = row * spec.sideMm;
      const cx1 = cx0 + spec.sideMm;
      const cy1 = cy0 + spec.sideMm;
      if (cx1 <= r.x0 || cx0 >= r.x1 || cy1 <= r.y0 || cy0 >= r.y1) continue;
      const x = pageX(Math.max(cx0, r.x0), marginMm);
      const y = pageY(Math.max(cy0, r.y0), marginMm);
      const cw = Math.min(cx1, r.x1) - Math.max(cx0, r.x0);
      const ch = Math.min(cy1, r.y1) - Math.max(cy0, r.y0);
      svg.appendChild(el('rect', { x, y, width: cw, height: ch, class: 'piece-box' }));
      // 完整落在本页内的布片才印编号（跨页布片在两页各出现，编号随完整片印一次）
      if (cx0 >= r.x0 && cy0 >= r.y0 && cx1 <= r.x1 && cy1 <= r.y1) {
        const pieceNo = row * spec.cols + col + 1;
        const t = el('text', { x: x + cw / 2, y: y + ch / 2, class: 'piece-label' });
        t.textContent = `片${pieceNo}`;
        svg.appendChild(t);
        const s = el('text', { x: x + cw / 2, y: y + ch / 2 + 4.5, class: 'piece-size' });
        s.textContent = `${spec.sideMm}mm`;
        svg.appendChild(s);
      }
    }
  }

  // 接缝线：底样内的整网格线，裁到本页内容矩形
  for (let c = 1; c < spec.cols; c++) {
    const px = c * spec.sideMm;
    if (px > r.x0 && px < r.x1) {
      svg.appendChild(
        el('line', {
          x1: pageX(px, marginMm),
          y1: oy,
          x2: pageX(px, marginMm),
          y2: oy + h,
          class: 'seam-print',
        }),
      );
    }
  }
  for (let rr = 1; rr < spec.rows; rr++) {
    const py = rr * spec.sideMm;
    if (py > r.y0 && py < r.y1) {
      svg.appendChild(
        el('line', {
          x1: ox,
          y1: pageY(py, marginMm),
          x2: ox + w,
          y2: pageY(py, marginMm),
          class: 'seam-print',
        }),
      );
    }
  }

  // 本页内容裁切边界（方便沿线裁到搭边）
  svg.appendChild(el('rect', { x: ox, y: oy, width: w, height: h, class: 'content-frame' }));

  // 对位记号：同坐标（不同搭边方向，常见于页角）合并绘制，避免标签相撞
  const markGroups = new Map<string, RegMark[]>();
  for (const m of sheet.marks) {
    const key = `${m.px}|${m.py}`;
    const list = markGroups.get(key) ?? [];
    list.push(m);
    markGroups.set(key, list);
  }
  for (const group of markGroups.values()) drawMark(svg, group, marginMm);

  // 页眉/页脚（压在安全边内，不碰底样）
  const header = el('text', { x: A4_WIDTH_MM / 2, y: marginMm - 2.5, class: 'sheet-header' });
  header.textContent = `拼布底样 ${spec.rows}×${spec.cols} · 方布${spec.sideMm}mm · ${sheet.id}`;
  svg.appendChild(header);
  const footer = el('text', { x: A4_WIDTH_MM / 2, y: A4_HEIGHT_MM - 3, class: 'sheet-footer' });
  footer.textContent = footerText;
  svg.appendChild(footer);

  return svg;
}

export interface PrintableItem {
  sheet: PrintSheet;
  marginMm: number;
  footerText: string;
}

/** 把要打印的页挂到 #print-root，触发系统打印；屏幕上其余内容由 CSS 在打印时隐藏。 */
export function printSheets(plan: FinalizedPlan, items: PrintableItem[]): void {
  const root = document.querySelector<HTMLDivElement>('#print-root');
  if (!root || items.length === 0) return;
  root.innerHTML = '';
  for (const item of items) {
    const wrap = document.createElement('div');
    wrap.className = 'print-page';
    wrap.appendChild(renderPrintSheet({ sheet: item.sheet, plan, marginMm: item.marginMm, footerText: item.footerText }));
    root.appendChild(wrap);
  }
  root.setAttribute('data-active', '1');
  window.print();
}

export function clearPrintRoot(): void {
  const root = document.querySelector<HTMLDivElement>('#print-root');
  if (!root) return;
  root.innerHTML = '';
  root.removeAttribute('data-active');
}
