// 「項目を選んで書き出し」(2026-12-12)。「Excel・CSV ▼」から開く。
// 載せる項目・順番・見出しをその都度選び、コピーか Excel で出す(特定のサービスの形には合わせない。2026-12-12 ユーザー)。
// 学籍番号(年・組・番号の4桁)は進級・クラス替えで変わるので、ほかのサービスの年度更新で「去年の 1203 は、今年の何番か」が要る。
// 前の年度のファイル(または選んだバックアップ)と今の名簿を比べて「旧学籍番号」も載せられる。
// 旧番号をデータに書き足すのではなく、ファイルどうしを比べるので、年度の途中のクラス替えでも使える。
// 同じ生徒かは生徒管理番号で見分ける。番号がない古いファイルは、アプリの中の id で見分ける(id は年度のファイルに引き継がれる)。
// パスワードは、項目に足すときに確認を出し、次に開いたときは外れている。ここでは名簿を書き換えない。
(function () {
  "use strict";

  const A = window.AccountManager;
  const N = window.StudentNumber;
  const F = window.Family;
  const $ = (id) => document.getElementById(id);
  const esc = A.escapeHtml;
  const enrolled = (s) => !s.status || s.status === "在籍";
  const KINDS = ["在校", "新しく入った", "卒業", "転出など"];

  let before = null; // { students, label } 比べる前の名簿

  /** 前と今を比べて、1人1行の対応を作る */
  function compare(oldStudents, newStudents) {
    const byNo = new Map(oldStudents.filter((s) => s.manageNo).map((s) => [s.manageNo, s]));
    const byId = new Map(oldStudents.map((s) => [s.id, s]));
    const used = new Set();
    const rows = [];
    for (const now of newStudents) {
      let old = now.manageNo ? byNo.get(now.manageNo) : null;
      if (!old) {
        const c = byId.get(now.id);
        // 両方に生徒管理番号があって違うなら、別の生徒
        if (c && !(c.manageNo && now.manageNo)) old = c;
      }
      if (old) used.add(old);
      const was = Boolean(old && enrolled(old));
      if (!was && !enrolled(now)) continue; // 前からいない生徒
      rows.push({ kind: !enrolled(now) ? (now.status === "卒業" ? "卒業" : "転出など") : was ? "在校" : "新しく入った", old: was ? old : null, now: enrolled(now) ? now : null, info: now });
    }
    for (const old of oldStudents) if (enrolled(old) && !used.has(old)) rows.push({ kind: "転出など", old, now: null, info: old });
    return rows;
  }

  const seat = (s) => { const n = N.split(s); return [n.year, n.group, n.number]; };
  function sortRows(rows, order) {
    const key = (r) => (order === "old" ? r.old || r.now : r.now || r.old);
    // 選んだ側の番号がない生徒は、まとめて後ろに置く
    const rank = (r) => ((order === "old" ? r.old : r.now) ? 0 : 1);
    return [...rows].sort((a, b) => {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      const x = seat(key(a)), y = seat(key(b));
      for (let i = 0; i < 3; i++) { const d = x[i].localeCompare(y[i], "ja", { numeric: true }); if (d) return d; }
      return 0;
    });
  }

  // ---------- 載せる項目 ----------

  const part = (text, i) => String(text || "").trim().split(/[\s　]+/)[i] || "";
  const oldSeat = (i) => (r) => (r.old ? seat(r.old)[i] : "");
  const nowSeat = (i) => (r) => (r.now ? seat(r.now)[i] : "");
  const info = (key) => (r) => r.info[key] || "";
  // key は選んだ並びを覚えるのに使うので変えない。label は見出しの初めの文字(画面で直せる)。secret はパスワード
  const ITEMS = [
    { key: "oldNo", label: "旧学籍番号", get: (r) => (r.old ? N.studentNoOf(r.old) : "") },
    { key: "oldYear", label: "旧年", get: oldSeat(0) },
    { key: "oldGroup", label: "旧組", get: oldSeat(1) },
    { key: "oldNumber", label: "旧番号", get: oldSeat(2) },
    { key: "no", label: "学籍番号", get: (r) => (r.now ? N.studentNoOf(r.now) : "") },
    { key: "year", label: "年", get: nowSeat(0) },
    { key: "group", label: "組", get: nowSeat(1) },
    { key: "number", label: "番号", get: nowSeat(2) },
    { key: "className", label: "クラス", get: (r) => (r.now ? r.now.className : "") },
    { key: "name", label: "氏名", get: info("name") },
    { key: "sei", label: "姓", get: (r) => part(r.info.name, 0) },
    { key: "mei", label: "名", get: (r) => part(r.info.name, 1) },
    { key: "kana", label: "ふりがな", get: info("kana") },
    { key: "katakana", label: "フリガナ", get: (r) => A.toKatakana(r.info.kana || "") },
    { key: "seiKana", label: "せい", get: (r) => part(r.info.kana, 0) },
    { key: "meiKana", label: "めい", get: (r) => part(r.info.kana, 1) },
    { key: "seiKatakana", label: "セイ", get: (r) => A.toKatakana(part(r.info.kana, 0)) },
    { key: "meiKatakana", label: "メイ", get: (r) => A.toKatakana(part(r.info.kana, 1)) },
    { key: "gender", label: "性別", get: info("gender") },
    { key: "kind", label: "区分", get: (r) => r.kind },
    { key: "manageNo", label: "生徒管理番号", get: (r) => r.info.manageNo || (r.old && r.old.manageNo) || "" },
    { key: "googleId", label: "Google ID", get: info("googleId") },
    { key: "googlePassword", label: "Google初期パスワード", get: info("googlePassword"), secret: true },
    { key: "deviceNo", label: "端末番号", get: info("deviceNo") },
    { key: "familyId", label: "家庭番号", get: info("familyId") },
    { key: "siblings", label: "兄弟", get: (r) => (r.now ? F.siblingsOf(A.allStudents(), r.now).map((s) => `${N.studentNoOf(s)} ${s.name}`).join("、") : "") },
    { key: "eldest", label: "配布(家庭で1枚)", get: (r, top) => (r.now && top.has(r.now) ? "○" : "") },
    { key: "note", label: "備考", get: info("note") },
    { key: "blank", label: "(空欄の列)", get: () => "" },
  ];
  const DEFAULT_KEYS = ["oldNo", "no", "name", "kana", "gender", "googleId"];

  /** 固定の項目に、「その他サービス」の項目(サービス名 - 項目名)を足したもの */
  function allItems() {
    return [...ITEMS, ...A.serviceColumns().map((c) => ({
      key: `svc:${c.header}`, label: c.header, secret: A.isPasswordLabel(c.fieldLabel),
      get: (r) => {
        const svc = (r.info.otherServices || []).find((x) => x.name === c.svcName);
        const f = svc && (svc.fields || []).find((x) => x.label === c.fieldLabel);
        return f ? f.value : "";
      },
    }))];
  }

  // 選んだ項目と順番。{ key, head }。head は見出しの文字。このブラウザに覚えておく(パスワードの項目は覚えない)
  const PREFS_KEY = "accountManagerApp.exportItems";
  let chosen = [];

  function defaultChosen() {
    return DEFAULT_KEYS.map((key) => ({ key, head: ITEMS.find((i) => i.key === key).label }));
  }
  function loadChosen() {
    const items = new Set(allItems().map((i) => i.key)); // 今はもうないサービスの項目は外す
    try {
      const list = JSON.parse(localStorage.getItem(PREFS_KEY)).filter((c) => c && items.has(c.key)).map((c) => ({ key: c.key, head: String(c.head || "") }));
      if (list.length) return list;
    } catch (e) { /* 覚えがなければ初めの並び */ }
    return defaultChosen();
  }
  function saveChosen() {
    const secret = new Set(allItems().filter((i) => i.secret).map((i) => i.key));
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(chosen.filter((c) => !secret.has(c.key)))); } catch (e) { /* 覚えられなくても使える */ }
  }

  function renderItems() {
    const items = allItems();
    const has = new Set(chosen.map((c) => c.key));
    $("rnAvailable").innerHTML = items.filter((i) => i.key === "blank" || !has.has(i.key))
      .map((i) => `<button type="button" class="btn btn-small" data-add="${esc(i.key)}">+ ${esc(i.label)}</button>`).join(" ");
    $("rnChosen").innerHTML = chosen.map((c, i) => {
      const label = esc(items.find((x) => x.key === c.key).label);
      return `<li><span class="rn-item-no">${i + 1}</span><span class="rn-item-name">${label}</span>
        <input type="text" value="${esc(c.head)}" data-head="${i}" aria-label="${label}の見出し" placeholder="見出し">
        <button type="button" class="btn btn-small" data-move="${i}" data-by="-1"${i === 0 ? " disabled" : ""}>上へ</button>
        <button type="button" class="btn btn-small" data-move="${i}" data-by="1"${i === chosen.length - 1 ? " disabled" : ""}>下へ</button>
        <button type="button" class="btn btn-small" data-remove="${i}">外す</button></li>`;
    }).join("");
  }

  function changed() {
    saveChosen();
    renderItems();
    render();
  }

  $("rnAvailable").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-add]");
    const item = btn && allItems().find((i) => i.key === btn.dataset.add);
    if (!item) return;
    if (item.secret && !confirm(`「${item.label}」を載せますか?\n\n画面では伏せ字ですが、コピーや Excel には本当のパスワードが入ります。ファイルの置き場所に気をつけてください。`)) return;
    chosen.push({ key: item.key, head: item.key === "blank" ? "" : item.label });
    changed();
  });
  $("rnChosen").addEventListener("click", (e) => {
    const move = e.target.closest("[data-move]"), remove = e.target.closest("[data-remove]");
    if (move) {
      const i = Number(move.dataset.move), j = i + Number(move.dataset.by);
      [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
    } else if (remove) chosen.splice(Number(remove.dataset.remove), 1);
    else return;
    changed();
  });
  $("rnChosen").addEventListener("input", (e) => {
    chosen[Number(e.target.dataset.head)].head = e.target.value;
    saveChosen();
    render(); // 入力中の欄を作り直さないよう、表だけ描き直す
  });
  $("btnRnReset").addEventListener("click", () => { chosen = defaultChosen(); changed(); });

  // ---------- 表 ----------

  /** 学年・クラスで絞る(今の名簿で見る。今いない生徒は前の名簿で見る) */
  function matchesClass(r) {
    const v = $("rnClass").value;
    const s = r.now || r.old;
    return !v || (v.startsWith("g:") ? N.split(s).year === v.slice(2) : s.className === v.slice(2));
  }

  function renderClassOptions() {
    const now = $("rnClass").value;
    const list = A.allStudents().filter(enrolled);
    const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja", { numeric: true }));
    $("rnClass").innerHTML = '<option value="">全学年</option>'
      + unique(list.map((s) => N.split(s).year)).map((y) => `<option value="g:${esc(y)}">${esc(y)}年</option>`).join("")
      + unique(list.map((s) => s.className)).map((c) => `<option value="c:${esc(c)}">${esc(c)}</option>`).join("");
    $("rnClass").value = now;
    if ($("rnClass").selectedIndex < 0) $("rnClass").value = "";
  }

  /** 画面と Excel で同じ表にする */
  function buildTable() {
    const items = allItems();
    const cols = chosen.map((c) => ({ ...c, item: items.find((i) => i.key === c.key) }));
    const kind = $("rnKind").value;
    const students = A.allStudents();
    const top = F.eldest(students);
    // 前の名簿がないときは、今いる生徒だけを並べる(旧学籍番号・区分は空)
    const all = before ? compare(before.students, students) : students.filter(enrolled).map((s) => ({ kind: "", old: null, now: s, info: s }));
    const rows = sortRows(all.filter((r) => (kind === "all" || (kind === "now" ? r.now : r.kind === kind)) && matchesClass(r)), $("rnOrder").value);
    return { all, cols, heads: cols.map((c) => c.head), rows: rows.map((r) => cols.map((c) => String(c.item.get(r, top) || ""))) };
  }

  function render() {
    const t = buildTable();
    const count = (k) => t.all.filter((r) => r.kind === k).length;
    const same = t.all.filter((r) => r.old && r.now && N.studentNoOf(r.old) === N.studentNoOf(r.now)).length;
    $("rnSource").textContent = before ? `比べている前の名簿: ${before.label}` : "前の名簿: なし(「旧」の付く項目と「区分」は空になります)";
    $("rnCount").textContent = `${t.rows.length}人を表示中` + (before ? `(全体: ${KINDS.map((k) => `${k} ${count(k)}人`).join(" / ")})` : "");
    // 前の名簿がないと、「新しく入った」「卒業」などは選んでも空になる
    for (const o of $("rnKind").options) o.disabled = !before && o.value !== "now";
    // 年度更新の前に開いたときは、番号がほとんど変わっていない
    $("rnWarning").hidden = !(chosen.some((c) => c.key.startsWith("old")) && count("在校") > 0 && same === count("在校"));
    $("rnTable").innerHTML = `<thead><tr>${t.heads.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${
      t.rows.map((r) => `<tr>${r.map((v, i) => (t.cols[i].item.secret ? `<td data-copy="${esc(v)}">${v ? "••••••••" : ""}</td>` : `<td>${esc(v)}</td>`)).join("")}</tr>`).join("")}</tbody>`;
    $("btnRnExcel").disabled = t.rows.length === 0 || t.cols.length === 0;
  }

  /** 見本で試すときの「前の年度の名簿」。見本の2・3年生を1学年下げ、出席番号を少し変えて作る(架空) */
  function samplePrevious() {
    return A.allStudents().filter((s) => /^[23]年/.test(s.className)).map((s, i) => {
      if (!enrolled(s)) return { ...s, status: "在籍" };
      const n = N.split(s);
      return { ...s, className: `${Number(n.year) - 1}年${(i % 2) + 1}組`, number: String(i + 4) };
    });
  }

  $("btnRenumber").addEventListener("click", async () => {
    before = null;
    chosen = loadChosen();
    $("rnKind").value = "now";
    renderClassOptions();
    renderItems();
    render();
    $("rnMessage").textContent = "前の年度のファイルを探しています…";
    $("renumberModal").hidden = false;
    const year = A.dataYear();
    if (A.isSampleMode()) {
      before = { students: samplePrevious(), label: "見本の前の年度の名簿(架空)" };
    } else {
      const students = await A.readYearStudents(year - 1).catch(() => null);
      if (students && !before) before = { students, label: `${year - 1}年度のファイル` };
    }
    $("rnMessage").textContent = before ? "" : `${year - 1}年度のファイルが見つかりませんでした。旧学籍番号が要るときは、「前の名簿を選ぶ」で、年度更新やクラス替えをする前のバックアップ(「バックアップ」フォルダの中)を選んでください。`;
    render();
  });

  $("btnRnPick").addEventListener("click", () => $("rnFile").click());
  $("rnFile").addEventListener("change", async () => {
    const file = $("rnFile").files[0];
    $("rnFile").value = "";
    if (!file) return;
    try {
      before = { students: await A.readStudentsFile(file), label: file.name };
      $("rnMessage").textContent = "";
    } catch (err) {
      alert(`「${file.name}」を読めませんでした。\n${err.message}\n\n名簿・アカウント管理のデータのファイルか、バックアップを選んでください。`);
    }
    render();
  });
  for (const id of ["rnClass", "rnKind", "rnOrder"]) $(id).addEventListener("change", render);
  $("btnRnClose").addEventListener("click", () => { $("renumberModal").hidden = true; });

  $("btnRnExcel").addEventListener("click", () => {
    const t = buildTable();
    const aoa = $("rnHeadRow").checked ? [t.heads, ...t.rows] : t.rows;
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    A.applyTextFormat(ws, aoa.length - 1, t.heads.length);
    ws["!cols"] = t.heads.map((h, i) => ({ wch: Math.min(40, Math.max(8, h.length * 2 + 2, ...t.rows.map((r) => r[i].length * 1.6 + 2))) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "名簿");
    XLSX.writeFile(wb, `${A.isSampleMode() ? "見本_" : ""}名簿_項目を選んで_${A.todayString()}.xlsx`);
  });
})();
