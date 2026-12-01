// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div><div id="print-root" data-active="0"></div>';
  await import('./main');
});

beforeEach(() => {
  localStorage.clear();
});

function fireChange(el: HTMLInputElement): void {
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('底样打印与选页补印', () => {
  it('按当前棋盘定稿后出现逐页补印卡片与预览', () => {
    const side = document.querySelector<HTMLInputElement>('#side-input')!;
    side.value = '50';
    document.querySelector<HTMLButtonElement>('#finalize-btn')!.click();

    const panel = document.querySelector<HTMLDivElement>('#plan-panel')!;
    expect(panel.hidden).toBe(false);
    // 2×2、50mm => 100×100，单页
    const cards = document.querySelectorAll('.sheet-card');
    expect(cards.length).toBe(1);
    expect(panel.textContent).toContain('P1');
    // 预览是毫米坐标 SVG
    const svg = panel.querySelector('svg.print-sheet-svg')!;
    expect(svg.getAttribute('width')).toBe('210');
    expect(svg.textContent).toContain('片1');
    expect(svg.textContent).toContain('50mm');
    // 接缝线存在（2×2 各一条）
    expect(svg.querySelectorAll('.seam-print').length).toBe(2);
    // 定稿已持久化
    expect(localStorage.getItem('quilt-print-plan-v1')).not.toBeNull();
  });

  it('定稿后改棋盘：定稿仍在并出现棋盘已改提示，仍可补印原页', () => {
    const cols = document.querySelector<HTMLInputElement>('#cols-input')!;
    cols.value = '3';
    fireChange(cols);

    const panel = document.querySelector<HTMLDivElement>('#plan-panel')!;
    expect(panel.hidden).toBe(false);
    const warn = panel.querySelector('.plan-warn')!;
    expect(warn.textContent).toContain('2×2');
    expect(warn.textContent).toContain('2×3');
    // 定稿页仍是原来的 1 页
    expect(document.querySelectorAll('.sheet-card').length).toBe(1);
    // 补印按钮可点
    const btn = panel.querySelector<HTMLButtonElement>('.sheet-info button')!;
    expect(btn.textContent).toContain('补印本页');
    btn.click();
    const printRoot = document.querySelector<HTMLDivElement>('#print-root')!;
    expect(printRoot.getAttribute('data-active')).toBe('1');
    expect(printRoot.querySelectorAll('.print-page').length).toBe(1);
    // 打印页是 A4 竖版尺寸
    const page = printRoot.querySelector<SVGSVGElement>('.print-sheet-svg')!;
    expect(page.getAttribute('height')).toBe('297');
  });

  it('换大边距触发拆印：出现拆分页、原因提示与新记号，原底样不丢', () => {
    // 先做一个会多页的定稿：4×4、80mm => 2×2 四页
    const rows = document.querySelector<HTMLInputElement>('#rows-input')!;
    const cols = document.querySelector<HTMLInputElement>('#cols-input')!;
    rows.value = '4';
    fireChange(rows);
    cols.value = '4';
    fireChange(cols);
    const side = document.querySelector<HTMLInputElement>('#side-input')!;
    side.value = '80';
    fireChange(side);
    document.querySelector<HTMLButtonElement>('#finalize-btn')!.click();
    expect(document.querySelectorAll('.sheet-card').length).toBe(4);

    const margin = document.querySelector<HTMLInputElement>('#reprint-margin-input')!;
    margin.value = '15';
    fireChange(margin);
    document.querySelector<HTMLButtonElement>('#reprint-check-btn')!.click();

    const list = document.querySelector<HTMLDivElement>('#reprint-list')!;
    const items = list.querySelectorAll('.reprint-item');
    expect(items.length).toBe(4);
    // 宽 190mm 的页需拆印，被底样边缘裁窄的页仍原样可印（旧邻页照用）
    expect(list.querySelectorAll('.reprint-item.status-split').length).toBeGreaterThan(0);
    expect(list.querySelectorAll('.reprint-item.status-fits').length).toBeGreaterThan(0);
    const msg = document.querySelector<HTMLDivElement>('#reprint-msg')!;
    expect(msg.textContent).toContain('拆印');
    // 子页 id P1-1 / P1-2，且带新接边记号
    expect(list.textContent).toContain('P1-1');
    const newMarks = list.querySelectorAll('.reg-label');
    expect(newMarks.length).toBeGreaterThan(0);
    // 原定稿卡片仍在，原底样继续可用
    expect(document.querySelectorAll('.sheet-card').length).toBe(4);
  });

  it('边距极大排不下时说明原因，且不进拆分队列', () => {
    const margin = document.querySelector<HTMLInputElement>('#reprint-margin-input')!;
    margin.value = '101';
    fireChange(margin);
    document.querySelector<HTMLButtonElement>('#reprint-check-btn')!.click();
    const msg = document.querySelector<HTMLDivElement>('#reprint-msg')!;
    expect(msg.textContent).toContain('排不下');
    expect(msg.textContent).toContain('原底样');
    expect(document.querySelectorAll('.reprint-item').length).toBe(0);
  });
});
