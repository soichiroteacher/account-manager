// 学籍番号と生徒管理番号(2026-12-12)。画面の部品には触らず、番号の決まりだけをここにまとめる。
//  ・学籍番号(studentNo) … 年・組・番号の4桁(1年2組3番 = 1203)。クラスと出席番号から作るので、進級・クラス替えで変わる。
//  ・生徒管理番号(manageNo) … 入学年度 + 3桁の通し番号(2026001)。登録したときに自動で付け、卒業まで変えない。
//    Excel の読み込みや、ほかのアプリ(定期テスト運営)が「同じ生徒か」を見分けるのに使う。
(function () {
  "use strict";

  const half = (v) => String(v || "").normalize("NFKC").trim();
  /** 氏名を比べるときの形(空白と全角半角の違いを無視する) */
  const nameKey = (v) => String(v || "").normalize("NFKC").replace(/\s/g, "");
  const isEnrolled = (s) => !s.status || s.status === "在籍";

  /**
   * 年・組・番号に分ける。クラスと出席番号から作り、入っていないときだけ4桁の学籍番号(1年2組3番 = 1203)から補う。
   * 「1年2組」の形でないクラス(学年のない学級など)は、組にクラス名をそのまま入れる。
   */
  function split(student) {
    const className = half(student.className);
    const four = half(student.studentNo).match(/^([1-9])(\d)(\d{2})$/);
    const m = className.match(/^(\d+)\s*(?:年|-|の)\s*(.+?)\s*組?$/);
    const plain = (v) => half(v).replace(/^0+(?=\d)/, "");
    return {
      year: m ? m[1] : !className && four ? four[1] : "",
      group: m ? m[2] : className || (four ? four[2] : ""),
      number: plain(student.number) || (four ? plain(four[3]) : ""),
    };
  }

  /** クラスと出席番号から作った4桁。4桁で表せないとき(学年のないクラス・10組以上など)は空 */
  function fromSeat(student) {
    if (!half(student.className) || !half(student.number)) return "";
    const n = split(student);
    return /^[1-9]$/.test(n.year) && /^\d$/.test(n.group) && /^\d{1,2}$/.test(n.number)
      ? n.year + n.group + n.number.padStart(2, "0") : "";
  }

  /** 画面に出す学籍番号。4桁で作れないときは、手で入れてある番号 */
  function studentNoOf(student) {
    return fromSeat(student) || half(student.studentNo);
  }

  /** 入学年度。year はデータのファイルの年度。卒業・転出した生徒は、異動日の年度から数える */
  function entryYear(student, year) {
    const grade = Number(split(student).year);
    const d = isEnrolled(student) ? null : String(student.statusDate || "").match(/^(\d{4})-(\d{2})/);
    const base = d ? Number(d[1]) - (Number(d[2]) < 4 ? 1 : 0) : year;
    return grade >= 1 && grade <= 9 ? base - grade + 1 : base;
  }

  /**
   * 生徒管理番号のない生徒に番号を付け、学籍番号を今のクラス・出席番号に合わせる。付けた人数を返す。
   * seq は { 入学年度: 使った最後の番号 }。生徒を削除しても、同じ番号を別の生徒に使わないために覚えておく(書き換える)。
   */
  function update(students, year, seq) {
    const used = new Set(students.map((s) => half(s.manageNo)).filter(Boolean));
    const noCount = new Map();
    for (const s of students) if (!s.manageNo) noCount.set(half(s.studentNo), (noCount.get(half(s.studentNo)) || 0) + 1);
    const missing = [];
    for (const s of students) {
      if (s.manageNo) continue;
      // 以前の版で学籍番号の欄に入れていた「変わらない番号」(2026001 など、4桁でないもの)は、そのまま生徒管理番号にする
      const old = half(s.studentNo);
      const isOldId = old && !/^\d{4}$/.test(old) && (/^(19|20)\d{5}$/.test(old) || fromSeat(s));
      if (isOldId && noCount.get(old) === 1 && !used.has(old)) {
        s.manageNo = old;
        s.studentNo = "";
        used.add(old);
      } else missing.push(s);
    }
    for (const no of used) {
      const m = no.match(/^(\d{4})(\d{3,})$/);
      if (m) seq[m[1]] = Math.max(seq[m[1]] || 0, Number(m[2]));
    }
    const key = (s) => [half(s.className), half(s.number)];
    missing.sort((a, b) => key(a)[0].localeCompare(key(b)[0], "ja", { numeric: true }) || key(a)[1].localeCompare(key(b)[1], "ja", { numeric: true }));
    for (const s of missing) {
      const y = entryYear(s, year);
      do {
        seq[y] = (seq[y] || 0) + 1;
        s.manageNo = `${y}${String(seq[y]).padStart(3, "0")}`;
      } while (used.has(s.manageNo));
      used.add(s.manageNo);
    }
    for (const s of students) s.studentNo = studentNoOf(s);
    return missing.length;
  }

  /** 4桁の学籍番号だけが入っている行に、クラスと出席番号を補う */
  function fillSeat(s) {
    const m = half(s.studentNo).match(/^([1-9])(\d)(\d{2})$/);
    if (!m || s.className || s.number) return;
    s.className = `${m[1]}年${m[2]}組`;
    s.number = String(Number(m[3]));
  }

  const samePerson = (a, b) => nameKey(a.name) === nameKey(b.name) || Boolean(nameKey(a.kana) && nameKey(a.kana) === nameKey(b.kana));

  /**
   * Excel から「追加・更新」するときに、どの行がどの生徒かを決める(まだ書き換えない)。
   *  1. 生徒管理番号が同じ → その生徒
   *  2. 番号がない行は、読み込む前のクラス・出席番号が同じで、氏名(かふりがな)も同じ → その生徒
   *  3. 席は同じなのに氏名が違う → conflict(別の生徒を上書きしないよう、使う人に確かめる)
   *  4. どれでもない → 新しい生徒
   */
  function planMerge(students, incoming) {
    const byNo = new Map(students.filter((s) => s.manageNo).map((s) => [half(s.manageNo), s]));
    const seatKey = (s) => `${half(s.className)}\u0000${split(s).number}`;
    const seats = new Map(students.filter(isEnrolled).map((s) => [seatKey(s), s]));
    const plan = { update: [], add: [], conflict: [], sameName: [], skipped: 0 };
    const usedTargets = new Set();
    const rest = [];
    for (const row of incoming) {
      // 以前の書き出しのファイルは、変わらない番号が「学籍番号」の列に入っている
      const target = byNo.get(half(row.manageNo)) || (!row.manageNo && byNo.get(half(row.studentNo)));
      if (target) { plan.update.push({ target, row }); usedTargets.add(target); } else rest.push(row);
    }
    for (const row of rest) {
      fillSeat(row);
      const target = row.className && row.number ? seats.get(seatKey(row)) : null;
      if (target && !usedTargets.has(target) && !(row.manageNo && target.manageNo)) {
        if (!row.name || samePerson(row, target)) { plan.update.push({ target, row }); usedTargets.add(target); }
        else plan.conflict.push({ target, row });
      } else if (row.name) {
        plan.add.push(row);
        if (students.some((s) => isEnrolled(s) && !usedTargets.has(s) && nameKey(s.name) === nameKey(row.name))) plan.sameName.push(row);
      } else plan.skipped++;
    }
    return plan;
  }

  /** 「すべて置き換え」のとき、番号のない行に、今いる同じ生徒の番号を引き継ぐ(番号が変わってしまわないように) */
  function inheritNumbers(oldStudents, rows) {
    const seen = new Set();
    for (const r of rows) {
      r.manageNo = half(r.manageNo);
      if (seen.has(r.manageNo)) r.manageNo = "";
      if (r.manageNo) seen.add(r.manageNo);
    }
    const free = oldStudents.filter((s) => s.manageNo && !seen.has(half(s.manageNo)));
    for (const r of rows) {
      if (r.manageNo) continue;
      const same = free.filter((s) => s.manageNo && !seen.has(half(s.manageNo)) && nameKey(s.name) === nameKey(r.name));
      const hit = same.find((s) => studentNoOf(s) === studentNoOf(r)) || (same.length === 1 ? same[0] : null);
      if (hit) { r.manageNo = half(hit.manageNo); seen.add(r.manageNo); }
    }
  }

  window.StudentNumber = { split, fromSeat, studentNoOf, entryYear, update, fillSeat, planMerge, inheritNumbers };
})();
