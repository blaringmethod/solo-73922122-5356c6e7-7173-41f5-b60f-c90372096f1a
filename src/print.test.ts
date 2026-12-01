import { describe, it, expect } from 'vitest';
import {
  A4_WIDTH_MM,
  A4_HEIGHT_MM,
  DEFAULT_MARGIN_MM,
  OVERLAP_MM,
  finalizePlan,
  buildReprintPlan,
  tilePattern,
  rectWidth,
  rectHeight,
  type FinalizedPlan,
} from './print';

describe('定稿分页', () => {
  it('小底样单页放下，无搭边记号', () => {
    const out = finalizePlan({ rows: 2, cols: 2, sideMm: 50, marginMm: 10 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const plan = out.value;
    expect(plan.sheets).toHaveLength(1);
    expect(plan.patternW).toBe(100);
    expect(plan.patternH).toBe(100);
    expect(plan.sheets[0].marks).toHaveLength(0);
    expect(plan.sheets[0].id).toBe('P1');
    expect(plan.sheets[0].splitFrom).toBeNull();
  });

  it('超宽底样横向多页：相邻页共享 10mm 搭边且记号同号', () => {
    // 4×1，方布 60mm => 底样 240×60，可印宽 190，步长 180
    const out = finalizePlan({ rows: 1, cols: 4, sideMm: 60, marginMm: 10 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const plan = out.value;
    expect(plan.sheets).toHaveLength(2);
    const [p1, p2] = plan.sheets;
    expect(rectWidth(p1.rect)).toBe(190);
    expect(rectWidth(p2.rect)).toBe(240 - 180); // 末页 60mm
    // 搭边段：[180,190]，正好 10mm
    expect(p1.rect.x1 - p2.rect.x0).toBe(OVERLAP_MM);
    const rightIds = p1.marks.filter((m) => m.edge === 'right').map((m) => m.id).sort();
    const leftIds = p2.marks.filter((m) => m.edge === 'left').map((m) => m.id).sort();
    expect(rightIds).toEqual(leftIds);
    expect(rightIds.length).toBeGreaterThan(0);
    // 纸面短码同样配对一致，且形如 V1/V2…
    const rightLabels = p1.marks.filter((m) => m.edge === 'right').map((m) => m.label).sort();
    const leftLabels = p2.marks.filter((m) => m.edge === 'left').map((m) => m.label).sort();
    expect(rightLabels).toEqual(leftLabels);
    expect(rightLabels[0]).toMatch(/^V\d+$/);
    // 所有记号都落在搭边边界 x=180
    for (const m of [...p1.marks, ...p2.marks]) {
      expect(m.px).toBe(180);
      expect(m.join).toBe('v');
    }
  });

  it('二维铺排按行优先编号，竖/横搭边记号都成对同号', () => {
    // 4×4 方布 80mm => 320×320，步长 180 => 每方向 2 页，共 4 页
    const out = finalizePlan({ rows: 4, cols: 4, sideMm: 80, marginMm: 10 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const plan = out.value;
    expect(plan.sheets.map((s) => s.id)).toEqual(['P1', 'P2', 'P3', 'P4']);
    const all = new Map<string, string[]>();
    for (const s of plan.sheets) {
      for (const m of s.marks) {
        const edges = all.get(m.id) ?? [];
        edges.push(m.edge);
        all.set(m.id, edges);
      }
    }
    // 每个记号 id 恰好在搭边两侧各出现一次，边向相反
    for (const [id, edges] of all) {
      expect(edges).toHaveLength(2);
      expect(edges.sort().join(',')).toMatch(/(left,right|bottom,top)/);
      void id;
    }
    // 接缝交点也会产生记号（底样内有 80/160/240 三条竖缝）
    const vMarks = plan.sheets[0].marks.filter((m) => m.join === 'v');
    const ys = new Set(vMarks.map((m) => m.py));
    expect(ys.has(80)).toBe(true);
  });

  it('任何页内容都不超过可印区，且整体覆盖整个底样', () => {
    const out = finalizePlan({ rows: 4, cols: 3, sideMm: 75, marginMm: 12 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const plan = out.value;
    const usableW = A4_WIDTH_MM - 2 * 12;
    const usableH = A4_HEIGHT_MM - 2 * 12;
    for (const s of plan.sheets) {
      expect(rectWidth(s.rect)).toBeLessThanOrEqual(usableW);
      expect(rectHeight(s.rect)).toBeLessThanOrEqual(usableH);
    }
    const minX = Math.min(...plan.sheets.map((s) => s.rect.x0));
    const minY = Math.min(...plan.sheets.map((s) => s.rect.y0));
    const maxX = Math.max(...plan.sheets.map((s) => s.rect.x1));
    const maxY = Math.max(...plan.sheets.map((s) => s.rect.y1));
    expect([minX, minY]).toEqual([0, 0]);
    expect(maxX).toBe(plan.patternW);
    expect(maxY).toBe(plan.patternH);
  });

  it('边距过大导致可印区小于搭边时拒绝定稿并说明原因', () => {
    const out = finalizePlan({ rows: 2, cols: 2, sideMm: 50, marginMm: 101 });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toContain('安全边距');
    expect(out.reason).toContain('搭边');
  });

  it('边长非正数拒绝定稿', () => {
    const out = finalizePlan({ rows: 2, cols: 2, sideMm: 0, marginMm: 10 });
    expect(out.ok).toBe(false);
  });

  it('默认边距常量为 10mm', () => {
    expect(DEFAULT_MARGIN_MM).toBe(10);
    expect(OVERLAP_MM).toBe(10);
  });
});

describe('换边距补印', () => {
  function bigPlan(): FinalizedPlan {
    // 4×4 方布 80mm，10mm 边距定稿 => 2×2 共 4 页，每页内容约 190×190
    const out = finalizePlan({ rows: 4, cols: 4, sideMm: 80, marginMm: 10 });
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error('bigPlan 定稿失败');
    return out.value;
  }

  it('边距不变时所有页原样可印，返回同一页对象（旧邻页照用）', () => {
    const plan = bigPlan();
    const out = buildReprintPlan(plan, 10);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.items.every((i) => i.status === 'fits')).toBe(true);
    expect(out.value.items[0].sheets[0]).toBe(plan.sheets[0]);
  });

  it('边距变小仍然全部 fits，记号与比例不动', () => {
    const plan = bigPlan();
    const out = buildReprintPlan(plan, 6);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.items.every((i) => i.status === 'fits')).toBe(true);
  });

  it('边距变大放不下时按原比例拆印：原记号保留、新接边给 10mm 搭边与新记号', () => {
    const plan = bigPlan();
    // 可印区 180×267，宽 190 的页放不下 => 这些页横向拆 2 张；被底样边缘裁窄的末页仍 fits（旧邻页照用）
    const out = buildReprintPlan(plan, 15);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const split = out.value.items.filter((i) => i.status === 'split');
    expect(split.length).toBeGreaterThan(0);
    expect(out.value.items.some((i) => i.status === 'fits')).toBe(true);

    const first = split[0];
    expect(first.sheets.length).toBe(4); // 190×277 对新可印区 180×267，横纵各拆一次 => 2×2
    // 子页记录来源，id 形如 P1-1 ... P1-4
    expect(first.sheets.map((s) => s.id)).toEqual(
      Array.from({ length: 4 }, (_, k) => `${first.source.id}-${k + 1}`),
    );
    expect(first.sheets.every((s) => s.splitFrom === first.source.id)).toBe(true);

    // 拆印后仍 1:1 覆盖原页矩形
    const r = first.source.rect;
    const minX = Math.min(...first.sheets.map((s) => s.rect.x0));
    const maxX = Math.max(...first.sheets.map((s) => s.rect.x1));
    const minY = Math.min(...first.sheets.map((s) => s.rect.y0));
    const maxY = Math.max(...first.sheets.map((s) => s.rect.y1));
    expect(minX).toBe(r.x0);
    expect(maxX).toBe(r.x1);
    expect(minY).toBe(r.y0);
    expect(maxY).toBe(r.y1);
    // 横向新搭边 10mm
    const pair = first.sheets.filter((s) => s.rect.y0 === r.y0).sort((a, b) => a.rect.x0 - b.rect.x0);
    expect(pair[0].rect.x1 - pair[1].rect.x0).toBe(OVERLAP_MM);

    // 原记号（M 开头）按边段原样保留：数量与原页一致、id 一个不丢
    const keptOriginal = first.sheets
      .flatMap((s) => s.marks)
      .filter((m) => m.id.startsWith('M-'));
    expect(keptOriginal.length).toBe(first.source.marks.length);
    const srcIds = new Set(first.source.marks.map((m) => m.id));
    for (const m of keptOriginal) expect(srcIds.has(m.id)).toBe(true);

    // 新接边记号（XP1 开头）成对同号
    const newIds = new Set<string>();
    for (const s of first.sheets) {
      for (const m of s.marks) {
        if (m.id.startsWith('XP1')) newIds.add(m.id);
      }
    }
    expect(newIds.size).toBeGreaterThan(0);
    for (const id of newIds) {
      const occur = first.sheets.flatMap((s) => s.marks).filter((m) => m.id === id);
      expect(occur).toHaveLength(2);
      // 新接边纸面短码带 X 前缀（如 XV1），原记号不带
      expect(occur[0].label).toMatch(/^X[VH]\d+$/);
    }

    // 拆印子页尺寸不超过新可印区
    for (const s of first.sheets) {
      expect(rectWidth(s.rect)).toBeLessThanOrEqual(out.value.usableW);
      expect(rectHeight(s.rect)).toBeLessThanOrEqual(out.value.usableH);
    }
  });

  it('拆印排不下（边距极大）时整单拒绝并保留原底样', () => {
    const plan = bigPlan();
    const out = buildReprintPlan(plan, 101);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toContain('原底样');
  });

  it('负边距被拒绝', () => {
    const plan = bigPlan();
    expect(buildReprintPlan(plan, -1).ok).toBe(false);
    expect(tilePattern({
      widthMm: 10,
      heightMm: 10,
      seamX: [],
      seamY: [],
      marginMm: -1,
      sheetPrefix: 'P',
      markPrefix: 'M',
      labelPrefix: '',
      splitFrom: null,
    }).ok).toBe(false);
  });

  it('新拆边与原记号同坐标同边时原记号优先、不叠印', () => {
    // 手工构造：原页宽恰好等于新可印区（180mm），新拆边界落在原记号坐标上
    const plan: FinalizedPlan = {
      version: 1,
      createdAt: new Date(0).toISOString(),
      spec: { rows: 1, cols: 1, sideMm: 180, marginMm: 10 },
      patternW: 180,
      patternH: 180,
      sheets: [
        {
          id: 'P1',
          index: 1,
          rect: { x0: 0, y0: 0, x1: 180, y1: 180 },
          splitFrom: null,
          marks: [
            { id: 'M-V-180-0', label: 'V1', px: 180, py: 0, edge: 'right', join: 'v' },
            { id: 'M-V-180-180', label: 'V2', px: 180, py: 180, edge: 'right', join: 'v' },
          ],
        },
      ],
    };
    // 15mm 边距 => 可印宽 180，单页放得下（fits），不应产生重复记号
    const out = buildReprintPlan(plan, 15);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.value.items[0].status).toBe('fits');
    expect(out.value.items[0].sheets[0].marks).toHaveLength(2);

    // 再构造真正会拆且边界重合的情形：原页 190 宽，新可印 180，拆出第二张宽 20
    const plan2: FinalizedPlan = {
      ...plan,
      patternW: 190,
      sheets: [
        {
          id: 'P1',
          index: 1,
          rect: { x0: 0, y0: 0, x1: 190, y1: 180 },
          splitFrom: null,
          marks: [],
        },
      ],
    };
    const out2 = buildReprintPlan(plan2, 15);
    expect(out2.ok).toBe(true);
    if (!out2.ok) return;
    expect(out2.value.items[0].status).toBe('split');
    // 每个子页上不得有同坐标同边的重复记号
    for (const s of out2.value.items[0].sheets) {
      const keys = s.marks.map((m) => `${m.px}|${m.py}|${m.edge}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
