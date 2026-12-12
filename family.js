// 兄弟関係と家庭数の決まり(2026-12-12)。画面の部品には触らない(画面は family-view.js)。
// 兄弟どうしの生徒は、同じ家庭番号(familyId。例 K001)を持つ。番号のない生徒は1人で1家庭と数える。
// 手紙は家庭の「一番上の子」に渡す(2026-12-12 ユーザー)。卒業・転出した生徒は数えない。
(function () {
  "use strict";

  const N = window.StudentNumber;
  const enrolled = (s) => !s.status || s.status === "在籍";
  const gradeOf = (s) => Number(N.split(s).year) || 0;

  /** 上の子から順に並べる。同じ学年(双子など)は、組・番号の小さい順 */
  function byAge(a, b) {
    const x = N.split(a), y = N.split(b);
    return gradeOf(b) - gradeOf(a) || x.group.localeCompare(y.group, "ja", { numeric: true }) || x.number.localeCompare(y.number, "ja", { numeric: true });
  }

  /** 在籍している兄弟(本人は除く) */
  function siblingsOf(students, me) {
    if (!me || !me.familyId) return [];
    return students.filter((s) => s !== me && s.id !== me.id && s.familyId === me.familyId && enrolled(s)).sort(byAge);
  }

  /** 2人以上が在籍している家庭の一覧([[上の子, 下の子...], ...]) */
  function groups(students) {
    const map = new Map();
    for (const s of students) if (enrolled(s) && s.familyId) map.set(s.familyId, [...(map.get(s.familyId) || []), s]);
    return [...map.values()].filter((g) => g.length > 1).map((g) => g.sort(byAge)).sort((a, b) => byAge(a[0], b[0]));
  }

  /** 家庭ごとに1人(一番上の子)を選ぶ。list を学年の生徒だけにすれば、学年だけで配るときの代表になる */
  function eldest(list) {
    const pick = new Map();
    for (const s of list) {
      if (!enrolled(s)) continue;
      const key = s.familyId || s;
      const now = pick.get(key);
      if (!now || byAge(s, now) < 0) pick.set(key, s);
    }
    return new Set(pick.values());
  }

  function nextId(students) {
    const max = students.reduce((m, s) => Math.max(m, Number((/^K(\d+)$/.exec(s.familyId || "") || [])[1]) || 0), 0);
    return `K${String(max + 1).padStart(3, "0")}`;
  }

  /**
   * 本人の兄弟を ids(id の一覧)にする。足した生徒にすでに兄弟がいれば、その兄弟もまとめて同じ家庭にする。
   * 外した生徒は1人の家庭に戻す(残りの兄弟のつながりはそのまま)。卒業した兄弟のつながりには触らない。
   */
  function setSiblings(students, me, ids) {
    const want = new Set(ids);
    const before = siblingsOf(students, me);
    for (const s of before) if (!want.has(s.id)) s.familyId = "";
    const added = students.filter((s) => want.has(s.id) && s.id !== me.id && !(me.familyId && s.familyId === me.familyId));
    if (added.length) {
      const id = me.familyId || added.map((s) => s.familyId).find(Boolean) || nextId(students);
      const merge = new Set(added.map((s) => s.familyId).filter(Boolean));
      for (const s of students) if (merge.has(s.familyId) || added.includes(s)) s.familyId = id;
      me.familyId = id;
    } else if (before.length && !want.size) {
      me.familyId = "";
    }
  }

  const surname = (s) => String(s.name || "").trim().split(/[\s　]+/)[0].normalize("NFKC");

  /** 同じ名字の生徒の組(まだ全員が同じ家庭になっていないもの)。人数の少ない組から */
  function candidates(students) {
    const map = new Map();
    for (const s of students) {
      if (!enrolled(s) || !/[\s　]/.test(String(s.name || "").trim())) continue;
      map.set(surname(s), [...(map.get(surname(s)) || []), s]);
    }
    return [...map.entries()].map(([name, list]) => ({ name, list: list.sort(byAge) }))
      .filter(({ list }) => list.length > 1 && !(list[0].familyId && list.every((s) => s.familyId === list[0].familyId)))
      .sort((a, b) => a.list.length - b.list.length || a.name.localeCompare(b.name, "ja"));
  }

  /**
   * クラスごとの人数と家庭数。
   *  all … 学校全体の手紙を配る枚数(学校で一番上の子の数。合計が学校の家庭数)
   *  grade … その学年だけの手紙を配る枚数(学年の中で一番上の子の数。合計が学年の家庭数)
   */
  function counts(students) {
    const list = students.filter(enrolled);
    const top = eldest(list);
    const grades = [...new Set(list.map(gradeOf))].sort((a, b) => (a || 99) - (b || 99));
    const rows = [];
    for (const g of grades) {
      const inGrade = list.filter((s) => gradeOf(s) === g);
      const topInGrade = eldest(inGrade);
      const row = (label, part, total) => ({ label, total, people: part.length, all: part.filter((s) => top.has(s)).length, grade: part.filter((s) => topInGrade.has(s)).length });
      const classes = [...new Set(inGrade.map((s) => s.className))].sort((a, b) => a.localeCompare(b, "ja", { numeric: true }));
      for (const c of classes) rows.push(row(c, inGrade.filter((s) => s.className === c), false));
      if (g) rows.push(row(`${g}年 合計`, inGrade, true));
    }
    rows.push({ label: "学校全体", total: true, people: list.length, all: top.size, grade: "" });
    return rows;
  }

  window.Family = { siblingsOf, groups, eldest, setSiblings, candidates, counts };
})();
