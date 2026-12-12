// 一覧の表を、Excel のようにドラッグで選んでコピーできるようにする(2026-12-12)。
//  ・セルをドラッグ … 範囲を選ぶ / Shift を押しながら押す … そこまで広げる
//  ・見出しを押す(ドラッグ) … その列を全部選ぶ
//  ・Ctrl+C か、下に出る「コピー」ボタン … コピー / Esc … 選ぶのをやめる
// 対象は class="copy-table" を付けた表。閲覧のみでも使える。
// セルの中の印(「外字あり」など)を入れたくないときは、セルに data-copy="入れたい文字" を付ける。
// コピーしない列は、見出しに data-nocopy を付ける(「操作」の列)。
(function () {
  "use strict";

  let sel = null;       // { table, r1, c1, r2, c2 } r1・c1 が始めのセル、r2・c2 が終わりのセル
  let dragging = null;  // null / "cell" / "head"
  let marked = [];      // 色を付けているセル
  let mouse = { x: 0, y: 0 };
  let scrollTimer = null;

  // ---------- 下に出る帯 ----------
  const bar = document.createElement("div");
  bar.className = "copy-bar";
  bar.hidden = true;
  bar.innerHTML = '<span class="copy-bar-text" role="status"></span>'
    + '<button type="button" class="btn btn-primary btn-small">コピー</button>'
    + '<button type="button" class="btn btn-small">やめる</button>';
  document.body.appendChild(bar);
  const barText = bar.querySelector("span");
  const [btnCopy, btnCancel] = bar.querySelectorAll("button");

  // ---------- 選ぶ ----------
  const headCells = (table) => Array.from(table.tHead.rows[0].cells);
  const bodyRows = (table) => Array.from(table.tBodies[0].rows);
  /** コピーできる列の数(「操作」は一番右にあるので、その手前まで) */
  function columnCount(table) {
    const heads = headCells(table);
    const i = heads.findIndex((th) => th.hasAttribute("data-nocopy"));
    return i < 0 ? heads.length : i;
  }

  function range() {
    return {
      top: Math.min(sel.r1, sel.r2), bottom: Math.max(sel.r1, sel.r2),
      left: Math.min(sel.c1, sel.c2), right: Math.max(sel.c1, sel.c2),
    };
  }

  function paint() {
    for (const c of marked) c.classList.remove("cell-selected");
    marked = [];
    bar.hidden = !sel;
    if (!sel) return;
    const { top, bottom, left, right } = range();
    const rows = bodyRows(sel.table);
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        const cell = rows[r] && rows[r].cells[c];
        if (cell) { cell.classList.add("cell-selected"); marked.push(cell); }
      }
    }
    barText.textContent = `${bottom - top + 1}行 × ${right - left + 1}列を選んでいます(Ctrl+C でもコピーできます)`;
  }

  function clear() {
    sel = null;
    stopDrag();
    paint();
  }

  /** その場所のセルを { table, kind, r, c } で返す。コピーできない場所なら null */
  function locate(el) {
    const cell = el && el.closest ? el.closest("td, th") : null;
    const table = cell && cell.closest("table.copy-table");
    if (!table || !table.tHead || !table.tBodies.length) return null;
    if (cell.cellIndex >= columnCount(table)) return null;
    const head = cell.parentNode.parentNode === table.tHead;
    return { table, kind: head ? "head" : "cell", r: head ? 0 : cell.parentNode.sectionRowIndex, c: cell.cellIndex };
  }

  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || bar.contains(e.target)) return;
    const at = e.target.closest("button, a, input, select") ? null : locate(e.target);
    if (!at) {
      // スクロールバーを動かしただけのときは、選んだままにする
      if (sel && !e.target.matches(".scroll-x, .scroll-x-top")) clear();
      return;
    }
    // 編集中の役割分担の表は、行を押すと編集画面が開くので、選ぶ動きはしない
    if (document.body.classList.contains("edit-mode") && e.target.closest("[data-node-id]")) return;
    const count = bodyRows(at.table).length;
    if (!count) return;
    e.preventDefault(); // ふつうの文字の選択(ボタンの文字なども入ってしまう)をさせない
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    window.getSelection().removeAllRanges();
    const extend = e.shiftKey && sel && sel.table === at.table;
    if (at.kind === "head") {
      sel = { table: at.table, r1: 0, r2: count - 1, c1: extend ? sel.c1 : at.c, c2: at.c };
    } else {
      sel = extend ? { ...sel, r2: at.r, c2: at.c } : { table: at.table, r1: at.r, c1: at.c, r2: at.r, c2: at.c };
    }
    dragging = at.kind;
    bar.classList.add("dragging"); // ドラッグの間は、帯の下のセルも選べるようにする
    mouse = { x: e.clientX, y: e.clientY };
    scrollTimer = scrollTimer || setInterval(autoScroll, 50);
    paint();
  });

  function moveTo(x, y) {
    const at = locate(document.elementFromPoint(x, y));
    if (!at || at.table !== sel.table) return;
    // 見出しの上まで動かしたときは、行はそのままにして列だけ動かす
    const r = dragging === "head" || at.kind === "head" ? sel.r2 : at.r;
    if (r === sel.r2 && at.c === sel.c2) return;
    sel.r2 = r;
    sel.c2 = at.c;
    paint();
  }

  document.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    if (!(e.buttons & 1)) { stopDrag(); return; } // 画面の外でボタンを離したとき
    mouse = { x: e.clientX, y: e.clientY };
    moveTo(mouse.x, mouse.y);
  });

  /** 枠の端までドラッグしたら、表を自動でスクロールする(画面に入りきらない人数でも一度に選べるように) */
  function autoScroll() {
    const wrap = sel && sel.table.closest(".scroll-x");
    if (!dragging || !wrap) return;
    const b = wrap.getBoundingClientRect();
    const EDGE = 24;
    const dy = dragging === "head" ? 0 : mouse.y > b.bottom - EDGE ? 30 : mouse.y < b.top + EDGE ? -30 : 0;
    const dx = mouse.x > b.right - EDGE ? 30 : mouse.x < b.left + EDGE ? -30 : 0;
    if (!dx && !dy) return;
    const before = [wrap.scrollLeft, wrap.scrollTop];
    wrap.scrollBy(dx, dy);
    if (before[0] === wrap.scrollLeft && before[1] === wrap.scrollTop) return;
    const headHeight = sel.table.tHead.offsetHeight;
    moveTo(
      Math.min(Math.max(mouse.x, b.left + 4), b.right - EDGE),
      dy < 0 ? b.top + headHeight + 6 : Math.min(Math.max(mouse.y, b.top + 4), b.bottom - EDGE),
    );
  }

  function stopDrag() {
    dragging = null;
    bar.classList.remove("dragging");
    clearInterval(scrollTimer);
    scrollTimer = null;
  }
  document.addEventListener("mouseup", stopDrag);

  /** 検索欄の中や、ほかの場所の文字を選んでいるときは、ふつうのコピーのままにする */
  function usesNormalCopy() {
    const el = document.activeElement;
    return Boolean(el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) || !window.getSelection().isCollapsed;
  }

  document.addEventListener("keydown", (e) => {
    if (!sel) return;
    if (e.key === "Escape") clear();
    // 文字を何も選んでいないと、Ctrl+C を押してもブラウザがコピーの処理を始めないことがあるので、自分で始める
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c" && !usesNormalCopy()) {
      e.preventDefault();
      copy();
    }
  });
  btnCancel.addEventListener("click", clear);

  // 検索・絞り込み・画面の切り替えなどで表が作り直されたら、選んだ場所がずれるのでやめる
  new MutationObserver(() => {
    if (sel && (!sel.table.isConnected || !sel.table.getClientRects().length || marked.some((c) => !c.isConnected))) clear();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });

  // ---------- コピー ----------
  function cellText(cell) {
    const v = cell.dataset.copy !== undefined ? cell.dataset.copy : cell.textContent;
    return v.replace(/\s*[\r\n\t]+\s*/g, " ").trim(); // 改行やタブがあると、貼り付けたときにセルがずれる
  }

  /** Excel が勝手に書きかえてしまう文字か(先頭の 0 が消える・「1-2」が日付になる・長い数字が丸められる) */
  function needsTextFormat(v) {
    return /^0\d+$/.test(v) || /^\d{12,}$/.test(v) || /^\d{1,4}[-/]\d{1,2}([-/]\d{1,4})?$/.test(v);
  }

  const esc = (v) => v.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

  function selectedValues() {
    const { top, bottom, left, right } = range();
    return bodyRows(sel.table).slice(top, bottom + 1)
      .map((tr) => Array.from(tr.cells).slice(left, right + 1).map(cellText));
  }

  document.addEventListener("copy", (e) => {
    if (!sel || usesNormalCopy()) return;
    const values = selectedValues();
    e.clipboardData.setData("text/plain", values.map((r) => r.join("\t")).join("\r\n"));
    // ふだんは文字だけを渡す(貼り付け先の罫線や文字の大きさを変えないため)。
    // Excel が書きかえてしまう値があるときだけ、「文字列」の指定を付けた表の形も渡す。
    if (values.some((r) => r.some(needsTextFormat))) {
      e.clipboardData.setData("text/html", `<table>${values.map((r) => `<tr>${r.map((v) =>
        `<td${needsTextFormat(v) ? " style=\"mso-number-format:'\\@'\"" : ""}>${esc(v)}</td>`).join("")}</tr>`).join("")}</table>`);
    }
    e.preventDefault();
    barText.textContent = `${values.length}行 × ${values[0].length}列をコピーしました。Excel などで Ctrl+V を押すと貼り付けられます`;
  });

  // navigator.clipboard は、共有サーバーのファイルを直接開いたときに使えないことがあるので、execCommand を使う
  function copy() {
    if (!document.execCommand("copy")) barText.textContent = "コピーできませんでした。もう一度「コピー」を押してください";
  }
  btnCopy.addEventListener("click", () => { btnCopy.blur(); copy(); });
})();
