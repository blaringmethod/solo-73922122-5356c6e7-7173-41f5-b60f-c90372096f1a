import './style.css';
import { solve, type SolverResult } from './solver';
import {
  MAX_DIM,
  MIN_DIM,
  DEFAULT_LIMIT,
  createInitialState,
  resizeState,
  toSolverInput,
  buildSeams,
  normalizeInt,
  type AppState,
} from './model';
import { renderBoard } from './board';
import {
  DEFAULT_MARGIN_MM,
  finalizePlan,
  buildReprintPlan,
  savePlan,
  loadPlan,
  clearSavedPlan,
  rectHeight,
  rectWidth,
  type FinalizedPlan,
  type ReprintPlan,
} from './print';
import { renderPrintSheet, printSheets, clearPrintRoot, type PrintableItem } from './print-view';

const root = document.querySelector<HTMLDivElement>('#app')!;

root.innerHTML = `
  <header class="page-header">
    <h1>厚料压脚换用试算</h1>
    <p class="subtitle">在拼布图上框选一块矩形区域，计算只放宽框内布角时所需的最小层数上限，并给出一份全图缝份熨向。框外仍按普通压脚上限执行。</p>
  </header>

  <section class="toolbar" aria-label="全局参数">
    <label>行数
      <input id="rows-input" type="number" min="${MIN_DIM}" max="${MAX_DIM}" />
    </label>
    <label>列数
      <input id="cols-input" type="number" min="${MIN_DIM}" max="${MAX_DIM}" />
    </label>
    <label>普通压脚层数上限
      <input id="limit-input" type="number" min="0" />
    </label>
    <button id="clear-frame-btn" type="button">清除框选</button>
    <button id="reset-btn" type="button" class="ghost">全部重置</button>
  </section>

  <main class="layout">
    <section class="board-card">
      <div class="board-hint">
        按住布片拖动可框选矩形（再拖一次即重选）；点击缝份线可在右侧登记压线朝向与层数。
        角标为该布角最终层数，<b>绿</b>＝达标，<b>红</b>＝超上限。
      </div>
      <div id="board-wrap" class="board-wrap"></div>
      <div id="seam-panel" class="seam-panel" hidden>
        <div class="seam-panel-head">
          <span id="seam-panel-title"></span>
          <button id="seam-panel-close" type="button" class="ghost small">关闭</button>
        </div>
        <label>缝份层数
          <input id="seam-allowance" type="number" min="0" />
        </label>
        <fieldset class="dir-group">
          <legend>压线登记（登记后不能翻熨）</legend>
          <label><input type="radio" name="seam-fixed" value="a" /> <span id="seam-dir-a"></span></label>
          <label><input type="radio" name="seam-fixed" value="b" /> <span id="seam-dir-b"></span></label>
          <label><input type="radio" name="seam-fixed" value="" /> 未登记（可翻熨）</label>
        </fieldset>
      </div>
    </section>

    <aside class="side-card">
      <h2>试算结果</h2>
      <div id="result-panel"></div>
      <h2>布片原层数</h2>
      <div id="base-panel" class="base-panel"></div>
    </aside>
  </main>

  <footer class="page-footer">
    规则：缝份倒向哪片，就在接缝两端给那片的两个布角各加该缝份的层数；已压线缝份朝向锁定。
  </footer>

  <section class="print-card" aria-label="底样打印与选页补印">
    <h2>拼布页 1:1 打印 · 选页补印</h2>
    <p class="print-tip">
      A4 竖版按 1:1 打印布片编号与接缝线；四周留安全边距（初版 10 mm），相邻页留 10 mm 搭边并印同号对位记号，按记号对齐接回。
      定稿后改棋盘不影响已定稿的页；换边距后放不下的页单独拆印，旧邻页照用。
    </p>

    <div class="print-form">
      <label>方布边长（毫米）
        <input id="side-input" type="number" min="1" step="1" value="50" />
      </label>
      <label>安全边距（毫米）
        <input id="margin-input" type="number" min="0" step="1" value="${DEFAULT_MARGIN_MM}" />
      </label>
      <button id="finalize-btn" type="button">按当前棋盘定稿并分页</button>
      <span id="finalize-msg" class="print-msg"></span>
    </div>

    <div id="plan-panel" class="plan-panel" hidden>
      <div class="plan-head">
        <div id="plan-meta" class="plan-meta"></div>
        <div class="plan-actions">
          <button id="print-all-btn" type="button">打印整套定稿</button>
          <button id="clear-plan-btn" type="button" class="ghost small">删除定稿</button>
        </div>
      </div>
      <div id="plan-sheets" class="plan-sheets"></div>

      <div class="reprint-block">
        <h3>选页补印 / 换边距拆印</h3>
        <div class="print-form">
          <label>补印安全边距（毫米）
            <input id="reprint-margin-input" type="number" min="0" step="1" value="${DEFAULT_MARGIN_MM}" />
          </label>
          <button id="reprint-check-btn" type="button" class="ghost">按新边距检查各页</button>
          <button id="reprint-all-btn" type="button">补印全部页（新边距）</button>
        </div>
        <div id="reprint-msg" class="print-msg"></div>
        <div id="reprint-list" class="reprint-list"></div>
      </div>
    </div>
  </section>
`;

