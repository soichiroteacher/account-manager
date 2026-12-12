// 「兄弟・家庭数」の画面(2026-12-12)。決まり(だれが一番上の子か・数え方)は family.js。
// 1人ずつの兄弟の設定は、生徒の編集画面(app.js の「兄弟」の欄)でもできる。
(function () {
  "use strict";

  const A = window.AccountManager;
  const F = window.Family;
  const $ = (id) => document.getElementById(id);
  const esc = A.escapeHtml;
  const who = (s) => `${A.studentNoOf(s) || s.className} ${s.name}`;

  const HEADS = ["クラス", "人数", "全校で配る枚数(家庭数)", "学年だけで配る枚数"];

  function render() {
    const students = A.allStudents();
    $("familyCountTable").innerHTML = `<thead><tr>${HEADS.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${
      F.counts(students).map((r) => `<tr${r.total ? ' class="family-total"' : ""}><td>${esc(r.label)}</td><td>${r.people}</td><td>${r.all}</td><td>${r.grade}</td></tr>`).join("")}</tbody>`;

    const groups = F.groups(students);
    $("familyGroupCount").textContent = `${groups.length}組`;
    $("familyGroups").innerHTML = groups.length
      ? groups.map((g) => `<li><span>${g.map((s) => esc(who(s))).join("　―　")}</span> <button type="button" class="btn btn-small edit-only" data-release="${esc(g[0].familyId)}">つながりを外す</button></li>`).join("")
      : "<li>まだ登録がありません。「編集する」を押してから、下の候補か、生徒の編集画面の「兄弟」で登録します。</li>";

    const cand = F.candidates(students);
    $("familyCandidates").innerHTML = cand.length
      ? cand.map((c) => `<li><strong>${esc(c.name)}</strong> ${c.list.map((s) => `<label class="check-row"><input type="checkbox" value="${esc(s.id)}"> ${esc(who(s))}${F.siblingsOf(students, s).length ? "(登録済みの兄弟あり)" : ""}</label>`).join("")}
        <button type="button" class="btn btn-small" data-link>チェックした生徒を兄弟にする</button></li>`).join("")
      : "<li>同じ名字の候補はありません。</li>";
  }

  $("btnFamily").addEventListener("click", () => {
    render();
    $("familyModal").hidden = false;
  });
  $("btnFamilyClose").addEventListener("click", () => { $("familyModal").hidden = true; });

  $("familyGroups").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-release]");
    if (!btn || !A.isEditMode()) return;
    const list = A.allStudents().filter((s) => s.familyId === btn.dataset.release);
    if (!confirm(`次の生徒の、兄弟のつながりを外しますか?\n${list.map((s) => `・${who(s)}`).join("\n")}\n\n(生徒の情報は消えません)`)) return;
    for (const s of list) s.familyId = "";
    A.saveStudents();
    render();
  });

  $("familyCandidates").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-link]");
    if (!btn || !A.isEditMode()) return;
    const ids = [...btn.closest("li").querySelectorAll("input:checked")].map((x) => x.value);
    if (ids.length < 2) {
      alert("兄弟にする生徒を、2人以上チェックしてください。");
      return;
    }
    const students = A.allStudents();
    const me = students.find((s) => s.id === ids[0]);
    // もう登録してある兄弟はそのまま残し、チェックした生徒を足す
    F.setSiblings(students, me, [...ids.slice(1), ...F.siblingsOf(students, me).map((s) => s.id)]);
    A.saveStudents();
    render();
  });

  $("btnFamilyExcel").addEventListener("click", () => {
    const students = A.allStudents();
    const top = F.eldest(students);
    const wb = XLSX.utils.book_new();
    const add = (aoa, name, widths) => {
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws["!cols"] = widths.map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(wb, ws, name);
    };
    add([HEADS, ...F.counts(students).map((r) => [r.label, r.people, r.all, r.grade])], "家庭数", [14, 8, 24, 20]);
    add([["家庭番号", "学籍番号", "クラス", "出席番号", "氏名", "配布(一番上の子)"],
      ...F.groups(students).flatMap((g) => g.map((s) => [s.familyId, A.studentNoOf(s), s.className, s.number, s.name, top.has(s) ? "○" : ""]))], "兄弟の一覧", [10, 10, 10, 10, 18, 18]);
    XLSX.writeFile(wb, `${A.isSampleMode() ? "見本_" : ""}家庭数_${A.todayString()}.xlsx`);
  });
})();
