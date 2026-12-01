// 拼布底样 1:1 打印分页
//
// 纸张固定 A4 竖版（210 × 297 mm）。底样按师傅填入的方布边长 1:1 出图：
// - 每页四周留安全边距（初版 10 mm），打印机不可印区落在安全边内；
// - 相邻页沿拼贴方向留 10 mm 搭边，搭边两侧印同一编号的对位记号，接回时对齐即可；
// - “定稿”把当前棋盘的分页计划固化下来，之后改棋盘、改边距都不影响已定稿的页；
// - 换安全边距后原页放不下时，按原比例把整页拆到多张 A4，原对位记号原样保留，
//   新接边同样留 10 mm 搭边并印新对位记号；排不下给出原因，原底样继续可用。

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const DEFAULT_MARGIN_MM = 10;
export const OVERLAP_MM = 10;
export const STORAGE_KEY = 'quilt-print-plan-v1';

export interface PrintSpec {
  rows: number;
  cols: number;
  sideMm: number; // 方布统一边长（毫米）
  marginMm: number; // 定稿时的安全边距（毫米）
}

export interface SheetRect {
  x0: number;
  y0: number;
  x1: number; // 不含端点
  y1: number; // 不含端点
}

export type MarkEdge = 'left' | 'right' | 'top' | 'bottom';

export interface RegMark {
  id: string; // 同一条搭边两侧的记号 id 相同，接回时按编号对齐
  label: string; // 纸面短码（同 id 同码），如 V1、H2；拆印新接边用 XV1
  px: number; // 底样坐标 x（毫米）
  py: number; // 底样坐标 y（毫米）
  edge: MarkEdge;
  join: 'v' | 'h'; // v＝左右相接的竖搭边，h＝上下相接的横搭边
}

export interface PrintSheet {
  id: string; // 如 P1；拆印子页如 P3-2
  index: number; // 行优先序号（从 1 开始）
  rect: SheetRect;
  marks: RegMark[];
  splitFrom: string | null; // 拆印时记录原页 id
}

export interface FinalizedPlan {
  version: 1;
  createdAt: string;
  spec: PrintSpec;
  patternW: number;
  patternH: number;
  sheets: PrintSheet[];
}

export type Ok<T> = { ok: true; value: T };
export type Fail = { ok: false; reason: string };
export type Result<T> = Ok<T> | Fail;

interface TileInput {
  widthMm: number;
  heightMm: number;
  seamX: number[]; // 底样内竖直接缝线坐标（毫米）
  seamY: number[]; // 底样内水平接缝线坐标（毫米）
  marginMm: number;
  sheetPrefix: string; // 页号前缀，定稿用 'P'，拆印用 'P3-'
  markPrefix: string; // 记号编号前缀，定稿用 'M'，拆印用 'XP3'
  labelPrefix: string; // 纸面短码前缀，定稿用 ''，拆印新接边用 'X'
  splitFrom: string | null;
}

/** 按搭边分组给短码：同一条搭边（同完整 id）取一致序号，两页叠合时按短码对齐。 */
function assignShortLabels(sheets: PrintSheet[], labelPrefix: string): void {
  const groups = new Map<string, RegMark[]>();
  for (const s of sheets) {
    for (const m of s.marks) {
      const list = groups.get(m.id) ?? [];
      list.push(m);
      groups.set(m.id, list);
    }
  }
  // 同一条搭边上各记号按位置排序，得到稳定序号
  const joinGroups = new Map<string, string[]>();
  for (const [id, marks] of groups) {
    const sample = marks[0];
    const joinKey = `${sample.join}-${sample.join === 'v' ? sample.px : sample.py}`;
    const ids = joinGroups.get(joinKey) ?? [];
    ids.push(id);
    joinGroups.set(joinKey, ids);
  }
  for (const [, ids] of joinGroups) {
    const sample = groups.get(ids[0])![0];
    const along = (m: RegMark) => (m.join === 'v' ? m.py : m.px);
    ids.sort((a, b) => along(groups.get(a)![0]) - along(groups.get(b)![0]));
    ids.forEach((id, i) => {
      const code = `${labelPrefix}${sample.join === 'v' ? 'V' : 'H'}${i + 1}`;
      for (const m of groups.get(id)!) m.label = code;
    });
  }
}