let state: AppState = createInitialState(2, 2);
let result: SolverResult = solve(toSolverInput(state));
let selectedSeamId: number | null = null;
let plan: FinalizedPlan | null = loadPlan();
let reprint: ReprintPlan | null = null;

const rowsInput = document.querySelector<HTMLInputElement>('#rows-input')!;
const colsInput = document.querySelector<HTMLInputElement>('#cols-input')!;
const limitInput = document.querySelector<HTMLInputElement>('#limit-input')!;
const boardWrap = document.querySelector<HTMLDivElement>('#board-wrap')!;
const resultPanel = document.querySelector<HTMLDivElement>('#result-panel')!;
const basePanel = document.querySelector<HTMLDivElement>('#base-panel')!;
const seamPanel = document.querySelector<HTMLDivElement>('#seam-panel')!;
const sideInput = document.querySelector<HTMLInputElement>('#side-input')!;
const marginInput = document.querySelector<HTMLInputElement>('#margin-input')!;
const finalizeMsg = document.querySelector<HTMLSpanElement>('#finalize-msg')!;
const planPanel = document.querySelector<HTMLDivElement>('#plan-panel')!;
const planMeta = document.querySelector<HTMLDivElement>('#plan-meta')!;
const planSheets = document.querySelector<HTMLDivElement>('#plan-sheets')!;
const reprintMarginInput = document.querySelector<HTMLInputElement>('#reprint-margin-input')!;
const reprintMsg = document.querySelector<HTMLDivElement>('#reprint-msg')!;
const reprintList = document.querySelector<HTMLDivElement>('#reprint-list')!;

function recompute(): void {
  result = solve(toSolverInput(state));
}

const boardCallbacks = {
  onFrameDrag: (r0: number, c0: number, r1: number, c1: number) => {
    state.frame = { r0, c0, r1, c1 };
    recompute();
    renderBoard(boardWrap, state, result, boardCallbacks);
    renderResult();
  },
  onSeamClick: (id: number) => {
    selectedSeamId = id;
    renderSeamPanel();
  },
};

function fullRender(): void {
  rowsInput.value = String(state.rows);
  colsInput.value = String(state.cols);
  limitInput.value = String(state.normalLimit);
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderBasePanel();
  renderResult();
  renderSeamPanel();
  renderPlanPanel();
}

