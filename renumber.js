// 新旧学籍番号の対応表(2026-12-12)。「Excel・CSV ▼」→「新旧学籍番号の対応表」で開く。
// 学籍番号(年・組・番号の4桁)は進級・クラス替えで変わるので、ミライシードなどほかのサービスの年度更新で
// 「去年の 1203 は、今年の何番か」が要る。前の年度のファイル(または選んだバックアップ)と今の名簿を比べて作る。
// 旧番号をデータに書き足すのではなく、ファイルどうしを比べるので、年度の途中のクラス替えでも使える。
// 同じ生徒かは生徒管理番号で見分ける。番号がない古いファイルは、アプリの中の id で見分ける(id は年度のファイルに引き継がれる)。
// パスワードは載せない。ここでは名簿を書き換えない。
(function () {
  "use strict";

  const A = window.AccountManager;
  const N = window.StudentNumber;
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

  /** 画面と Excel で同じ表にする。[見出し, 行...] */
  function buildTable() {
    const split = $("rnStyle").value === "split";
    const kind = $("rnKind").value;
    const no = (s) => (split ? (s ? seat(s) : ["", "", ""]) : [s ? N.studentNoOf(s) : ""]);
    const heads = (p) => (split ? [`${p}年`, `${p}組`, `${p}番号`] : [`${p}学籍番号`]);
    const all = compare(before.students, A.allStudents());
    const rows = sortRows(all.filter((r) => kind === "all" || r.kind === kind), $("rnOrder").value);
    return {
      all,
      heads: [...heads("旧"), ...heads("新"), "氏名", "ふりがな", "性別", "区分", "Google ID", "生徒管理番号"],
      rows: rows.map((r) => [...no(r.old), ...no(r.now), r.info.name, r.info.kana || "", r.info.gender || "", r.kind, r.info.googleId || "", r.info.manageNo || (r.old && r.old.manageNo) || ""]),
    };
  }

  function render() {
    $("rnResult").hidden = !before;
    if (!before) return;
    const t = buildTable();
    const count = (k) => t.all.filter((r) => r.kind === k).length;
    const same = t.all.filter((r) => r.kind === "在校" && N.studentNoOf(r.old) === N.studentNoOf(r.now)).length;
    $("rnSource").textContent = `比べている前の名簿: ${before.label}`;
    $("rnCount").textContent = KINDS.map((k) => `${k} ${count(k)}人`).join(" / ");
    // 年度更新の前に開いたときは、番号がほとんど変わっていない
    $("rnWarning").hidden = !(count("在校") > 0 && same === count("在校"));
    $("rnTable").innerHTML = `<thead><tr>${t.heads.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${
      t.rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody>`;
    $("btnRnExcel").disabled = t.rows.length === 0;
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
    render();
    $("rnMessage").textContent = "前の年度のファイルを探しています…";
    $("renumberModal").hidden = false;
    const year = A.dataYear();
    if (A.isSampleMode()) {
      before = { students: samplePrevious(), label: "見本の前の年度の名簿(架空)" };
    } else {
      const students = await A.readYearStudents(year - 1).catch(() => null);
      if (students) before = { students, label: `${year - 1}年度のファイル` };
    }
    $("rnMessage").textContent = before ? "" : `${year - 1}年度のファイルが見つかりませんでした。「前の名簿を選ぶ」で、年度更新やクラス替えをする前のバックアップ(「バックアップ」フォルダの中)を選んでください。`;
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
  for (const id of ["rnStyle", "rnKind", "rnOrder"]) $(id).addEventListener("change", render);
  $("btnRnClose").addEventListener("click", () => { $("renumberModal").hidden = true; });

  $("btnRnExcel").addEventListener("click", () => {
    const t = buildTable();
    const ws = XLSX.utils.aoa_to_sheet([t.heads, ...t.rows]);
    A.applyTextFormat(ws, t.rows.length, t.heads.length);
    ws["!cols"] = t.heads.map((h) => ({ wch: /氏名|ふりがな|Google/.test(h) ? 22 : 12 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "新旧対応表");
    XLSX.writeFile(wb, `${A.isSampleMode() ? "見本_" : ""}新旧学籍番号の対応表_${A.todayString()}.xlsx`);
  });
})();