export function rectWidth(rect: SheetRect): number {
  return rect.x1 - rect.x0;
}

export function rectHeight(rect: SheetRect): number {
  return rect.y1 - rect.y0;
}

function inRange(v: number, lo: number, hi: number): boolean {
  return v > lo && v < hi;
}

/**
 * 把一块 widthMm × heightMm 的底样矩形按给定安全边距铺到 A4 竖版上。
 * 铺法：首页从矩形原点开始，后续页在可印区内前进（可印宽 − 搭边），
 * 因此相邻页天然共享 10 mm 搭边；末页截到矩形边缘为止。
 */
export function tilePattern(input: TileInput): Result<PrintSheet[]> {
  const { widthMm, heightMm, marginMm } = input;
  if (!(widthMm > 0) || !(heightMm > 0)) {
    return { ok: false, reason: '底样尺寸必须为正数（方布边长应大于 0 毫米）。' };
  }
  if (marginMm < 0) {
    return { ok: false, reason: '安全边距不能为负。' };
  }
  const usableW = A4_WIDTH_MM - 2 * marginMm;
  const usableH = A4_HEIGHT_MM - 2 * marginMm;
  if (usableW <= OVERLAP_MM || usableH <= OVERLAP_MM) {
    return {
      ok: false,
      reason: `安全边距 ${marginMm} mm 过大：A4 可印区只剩 ${usableW} × ${usableH} mm，小于 ${OVERLAP_MM} mm 搭边，无法分页。`,
    };
  }

  const countNeeded = (len: number, usable: number): number => {
    if (len <= usable) return 1;
    const stride = usable - OVERLAP_MM;
    return 1 + Math.ceil((len - usable) / stride);
  };
  const nCols = countNeeded(widthMm, usableW);
  const nRows = countNeeded(heightMm, usableH);
  const strideX = usableW - OVERLAP_MM;
  const strideY = usableH - OVERLAP_MM;

  const colBounds: Array<[number, number]> = [];
  for (let i = 0; i < nCols; i++) {
    const x0 = i * strideX;
    colBounds.push([x0, Math.min(x0 + usableW, widthMm)]);
  }
  const rowBounds: Array<[number, number]> = [];
  for (let j = 0; j < nRows; j++) {
    const y0 = j * strideY;
    rowBounds.push([y0, Math.min(y0 + usableH, heightMm)]);
  }

  const sheets: PrintSheet[] = [];
  let index = 1;
  // 端点记号从搭边两端向内退一个搭边宽，避开页眉/页脚并防止角部两方向记号相撞
  const inset = OVERLAP_MM;
  /** 搭边方向上的记号坐标：内缩端点 + 区间内接缝交点，去重并升序。 */
  const markCoords = (lo: number, hi: number, seams: number[]): number[] => {
    const coords = new Set<number>();
    if (hi - lo >= 2 * inset + 4) {
      coords.add(lo + inset);
      coords.add(hi - inset);
    } else {
      coords.add((lo + hi) / 2); // 搭边段太短时只在中点放一个
    }
    for (const s of seams) {
      if (inRange(s, lo, hi)) coords.add(s);
    }
    return [...coords].sort((a, b) => a - b);
  };
  for (let j = 0; j < nRows; j++) {
    for (let i = 0; i < nCols; i++) {
      const [x0, x1] = colBounds[i];
      const [y0, y1] = rowBounds[j];
      const marks: RegMark[] = [];

      // 与右侧邻页的竖搭边：记号落在本页右边 / 邻页左边，y 取内缩端点与接缝交点
      if (i + 1 < nCols) {
        const boundaryX = (i + 1) * strideX;
        for (const py of markCoords(y0, y1, input.seamY)) {
          marks.push({ id: `${input.markPrefix}-V-${boundaryX}-${py}`, label: '', px: boundaryX, py, edge: 'right', join: 'v' });
        }
      }
      // 与左侧邻页的同一条竖搭边（同 id）
      if (i > 0) {
        const boundaryX = i * strideX;
        for (const py of markCoords(y0, y1, input.seamY)) {
          marks.push({ id: `${input.markPrefix}-V-${boundaryX}-${py}`, label: '', px: boundaryX, py, edge: 'left', join: 'v' });
        }
      }
      // 与下方邻页的横搭边
      if (j + 1 < nRows) {
        const boundaryY = (j + 1) * strideY;
        for (const px of markCoords(x0, x1, input.seamX)) {
          marks.push({ id: `${input.markPrefix}-H-${boundaryY}-${px}`, label: '', px, py: boundaryY, edge: 'bottom', join: 'h' });
        }
      }
      // 与上方邻页的同一条横搭边（同 id）
      if (j > 0) {
        const boundaryY = j * strideY;
        for (const px of markCoords(x0, x1, input.seamX)) {
          marks.push({ id: `${input.markPrefix}-H-${boundaryY}-${px}`, label: '', px, py: boundaryY, edge: 'top', join: 'h' });
        }
      }

      sheets.push({
        id: `${input.sheetPrefix}${index}`,
        index,
        rect: { x0, y0, x1, y1 },
        marks,
        splitFrom: input.splitFrom,
      });
      index++;
    }
  }
  assignShortLabels(sheets, input.labelPrefix);
  return { ok: true, value: sheets };
}