function renderResult(): void {
  if (!result.feasible) {
    resultPanel.innerHTML = `
      <div class="result-bad">
        <b>无解</b>
        <p>${result.reason ?? '当前参数下不存在可行熨向。'}</p>
        <p class="muted">旧排法已撤下；布片数据、压线登记与框选均保留，调整后自动重算。</p>
      </div>`;
    return;
  }

  const frameBlock =
    result.minInnerLimit === null
      ? `<div class="kv"><span>放宽框</span><b>未选择</b></div>
         <div class="kv"><span>全图最大布角层数</span><b>${result.maxOutsideCorner ?? 0}</b> ≤ 普通上限 ${result.normalLimit}</div>`
      : `<div class="kv"><span>框内最小层数上限</span><b class="big">${result.minInnerLimit}</b></div>
         <div class="kv"><span>框内实际最大布角</span><b>${result.maxFrameCorner ?? 0}</b></div>
         <div class="kv"><span>框外最大布角 / 普通上限</span><b>${result.maxOutsideCorner ?? 0}</b> / ${result.normalLimit}</div>`;

  const seamRows = result.seams
    .map((s) => {
      const dirText = s.dir === 'a' ? `片 ${s.a + 1}` : `片 ${s.b + 1}`;
      return `<tr class="${s.fixed ? 'fixed-row' : ''}">
        <td>缝 ${s.id + 1}</td>
        <td>片 ${s.a + 1} ↔ 片 ${s.b + 1}</td>
        <td>倒向 ${dirText}</td>
        <td>${s.fixed ? '🔒 已压线' : '可翻熨'}</td>
      </tr>`;
    })
    .join('');

  resultPanel.innerHTML = `
    <div class="result-ok">
      <b>可行</b>
      ${frameBlock}
    </div>
    <div class="table-scroll">
      <table class="seam-table">
        <thead><tr><th>缝份</th><th>相邻布片</th><th>熨向</th><th>状态</th></tr></thead>
        <tbody>${seamRows}</tbody>
      </table>
    </div>`;
}

function renderBasePanel(): void {
  basePanel.innerHTML = '';
  for (let r = 0; r < state.rows; r++) {
    for (let c = 0; c < state.cols; c++) {
      const idx = r * state.cols + c;
      const wrap = document.createElement('label');
      wrap.className = 'base-input';
      wrap.innerHTML = `<span>片 ${idx + 1}</span>`;
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.value = String(state.baseLayers[idx]);
      input.addEventListener('change', () => {
        state.baseLayers[idx] = normalizeInt(input.value, state.baseLayers[idx]);
        input.value = String(state.baseLayers[idx]);
        recompute();
        renderBoard(boardWrap, state, result, boardCallbacks);
        renderResult();
      });
      wrap.appendChild(input);
      basePanel.appendChild(wrap);
    }
  }
}

function renderSeamPanel(): void {
  if (selectedSeamId === null) {
    seamPanel.hidden = true;
    return;
  }
  const seam = buildSeams(state.rows, state.cols).find((s) => s.id === selectedSeamId);
  if (!seam) {
    selectedSeamId = null;
    seamPanel.hidden = true;
    return;
  }
  seamPanel.hidden = false;
  document.querySelector<HTMLSpanElement>('#seam-panel-title')!.textContent =
    `缝 ${seam.id + 1}：片 ${seam.a + 1} ↔ 片 ${seam.b + 1}`;
  document.querySelector<HTMLSpanElement>('#seam-dir-a')!.textContent = `倒向片 ${seam.a + 1}`;
  document.querySelector<HTMLSpanElement>('#seam-dir-b')!.textContent = `倒向片 ${seam.b + 1}`;

  const allowanceInput = document.querySelector<HTMLInputElement>('#seam-allowance')!;
  allowanceInput.value = String(state.seamAllowances[seam.id] ?? 1);

  const fixed = state.seamFixed[seam.id] ?? null;
  const radios = document.querySelectorAll<HTMLInputElement>('input[name="seam-fixed"]');
  radios.forEach((radio) => {
    radio.checked = radio.value === (fixed ?? '');
  });
}