/** 按当前棋盘定稿：生成全套 A4 分页计划。 */
export function finalizePlan(spec: PrintSpec): Result<FinalizedPlan> {
  if (spec.rows < 1 || spec.cols < 1) {
    return { ok: false, reason: '棋盘至少要有 1 行 1 列才能定稿。' };
  }
  if (!(spec.sideMm > 0)) {
    return { ok: false, reason: '请填写大于 0 的方布边长（毫米）。' };
  }
  const patternW = spec.cols * spec.sideMm;
  const patternH = spec.rows * spec.sideMm;
  const seamX = Array.from({ length: spec.cols - 1 }, (_, c) => (c + 1) * spec.sideMm);
  const seamY = Array.from({ length: spec.rows - 1 }, (_, r) => (r + 1) * spec.sideMm);

  const tiled = tilePattern({
    widthMm: patternW,
    heightMm: patternH,
    seamX,
    seamY,
    marginMm: spec.marginMm,
    sheetPrefix: 'P',
    markPrefix: 'M',
    labelPrefix: '',
    splitFrom: null,
  });
  if (!tiled.ok) return tiled;

  return {
    ok: true,
    value: {
      version: 1,
      createdAt: new Date().toISOString(),
      spec: { ...spec },
      patternW,
      patternH,
      sheets: tiled.value,
    },
  };
}

export type ReprintStatus = 'fits' | 'split' | 'infeasible';

export interface ReprintItem {
  source: PrintSheet;
  status: ReprintStatus;
  reason: string | null;
  sheets: PrintSheet[]; // fits 时就是原页（对象不变，旧邻页照用）；split 时为拆印子页
}

export interface ReprintPlan {
  marginMm: number;
  usableW: number;
  usableH: number;
  items: ReprintItem[];
}

/**
 * 换安全边距后的补印检查：
 * - 原页在新可印区内放得下：原页照用，记号与比例完全不变；
 * - 放不下：按原比例把该页内容拆到多张 A4，原记号按所在边段保留，
 *   新接边另给 10 mm 搭边与新记号；
 * - 连拆印都排不下：说明原因，该项不动，原底样继续可用。
 */
export function buildReprintPlan(plan: FinalizedPlan, newMarginMm: number): Result<ReprintPlan> {
  if (newMarginMm < 0) {
    return { ok: false, reason: '安全边距不能为负。' };
  }
  const usableW = A4_WIDTH_MM - 2 * newMarginMm;
  const usableH = A4_HEIGHT_MM - 2 * newMarginMm;
  if (usableW <= OVERLAP_MM || usableH <= OVERLAP_MM) {
    return {
      ok: false,
      reason: `安全边距 ${newMarginMm} mm 过大：A4 可印区只剩 ${usableW} × ${usableH} mm，小于 ${OVERLAP_MM} mm 搭边，任何页都排不下。原底样不受影响，仍可用原边距补印。`,
    };
  }

  const seamX = Array.from({ length: plan.spec.cols - 1 }, (_, c) => (c + 1) * plan.spec.sideMm);
  const seamY = Array.from({ length: plan.spec.rows - 1 }, (_, r) => (r + 1) * plan.spec.sideMm);

  const items: ReprintItem[] = plan.sheets.map((source) => {
    const w = rectWidth(source.rect);
    const h = rectHeight(source.rect);
    if (w <= usableW && h <= usableH) {
      return { source, status: 'fits' as const, reason: null, sheets: [source] };
    }
    const tiled = tilePattern({
      widthMm: w,
      heightMm: h,
      seamX,
      seamY,
      marginMm: newMarginMm,
      sheetPrefix: `${source.id}-`,
      markPrefix: `X${source.id}`,
      labelPrefix: 'X',
      splitFrom: source.id,
    });
    if (!tiled.ok) {
      return {
        source,
        status: 'infeasible' as const,
        reason: `${tiled.reason} 原页 ${source.id} 保持不变，仍可用原定边距补印。`,
        sheets: [source],
      };
    }
    // tilePattern 以矩形原点 (0,0) 出坐标，平移回该页在底样中的原位置，保证 1:1 接回
    const shifted = tiled.value.map((s, k) => ({
      ...s,
      id: `${source.id}-${k + 1}`,
      index: k + 1,
      rect: { x0: s.rect.x0 + source.rect.x0, y0: s.rect.y0 + source.rect.y0, x1: s.rect.x1 + source.rect.x0, y1: s.rect.y1 + source.rect.y0 },
      // 先只放新接边记号，原记号随后补入并去重
      marks: s.marks.map((m) => ({ ...m, px: m.px + source.rect.x0, py: m.py + source.rect.y0 })),
    }));
    // 原对位记号按所在边段原样保留到对应子页（id、坐标、朝向都不变），旧邻页照用。
    // 若新拆边与原边恰好重合，同坐标同边只保留原记号，避免叠印。
    for (const m of source.marks) {
      const holder = shifted.find((s) => {
        const r = s.rect;
        switch (m.edge) {
          case 'left':
            return r.x0 === source.rect.x0 && m.py >= r.y0 && m.py <= r.y1;
          case 'right':
            return r.x1 === source.rect.x1 && m.py >= r.y0 && m.py <= r.y1;
          case 'top':
            return r.y0 === source.rect.y0 && m.px >= r.x0 && m.px <= r.x1;
          case 'bottom':
            return r.y1 === source.rect.y1 && m.px >= r.x0 && m.px <= r.x1;
        }
      });
      if (!holder) continue;
      holder.marks.push({ ...m });
    }
    // 若新拆边与原边恰好重合，去掉与原记号同坐标同边的新记号（原记号优先，保证与旧邻页接回）
    for (const s of shifted) {
      const originalKeys = new Set(
        s.marks
          .filter((m) => !m.id.startsWith(`X${source.id}`))
          .map((m) => `${m.px}|${m.py}|${m.edge}`),
      );
      s.marks = s.marks.filter(
        (m) =>
          !m.id.startsWith(`X${source.id}`) ||
          !originalKeys.has(`${m.px}|${m.py}|${m.edge}`),
      );
    }
    return { source, status: 'split' as const, reason: null, sheets: shifted };
  });

  return { ok: true, value: { marginMm: newMarginMm, usableW, usableH, items } };
}

// ---- 定稿计划的本地持久化（跨刷新保留，改棋盘后仍能选页补印） ----

export function savePlan(plan: FinalizedPlan): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
    return true;
  } catch {
    return false;
  }
}

export function loadPlan(): FinalizedPlan | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FinalizedPlan;
    if (parsed.version !== 1 || !Array.isArray(parsed.sheets) || !parsed.spec) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedPlan(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* 存储不可用时静默 */
  }
}