// ---- 打印：定稿、选页补印、换边距拆印 ----

function planFooter(p: FinalizedPlan): string {
  return `定稿${p.spec.rows}×${p.spec.cols} · ${p.spec.sideMm}mm/片 · 1:1 · 搭边10mm按同号接回`;
}

function reprintFooter(marginMm: number): string {
  return `补印 · 1:1 · 边距${marginMm}mm · 搭边10mm按同号接回`;
}

function runPrint(items: PrintableItem[]): void {
  if (!plan || items.length === 0) return;
  printSheets(plan, items);
  // 打印预览关闭后回收打印节点，恢复屏幕视图
  const cleanup = () => {
    clearPrintRoot();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.setTimeout(cleanup, 60_000);
}

function renderPlanPanel(): void {
  const current = plan;
  if (!current) {
    planPanel.hidden = true;
    return;
  }
  planPanel.hidden = false;
  const sameBoard = current.spec.rows === state.rows && current.spec.cols === state.cols;
  const boardWarn = sameBoard
    ? ''
    : `<div class="plan-warn">当前棋盘已改为 ${state.rows}×${state.cols}，定稿仍是 ${current.spec.rows}×${current.spec.cols}（${current.sheets.length} 页）。定稿页不受影响，仍可逐页补印；如需按新棋盘出图请重新定稿。</div>`;
  const created = new Date(current.createdAt).toLocaleString('zh-CN', { hour12: false });
  planMeta.innerHTML = `
    <div><b>定稿规格：</b>${current.spec.rows} 行 × ${current.spec.cols} 列，方布边长 ${current.spec.sideMm} mm，安全边距 ${current.spec.marginMm} mm</div>
    <div class="muted">底样 ${current.patternW} × ${current.patternH} mm，共 ${current.sheets.length} 页 A4 竖版 · 定稿时间 ${created}</div>
    ${boardWarn}`;

  planSheets.innerHTML = '';
  for (const sheet of current.sheets) {
    const card = document.createElement('div');
    card.className = 'sheet-card';
    const preview = document.createElement('div');
    preview.className = 'sheet-preview';
    preview.appendChild(
      renderPrintSheet({ sheet, plan: current, marginMm: current.spec.marginMm, footerText: planFooter(current) }),
    );
    const info = document.createElement('div');
    info.className = 'sheet-info';
    const markCount = sheet.marks.length;
    info.innerHTML = `
      <b>${sheet.id}</b>
      <span class="muted">内容 ${rectWidth(sheet.rect)} × ${rectHeight(sheet.rect)} mm</span>
      <span class="muted">对位记号 ${markCount} 个</span>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'small';
    btn.textContent = '补印本页';
    btn.addEventListener('click', () => {
      runPrint([{ sheet, marginMm: current.spec.marginMm, footerText: planFooter(current) }]);
    });
    info.appendChild(btn);
    card.appendChild(preview);
    card.appendChild(info);
    planSheets.appendChild(card);
  }
}

function renderReprintList(): void {
  reprintList.innerHTML = '';
  reprintMsg.textContent = '';
  const currentPlan = plan;
  const currentReprint = reprint;
  if (!currentPlan || !currentReprint) return;

  const splitCount = currentReprint.items.filter((i) => i.status === 'split').length;
  const infeasible = currentReprint.items.filter((i) => i.status === 'infeasible');
  if (splitCount === 0 && infeasible.length === 0) {
    reprintMsg.textContent = `新边距 ${currentReprint.marginMm} mm 下所有原页都放得下，原页照用即可（比例与对位记号不变，旧邻页继续可用）。`;
    reprintMsg.className = 'print-msg ok';
  } else if (infeasible.length === 0) {
    reprintMsg.textContent = `${splitCount} 页在新可印区（${currentReprint.usableW} × ${currentReprint.usableH} mm）放不下，已按原比例拆印；原对位记号保留，新接边另给 10 mm 搭边与新记号。`;
    reprintMsg.className = 'print-msg warn';
  } else {
    reprintMsg.textContent = `${splitCount} 页已拆印；另有 ${infeasible.length} 页排不下（见下方原因），这些页保持原样、原底样继续可用。`;
    reprintMsg.className = 'print-msg bad';
  }

  for (const item of currentReprint.items) {
    const row = document.createElement('div');
    row.className = `reprint-item status-${item.status}`;
    const head = document.createElement('div');
    head.className = 'reprint-head';
    const statusText =
      item.status === 'fits' ? '原样可印' : item.status === 'split' ? `拆成 ${item.sheets.length} 张` : '排不下';
    head.innerHTML = `<b>${item.source.id}</b><span class="reprint-status">${statusText}</span>`;
    if (item.reason) {
      const reason = document.createElement('p');
      reason.className = 'reprint-reason';
      reason.textContent = item.reason;
      head.appendChild(reason);
    }
    row.appendChild(head);

    if (item.status !== 'infeasible') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'small';
      btn.textContent = item.status === 'split' ? `补印拆分页（${item.sheets.length} 张）` : '补印本页';
      btn.addEventListener('click', () => {
        runPrint(
          item.sheets.map((s) => ({
            sheet: s,
            marginMm: currentReprint.marginMm,
            footerText: reprintFooter(currentReprint.marginMm),
          })),
        );
      });
      head.appendChild(btn);
    }

    const previews = document.createElement('div');
    previews.className = 'reprint-previews';
    for (const s of item.sheets) {
      const wrap = document.createElement('div');
      wrap.className = 'sheet-preview mini';
      wrap.appendChild(
        renderPrintSheet({
          sheet: s,
          plan: currentPlan,
          marginMm: item.status === 'fits' ? currentPlan.spec.marginMm : currentReprint.marginMm,
          footerText:
            item.status === 'fits'
              ? planFooter(currentPlan)
              : reprintFooter(currentReprint.marginMm),
        }),
      );
      previews.appendChild(wrap);
    }
    row.appendChild(previews);
    reprintList.appendChild(row);
  }
}

// ---- 事件绑定 ----

rowsInput.addEventListener('change', () => {
  const n = Math.max(MIN_DIM, Math.min(MAX_DIM, normalizeInt(rowsInput.value, state.rows)));
  state = resizeState(state, n, state.cols);
  selectedSeamId = null;
  recompute();
  fullRender();
});

colsInput.addEventListener('change', () => {
  const n = Math.max(MIN_DIM, Math.min(MAX_DIM, normalizeInt(colsInput.value, state.cols)));
  state = resizeState(state, state.rows, n);
  selectedSeamId = null;
  recompute();
  fullRender();
});

limitInput.addEventListener('change', () => {
  state.normalLimit = Math.max(0, normalizeInt(limitInput.value, DEFAULT_LIMIT));
  limitInput.value = String(state.normalLimit);
  recompute();
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderResult();
});

document.querySelector<HTMLButtonElement>('#clear-frame-btn')!.addEventListener('click', () => {
  state.frame = null;
  recompute();
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderResult();
});

document.querySelector<HTMLButtonElement>('#reset-btn')!.addEventListener('click', () => {
  state = createInitialState(state.rows, state.cols);
  selectedSeamId = null;
  recompute();
  fullRender();
});

document.querySelector<HTMLButtonElement>('#seam-panel-close')!.addEventListener('click', () => {
  selectedSeamId = null;
  renderSeamPanel();
});

document.querySelector<HTMLInputElement>('#seam-allowance')!.addEventListener('change', (e) => {
  if (selectedSeamId === null) return;
  const input = e.target as HTMLInputElement;
  const v = Math.max(0, normalizeInt(input.value, state.seamAllowances[selectedSeamId] ?? 1));
  state.seamAllowances[selectedSeamId] = v;
  input.value = String(v);
  recompute();
  renderBoard(boardWrap, state, result, boardCallbacks);
  renderResult();
});

document.querySelectorAll<HTMLInputElement>('input[name="seam-fixed"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    if (selectedSeamId === null) return;
    const value = radio.value;
    state.seamFixed[selectedSeamId] = value === 'a' || value === 'b' ? value : null;
    recompute();
    // 登记变化后保留框选，按实况更新结果
    renderBoard(boardWrap, state, result, boardCallbacks);
    renderResult();
  });
});

// ---- 打印事件 ----

document.querySelector<HTMLButtonElement>('#finalize-btn')!.addEventListener('click', () => {
  const sideMm = Math.max(1, normalizeInt(sideInput.value, 50));
  const marginMm = Math.max(0, normalizeInt(marginInput.value, DEFAULT_MARGIN_MM));
  sideInput.value = String(sideMm);
  marginInput.value = String(marginMm);
  const out = finalizePlan({ rows: state.rows, cols: state.cols, sideMm, marginMm });
  if (!out.ok) {
    finalizeMsg.textContent = `无法定稿：${out.reason}`;
    finalizeMsg.className = 'print-msg bad';
    return;
  }
  plan = out.value;
  reprint = null;
  reprintMarginInput.value = String(marginMm);
  savePlan(plan);
  finalizeMsg.textContent = `已定稿 ${plan.sheets.length} 页 A4，可逐页补印。`;
  finalizeMsg.className = 'print-msg ok';
  renderPlanPanel();
  renderReprintList();
});

document.querySelector<HTMLButtonElement>('#print-all-btn')!.addEventListener('click', () => {
  const current = plan;
  if (!current) return;
  runPrint(
    current.sheets.map((s) => ({ sheet: s, marginMm: current.spec.marginMm, footerText: planFooter(current) })),
  );
});

document.querySelector<HTMLButtonElement>('#clear-plan-btn')!.addEventListener('click', () => {
  plan = null;
  reprint = null;
  clearSavedPlan();
  finalizeMsg.textContent = '已定稿计划已删除，原棋盘数据不受影响。';
  finalizeMsg.className = 'print-msg';
  renderPlanPanel();
  renderReprintList();
});

document.querySelector<HTMLButtonElement>('#reprint-check-btn')!.addEventListener('click', () => {
  if (!plan) return;
  const marginMm = Math.max(0, normalizeInt(reprintMarginInput.value, plan.spec.marginMm));
  reprintMarginInput.value = String(marginMm);
  const out = buildReprintPlan(plan, marginMm);
  if (!out.ok) {
    reprint = null;
    renderReprintList();
    reprintMsg.textContent = out.reason;
    reprintMsg.className = 'print-msg bad';
    return;
  }
  reprint = out.value;
  renderReprintList();
});

document.querySelector<HTMLButtonElement>('#reprint-all-btn')!.addEventListener('click', () => {
  if (!plan) return;
  const marginMm = Math.max(0, normalizeInt(reprintMarginInput.value, plan.spec.marginMm));
  reprintMarginInput.value = String(marginMm);
  const out = buildReprintPlan(plan, marginMm);
  if (!out.ok) {
    reprint = null;
    renderReprintList();
    reprintMsg.textContent = out.reason;
    reprintMsg.className = 'print-msg bad';
    return;
  }
  reprint = out.value;
  renderReprintList();
  const printable: PrintableItem[] = [];
  for (const item of reprint.items) {
    if (item.status === 'infeasible') continue; // 排不下的页不进打印队列，原底样继续可用
    const m = item.status === 'fits' ? plan.spec.marginMm : reprint.marginMm;
    for (const s of item.sheets) {
      printable.push({
        sheet: s,
        marginMm: m,
        footerText: item.status === 'fits' ? planFooter(plan) : reprintFooter(reprint.marginMm),
      });
    }
  }
  runPrint(printable);
});

fullRender();
renderReprintList();
