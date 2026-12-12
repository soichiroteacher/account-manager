(function () {
  "use strict";

  // 以前の版が、すべてをこのブラウザの保存領域(localStorage)に入れていたときのキー。新しいデータファイルへ取り込むときに使う。
  const LEGACY_KEYS = {
    students: "accountManagerApp.students.v1",
    layout: "accountManagerApp.sheetLayout.v1",
    meta: "accountManagerApp.meta.v1",
    sheetOptions: "accountManagerApp.sheetOptions.v1",
    passwordRules: "accountManagerApp.passwordRules.v1",
    googleCsv: "accountManagerApp.googleCsv.v1",
    security: "accountManagerApp.security.v1",
  };
  const EDITOR_NAME_KEY = "accountManagerApp.editorName";

  const DEFAULT_LAYOUT = [
    { key: "name", label: "氏名", visible: true },
    { key: "className", label: "クラス", visible: true },
    { key: "number", label: "出席番号", visible: true },
    { key: "googleId", label: "Google ID", visible: true },
    { key: "googlePassword", label: "Google 初期パスワード", visible: true },
    { key: "otherServices", label: "その他の学習サービス", visible: true },
    { key: "deviceNo", label: "端末番号", visible: false },
  ];

  const FIXED_FIELD_LABELS = {
    name: "氏名",
    className: "クラス",
    number: "出席番号",
    googleId: "Google ID",
    googlePassword: "Google 初期パスワード",
    deviceNo: "端末番号",
  };

  const SAMPLE_STUDENT = {
    name: "山田 太郎",
    className: "1年2組",
    number: "5",
    googleId: "example@school.jp",
    googlePassword: "Init@1234",
    otherServices: [
      { name: "タイピング練習", fields: [{ label: "ID", value: "taro5" }, { label: "パスワード", value: "pw5" }] },
    ],
  };

  /** @type {Array<Object>} */
  let students = [];
  /** @type {Array<{key:string,label:string,visible:boolean}>} */
  let sheetLayout = [];

  function migrateOtherServices(list) {
    return (list || []).map((svc) => {
      if (Array.isArray(svc.fields)) return svc;
      const fields = [];
      if (svc.id !== undefined) fields.push({ label: "ID", value: svc.id || "" });
      if (svc.password !== undefined) fields.push({ label: "パスワード", value: svc.password || "" });
      return { name: svc.name || "", fields };
    });
  }

  /** このPCがデータファイルの編集ロックを持っている間だけ true。変更はこの間だけ保存される。 */
  let editMode = false;

  const { studentNoOf: fourDigitNumber, split: splitNumber } = window.StudentNumber;
  // 入学年度ごとの、生徒管理番号に使った最後の通し番号(生徒を削除しても、同じ番号を使い回さないため)
  let manageNoSeq = {};

  /** 生徒管理番号のない生徒に番号を付け、学籍番号を今のクラス・出席番号に合わせる(student-number.js)。付けた人数を返す */
  function updateNumbers() {
    return StudentNumber.update(students, mainYear || fiscalYear(), manageNoSeq);
  }

  // 生徒の変更は必ずここを通して保存するので、番号もここでそろえる(追加・編集・年度更新・Excel の読み込み)
  function saveStudents() {
    if (!editMode) return;
    updateNumbers();
    scheduleSave();
  }

  function formatDateTime(ts) {
    return new Date(ts).toLocaleString("ja-JP", {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
  }

  function formatTime(ts) {
    return new Date(ts).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  }

  function loadLayout(stored) {
    stored = Array.isArray(stored) ? stored : [];
    sheetLayout = DEFAULT_LAYOUT
      .map((def) => stored.find((i) => i.key === def.key) || { ...def })
      .map((item, idx) => ({ ...item, _order: idx }));

    if (stored.length) {
      const orderedKeys = stored.map((i) => i.key).filter((k) => sheetLayout.some((i) => i.key === k));
      sheetLayout.sort((a, b) => {
        const ai = orderedKeys.indexOf(a.key);
        const bi = orderedKeys.indexOf(b.key);
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      });
    }
    sheetLayout = sheetLayout.map(({ _order, ...rest }) => rest);
  }

  function saveLayout() {
    saveStudents();
  }

  const DEFAULT_NOTICE = [
    "【個人情報の取り扱いについて】",
    "・この用紙には、あなた専用のアカウント情報(IDとパスワード)が書かれています。",
    "・他の人に見せたり、貸したり、写真に撮って送ったりしないでください。",
    "・パスワードは、友だちも含めて、だれにも教えないでください。",
    "・なくさないように大切に保管し、なくしたときはすぐに先生に知らせてください。",
  ].join("\n");

  const DEFAULT_SHEET_OPTIONS = { title: "アカウントシート", headerText: "", message: "", notice: DEFAULT_NOTICE };
  let sheetOptions = { ...DEFAULT_SHEET_OPTIONS };

  function loadSheetOptions(stored) {
    stored = stored && typeof stored === "object" ? { ...stored } : {};
    // 以前の版は、自由記載欄を "footerText" という名前で持っていた。
    if (stored.footerText && !stored.message) stored.message = stored.footerText;
    sheetOptions = { ...DEFAULT_SHEET_OPTIONS };
    for (const key of Object.keys(DEFAULT_SHEET_OPTIONS)) {
      if (typeof stored[key] === "string") sheetOptions[key] = stored[key];
    }
  }

  function saveSheetOptions() {
    saveStudents();
  }

  function generateId() {
    return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  // Unicode の私用領域の文字(学校やシステム独自の外字)。その外字フォントが入ったPCでしか正しく表示されない。
  const PUA_RE = /[\u{E000}-\u{F8FF}\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/u;
  const PUA_RE_GLOBAL = new RegExp(PUA_RE.source, "gu");

  const GAIJI_CHECK_FIELDS = {
    name: "氏名",
    className: "クラス",
    number: "出席番号",
    googleId: "Google ID",
    googlePassword: "Google 初期パスワード",
  };

  function hasGaiji(text) {
    return PUA_RE.test(text || "");
  }

  function markGaiji(text) {
    return String(text || "").replace(PUA_RE_GLOBAL, "〓");
  }

  function gaijiFields(student) {
    const found = Object.entries(GAIJI_CHECK_FIELDS)
      .filter(([key]) => hasGaiji(student[key]))
      .map(([, label]) => label);
    const inServices = (student.otherServices || []).some((svc) =>
      hasGaiji(svc.name) || (svc.fields || []).some((f) => hasGaiji(f.label) || hasGaiji(f.value)));
    if (inServices) found.push("その他サービス");
    return found;
  }

  function describeGaijiStudent(student) {
    return `${markGaiji(student.className)} ${markGaiji(student.number)}番 ${markGaiji(student.name)}(${gaijiFields(student).join("・")})`;
  }

  const STATUSES = ["在籍", "転出", "卒業"];

  function statusOf(student) {
    return STATUSES.includes(student.status) ? student.status : "在籍";
  }

  function isEnrolled(student) {
    return statusOf(student) === "在籍";
  }

  // 端末の状態。以前は「修理中」「修理中(代替機貸出)」もあったが、2026-09-30 に「これまでの故障・修理・交換」の
  // 記録(deviceHistory)に置き換えた。以前のデータは migrateDeviceFields で記録と備考に移す。
  const DEVICE_STATUSES = ["使用中", "未配布", "返却済"];
  const DEVICE_HISTORY_KINDS = ["故障", "修理", "交換", "その他"];

  function deviceLabel(student) {
    const status = student.deviceStatus || "";
    return !status || status === "使用中" ? "" : status;
  }

  /** 端末の記録: [{ date: "YYYY-MM-DD", kind: 故障/修理/交換/その他, previousNo: 以前の端末番号, note: 内容 }] */
  function deviceHistoryOf(student) {
    return Array.isArray(student.deviceHistory) ? student.deviceHistory : [];
  }

  function describeDeviceHistoryEntry(h) {
    return [formatDate(h.date) || "日付なし", h.kind, h.note, h.previousNo ? `以前の端末番号: ${h.previousNo}` : ""]
      .filter(Boolean).join(" ");
  }

  /**
   * 以前の形式の端末の項目(状態「修理中」・代替機番号・端末メモ)を、今の形に移す。
   * 何も消さないよう、修理中だったものは「修理」の記録に、端末メモは備考に移す。
   */
  function migrateDeviceFields(student) {
    const oldStatus = student.deviceStatus || "";
    if (oldStatus.startsWith("修理中")) {
      const parts = [oldStatus];
      if (student.loanerNo) parts.push(`代替機 ${student.loanerNo}`);
      if (student.deviceNote) parts.push(student.deviceNote);
      student.deviceHistory = [{ date: "", kind: "修理", previousNo: "", note: `(以前の記録)${parts.join("・")}` }, ...deviceHistoryOf(student)];
      student.deviceStatus = "使用中";
    } else if (student.deviceNote) {
      student.note = [student.note, `端末のメモ: ${student.deviceNote}`].filter(Boolean).join("\n");
    }
    delete student.loanerNo;
    delete student.deviceNote;
    if (!DEVICE_STATUSES.includes(student.deviceStatus)) student.deviceStatus = student.deviceStatus ? "使用中" : "";
  }

  // ---------- 名前・写真の掲載(保護者の同意) ----------
  // 学年だより・ホームページなどに名前や顔写真を載せてよいかを、生徒ごとに記録する。
  // 確認する項目は学校ごとに違うので、設定(settings.publicationItems)で変えられるようにしている。
  // 生徒側は student.publication = { 項目のid: "可" | "不可" }。書かれていない項目は「未確認」。
  // 項目は id で結び付けているので、項目の名前を変えても記録は残る。
  const PUBLICATION_VALUES = ["可", "不可"];
  const DEFAULT_PUBLICATION_ITEMS = [
    { id: "news_name", label: "学年だより・学級通信などに名前" },
    { id: "news_photo", label: "学年だより・学級通信などに顔写真" },
    { id: "web_name", label: "ホームページに名前" },
    { id: "web_photo", label: "ホームページに顔写真" },
  ];
  let publicationItems = DEFAULT_PUBLICATION_ITEMS.map((i) => ({ ...i }));

  function loadPublicationItems(stored) {
    const valid = Array.isArray(stored)
      ? stored.filter((i) => i && typeof i.id === "string" && typeof i.label === "string" && i.label.trim())
      : null;
    // 設定がまだない(以前のファイル)ときは、初期の項目を使う。空のリストは「使わない」という意味なのでそのまま。
    publicationItems = (valid || DEFAULT_PUBLICATION_ITEMS).map((i) => ({ id: i.id, label: i.label.trim() }));
  }

  function publicationValue(student, itemId) {
    const v = (student.publication || {})[itemId];
    return PUBLICATION_VALUES.includes(v) ? v : "";
  }

  /** 「不可」になっている項目の名前の一覧 */
  function publicationNgLabels(student) {
    return publicationItems.filter((i) => publicationValue(student, i.id) === "不可").map((i) => i.label);
  }

  function hasPublicationUnknown(student) {
    return publicationItems.some((i) => !publicationValue(student, i.id));
  }

  /** Excel などから読んだ文字を「可」「不可」「」(未確認)にする。○×やOK/NGでも入力できるように。 */
  function parsePublicationText(text) {
    const t = String(text || "").trim().toUpperCase();
    if (["可", "○", "〇", "OK", "YES", "はい"].includes(t)) return "可";
    if (["不可", "×", "✕", "NG", "NO", "いいえ"].includes(t)) return "不可";
    return "";
  }

  function formatDate(isoDate) {
    return isoDate ? isoDate.replace(/-/g, "/") : "";
  }

  const PASSWORD_LABEL_RE = /パスワード|password|pass|pw|暗証/i;

  function isPasswordLabel(label) {
    return PASSWORD_LABEL_RE.test(label || "");
  }

  const SECRET_MASK = "••••••••";
  const TEXT_SECURITY_SUPPORTED = window.CSS && CSS.supports("-webkit-text-security", "disc");

  // 伏せ字は CSS で行う。type="password" にすると、ブラウザが生徒一人ひとりのパスワードを保存するか聞いてきてしまうため。
  function setMasked(input, masked) {
    if (TEXT_SECURITY_SUPPORTED) input.classList.toggle("masked", masked);
    else input.type = masked ? "password" : "text";
  }

  function maskSecrets(student) {
    return {
      ...student,
      googlePassword: student.googlePassword ? SECRET_MASK : "",
      otherServices: (student.otherServices || []).map((svc) => ({
        ...svc,
        fields: (svc.fields || []).map((f) => (isPasswordLabel(f.label) && f.value ? { ...f, value: SECRET_MASK } : f)),
      })),
    };
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  // ---------- 一覧表の表示 ----------

  const tableBody = document.getElementById("studentTableBody");
  const emptyMessage = document.getElementById("emptyMessage");
  const searchBox = document.getElementById("searchBox");

  function matchesSearch(student, query) {
    if (!query) return true;
    const haystack = [student.name, student.kana || "", student.className, student.number, student.manageNo, fourDigitNumber(student), student.googleId,
      // 以前の端末番号でも探せるようにする(「前にこの端末を使っていたのは誰か」を調べるため)
      student.deviceNo, student.deviceSerial, ...deviceHistoryOf(student).map((h) => h.previousNo)]
      .join(" ").toLowerCase();
    return haystack.includes(query.toLowerCase());
  }

  let showGaijiOnly = false;
  const statusFilter = document.getElementById("statusFilter");

  const publicationFilterGroup = document.getElementById("publicationFilterGroup");

  /** 掲載の絞り込みを、今の設定の項目に合わせて作り直す(選んでいた絞り込みがなくなったら「在籍中」に戻す) */
  function renderPublicationFilterOptions() {
    const current = statusFilter.value;
    publicationFilterGroup.innerHTML = "";
    publicationFilterGroup.hidden = publicationItems.length === 0;
    const add = (value, text) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      publicationFilterGroup.appendChild(opt);
    };
    for (const item of publicationItems) add(`pub-ng:${item.id}`, `掲載不可: ${item.label}`);
    if (publicationItems.length) {
      add("pub-ng-any", "掲載不可の項目がある生徒");
      add("pub-unknown", "掲載: 未確認の項目がある生徒");
    }
    statusFilter.value = current;
    if (statusFilter.value !== current) statusFilter.value = "enrolled";
  }

  // 「家庭で1枚の手紙を渡す生徒」の絞り込み用。1人ずつ計算し直すと遅いので、一覧を描く間だけ覚えておく
  let eldestCache = null;
  function eldestOnList() {
    if (!eldestCache) {
      eldestCache = Family.eldest(students);
      setTimeout(() => { eldestCache = null; });
    }
    return eldestCache;
  }

  function matchesStatusFilter(student) {
    const filter = statusFilter.value;
    // 掲載の絞り込みは在籍中の生徒だけが対象(学年だよりなどに載るのは在籍生徒のため)
    if (filter.startsWith("pub-ng:")) return isEnrolled(student) && publicationValue(student, filter.slice(7)) === "不可";
    if (filter === "pub-ng-any") return isEnrolled(student) && publicationNgLabels(student).length > 0;
    if (filter === "pub-unknown") return isEnrolled(student) && hasPublicationUnknown(student);
    switch (filter) {
      case "all": return true;
      case "left": return !isEnrolled(student);
      case "siblings": return isEnrolled(student) && Family.siblingsOf(students, student).length > 0;
      case "eldest": return isEnrolled(student) && eldestOnList().has(student);
      case "device-history": return deviceHistoryOf(student).length > 0;
      case "device-unassigned": return isEnrolled(student) && (!student.deviceNo || student.deviceStatus === "未配布");
      case "device-unreturned": return !isEnrolled(student) && Boolean(student.deviceNo) && student.deviceStatus !== "返却済";
      default: return isEnrolled(student);
    }
  }

  function sortedFiltered() {
    const query = searchBox.value.trim();
    return students
      .filter(matchesStatusFilter)
      .filter((s) => matchesSearch(s, query))
      .filter((s) => !showGaijiOnly || gaijiFields(s).length > 0)
      .slice()
      .sort((a, b) => {
        if (a.className !== b.className) return a.className.localeCompare(b.className, "ja", { numeric: true });
        return (Number(a.number) || 0) - (Number(b.number) || 0);
      });
  }

  const gaijiStatus = document.getElementById("gaijiStatus");
  const gaijiStatusText = document.getElementById("gaijiStatusText");
  const btnToggleGaijiOnly = document.getElementById("btnToggleGaijiOnly");

  function renderGaijiStatus() {
    const count = students.filter((s) => gaijiFields(s).length > 0).length;
    if (count === 0) showGaijiOnly = false;
    gaijiStatus.hidden = count === 0;
    gaijiStatusText.textContent = `独自の外字を含む生徒が${count}人います。独自の外字は、外字を登録していないPCや印刷では「□」になることがあります。「外字あり」の生徒を確認し、できるだけ通常の漢字(例: 髙・﨑・𠮷)に置き換えてください。`;
    btnToggleGaijiOnly.textContent = showGaijiOnly ? "すべての生徒を表示" : "外字ありの生徒だけ表示";
  }

  btnToggleGaijiOnly.addEventListener("click", () => {
    showGaijiOnly = !showGaijiOnly;
    renderTable();
  });

  /** 端末の記録がある生徒の印。マウスを合わせると記録の一覧が見られる。 */
  function deviceHistoryBadge(student) {
    const history = deviceHistoryOf(student);
    if (!history.length) return "";
    const title = history.map(describeDeviceHistoryEntry).join("\n");
    return ` <span class="status-badge history-badge" title="${escapeHtml(title)}">記録${history.length}件</span>`;
  }

  // 学籍番号の出し方(年・組・番号の4桁/年・組・番号に分ける)。この先生のブラウザに覚えておく
  const NUMBER_STYLE_KEY = "accountManager.numberStyle";
  const numberStyle = document.getElementById("numberStyle");
  const showPasswordColumn = document.getElementById("showPasswordColumn");
  try { if (localStorage.getItem(NUMBER_STYLE_KEY) === "split") numberStyle.value = "split"; } catch (e) { /* 覚えられなくても使える */ }
  // ふりがなの出し方(登録のまま/カタカナ)。一覧の見せ方だけで、登録されているふりがなは変えない
  const KANA_STYLE_KEY = "accountManager.kanaStyle";
  const kanaStyle = document.getElementById("kanaStyle");
  try { if (localStorage.getItem(KANA_STYLE_KEY) === "katakana") kanaStyle.value = "katakana"; } catch (e) { /* 覚えられなくても使える */ }
  kanaStyle.addEventListener("change", () => {
    try { localStorage.setItem(KANA_STYLE_KEY, kanaStyle.value); } catch (e) { /* 覚えられなくても使える */ }
    renderTable();
  });

  /** ひらがな(と半角カタカナ)を全角カタカナにする。文字コードの差がいつも 0x60 なので、ずらすだけでよい */
  function toKatakana(text) {
    return String(text || "").replace(/[\uFF66-\uFF9F]+/g, (t) => t.normalize("NFKC"))
      .replace(/[ぁ-ゖゝゞ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
  }

  showPasswordColumn.checked = false; // 開き直したときは、いつも出さない

  numberStyle.addEventListener("change", () => {
    try { localStorage.setItem(NUMBER_STYLE_KEY, numberStyle.value); } catch (e) { /* 覚えられなくても使える */ }
    renderTable();
  });
  showPasswordColumn.addEventListener("change", () => {
    if (showPasswordColumn.checked && !confirm("一覧に「初期パスワード」の列を出しますか?\n\n画面では伏せ字ですが、この列を選んでコピーすると、本当のパスワードが貼り付けられます。貼り付けたファイルの置き場所に気をつけてください。")) {
      showPasswordColumn.checked = false;
      return;
    }
    renderTable();
  });

  function renderTable() {
    renderGaijiStatus();
    const split = numberStyle.value === "split";
    const katakana = kanaStyle.value === "katakana";
    const withPassword = showPasswordColumn.checked;
    // コピーしやすいよう、学籍番号・氏名・ふりがな・性別を隣どうしに並べる。
    // 氏名は、どちらの出し方でも左から4列目にする(style.css で左に固定しているため)
    document.getElementById("studentTableHead").innerHTML =
      [...(split ? ["年", "組", "番号"] : ["クラス", "出席番号", "学籍番号"]), "氏名", katakana ? "フリガナ" : "ふりがな", "性別", "Google ID",
        ...(withPassword ? ["初期パスワード"] : []), "端末", "その他サービス"]
        .map((h) => `<th>${h}</th>`).join("") + "<th data-nocopy>操作</th>";
    const list = sortedFiltered();
    tableBody.innerHTML = "";
    emptyMessage.hidden = list.length > 0;
    emptyMessage.textContent = students.length === 0
      ? "登録された生徒がいません。「生徒を追加」から登録してください。"
      : "条件に一致する生徒がいません。";
    document.getElementById("listCount").textContent = students.length ? `${list.length}人を表示中` : "";

    for (const student of list) {
      const tr = document.createElement("tr");
      const gaiji = gaijiFields(student);
      const gaijiBadge = gaiji.length
        ? ` <span class="gaiji-badge" title="独自の外字を含む項目: ${escapeHtml(gaiji.join("・"))}">外字あり</span>`
        : "";
      const statusBadge = isEnrolled(student)
        ? ""
        : ` <span class="status-badge">${escapeHtml(statusOf(student))}${student.statusDate ? " " + escapeHtml(formatDate(student.statusDate)) : ""}</span>`;
      const ngLabels = publicationNgLabels(student);
      const publicationBadge = ngLabels.length
        ? ` <span class="publication-badge" title="掲載不可: ${escapeHtml(ngLabels.join("・"))}${student.publicationNote ? "\nメモ: " + escapeHtml(student.publicationNote) : ""}">掲載不可あり</span>`
        : "";

      const siblings = isEnrolled(student) ? Family.siblingsOf(students, student) : [];
      const siblingBadge = siblings.length
        ? ` <span class="sibling-badge" title="兄弟: ${escapeHtml(siblings.map((s) => `${fourDigitNumber(s)} ${s.name}`).join("、"))}">兄弟</span>`
        : "";

      const otherServicesHtml = (student.otherServices || [])
        .map((svc) => `<span class="other-service-tag">${escapeHtml(svc.name)}</span>`)
        .join("");

      const n = split ? splitNumber(student) : null;
      const numberCells = split ? [n.year, n.group, n.number] : [student.className, student.number, fourDigitNumber(student)];

      // data-copy は、コピーしたときに入れる文字(印などを入れないため。table-copy.js)
      tr.innerHTML = `
        ${numberCells.map((v) => `<td>${escapeHtml(v || "")}</td>`).join("")}
        <td data-copy="${escapeHtml(student.name)}">${escapeHtml(student.name)}${statusBadge}${gaijiBadge}${publicationBadge}${siblingBadge}</td>
        <td>${escapeHtml(katakana ? toKatakana(student.kana) : student.kana || "")}</td>
        <td>${escapeHtml(student.gender || "")}</td>
        <td>${escapeHtml(student.googleId || "")}</td>
        ${withPassword ? `<td data-copy="${escapeHtml(student.googlePassword || "")}">${student.googlePassword ? SECRET_MASK : ""}</td>` : ""}
        <td data-copy="${escapeHtml(student.deviceNo || "")}">${escapeHtml(student.deviceNo || "")}${deviceLabel(student) ? ` <span class="status-badge">${escapeHtml(deviceLabel(student))}</span>` : ""}${deviceHistoryBadge(student)}</td>
        <td class="services-cell" data-copy="${escapeHtml((student.otherServices || []).map((svc) => svc.name).join("、"))}">${otherServicesHtml}</td>
        <td class="row-actions">
          <button class="btn btn-small" data-action="edit" data-id="${student.id}">${editMode ? "編集" : "詳細"}</button>
          <button class="btn btn-small" data-action="sheet" data-id="${student.id}">シート印刷</button>
          <button class="btn btn-small edit-only" data-action="reissue" data-id="${student.id}">再発行</button>
          <button class="btn btn-small btn-danger edit-only" data-action="delete" data-id="${student.id}">削除</button>
        </td>
      `;
      tableBody.appendChild(tr);
    }
  }

  tableBody.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const id = btn.dataset.id;
    const student = students.find((s) => s.id === id);
    if (!student) return;

    if (btn.dataset.action === "edit") {
      openModal(student);
    } else if (!editMode && (btn.dataset.action === "delete" || btn.dataset.action === "reissue")) {
      return;
    } else if (btn.dataset.action === "delete") {
      const message = `${student.name} さんのデータを削除しますか？\n\n`
        + "削除すると記録が残りません。転出・卒業の場合は、削除せずに編集画面の「在籍状況」を変更してください。";
      if (confirm(message)) {
        students = students.filter((s) => s.id !== id);
        saveStudents();
        renderTable();
      }
    } else if (btn.dataset.action === "sheet") {
      printStudentSheet(student);
    } else if (btn.dataset.action === "reissue") {
      openReissueModal(student);
    }
  });

  searchBox.addEventListener("input", renderTable);
  statusFilter.addEventListener("change", renderTable);

  // ---------- 生徒の登録・編集ダイアログ ----------

  const modal = document.getElementById("studentModal");
  const modalTitle = document.getElementById("modalTitle");
  const form = document.getElementById("studentForm");
  const fieldId = document.getElementById("studentId");
  const fieldStudentNo = document.getElementById("fieldStudentNo");
  const fieldManageNo = document.getElementById("fieldManageNo");
  const fieldName = document.getElementById("fieldName");
  const fieldKana = document.getElementById("fieldKana");
  const fieldGender = document.getElementById("fieldGender");
  const fieldClass = document.getElementById("fieldClass");
  const fieldNumber = document.getElementById("fieldNumber");
  const fieldGoogleId = document.getElementById("fieldGoogleId");
  const fieldGooglePassword = document.getElementById("fieldGooglePassword");
  const otherServicesList = document.getElementById("otherServicesList");
  const fieldStatus = document.getElementById("fieldStatus");
  const fieldStatusDate = document.getElementById("fieldStatusDate");
  const fieldStatusNote = document.getElementById("fieldStatusNote");

  fieldClass.addEventListener("input", () => refreshStudentNoField());
  fieldNumber.addEventListener("input", () => refreshStudentNoField());

  function refreshStatusFields() {
    const enrolled = fieldStatus.value === "在籍";
    document.getElementById("statusDetailRows").hidden = enrolled;
    if (!enrolled && !fieldStatusDate.value) fieldStatusDate.value = todayString();
  }

  fieldStatus.addEventListener("change", refreshStatusFields);

  const fieldDeviceNo = document.getElementById("fieldDeviceNo");
  const fieldDeviceSerial = document.getElementById("fieldDeviceSerial");
  const fieldDeviceStatus = document.getElementById("fieldDeviceStatus");
  const fieldNote = document.getElementById("fieldNote");
  const deviceHistoryList = document.getElementById("deviceHistoryList");

  /** 端末の記録を1行追加する。atTop なら先頭に(新しい記録が上に来るように)。 */
  function addDeviceHistoryRow(entry, atTop) {
    const row = document.createElement("div");
    row.className = "device-history-row";
    row.innerHTML = `
      <div class="device-history-line">
        <input type="date" class="dh-date" value="${escapeHtml(entry.date || "")}" aria-label="日付">
        <select class="dh-kind" aria-label="種類">
          ${DEVICE_HISTORY_KINDS.map((k) => `<option value="${k}" ${entry.kind === k ? "selected" : ""}>${k}</option>`).join("")}
        </select>
        <label class="dh-previous-label">以前の端末番号 <input type="text" class="dh-previous" value="${escapeHtml(entry.previousNo || "")}"></label>
        <button type="button" class="remove-btn edit-only" aria-label="この記録を削除">✕</button>
      </div>
      <input type="text" class="dh-note" value="${escapeHtml(entry.note || "")}" placeholder="内容(例: 画面割れ。業者に修理を依頼)">
    `;
    const kind = row.querySelector(".dh-kind");
    const previous = row.querySelector(".dh-previous");
    // 「交換」を選んだら、以前の端末番号に今の端末番号を入れておく(入力の手間を減らすため)
    kind.addEventListener("change", () => {
      if (kind.value === "交換" && !previous.value) previous.value = fieldDeviceNo.value.trim();
    });
    row.querySelector(".remove-btn").addEventListener("click", () => {
      if (confirm("この記録を削除しますか？\n(「保存」を押すまでは、キャンセルで元に戻せます)")) row.remove();
    });
    if (atTop) deviceHistoryList.prepend(row);
    else deviceHistoryList.appendChild(row);
    return row;
  }

  function renderDeviceHistory(student) {
    deviceHistoryList.innerHTML = "";
    for (const entry of student ? deviceHistoryOf(student) : []) addDeviceHistoryRow(entry, false);
  }

  function collectDeviceHistory() {
    return Array.from(deviceHistoryList.querySelectorAll(".device-history-row"))
      .map((row) => ({
        date: row.querySelector(".dh-date").value,
        kind: row.querySelector(".dh-kind").value,
        previousNo: row.querySelector(".dh-previous").value.trim(),
        note: row.querySelector(".dh-note").value.trim(),
      }))
      .filter((h) => h.date || h.previousNo || h.note);
  }

  document.getElementById("btnAddDeviceHistory").addEventListener("click", () => {
    const row = addDeviceHistoryRow({ date: todayString(), kind: "故障" }, true);
    row.querySelector(".dh-note").focus();
  });

  const publicationFields = document.getElementById("publicationFields");
  const fieldPublicationNote = document.getElementById("fieldPublicationNote");

  /** 掲載の項目ごとに「未確認/可/不可」の選択欄を作る */
  function renderPublicationFields(student) {
    publicationFields.innerHTML = "";
    if (publicationItems.length === 0) {
      publicationFields.innerHTML = '<p class="modal-help">確認する項目がありません(「設定」で追加できます)。</p>';
      return;
    }
    for (const item of publicationItems) {
      const value = student ? publicationValue(student, item.id) : "";
      const label = document.createElement("label");
      label.className = "publication-row";
      label.innerHTML = `
        <span>${escapeHtml(item.label)}</span>
        <select data-publication-id="${escapeHtml(item.id)}">
          <option value="">未確認</option>
          <option value="可" ${value === "可" ? "selected" : ""}>可</option>
          <option value="不可" ${value === "不可" ? "selected" : ""}>不可</option>
        </select>
      `;
      publicationFields.appendChild(label);
    }
  }

  /** 画面の選択を記録に戻す。設定から外した項目の記録も消さずに残す(項目を戻したときに使えるように)。 */
  function collectPublication(existing) {
    const result = { ...((existing && existing.publication) || {}) };
    for (const select of publicationFields.querySelectorAll("select[data-publication-id]")) {
      const id = select.dataset.publicationId;
      if (select.value) result[id] = select.value;
      else delete result[id];
    }
    return result;
  }

  function openModal(student) {
    form.reset();
    fieldStudentNo.dataset.auto = ""; // 前に開いた生徒の状態を残さない
    otherServicesList.innerHTML = "";
    renderPublicationFields(student);
    fieldPublicationNote.value = (student && student.publicationNote) || "";

    if (student) {
      modalTitle.textContent = editMode ? "生徒を編集" : "生徒の詳細";
      fieldId.value = student.id;
      fieldManageNo.value = student.manageNo || "";
      fieldStudentNo.value = fourDigitNumber(student);
      fieldName.value = student.name;
      fieldKana.value = student.kana || "";
      fieldClass.value = student.className;
      fieldNumber.value = student.number;
      fieldGender.value = student.gender || "";
      fieldGoogleId.value = student.googleId || "";
      fieldGooglePassword.value = student.googlePassword || "";
      fieldStatus.value = statusOf(student);
      fieldStatusDate.value = student.statusDate || "";
      fieldStatusNote.value = student.statusNote || "";
      fieldDeviceNo.value = student.deviceNo || "";
      fieldDeviceSerial.value = student.deviceSerial || "";
      fieldDeviceStatus.value = DEVICE_STATUSES.includes(student.deviceStatus) ? student.deviceStatus : "";
      fieldNote.value = student.note || "";
      for (const svc of student.otherServices || []) {
        addOtherServiceBlock(svc);
      }
    } else {
      modalTitle.textContent = "生徒を追加";
      fieldId.value = "";
      fieldStatus.value = "在籍";
    }
    refreshStatusFields();
    renderDeviceHistory(student);
    renderReissueHistory(student);
    siblingIds = Family.siblingsOf(students, student).map((s) => s.id);
    siblingSearch.value = "";
    renderSiblings();

    updateNameGaijiWarning();
    googlePasswordRevealed = false;
    refreshGooglePasswordMask();
    setFormReadOnly(!editMode);
    modal.hidden = false;
    refreshStudentNoField();
    if (editMode) fieldName.focus();
  }

  // ---------- 兄弟(family.js) ----------
  // 画面で選んでいる兄弟の id。「保存」を押したときに反映する
  let siblingIds = [];
  const siblingList = document.getElementById("siblingList");
  const siblingSearch = document.getElementById("siblingSearch");
  const siblingLabel = (s) => `${fourDigitNumber(s) || s.className} ${s.name}`;

  function renderSiblings() {
    const list = siblingIds.map((id) => students.find((s) => s.id === id)).filter(Boolean);
    siblingList.innerHTML = list.length
      ? list.map((s) => `<li>${escapeHtml(siblingLabel(s))} <button type="button" class="btn btn-small edit-only" data-sibling="${escapeHtml(s.id)}">外す</button></li>`).join("")
      : "<li>(登録なし)</li>";
    document.getElementById("siblingOptions").innerHTML = students
      .filter((s) => isEnrolled(s) && s.id !== fieldId.value && !siblingIds.includes(s.id))
      .map((s) => `<option value="${escapeHtml(siblingLabel(s))}"></option>`).join("");
  }

  siblingList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-sibling]");
    if (!btn) return;
    siblingIds = siblingIds.filter((id) => id !== btn.dataset.sibling);
    renderSiblings();
  });

  function addSibling() {
    const text = siblingSearch.value.trim();
    if (!text) return;
    const found = students.filter((s) => isEnrolled(s) && s.id !== fieldId.value && !siblingIds.includes(s.id)
      && (siblingLabel(s) === text || fourDigitNumber(s) === text || s.name === text));
    if (found.length !== 1) {
      alert(found.length ? "同じ氏名の生徒が何人かいます。出てくる候補から、学籍番号の付いたものを選んでください。" : `「${text}」にあてはまる在籍中の生徒が見つかりません。出てくる候補から選ぶか、学籍番号(4桁)を入れてください。`);
      return;
    }
    // その生徒にもう兄弟がいれば、いっしょに足す
    siblingIds.push(found[0].id, ...Family.siblingsOf(students, found[0]).map((s) => s.id).filter((id) => id !== fieldId.value && !siblingIds.includes(id)));
    siblingSearch.value = "";
    renderSiblings();
  }
  document.getElementById("btnAddSibling").addEventListener("click", addSibling);
  siblingSearch.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault(); // Enter で生徒の保存までしてしまわないように
    addSibling();
  });

  /** 学籍番号の欄を、入力中のクラス・出席番号に合わせる。4桁で作れないクラスのときだけ、手で入れられるようにする */
  function refreshStudentNoField() {
    const auto = StudentNumber.fromSeat({ className: fieldClass.value, number: fieldNumber.value });
    const wasAuto = fieldStudentNo.dataset.auto === "1";
    if (auto) fieldStudentNo.value = auto;
    else if (wasAuto) fieldStudentNo.value = "";
    fieldStudentNo.dataset.auto = auto ? "1" : "";
    fieldStudentNo.readOnly = Boolean(auto) || !editMode;
    fieldManageNo.readOnly = true; // 自動で付く番号なので、いつも見るだけ
  }

  /** 閲覧のみのときも同じダイアログを出すが、何も変更できない(パスワードの「表示」ボタンだけは使える)。 */
  function setFormReadOnly(readOnly) {
    for (const el of form.querySelectorAll("input, textarea")) {
      if (el.type !== "hidden") el.readOnly = readOnly;
    }
    for (const el of form.querySelectorAll("select")) el.disabled = readOnly;
    document.getElementById("btnCancelModal").textContent = readOnly ? "閉じる" : "キャンセル";
  }

  const btnToggleGooglePassword = document.getElementById("btnToggleGooglePassword");
  let googlePasswordRevealed = false;

  function refreshGooglePasswordMask() {
    setMasked(fieldGooglePassword, !googlePasswordRevealed);
    btnToggleGooglePassword.textContent = googlePasswordRevealed ? "隠す" : "表示";
  }

  btnToggleGooglePassword.addEventListener("click", () => {
    googlePasswordRevealed = !googlePasswordRevealed;
    refreshGooglePasswordMask();
  });

  const nameGaijiWarning = document.getElementById("nameGaijiWarning");

  function updateNameGaijiWarning() {
    nameGaijiWarning.hidden = !hasGaiji(fieldName.value);
  }

  fieldName.addEventListener("input", updateNameGaijiWarning);

  function closeModal() {
    modal.hidden = true;
  }

  function addFieldRow(container, data) {
    const row = document.createElement("div");
    row.className = "other-service-field-row";
    row.innerHTML = `
      <input type="text" class="field-label" placeholder="項目名(例: ID)" value="${escapeHtml(data?.label || "")}">
      <input type="text" class="field-value" placeholder="値" autocomplete="off" value="${escapeHtml(data?.value || "")}">
      <button type="button" class="secret-btn toggle-btn">表示</button>
      <button type="button" class="secret-btn generate-btn edit-only">生成</button>
      <button type="button" class="remove-btn edit-only" aria-label="この項目を削除">✕</button>
    `;
    const labelInput = row.querySelector(".field-label");
    const valueInput = row.querySelector(".field-value");
    const toggle = row.querySelector(".toggle-btn");
    const generate = row.querySelector(".generate-btn");
    let revealed = false;
    const refresh = () => {
      const secret = isPasswordLabel(labelInput.value);
      toggle.hidden = !secret;
      generate.hidden = !secret;
      setMasked(valueInput, secret && !revealed);
      toggle.textContent = revealed ? "隠す" : "表示";
    };
    toggle.addEventListener("click", () => { revealed = !revealed; refresh(); });
    generate.addEventListener("click", () => {
      valueInput.value = generatePassword();
      revealed = true;
      refresh();
    });
    labelInput.addEventListener("input", refresh);
    refresh();
    row.querySelector(".remove-btn").addEventListener("click", () => row.remove());
    container.appendChild(row);
  }

  function addOtherServiceBlock(data) {
    const block = document.createElement("div");
    block.className = "other-service-block";
    block.innerHTML = `
      <div class="other-service-header">
        <input type="text" class="svc-name" placeholder="サービス名(例: タイピング練習)" value="${escapeHtml(data?.name || "")}">
        <button type="button" class="edit-only" aria-label="このサービスを削除">✕ サービス削除</button>
      </div>
      <div class="other-service-fields"></div>
      <button type="button" class="btn btn-small btn-add-field edit-only">+ 項目を追加</button>
    `;
    const fieldsContainer = block.querySelector(".other-service-fields");
    const initialFields = (data && data.fields && data.fields.length)
      ? data.fields
      : [{ label: "ID", value: "" }, { label: "パスワード", value: "" }];
    for (const f of initialFields) addFieldRow(fieldsContainer, f);

    block.querySelector(".other-service-header button").addEventListener("click", () => block.remove());
    block.querySelector(".btn-add-field").addEventListener("click", () => addFieldRow(fieldsContainer, null));

    otherServicesList.appendChild(block);
  }

  document.getElementById("btnAddStudent").addEventListener("click", () => openModal(null));
  document.getElementById("btnCancelModal").addEventListener("click", closeModal);
  document.getElementById("btnAddOtherService").addEventListener("click", () => addOtherServiceBlock(null));

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!editMode) return;

    const otherServices = Array.from(otherServicesList.querySelectorAll(".other-service-block"))
      .map((block) => {
        const name = block.querySelector(".svc-name").value.trim();
        const fields = Array.from(block.querySelectorAll(".other-service-field-row"))
          .map((row) => ({
            label: row.querySelector(".field-label").value.trim(),
            value: row.querySelector(".field-value").value.trim(),
          }))
          .filter((f) => f.label || f.value);
        return { name, fields };
      })
      .filter((svc) => svc.name || svc.fields.length);

    const studentData = {
      id: fieldId.value || generateId(),
      studentNo: fieldStudentNo.value.trim(),
      name: fieldName.value.trim(),
      kana: fieldKana.value.trim(),
      className: fieldClass.value.trim(),
      number: fieldNumber.value.trim(),
      gender: fieldGender.value,
      googleId: fieldGoogleId.value.trim(),
      googlePassword: fieldGooglePassword.value.trim(),
      status: fieldStatus.value,
      statusDate: fieldStatus.value === "在籍" ? "" : fieldStatusDate.value,
      statusNote: fieldStatus.value === "在籍" ? "" : fieldStatusNote.value.trim(),
      deviceNo: fieldDeviceNo.value.trim(),
      deviceSerial: fieldDeviceSerial.value.trim(),
      deviceStatus: fieldDeviceStatus.value,
      deviceHistory: collectDeviceHistory(),
      note: fieldNote.value.trim(),
      publication: collectPublication(students.find((s) => s.id === fieldId.value)),
      publicationNote: fieldPublicationNote.value.trim(),
      otherServices,
    };

    const seatDup = isEnrolled(studentData)
      && students.find((s) => s.id !== studentData.id && isEnrolled(s) && studentKey(s) === studentKey(studentData));
    if (seatDup && !confirm(`${studentData.className} ${studentData.number}番には、すでに ${seatDup.name} さんが登録されています。このまま保存しますか？`)) {
      return;
    }

    const deviceDup = studentData.deviceNo
      && students.find((s) => s.id !== studentData.id && isEnrolled(s) && s.deviceNo === studentData.deviceNo);
    if (deviceDup && !confirm(`端末番号「${studentData.deviceNo}」は ${deviceDup.className} ${deviceDup.name} さんに登録されています。このまま保存しますか？`)) {
      return;
    }

    const existing = students.find((s) => s.id === studentData.id);
    if (existing) {
      Object.assign(existing, studentData);
    } else {
      students.push(studentData);
    }
    if (isEnrolled(studentData)) Family.setSiblings(students, existing || studentData, siblingIds);

    saveStudents();
    renderTable();
    closeModal();
  });

  // ---------- ファイルのダウンロード ----------

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // 今日の日付(例: 2026-09-27)。toISOString() は世界標準時のため、日本時間の朝9時前だと前日になってしまうので使わない。
  function todayString() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // ---------- Excel での一括書き出し・読み込み ----------

  /** 性別の欄を「男」「女」にする(「男子」「M」なども読む)。分からなければ空 */
  function parseGender(v) {
    const t = String(v || "").normalize("NFKC").trim();
    if (/^(男|男子|M|male|1)$/i.test(t)) return "男";
    if (/^(女|女子|F|female|2)$/i.test(t)) return "女";
    return "";
  }

  const EXCEL_FIELDS = [
    { key: "manageNo", header: "生徒管理番号", aliases: ["管理番号"], parse: (v) => v.normalize("NFKC").trim() },  // 変わらない番号。同じ生徒かを見分ける(2026-12-12)
    { key: "studentNo", header: "学籍番号", get: (s) => fourDigitNumber(s) },  // 年・組・番号の4桁。クラスと出席番号から作る
    { key: "name", header: "氏名" },
    { key: "kana", header: "ふりがな", aliases: ["フリガナ", "よみがな", "読み仮名"] },  // 定期テストアプリなどが名簿と一緒に読み込む(2026-10-27)
    { key: "className", header: "クラス" },
    { key: "number", header: "出席番号" },
    { key: "gender", header: "性別", aliases: ["男女"], parse: parseGender },  // 名簿の男女別・性別の列に使う(2026-11-16)
    { key: "googleId", header: "GoogleID", aliases: ["Google ID"] },
    { key: "googlePassword", header: "Google初期パスワード", aliases: ["Google 初期パスワード"] },
    { key: "status", header: "在籍状況", get: statusOf, parse: (v) => (STATUSES.includes(v) ? v : "") },
    { key: "statusDate", header: "異動日", parse: normalizeDateText },
    { key: "statusNote", header: "異動メモ" },
    { key: "deviceNo", header: "端末番号" },
    { key: "deviceSerial", header: "シリアル番号" },
    { key: "deviceStatus", header: "端末状態", parse: (v) => (DEVICE_STATUSES.includes(v) ? v : "") },
    { key: "publicationNote", header: "掲載メモ" },
    { key: "familyId", header: "家庭番号" },  // 兄弟は同じ番号(family.js。2026-12-12)
    { key: "note", header: "備考" },
  ];

  // 書き出しだけの列。端末の記録は1人に何件もあり、Excel の1つのセルから正しく読み戻せないため、
  // 読み込みでは使わない(見出しに「書き出しのみ」と書いておく)。記録はアプリの編集画面で入力する。
  const EXPORT_ONLY_FIELDS = [
    { header: "以前の端末番号(書き出しのみ)", get: (s) => deviceHistoryOf(s).map((h) => h.previousNo).filter(Boolean).join("、") },
    { header: "端末の記録(書き出しのみ)", get: (s) => deviceHistoryOf(s).map(describeDeviceHistoryEntry).join("\n") },
  ];
  const FIXED_HEADERS = [...EXCEL_FIELDS.map((f) => f.header), ...EXPORT_ONLY_FIELDS.map((f) => f.header)];

  // 掲載の項目は学校ごとに変わるので、「掲載:項目名」という見出しの列にする。
  // (「 - 」を使うと、その他サービスの列「サービス名 - 項目名」と区別できなくなるため、別の書き方にしている)
  const PUBLICATION_HEADER_PREFIX = "掲載:";

  function publicationHeaders() {
    return publicationItems.map((i) => PUBLICATION_HEADER_PREFIX + i.label);
  }

  /** 見出しから掲載の項目を探す(「掲載：」のような全角のコロンでもよい) */
  function publicationItemForHeader(header) {
    const m = header.match(/^掲載\s*[:：]\s*(.+)$/);
    return m ? publicationItems.find((i) => i.label === m[1].trim()) || null : null;
  }

  /** Accepts 2026-03-31, 2026/3/31 or 2026年3月31日 and returns YYYY-MM-DD ("" if not a date). */
  function normalizeDateText(text) {
    const m = toHalfWidthDigits(text).match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
    if (!m) return "";
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }

  function collectServiceColumns() {
    const dynamicCols = [];
    const colSeen = new Set();
    for (const s of students) {
      for (const svc of s.otherServices || []) {
        for (const f of svc.fields || []) {
          if (!svc.name || !f.label) continue;
          const key = svc.name + "||" + f.label;
          if (!colSeen.has(key)) {
            colSeen.add(key);
            dynamicCols.push({ svcName: svc.name, fieldLabel: f.label, header: `${svc.name} - ${f.label}` });
          }
        }
      }
    }
    return dynamicCols;
  }

  // セルを文字列形式("@")にしておくと、Excel に 0123 のようなIDを入れても先頭の0が消えない。
  function applyTextFormat(ws, lastRow, colCount) {
    for (let r = 1; r <= lastRow; r++) {
      for (let c = 0; c < colCount; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr] || (ws[addr] = { t: "s", v: "" });
        cell.t = "s";
        cell.v = String(cell.v ?? "");
        cell.z = "@";
      }
    }
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastRow, c: colCount - 1 } });
    ws["!cols"] = Array.from({ length: colCount }, () => ({ wch: 20 }));
  }

  function buildExcelAoa() {
    const dynamicCols = collectServiceColumns();
    const headers = [...FIXED_HEADERS, ...publicationHeaders(), ...dynamicCols.map((c) => c.header)];
    const rows = students.map((s) => {
      const row = EXCEL_FIELDS.map((f) => (f.get ? f.get(s) : s[f.key] || ""));
      for (const f of EXPORT_ONLY_FIELDS) row.push(f.get(s));
      for (const item of publicationItems) row.push(publicationValue(s, item.id));
      for (const col of dynamicCols) {
        const svc = (s.otherServices || []).find((x) => x.name === col.svcName);
        const field = svc ? (svc.fields || []).find((f) => f.label === col.fieldLabel) : null;
        row.push(field ? field.value : "");
      }
      return row;
    });

    return [headers, ...rows];
  }

  document.getElementById("btnExportExcel").addEventListener("click", () => {
    if (students.length === 0) {
      alert("書き出す生徒データがありません。");
      return;
    }
    const aoa = buildExcelAoa();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    applyTextFormat(ws, aoa.length - 1, aoa[0].length);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "生徒一覧");
    XLSX.writeFile(wb, `account-manager-${todayString()}.xlsx`);
  });

  document.getElementById("btnExcelTemplate").addEventListener("click", () => {
    const dynamicCols = collectServiceColumns();
    const serviceHeaders = dynamicCols.length
      ? dynamicCols.map((c) => c.header)
      : ["タイピング練習 - ID", "タイピング練習 - パスワード"];
    // テンプレートには、読み込みに使わない「書き出しのみ」の列は入れない
    const headers = [...EXCEL_FIELDS.map((f) => f.header), ...publicationHeaders(), ...serviceHeaders];

    const ws = XLSX.utils.aoa_to_sheet([headers]);
    applyTextFormat(ws, 200, headers.length);

    const help = XLSX.utils.aoa_to_sheet([
      ["名簿・アカウント管理 取り込み用テンプレートの使い方"],
      [""],
      ["・1行目の見出しは変更しないでください。1行に生徒1人分を入力します。"],
      ["・氏名・クラス・出席番号は必須です。氏名は姓と名の間にスペースを入れてください。"],
      ["・「追加・更新」で読み込むと、生徒管理番号が同じ生徒を更新します(番号がないときは、クラス・出席番号と氏名が同じ生徒)。それ以外は新しい生徒として追加します。"],
      ["・生徒管理番号は、アプリが自動で付ける、卒業まで変わらない番号です。新しい生徒は空欄のままにしてください。"],
      ["・学籍番号は年・組・番号の4桁(例: 1203)です。クラスと出席番号を入れれば、空欄でもアプリが作ります。"],
      ["・クラス替えのときは、「Excel書き出し」のファイルを使い、生徒管理番号を入れたまま新しいクラス・出席番号を入力して読み込むと、まとめて変更できます。"],
      ["・家庭番号は、兄弟の生徒に同じ番号(例: K001)を入れると、兄弟としてつながります。空欄でもかまいません。"],
      ["・その他のサービスは「サービス名 - 項目名」の形式の見出しで列を追加できます。例: 英会話 - ID、英会話 - URL"],
      ["・在籍状況は「在籍」「転出」「卒業」のいずれかです(空欄は在籍として扱います)。異動日は 2026/3/31 のように入力します。"],
      ["・端末状態は「使用中」「未配布」「返却済」のいずれかです。故障・修理・交換の記録は、アプリの編集画面で入力します(「書き出しのみ」の列は読み込みません)。"],
      ["・「掲載:」で始まる列は、名前・写真の掲載の可否です。「可」か「不可」を入力します(○・×でも可。空欄は未確認)。条件などは「掲載メモ」に書きます。"],
      ["・セルは文字列形式になっているため、0から始まるIDもそのまま入力できます。"],
      ["・入力後、アプリの「Excel読み込み」から取り込んでください。"],
    ]);
    help["!cols"] = [{ wch: 100 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "生徒一覧");
    XLSX.utils.book_append_sheet(wb, help, "使い方");
    XLSX.writeFile(wb, "account-manager-template.xlsx");
  });

  function cellText(cell) {
    if (!cell) return "";
    // 表示形式(例 "0000")が付いた数値は、見た目どおりの文字にする。標準のままだと長いIDが 1.23E+11 のようになってしまう。
    if (cell.t === "n" && cell.z && cell.z !== "General" && cell.w) return cell.w.trim();
    return String(cell.v ?? "").trim();
  }

  /**
   * Excel(.xlsx/.xls)か CSV のファイルを読む。CSV は文字コードが UTF-8 か Shift_JIS(Excel で
   * 「CSV」で保存したもの)のどちらでも読めるようにする。CSV の値はすべて文字として読む
   * (「0012」のような番号の先頭の 0 が消えないように)。
   */
  async function readSpreadsheetFile(file) {
    const buf = await file.arrayBuffer();
    if (/\.(csv|txt)$/i.test(file.name)) {
      let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
      catch (e) { text = new TextDecoder("shift_jis").decode(buf); }
      return XLSX.read(text.replace(/^﻿/, ""), { type: "string", raw: true });
    }
    return XLSX.read(buf, { type: "array", cellNF: true });
  }

  function readSheetAsText(ws) {
    if (!ws || !ws["!ref"]) return [];
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const aoa = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const row = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        row.push(cellText(ws[XLSX.utils.encode_cell({ r, c })]));
      }
      aoa.push(row);
    }
    return aoa;
  }

  const FIXED_HEADER_MAP = {};
  for (const f of EXCEL_FIELDS) {
    for (const h of [f.header, ...(f.aliases || [])]) FIXED_HEADER_MAP[h] = f.key;
  }

  const fileImportExcel = document.getElementById("fileImportExcel");
  document.getElementById("btnImportExcel").addEventListener("click", () => fileImportExcel.click());

  const importModal = document.getElementById("importModal");
  const importSummary = document.getElementById("importSummary");
  let pendingImport = [];

  function studentKey(s) {
    return `${s.className}\u0000${s.number}`;
  }

  function findSeatConflicts() {
    const bySeat = new Map();
    for (const s of students) {
      if (!isEnrolled(s) || !s.className || !s.number) continue;
      const key = studentKey(s);
      if (!bySeat.has(key)) bySeat.set(key, []);
      bySeat.get(key).push(s);
    }
    return Array.from(bySeat.values()).filter((group) => group.length > 1);
  }

  function findDeviceConflicts() {
    const byDevice = new Map();
    for (const s of students) {
      if (!isEnrolled(s) || !s.deviceNo) continue;
      if (!byDevice.has(s.deviceNo)) byDevice.set(s.deviceNo, []);
      byDevice.get(s.deviceNo).push(s);
    }
    return Array.from(byDevice.values()).filter((group) => group.length > 1);
  }

  function describeSeatConflicts(conflicts) {
    return conflicts
      .slice(0, 10)
      .map((g) => `・${g[0].className} ${g[0].number}番: ${g.map((s) => s.name).join("、")}`)
      .join("\n") + (conflicts.length > 10 ? `\n・ほか${conflicts.length - 10}件` : "");
  }

  function mergeStudent(target, incoming) {
    for (const { key } of EXCEL_FIELDS) {
      if (key === "manageNo" && target.manageNo) continue; // 一度付けた番号は変えない
      if (incoming[key]) target[key] = incoming[key];
    }
    // 掲載は、Excel に「可」「不可」が入っている項目だけ上書きする(空欄は今の記録を変えない)
    for (const [id, value] of Object.entries(incoming.publication || {})) {
      target.publication = { ...(target.publication || {}), [id]: value };
    }
    target.otherServices = target.otherServices || [];
    for (const svc of incoming.otherServices) {
      const existing = target.otherServices.find((x) => x.name === svc.name);
      if (!existing) {
        target.otherServices.push(svc);
        continue;
      }
      for (const f of svc.fields) {
        const field = existing.fields.find((x) => x.label === f.label);
        if (field) field.value = f.value;
        else existing.fields.push(f);
      }
    }
  }

  function applyImport(mode) {
    let added = 0;
    let updated = 0;
    let skipped = 0;
    let skippedConflict = 0;
    let sameName = [];

    if (mode === "replace") {
      const valid = pendingImport.filter((s) => s.name);
      skipped = pendingImport.length - valid.length;
      valid.forEach(StudentNumber.fillSeat);
      StudentNumber.inheritNumbers(students, valid);
      // 家庭番号の列がないファイルで置き換えても、兄弟のつながりが消えないように引き継ぐ
      if (!valid.some((s) => s.familyId)) {
        const family = new Map(students.filter((s) => s.manageNo && s.familyId).map((s) => [s.manageNo, s.familyId]));
        for (const s of valid) if (family.has(s.manageNo)) s.familyId = family.get(s.manageNo);
      }
      students = valid;
      added = valid.length;
    } else {
      // どの行がどの生徒かは student-number.js の planMerge が決める(生徒管理番号 → 同じ席で同じ氏名)
      const plan = StudentNumber.planMerge(students, pendingImport);
      skipped = plan.skipped;
      if (plan.conflict.length) {
        const lines = plan.conflict.slice(0, 10).map(({ target, row }) => `・${target.className} ${target.number}番: 今は ${target.name} → Excel は ${row.name}`);
        if (plan.conflict.length > 10) lines.push(`・ほか${plan.conflict.length - 10}人`);
        if (confirm(`Excel に生徒管理番号がなく、同じクラス・出席番号に、氏名の違う生徒がいます(${plan.conflict.length}人)。\n${lines.join("\n")}\n\n`
          + "同じ生徒の氏名を直したものなら「OK」(今の生徒を更新します)。\n別の生徒なら「キャンセル」(この行は読み込みません。ほかの行は読み込みます)。\n\n"
          + "新入生の読み込みでこれが出たときは、「キャンセル」を押し、先に「年度更新」をしてください。")) {
          plan.update.push(...plan.conflict);
        } else {
          skippedConflict = plan.conflict.length;
        }
      }
      for (const { target, row } of plan.update) mergeStudent(target, row);
      students.push(...plan.add);
      updated = plan.update.length;
      added = plan.add.length;
      sameName = plan.sameName;
    }

    saveStudents();
    renderTable();
    const parts = [`追加 ${added}件`];
    if (mode === "merge") parts.push(`更新 ${updated}件`);
    if (skipped) parts.push(`スキップ ${skipped}件(氏名なし)`);
    if (skippedConflict) parts.push(`読み込まなかった行 ${skippedConflict}件(同じ席に別の生徒)`);
    const sameNameText = sameName.length
      ? `\n\n同じ氏名の生徒がすでにいるのに、新しい生徒として追加しました。同じ生徒なら、片方を削除してください。\n${sameName.slice(0, 10).map((x) => `・${x.className} ${x.number}番 ${x.name}`).join("\n")}`
      : "";
    const conflicts = findSeatConflicts();
    const conflictText = conflicts.length
      ? `\n\n同じクラス・出席番号の生徒が重複しています。確認してください。\n${describeSeatConflicts(conflicts)}`
      : "";
    const deviceConflicts = findDeviceConflicts();
    const deviceText = deviceConflicts.length
      ? `\n\n同じ端末番号が複数の在籍生徒に登録されています。\n${deviceConflicts.slice(0, 10).map((g) => `・${g[0].deviceNo}: ${g.map((s) => s.name).join("、")}`).join("\n")}`
      : "";
    alert(`読み込みました: ${parts.join(" / ")}${conflictText}${sameNameText}${deviceText}`);
  }

  const importGaijiWarning = document.getElementById("importGaijiWarning");
  const IMPORT_GAIJI_LIST_LIMIT = 10;

  function renderImportGaijiWarning(list) {
    const withGaiji = list.filter((s) => gaijiFields(s).length > 0);
    importGaijiWarning.hidden = withGaiji.length === 0;
    importGaijiWarning.innerHTML = "";
    if (withGaiji.length === 0) return;

    const heading = document.createElement("p");
    heading.textContent = `${withGaiji.length}件に独自の外字が含まれています(外字は「〓」で表示)。読み込んだ後、通常の漢字に置き換えることをおすすめします。`;
    const ul = document.createElement("ul");
    for (const s of withGaiji.slice(0, IMPORT_GAIJI_LIST_LIMIT)) {
      const li = document.createElement("li");
      li.textContent = describeGaijiStudent(s);
      ul.appendChild(li);
    }
    importGaijiWarning.append(heading, ul);
    if (withGaiji.length > IMPORT_GAIJI_LIST_LIMIT) {
      const more = document.createElement("p");
      more.textContent = `ほか${withGaiji.length - IMPORT_GAIJI_LIST_LIMIT}件`;
      importGaijiWarning.appendChild(more);
    }
  }

  document.getElementById("btnCancelImport").addEventListener("click", () => {
    importModal.hidden = true;
    pendingImport = [];
  });

  document.getElementById("btnConfirmImport").addEventListener("click", () => {
    const mode = importModal.querySelector('input[name="importMode"]:checked').value;
    if (mode === "replace" && students.length > 0
        && !confirm(`現在の${students.length}件のデータはすべて削除されます。よろしいですか？`)) {
      return;
    }
    importModal.hidden = true;
    applyImport(mode);
    pendingImport = [];
  });

  fileImportExcel.addEventListener("change", async () => {
    const file = fileImportExcel.files[0];
    if (!file) return;
    try {
      const wb = await readSpreadsheetFile(file);
      const aoa = readSheetAsText(wb.Sheets[wb.SheetNames[0]]);
      if (aoa.length < 2) throw new Error("データ行が見つかりません");

      const headers = aoa[0].map((h) => String(h ?? "").trim());
      const publicationColumns = headers
        .map((h, idx) => ({ idx, item: publicationItemForHeader(h) }))
        .filter((c) => c.item);
      const dynamicColumns = headers
        .map((h, idx) => ({ h, idx }))
        // 「掲載:」の列は、設定にない項目名でもサービスの列とは見なさない
        .filter(({ h }) => h && !FIXED_HEADER_MAP[h] && !/^掲載\s*[:：]/.test(h))
        .map(({ h, idx }) => {
          const sepIdx = h.indexOf(" - ");
          if (sepIdx === -1) return null;
          return { idx, serviceName: h.slice(0, sepIdx).trim(), fieldLabel: h.slice(sepIdx + 3).trim() };
        })
        .filter(Boolean);

      const importedStudents = [];
      for (let r = 1; r < aoa.length; r++) {
        const row = aoa[r];
        if (row.every((c) => c === "")) continue;

        const student = { id: generateId(), otherServices: [] };
        for (const { key } of EXCEL_FIELDS) student[key] = "";
        headers.forEach((h, idx) => {
          const key = FIXED_HEADER_MAP[h];
          if (!key) return;
          const field = EXCEL_FIELDS.find((f) => f.key === key);
          student[key] = field.parse ? field.parse(row[idx]) : row[idx];
        });

        const serviceMap = new Map();
        for (const col of dynamicColumns) {
          const value = row[col.idx];
          if (!value) continue;
          if (!serviceMap.has(col.serviceName)) serviceMap.set(col.serviceName, []);
          serviceMap.get(col.serviceName).push({ label: col.fieldLabel, value });
        }
        student.otherServices = Array.from(serviceMap.entries()).map(([name, fields]) => ({ name, fields }));

        student.publication = {};
        for (const col of publicationColumns) {
          const value = parsePublicationText(row[col.idx]);
          if (value) student.publication[col.item.id] = value;
        }

        if (!student.name && !student.manageNo && !student.studentNo && !(student.className && student.number)) continue;
        importedStudents.push(student);
      }

      if (importedStudents.length === 0) {
        alert("インポートできる行が見つかりませんでした。");
        return;
      }

      pendingImport = importedStudents;
      importSummary.textContent = `「${file.name}」から${importedStudents.length}件のデータが見つかりました。読み込み方法を選んでください。`;
      renderImportGaijiWarning(importedStudents);
      importModal.querySelector('input[value="merge"]').checked = true;
      importModal.hidden = false;
    } catch (err) {
      alert("読み込みに失敗しました: " + err.message);
    } finally {
      fileImportExcel.value = "";
    }
  });

  // ---------- アカウントシートのレイアウト設定 ----------

  const sheetLayoutModal = document.getElementById("sheetLayoutModal");
  const layoutItemList = document.getElementById("layoutItemList");
  const layoutPreview = document.getElementById("layoutPreview");

  function renderLayoutEditor() {
    layoutItemList.innerHTML = "";
    sheetLayout.forEach((item, idx) => {
      const li = document.createElement("li");
      li.className = "layout-item-row";
      li.innerHTML = `
        <label>
          <input type="checkbox" class="layout-visible" ${item.visible ? "checked" : ""}>
          ${escapeHtml(item.label)}
        </label>
        <div class="move-buttons">
          <button type="button" data-dir="up" ${idx === 0 ? "disabled" : ""} aria-label="上へ">▲</button>
          <button type="button" data-dir="down" ${idx === sheetLayout.length - 1 ? "disabled" : ""} aria-label="下へ">▼</button>
        </div>
      `;
      li.querySelector(".layout-visible").addEventListener("change", (e) => {
        item.visible = e.target.checked;
        saveLayout();
        renderLayoutPreview();
      });
      li.querySelectorAll(".move-buttons button").forEach((btn) => {
        btn.addEventListener("click", () => {
          const dir = btn.dataset.dir;
          const newIdx = dir === "up" ? idx - 1 : idx + 1;
          if (newIdx < 0 || newIdx >= sheetLayout.length) return;
          const tmp = sheetLayout[idx];
          sheetLayout[idx] = sheetLayout[newIdx];
          sheetLayout[newIdx] = tmp;
          saveLayout();
          renderLayoutEditor();
          renderLayoutPreview();
        });
      });
      layoutItemList.appendChild(li);
    });
  }

  function renderLayoutPreview() {
    const sample = students[0] || SAMPLE_STUDENT;
    layoutPreview.innerHTML = buildSheetHtml(maskSecrets(sample));
  }

  const optTitle = document.getElementById("optTitle");
  const optHeaderText = document.getElementById("optHeaderText");
  const optMessage = document.getElementById("optMessage");
  const optNotice = document.getElementById("optNotice");

  function syncSheetOptionsFromForm() {
    sheetOptions.title = optTitle.value;
    sheetOptions.headerText = optHeaderText.value;
    sheetOptions.message = optMessage.value;
    sheetOptions.notice = optNotice.value;
    saveSheetOptions();
    renderLayoutPreview();
  }

  for (const el of [optTitle, optHeaderText, optMessage, optNotice]) {
    el.addEventListener("input", syncSheetOptionsFromForm);
  }

  document.getElementById("btnResetNotice").addEventListener("click", () => {
    optNotice.value = DEFAULT_NOTICE;
    syncSheetOptionsFromForm();
  });

  document.getElementById("btnSheetLayout").addEventListener("click", () => {
    optTitle.value = sheetOptions.title;
    optHeaderText.value = sheetOptions.headerText;
    optMessage.value = sheetOptions.message;
    optNotice.value = sheetOptions.notice;
    renderLayoutEditor();
    renderLayoutPreview();
    sheetLayoutModal.hidden = false;
  });
  document.getElementById("btnCloseSheetLayout").addEventListener("click", () => { sheetLayoutModal.hidden = true; });
  sheetLayoutModal.addEventListener("click", (e) => {
    if (e.target === sheetLayoutModal) sheetLayoutModal.hidden = true;
  });

  // ---------- アカウントシートの作成(印刷・PDF保存) ----------


  const CODE_FIELDS = new Set(["googleId", "googlePassword", "deviceNo"]);

  function buildSheetHtml(student, options = {}) {
    const blocks = [];
    let pendingRows = [];

    function flushPendingRows() {
      if (pendingRows.length) {
        blocks.push(`<table>${pendingRows.join("")}</table>`);
        pendingRows = [];
      }
    }

    for (const item of sheetLayout) {
      if (!item.visible) continue;

      if (item.key === "otherServices") {
        flushPendingRows();
        const services = student.otherServices || [];
        if (services.length > 0) {
          const rows = services
            .map((svc) => (svc.fields || [])
              .map((f) => `<tr><th>${escapeHtml(svc.name)} ${escapeHtml(f.label)}</th><td class="code">${escapeHtml(f.value)}</td></tr>`)
              .join(""))
            .join("");
          blocks.push(`<p class="sheet-section-title">その他の学習サービス</p><table>${rows}</table>`);
        }
      } else if (FIXED_FIELD_LABELS[item.key]) {
        const cls = CODE_FIELDS.has(item.key) ? ' class="code"' : "";
        pendingRows.push(`<tr><th>${escapeHtml(item.label)}</th><td${cls}>${escapeHtml(student[item.key] || "-")}</td></tr>`);
      }
    }
    flushPendingRows();

    const headerText = sheetOptions.headerText.trim();
    const message = sheetOptions.message.trim();
    const notice = sheetOptions.notice.trim();

    return `
      <div class="account-sheet">
        ${headerText ? `<p class="sheet-header-text">${escapeHtml(headerText)}</p>` : ""}
        <h2 class="sheet-title">${escapeHtml(sheetOptions.title.trim() || "アカウントシート")}${options.reissue ? "(再発行)" : ""}</h2>
        <p class="sheet-subtitle">${escapeHtml(student.className)} ${escapeHtml(student.number)}番 ${escapeHtml(student.name)} さん</p>
        ${options.reissue ? `<p class="sheet-reissue">${escapeHtml(formatDate(options.reissue.date))} に「${escapeHtml(options.reissue.target)}」のパスワードを新しくしました。前のパスワードは使えません。</p>` : ""}
        ${message ? `<p class="sheet-message">${escapeHtml(message)}</p>` : ""}
        ${blocks.join("")}
        ${notice ? `<div class="sheet-notice">${escapeHtml(notice)}</div>` : ""}
      </div>
    `;
  }

  function confirmGaijiBeforePrint(list) {
    const withGaiji = list.filter((s) => gaijiFields(s).length > 0);
    if (withGaiji.length === 0) return true;
    const shown = withGaiji.slice(0, 5).map((s) => "・" + describeGaijiStudent(s)).join("\n");
    const more = withGaiji.length > 5 ? `\n・ほか${withGaiji.length - 5}人` : "";
    return confirm(
      `${withGaiji.length}人のシートに独自の外字が含まれています(外字は「〓」で表示)。\n${shown}${more}\n\n`
      + "このPCに外字が登録されていない場合、シートでは「□」で印刷されます。印刷を続けますか？"
    );
  }

  // シートはブラウザの印刷機能で出す(印刷画面で「PDFに保存」を選べばPDFにもなる)。
  // 以前は html2canvas で画像にして jsPDF で貼っていたが、文字を選べず、ファイルも大きくなったため
  // 2026-09-27 にやめた。印刷ならPCのフォントで文字のまま出るので、外字もそのPCに登録があれば出る。
  const printArea = document.getElementById("printArea");
  // シートの高さ(px)。style.css の .account-sheet の min-height と同じ値にすること。
  const SHEET_HEIGHT_PX = 1028;

  function printSheets(list, title, options = {}) {
    if (!confirmGaijiBeforePrint(list)) return;
    printSheetHtmlList(list.map((s) => buildSheetHtml(s, options)), title);
  }

  /** でき上がったシート(.account-sheet の HTML)を、1枚1ページで印刷する。職員のシート(staff.js)もこれを使う。 */
  function printSheetHtmlList(sheets, title) {
    printArea.innerHTML = sheets.map((html) => `<div class="print-page">${html}</div>`).join("");
    // 1ページに入りきらないシート(記載事項が長い・サービスが多いなど)は、全体を同じ割合で縮めて収める。
    for (const sheet of printArea.querySelectorAll(".account-sheet")) {
      const height = sheet.offsetHeight;
      if (height > SHEET_HEIGHT_PX) sheet.style.setProperty("--fit", String(SHEET_HEIGHT_PX / height));
    }
    // Chrome / Edge は、ページのタイトルを「PDFに保存」のときのファイル名に使う。
    const originalTitle = document.title;
    document.title = title;
    try {
      window.print();
    } finally {
      document.title = originalTitle;
      printArea.innerHTML = "";
    }
  }

  /**
   * アカウントシート以外の書類(役割分担のツリー・表、回覧用の名簿)を印刷する。
   * 用紙の向き・大きさが書類ごとに違うので、印刷する間だけ @page を上書きする(style.css の B5 より後に足すと、こちらが効く)。
   */
  function printDocument(html, title, pageSize) {
    const pageStyle = document.createElement("style");
    pageStyle.textContent = `@page { size: ${pageSize}; margin: 10mm; }`;
    document.head.appendChild(pageStyle);
    printArea.innerHTML = `<div class="print-doc">${html}</div>`;
    const originalTitle = document.title;
    document.title = title;
    try {
      window.print();
    } finally {
      document.title = originalTitle;
      printArea.innerHTML = "";
      pageStyle.remove();
    }
  }

  // 生徒名簿(印刷・Excel)は roster.js にある

  function printStudentSheet(student) {
    printSheets([student], `アカウントシート_${student.className}_${student.number}_${student.name}`);
  }

  document.getElementById("btnPrintAllSheets").addEventListener("click", () => {
    const list = sortedFiltered();
    if (list.length === 0) {
      alert("印刷する生徒がいません。一覧の表示の切り替えや検索の条件を確かめてください。");
      return;
    }
    printSheets(list, `アカウントシート_一括_${todayString()}`);
  });

  // ---------- パスワードの自動生成 ----------

  const DEFAULT_PASSWORD_RULES = { length: 8, upper: true, lower: true, digits: true, symbols: false, excludeConfusing: true };
  const CHARSETS = {
    upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    lower: "abcdefghijklmnopqrstuvwxyz",
    digits: "0123456789",
    symbols: "!#$%&*+-=?@_",
  };
  const CONFUSING_CHARS = new Set("0Oo1lI");
  let passwordRules = { ...DEFAULT_PASSWORD_RULES };

  function loadPasswordRules(stored) {
    passwordRules = { ...DEFAULT_PASSWORD_RULES, ...(stored && typeof stored === "object" ? stored : {}) };
  }

  function savePasswordRules() {
    saveStudents();
  }

  function randomIndex(max) {
    // 範囲外の乱数は捨てて引き直す(割り算の余りを使うと、文字によって出やすさに偏りが出るため)。
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % max;
  }

  function activeCharsets(rules) {
    return Object.keys(CHARSETS)
      .filter((k) => rules[k])
      .map((k) => Array.from(CHARSETS[k]).filter((ch) => !(rules.excludeConfusing && CONFUSING_CHARS.has(ch))).join(""));
  }

  function generatePassword(rules = passwordRules) {
    const sets = activeCharsets(rules);
    if (sets.length === 0) return "";
    const length = Math.max(rules.length, sets.length);
    const all = sets.join("");
    // 選んだ文字の種類(英大文字・数字など)から1文字ずつ必ず入れて、本当に混ざったパスワードにする。
    const chars = sets.map((set) => set[randomIndex(set.length)]);
    while (chars.length < length) chars.push(all[randomIndex(all.length)]);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomIndex(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join("");
  }

  document.getElementById("btnGenerateGooglePassword").addEventListener("click", () => {
    fieldGooglePassword.value = generatePassword();
    googlePasswordRevealed = true;
    refreshGooglePasswordMask();
  });

  const passwordBulkModal = document.getElementById("passwordBulkModal");
  const pwInputs = {
    length: document.getElementById("pwLength"),
    upper: document.getElementById("pwUpper"),
    lower: document.getElementById("pwLower"),
    digits: document.getElementById("pwDigits"),
    symbols: document.getElementById("pwSymbols"),
    excludeConfusing: document.getElementById("pwExcludeConfusing"),
  };
  const pwIncludeServices = document.getElementById("pwIncludeServices");

  function rulesFromForm() {
    return {
      length: Math.min(32, Math.max(6, Number(pwInputs.length.value) || DEFAULT_PASSWORD_RULES.length)),
      upper: pwInputs.upper.checked,
      lower: pwInputs.lower.checked,
      digits: pwInputs.digits.checked,
      symbols: pwInputs.symbols.checked,
      excludeConfusing: pwInputs.excludeConfusing.checked,
    };
  }

  function bulkTargets(scope, includeServices) {
    let google = 0;
    let services = 0;
    for (const s of sortedFiltered()) {
      if (scope === "all" || !s.googlePassword) google++;
      if (includeServices) {
        for (const svc of s.otherServices || []) {
          services += (svc.fields || []).filter((f) => isPasswordLabel(f.label) && !f.value).length;
        }
      }
    }
    return { google, services };
  }

  function refreshPasswordBulkPreview() {
    const rules = rulesFromForm();
    const warning = document.getElementById("pwRuleWarning");
    const messages = [];
    if (activeCharsets(rules).length === 0) messages.push("使う文字の種類を1つ以上選んでください。");
    if (rules.length < 8) messages.push("Googleのパスワードは8文字以上が必要です。");
    warning.textContent = messages.join(" ");
    warning.hidden = messages.length === 0;
    document.getElementById("pwSample").textContent = generatePassword(rules) || "-";

    const scope = passwordBulkModal.querySelector('input[name="pwScope"]:checked').value;
    const t = bulkTargets(scope, pwIncludeServices.checked);
    document.getElementById("pwTargetCount").textContent =
      `対象(いま一覧に表示されている生徒のうち): Google ${t.google}人` + (pwIncludeServices.checked ? ` / その他サービス ${t.services}件` : "");
  }

  document.getElementById("btnPasswordBulk").addEventListener("click", () => {
    for (const [key, input] of Object.entries(pwInputs)) {
      if (input.type === "checkbox") input.checked = passwordRules[key];
      else input.value = passwordRules[key];
    }
    passwordBulkModal.querySelector('input[value="empty"]').checked = true;
    pwIncludeServices.checked = false;
    refreshPasswordBulkPreview();
    passwordBulkModal.hidden = false;
  });

  passwordBulkModal.addEventListener("input", refreshPasswordBulkPreview);
  document.getElementById("btnPwResample").addEventListener("click", refreshPasswordBulkPreview);
  document.getElementById("btnCancelPasswordBulk").addEventListener("click", () => { passwordBulkModal.hidden = true; });

  document.getElementById("btnDoPasswordBulk").addEventListener("click", () => {
    const rules = rulesFromForm();
    if (activeCharsets(rules).length === 0) return;
    const scope = passwordBulkModal.querySelector('input[name="pwScope"]:checked').value;
    const includeServices = pwIncludeServices.checked;
    const t = bulkTargets(scope, includeServices);
    if (t.google + t.services === 0) {
      alert("生成する対象がありません。");
      return;
    }
    if (scope === "all" && !confirm(`${t.google}人のGoogleパスワードを新しく作り直します。今のパスワードは上書きされます。よろしいですか？`)) {
      return;
    }

    passwordRules = rules;
    savePasswordRules();
    for (const s of sortedFiltered()) {
      if (scope === "all" || !s.googlePassword) s.googlePassword = generatePassword(rules);
      if (includeServices) {
        for (const svc of s.otherServices || []) {
          for (const f of svc.fields || []) {
            if (isPasswordLabel(f.label) && !f.value) f.value = generatePassword(rules);
          }
        }
      }
    }
    saveStudents();
    renderTable();
    passwordBulkModal.hidden = true;
    alert(`パスワードを生成しました(Google ${t.google}人${includeServices ? ` / その他サービス ${t.services}件` : ""})。`);
  });

  // ---------- パスワードの再発行 ----------

  function renderReissueHistory(student) {
    const history = (student && student.reissues) || [];
    document.getElementById("reissueHistoryFieldset").hidden = history.length === 0;
    document.getElementById("reissueHistoryList").replaceChildren(...history.slice().reverse().map((h) => {
      const li = document.createElement("li");
      li.textContent = `${formatDate(h.date)} ${h.target}${h.note ? `(${h.note})` : ""}`;
      return li;
    }));
  }

  /** 生徒が持つパスワード欄をすべて集める:Google のパスワードと、項目名がパスワードらしいサービスの欄。 */
  function passwordTargets(student) {
    const targets = [{ label: "Google", get: () => student.googlePassword, set: (v) => { student.googlePassword = v; } }];
    (student.otherServices || []).forEach((svc) => {
      (svc.fields || []).forEach((f) => {
        if (isPasswordLabel(f.label)) {
          const plain = /^(パスワード|password|pass|pw)$/i.test(f.label.trim());
          const label = plain ? svc.name : `${svc.name}(${f.label})`;
          targets.push({ label, get: () => f.value, set: (v) => { f.value = v; } });
        }
      });
    });
    return targets;
  }

  const reissueModal = document.getElementById("reissueModal");
  const reissueTarget = document.getElementById("reissueTarget");
  const reissuePassword = document.getElementById("reissuePassword");
  const btnToggleReissuePassword = document.getElementById("btnToggleReissuePassword");
  let reissueStudent = null;
  let reissueRevealed = true;

  function refreshReissueMask() {
    setMasked(reissuePassword, !reissueRevealed);
    btnToggleReissuePassword.textContent = reissueRevealed ? "隠す" : "表示";
  }

  function openReissueModal(student) {
    reissueStudent = student;
    document.getElementById("reissueStudent").textContent = `${student.className} ${student.number}番 ${student.name}`;
    reissueTarget.replaceChildren(...passwordTargets(student).map((t, i) => {
      const option = document.createElement("option");
      option.value = String(i);
      option.textContent = t.label;
      return option;
    }));
    reissuePassword.value = generatePassword();
    reissueRevealed = true;
    refreshReissueMask();
    document.getElementById("reissueDate").value = todayString();
    document.getElementById("reissueNote").value = "";
    document.getElementById("reissuePrint").checked = true;
    reissueModal.hidden = false;
  }

  btnToggleReissuePassword.addEventListener("click", () => {
    reissueRevealed = !reissueRevealed;
    refreshReissueMask();
  });
  document.getElementById("btnGenerateReissuePassword").addEventListener("click", () => {
    reissuePassword.value = generatePassword();
    reissueRevealed = true;
    refreshReissueMask();
  });
  document.getElementById("btnCancelReissue").addEventListener("click", () => {
    reissueModal.hidden = true;
    reissuePassword.value = "";
  });

  document.getElementById("btnDoReissue").addEventListener("click", () => {
    const password = reissuePassword.value.trim();
    if (!password) {
      alert("新しいパスワードを入力してください。");
      return;
    }
    const target = passwordTargets(reissueStudent)[Number(reissueTarget.value)];
    if (target.label === "Google" && password.length < GOOGLE_MIN_PASSWORD_LENGTH) {
      alert("Googleのパスワードは8文字以上にしてください。");
      return;
    }
    const entry = {
      date: document.getElementById("reissueDate").value || todayString(),
      target: target.label,
      note: document.getElementById("reissueNote").value.trim(),
    };
    target.set(password);
    reissueStudent.reissues = [...(reissueStudent.reissues || []), entry];
    saveStudents();
    renderTable();
    reissueModal.hidden = true;
    reissuePassword.value = "";

    if (document.getElementById("reissuePrint").checked) {
      const s = reissueStudent;
      printSheets([s], `アカウントシート_再発行_${s.className}_${s.number}_${s.name}`, { reissue: entry });
    }
  });

  // ---------- 年度更新(卒業・進級) ----------

  const yearUpdateModal = document.getElementById("yearUpdateModal");
  const yuTopGrade = document.getElementById("yuTopGrade");
  const yuGraduationDate = document.getElementById("yuGraduationDate");
  const yuGraduate = document.getElementById("yuGraduate");
  const yuPromote = document.getElementById("yuPromote");

  function promoteClassName(className) {
    return className.replace(/([0-9０-９]+)(\s*年)/, (m, digits, rest) => `${Number(toHalfWidthDigits(digits)) + 1}${rest}`);
  }

  function yearUpdateTargets() {
    const top = Number(yuTopGrade.value);
    const enrolled = students.filter(isEnrolled);
    return {
      graduating: enrolled.filter((s) => Number(gradeOf(s.className)) === top),
      promoting: enrolled.filter((s) => {
        const g = Number(gradeOf(s.className));
        return g > 0 && g < top;
      }),
      noGrade: enrolled.filter((s) => !gradeOf(s.className)),
    };
  }

  function refreshYearUpdate() {
    const t = yearUpdateTargets();
    document.getElementById("yuGraduateLabel").textContent =
      `${yuTopGrade.value}年の在籍生徒(${t.graduating.length}人)を「卒業」にする`;
    document.getElementById("yuPromoteLabel").textContent =
      `ほかの学年の在籍生徒(${t.promoting.length}人)を1学年上げる`;
    const skipped = document.getElementById("yuSkipped");
    skipped.hidden = t.noGrade.length === 0;
    skipped.textContent = t.noGrade.length
      ? `クラス名から学年が分からない${t.noGrade.length}人は対象外です(例: ${t.noGrade.slice(0, 3).map((s) => `${s.className} ${s.name}`).join("、")})。必要に応じて手で変更してください。`
      : "";
  }

  document.getElementById("btnYearUpdate").addEventListener("click", () => {
    const grades = students.filter(isEnrolled).map((s) => Number(gradeOf(s.className))).filter(Boolean);
    const maxGrade = grades.length ? Math.max(...grades) : 3;
    yuTopGrade.replaceChildren(...Array.from({ length: Math.max(maxGrade, 3) }, (_, i) => {
      const option = document.createElement("option");
      option.value = String(i + 1);
      option.textContent = `${i + 1}年`;
      return option;
    }));
    yuTopGrade.value = String(maxGrade);
    const now = new Date();
    const endYear = now.getMonth() + 1 <= 6 ? now.getFullYear() : now.getFullYear() + 1;
    yuGraduationDate.value = `${endYear}-03-31`;
    yuGraduate.checked = true;
    yuPromote.checked = true;
    refreshYearUpdate();
    yearUpdateModal.hidden = false;
  });

  yuTopGrade.addEventListener("change", refreshYearUpdate);
  document.getElementById("btnCancelYearUpdate").addEventListener("click", () => { yearUpdateModal.hidden = true; });

  document.getElementById("btnDoYearUpdate").addEventListener("click", () => {
    const t = yearUpdateTargets();
    const graduate = yuGraduate.checked;
    const promote = yuPromote.checked;
    if (!graduate && !promote) {
      alert("実行する項目にチェックを入れてください。");
      return;
    }
    const plan = [];
    if (graduate) plan.push(`卒業: ${t.graduating.length}人(卒業日 ${formatDate(yuGraduationDate.value)})`);
    if (promote) plan.push(`進級: ${t.promoting.length}人`);
    if (!confirm(`次の内容で年度更新を実行します。\n${plan.join("\n")}\n\n元に戻すには「データを書き出す(バックアップ)」で取ったバックアップを「データを読み込む(復元)」で読み込む必要があります。実行しますか？`)) return;

    if (graduate) {
      for (const s of t.graduating) {
        s.status = "卒業";
        s.statusDate = yuGraduationDate.value;
      }
    }
    if (promote) {
      for (const s of t.promoting) s.className = promoteClassName(s.className);
    }
    saveStudents();
    renderTable();
    yearUpdateModal.hidden = true;
    const conflicts = findSeatConflicts();
    alert(`年度更新を実行しました。\n${plan.join("\n")}`
      + (conflicts.length ? `\n\n同じクラス・出席番号の生徒が重複しています。\n${describeSeatConflicts(conflicts)}` : "")
      + "\n\n続けて、クラス替えと新入生の登録をExcelで行ってください。");
  });

  // ---------- Google 管理コンソール用の一括登録CSV ----------

  const GOOGLE_CSV_HEADERS = [
    "First Name [Required]",
    "Last Name [Required]",
    "Email Address [Required]",
    "Password [Required]",
    "Org Unit Path [Required]",
    "Employee ID",
    "Change Password at Next Sign-In",
  ];
  const GOOGLE_MIN_PASSWORD_LENGTH = 8;
  const DEFAULT_GOOGLE_CSV_OPTIONS = { orgUnitPattern: "/", changePasswordAtNextSignIn: true };
  let googleCsvOptions = { ...DEFAULT_GOOGLE_CSV_OPTIONS };

  function loadGoogleCsvOptions(stored) {
    googleCsvOptions = { ...DEFAULT_GOOGLE_CSV_OPTIONS, ...(stored && typeof stored === "object" ? stored : {}) };
  }

  function toHalfWidthDigits(text) {
    return String(text || "").replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xFEE0));
  }

  function gradeOf(className) {
    const m = toHalfWidthDigits(className).match(/(\d+)\s*年/);
    return m ? m[1] : "";
  }

  function splitName(name) {
    const parts = String(name || "").trim().split(/[\s　]+/);
    if (parts.length < 2) return null;
    return { last: parts[0], first: parts.slice(1).join(" ") };
  }

  function orgUnitFor(student, pattern) {
    return pattern.replace(/\{学年\}/g, gradeOf(student.className)).replace(/\{クラス\}/g, student.className);
  }

  function googleCsvIssues(student, pattern) {
    const issues = [];
    if (!splitName(student.name)) issues.push("氏名にスペースがない(姓と名を分けられない)");
    if (!student.googleId) issues.push("Google IDが空欄");
    if (!student.googlePassword) issues.push("パスワードが空欄");
    else if (student.googlePassword.length < GOOGLE_MIN_PASSWORD_LENGTH) issues.push("パスワードが8文字未満");
    if (pattern.includes("{学年}") && !gradeOf(student.className)) issues.push("クラス名から学年が分からない");
    return issues;
  }

  function csvCell(value) {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  const googleCsvModal = document.getElementById("googleCsvModal");
  const gcsvOrgUnit = document.getElementById("gcsvOrgUnit");
  const gcsvChangePw = document.getElementById("gcsvChangePw");
  const gcsvIssues = document.getElementById("gcsvIssues");

  function refreshGoogleCsvPreview() {
    const pattern = gcsvOrgUnit.value.trim() || "/";
    const list = sortedFiltered();
    const problems = list
      .map((s) => ({ s, issues: googleCsvIssues(s, pattern) }))
      .filter((p) => p.issues.length);
    const ok = list.length - problems.length;
    const example = list.find((s) => !googleCsvIssues(s, pattern).length);
    document.getElementById("gcsvTarget").textContent =
      `出力する生徒: ${ok}人` + (example ? `(例: ${example.name} → 組織部門「${orgUnitFor(example, pattern)}」)` : "");

    gcsvIssues.hidden = problems.length === 0;
    gcsvIssues.replaceChildren();
    if (problems.length) {
      const heading = document.createElement("p");
      heading.textContent = `次の${problems.length}人は出力されません。直してから書き出してください。`;
      const ul = document.createElement("ul");
      for (const p of problems.slice(0, 10)) {
        const li = document.createElement("li");
        li.textContent = `${p.s.className} ${p.s.number}番 ${p.s.name}: ${p.issues.join("、")}`;
        ul.appendChild(li);
      }
      gcsvIssues.append(heading, ul);
      if (problems.length > 10) {
        const more = document.createElement("p");
        more.textContent = `ほか${problems.length - 10}人`;
        gcsvIssues.appendChild(more);
      }
    }
    return { pattern, ok };
  }

  document.getElementById("btnGoogleCsv").addEventListener("click", () => {
    if (sortedFiltered().length === 0) {
      alert("出力対象の生徒がいません。");
      return;
    }
    gcsvOrgUnit.value = googleCsvOptions.orgUnitPattern;
    gcsvChangePw.checked = googleCsvOptions.changePasswordAtNextSignIn;
    refreshGoogleCsvPreview();
    googleCsvModal.hidden = false;
  });

  gcsvOrgUnit.addEventListener("input", refreshGoogleCsvPreview);
  document.getElementById("btnCancelGoogleCsv").addEventListener("click", () => { googleCsvModal.hidden = true; });

  document.getElementById("btnDoGoogleCsv").addEventListener("click", () => {
    const { pattern, ok } = refreshGoogleCsvPreview();
    if (ok === 0) {
      alert("出力できる生徒がいません。");
      return;
    }
    if (!pattern.startsWith("/")) {
      alert("組織部門のパスは「/」から始めてください。");
      return;
    }
    googleCsvOptions = { orgUnitPattern: pattern, changePasswordAtNextSignIn: gcsvChangePw.checked };
    saveStudents();

    const lines = [GOOGLE_CSV_HEADERS.join(",")];
    for (const s of sortedFiltered()) {
      if (googleCsvIssues(s, pattern).length) continue;
      const { last, first } = splitName(s.name);
      lines.push([
        first, last, s.googleId, s.googlePassword, orgUnitFor(s, pattern), s.manageNo || fourDigitNumber(s),
        gcsvChangePw.checked ? "TRUE" : "FALSE",
      ].map(csvCell).join(","));
    }
    // BOM(先頭の目印)は付けない。管理コンソールは、最初の見出しがちょうど "First Name [Required]" であることを求めるため。
    downloadBlob(new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv" }), `google-users-${todayString()}.csv`);
    googleCsvModal.hidden = true;
  });

  // ---------- 共有フォルダのデータファイル ----------
  //
  // 名簿は、共有サーバー上で index.html と同じフォルダに置いた1つのデータファイルに保存する。
  // 開いた直後は全員「閲覧のみ」。「編集する」を押すとファイルに編集中の印(編集ロック)を書き込み
  // (行事予定アプリと同じ方式)、ほかの人に警告を出す。保存のたびにその印を確かめ直し、
  // 2人が気づかないうちにお互いの変更を上書きしないようにしている。
  //
  // データ形式の履歴:
  //   version 1 … 中身をパスコードで暗号化していた(〜2026-09-27)
  //   version 2 … 暗号化せず、そのまま読める JSON(共通ルールで「暗号化は原則しない」と決めたため)
  // version 1 のファイルも読めるように、復号の処理は残している。一度パスコードを入れて開き、
  // 「編集する」を押すと version 2 で保存し直され、以後パスコードは不要になる。

  const FILE_FORMAT = "account-manager-data";
  const FILE_VERSION = 2;
  const EDIT_LOCK_STALE_MS = 15 * 60 * 1000; // 共通ルール: 15分以上更新のない印は閉じ忘れとみなす
  // 編集の記録(誰が・いつ)。何を変えたかは残さない。新しいものから EDIT_LOG_MAX 件まで。
  const EDIT_LOG_MAX = 200;
  const SESSION_ID = window.AppCrypto.toBase64(window.AppCrypto.randomBytes(9));
  // 開くときは以前の .json・.dat も選べるようにする。新しく保存するファイルは .js(中身は JSON。下の serializeDoc)。
  const OPEN_FILE_TYPES = [{ description: "名簿・アカウント管理のデータ", accept: { "text/javascript": [".js"], "application/json": [".json", ".dat"] } }];
  const SAVE_FILE_TYPES = [{ description: "名簿・アカウント管理のデータ", accept: { "text/javascript": [".js"] } }];
  const supportsFileAccess = "showOpenFilePicker" in window && "showSaveFilePicker" in window && "showDirectoryPicker" in window;

  // ---- データのフォルダと年度ごとのファイル(共通ルール「データファイルの置き方と自動バックアップ」2026-11-21) ----
  // 本体は データのフォルダ/名簿・アカウント管理_YYYY年度.js。起動したら、名前の年度が一番新しいものを開く
  // (ファイルの更新日時は使わない)。定期テスト運営(exam-manager)も同じ決まりでこのファイルを読んで名簿を使う。
  // .js にしているのは、ファイルとして直接開いたページからでも <script src> なら読めるため(.json は読めない)。
  // これで、見るだけの先生はフォルダを選ばずに開ける(共通ルール 2026-11-21)。
  const APP_FILE_NAME = "名簿・アカウント管理";
  const MAIN_FILE_RE = /^名簿・アカウント管理_(\d{4})年度\.js$/;
  const BACKUP_DIR_NAME = "バックアップ";
  // 前の版(2026-11-21)で取った .json のバックアップも数に入れる
  const BACKUP_FILE_RE = /^名簿・アカウント管理_(\d{4})年度_バックアップ_(\d{4}-\d{2}-\d{2})_\d{4}(?:-\d+)?\.(?:js|json)$/;
  const mainFileName = (year) => `${APP_FILE_NAME}_${year}年度.js`;

  // ---- データのファイル(.js)の形(どのアプリも同じ) ----
  //   window.KOMU_DATA = window.KOMU_DATA || {};
  //   window.KOMU_DATA["名簿・アカウント管理_2026年度"] =
  //   { …JSON… };
  // キーはファイル名(拡張子なし)。何年度分・何アプリ分を読み込んでもぶつからないようにするため。
  // アプリの中でファイルから読むときは、プログラムとして動かさず、文字として読んで JSON.parse する。
  // バックアップを本体の名前にコピーし直しても戻せるよう、読むときはキーの名前に頼らない。

  /** ファイル名から拡張子を取ったもの(KOMU_DATA のキー) */
  function fileKeyOf(name) {
    return String(name).replace(/\.[^.]*$/, "");
  }

  /** 保存する中身(.js の形の文字列)を作る */
  function serializeDoc(doc, fileName) {
    return "window.KOMU_DATA = window.KOMU_DATA || {};\n"
      + `window.KOMU_DATA[${JSON.stringify(fileKeyOf(fileName))}] =\n`
      + JSON.stringify(doc, null, 2) + ";\n";
  }

  /** ファイルの文字から中身を取り出す。.js の形なら2行目の「=」の後ろから最後の「}」まで、そうでなければ JSON として読む */
  function parseDocText(text) {
    const t = String(text).replace(/^\uFEFF/, "");
    if (/^\s*window\.KOMU_DATA/.test(t)) {
      const m = /window\.KOMU_DATA\s*\[[^\]]*\]\s*=/.exec(t);
      const end = t.lastIndexOf("}");
      if (!m || end < m.index) throw new Error("データの形が正しくありません。");
      return JSON.parse(t.slice(m.index + m[0].length, end + 1));
    }
    return JSON.parse(t);
  }

  /**
   * 見るだけの先生向け: アプリと同じフォルダの本体を <script src> で読む(フォルダを選ばなくてよい)。
   * 読めなければ null。前の中身がブラウザに残らないよう ?t=時刻 を付ける。
   * キーの名前に頼らず、読む前になかったキーを探す(バックアップを本体の名前にコピーしたときも読めるように)。
   */
  function loadScriptDoc(year) {
    return new Promise((resolve) => {
      window.KOMU_DATA = window.KOMU_DATA || {};
      const before = new Set(Object.keys(window.KOMU_DATA));
      const script = document.createElement("script");
      let finished = false;
      const finish = (doc) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        script.remove();
        resolve(doc);
      };
      // 共有サーバーが返事をしないときに待ち続けないよう、時間を区切る
      const timer = setTimeout(() => finish(null), 20000);
      script.onload = () => {
        let doc = null;
        for (const key of Object.keys(window.KOMU_DATA || {})) {
          if (before.has(key)) continue;
          const value = window.KOMU_DATA[key];
          delete window.KOMU_DATA[key]; // 次に読み直したときにも「新しいキー」として見つけられるよう消しておく
          if (value && value.format === FILE_FORMAT) doc = value;
        }
        finish(doc);
      };
      script.onerror = () => finish(null);
      script.src = encodeURIComponent(mainFileName(year)) + "?t=" + Date.now();
      document.head.appendChild(script);
    });
  }

  /** 年度(4月始まり) */
  function fiscalYear(date = new Date()) {
    return date.getMonth() < 3 ? date.getFullYear() - 1 : date.getFullYear();
  }

  /** データのフォルダ(IndexedDB の "dataDir" に覚える) */
  let dataDir = null;
  /** 本体のファイル(今の年度のもの。なければ一番新しい年度のもの)と、その年度 */
  let mainHandle = null;
  let mainYear = null;
  /**
   * 見るだけで開いているとき、その理由。null … 本体を開いている(編集できる)
   * "manual" … 手で開いたファイル(バックアップ・古い年度など)。「この内容に戻す」で本体へ書き込める
   * "migrate" … 決まった名前の本体がまだなく、以前のファイル(アカウント名簿.json など)を開いている
   */
  let viewOnly = null;
  /**
   * フォルダを選ばずに <script src> で本体を読んで開いているとき、その年度(見るだけの先生のふだんの開き方)。
   * このとき fileHandle は null。「編集する」などを押したときに、データのフォルダを取ってからファイルで開き直す。
   */
  let scriptYear = null;
  /** ブラウザに覚えているデータのフォルダ(読む許可が切れていることがある) */
  let rememberedDir = null;
  /** 開こうとしているファイルの開き方(パスコード画面をはさむときのために覚えておく) */
  let pendingViewOnly = null;

  let fileHandle = null;
  /** 画面に名簿を表示している間 true */
  let appOpen = false;
  /**
   * 「見本で試す」の間 true。見本は sample-data.js の架空の名簿で、データファイルを開かずに使う。
   * この間は保存を一切しない(writeDataFile で止める)ので、実データのファイルが書き換わることはない。
   */
  let sampleMode = false;
  /** 以前の形式(暗号化)のファイルを開いたときだけ使う鍵。新しい形式で保存し終えたら null に戻す。 @type {CryptoKey|null} */
  let fileKey = null;
  let loadedSavedAt = null;
  /** 職員(staff)・役割分担(org)・職員用の文言(staffOptions)。中身は staff.js が扱う。 */
  let staffPassthrough = { staff: [], org: { years: {} }, staffOptions: {} };
  /** 編集の記録 [{ by, start, end }](新しい順)。editLog のない古いファイルは空として読む。 */
  let editLog = [];
  /** いまの編集で足した記録(保存のたびに end を更新する) */
  let currentLogEntry = null;
  let lockedDoc = null;
  let saveTimer = null;
  let saveChain = Promise.resolve();
  let writing = 0;
  let saveErrorShown = false;
  let idleMinutes = 10;
  let lastActivity = Date.now();

  class EditConflictError extends Error {
    constructor(lock) {
      super("edit conflict");
      this.lock = lock;
    }
  }

  // 前回開いたファイルの場所をブラウザ(IndexedDB)に覚えておき、次回すぐ開けるようにする。
  function idbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("accountManagerApp", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const req = db.transaction("kv").objectStore("kv").get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(key, value) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function editorName() {
    return localStorage.getItem(EDITOR_NAME_KEY) || "";
  }

  // 編集中の印は { active, since(始めた時刻), by(名前), session(画面の識別), updated(最後に保存した時刻) }。
  // since は表示用に始めた時刻のまま変えず、閉じ忘れの判定は updated で行う(updated のない古い印は since で判定)。
  function isLockFresh(lock) {
    if (!lock || !lock.active || !lock.since) return false;
    const last = new Date(lock.updated || lock.since).getTime();
    return Number.isFinite(last) && Date.now() - last < EDIT_LOCK_STALE_MS;
  }

  function isForeignLock(lock) {
    return isLockFresh(lock) && lock.session !== SESSION_ID;
  }

  function describeLock(lock) {
    return `${lock.by ? lock.by + "先生" : "別の場所"}が編集中(${formatTime(lock.since)}〜)`;
  }

  async function readDoc(handle = fileHandle) {
    const file = await handle.getFile();
    const doc = parseDocText(await file.text());
    if (!doc || doc.format !== FILE_FORMAT) throw new Error("名簿・アカウント管理のデータファイルではありません。");
    return doc;
  }

  /** 今開いているものの最新の中身(ファイルで開いていればファイルから、そうでなければ <script src> で読み直す) */
  async function readCurrentDoc() {
    if (fileHandle) return readDoc(fileHandle);
    if (scriptYear) {
      const doc = await loadScriptDoc(scriptYear);
      if (!doc) throw new Error(`「${mainFileName(scriptYear)}」を読めませんでした。`);
      return doc;
    }
    throw new Error("データファイルが開かれていません。");
  }

  /** 今開いているファイルの名前(画面に出す用) */
  function currentFileName() {
    if (fileHandle) return fileHandle.name;
    return scriptYear ? mainFileName(scriptYear) : "";
  }

  /** 以前の形式(パスコードで暗号化したもの)かどうか */
  function isEncryptedDoc(doc) {
    return Boolean(doc && doc.iv && doc.data && doc.salt);
  }

  /** ファイルの中身(名簿と設定)を取り出す。以前の形式なら、入力済みのパスコードの鍵で復号する。 */
  async function decodeDoc(doc) {
    if (!isEncryptedDoc(doc)) return { students: doc.students, settings: doc.settings, staff: doc.staff, org: doc.org, staffOptions: doc.staffOptions };
    if (!fileKey) throw new Error("パスコードの入力が必要です。");
    return window.AppCrypto.decryptWithKey(fileKey, doc);
  }

  /** 保存するファイルの中身を作る(暗号化はしない) */
  function normalizeEditLog(list) {
    return (Array.isArray(list) ? list : [])
      .filter((e) => e && typeof e.start === "string")
      .map((e) => ({ by: String(e.by || ""), start: e.start, end: typeof e.end === "string" ? e.end : e.start }))
      .slice(0, EDIT_LOG_MAX);
  }

  function buildDoc(payload, savedAt, editLock, log = editLog) {
    return { format: FILE_FORMAT, version: FILE_VERSION, savedAt, editLock, editLog: log.slice(0, EDIT_LOG_MAX), ...payload };
  }

  function collectSettings() {
    return { sheetLayout, sheetOptions, passwordRules, googleCsvOptions, idleMinutes, publicationItems, manageNoSeq };
  }

  function applySettings(settings) {
    settings = settings || {};
    loadLayout(settings.sheetLayout);
    loadSheetOptions(settings.sheetOptions);
    loadPasswordRules(settings.passwordRules);
    loadGoogleCsvOptions(settings.googleCsvOptions);
    // 編集中の印は15分で期限切れになるため、自動で編集を終える時間は15分まで(以前の30分は15分として読む)
    idleMinutes = settings.idleMinutes === 30 ? 15 : [5, 10, 15].includes(settings.idleMinutes) ? settings.idleMinutes : 10;
    loadPublicationItems(settings.publicationItems);
    manageNoSeq = { ...(settings.manageNoSeq || {}) };
    renderPublicationFilterOptions();
  }

  function applyPayload(payload, savedAt) {
    students = Array.isArray(payload.students) ? payload.students : [];
    students.forEach((s) => {
      s.otherServices = migrateOtherServices(s.otherServices);
      migrateDeviceFields(s);
    });
    applySettings(payload.settings);
    // 職員と役割分担は staff.js が受け持つ。staff.js がない(コピーし忘れた)ときでも、保存で消えないようにそのまま持っておく。
    staffPassthrough = { staff: Array.isArray(payload.staff) ? payload.staff : [], org: payload.org && typeof payload.org === "object" ? payload.org : { years: {} }, staffOptions: payload.staffOptions || {} };
    if (window.AccountManagerStaff) window.AccountManagerStaff.load(staffPassthrough);
    loadedSavedAt = savedAt || null;
  }

  /** 保存する職員・役割分担のデータ(staff.js があればそこから、なければ読み込んだときのまま) */
  function collectStaffPayload() {
    return window.AccountManagerStaff ? window.AccountManagerStaff.collect() : staffPassthrough;
  }

  function setSaveStatus(text, isError) {
    const el = document.getElementById("saveStatus");
    el.textContent = text;
    el.classList.toggle("error", Boolean(isError));
  }

  function writeDataFile({ releaseLock = false, takeOver = false } = {}) {
    // 見本で試している間は保存しない。保存の処理はすべてここを通るので、ここで止めれば十分。
    if (sampleMode) {
      setSaveStatus("見本のため保存しません");
      return Promise.resolve();
    }
    // 保存する中身はこの時点で文字列にして確定させる(保存の順番待ちの間に画面で変更されても混ざらないように)。
    const payloadJson = JSON.stringify({ students, settings: collectSettings(), ...collectStaffPayload() });
    const handle = fileHandle;
    writing++;
    const run = async () => {
      setSaveStatus("保存中…");
      if (!takeOver) {
        const current = await readDoc(handle);
        if (isForeignLock(current.editLock)) throw new EditConflictError(current.editLock);
      }
      const now = new Date().toISOString();
      // 閉じ忘れても最後に保存した時刻が残るよう、保存のたびに end を今にする
      if (currentLogEntry) currentLogEntry.end = now;
      const doc = buildDoc(
        JSON.parse(payloadJson),
        now,
        releaseLock ? { active: false } : { active: true, since: (currentLogEntry && currentLogEntry.start) || now, by: editorName(), session: SESSION_ID, updated: now },
      );
      const writable = await handle.createWritable();
      // 他のソフトで開いたときに読みやすいよう、改行と字下げを入れて保存する(.js の形。serializeDoc)。
      await writable.write(serializeDoc(doc, handle.name));
      await writable.close();
      // 新しい形式で保存できたので、以前の形式を読むための鍵はもう使わない。
      fileKey = null;
      loadedSavedAt = now;
      saveErrorShown = false;
      setSaveStatus(`保存済み ${formatTime(now)}`);
    };
    const result = saveChain.then(run);
    saveChain = result.catch(() => {}).finally(() => { writing--; });
    return result;
  }

  function closeAllModals() {
    for (const m of document.querySelectorAll(".modal-overlay")) m.hidden = true;
  }

  function handleSaveError(err) {
    if (err instanceof EditConflictError) {
      editMode = false;
      closeAllModals();
      applyModeUI();
      setSaveStatus("保存を中止しました", true);
      alert(`${describeLock(err.lock)}のため、ここでの最後の変更は保存しませんでした。\n最新の内容を読み込みます。`);
      reloadLatest();
      return;
    }
    setSaveStatus("保存できませんでした", true);
    if (saveErrorShown) return;
    saveErrorShown = true;
    alert(`データファイルに保存できませんでした。\n${err.message}\n\n変更は画面に残っています。共有フォルダにつながっているか確認してから、「編集を終える」を押すと、もう一度保存を試みます。`);
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    setSaveStatus("未保存の変更があります");
    saveTimer = setTimeout(() => {
      saveTimer = null;
      writeDataFile().catch(handleSaveError);
    }, 400);
  }

  function flushSave(options) {
    clearTimeout(saveTimer);
    saveTimer = null;
    return writeDataFile(options);
  }

  window.addEventListener("beforeunload", (e) => {
    if (saveTimer || writing > 0) e.preventDefault();
  });

  // ---------- 画面の切り替えと、閲覧/編集の状態 ----------

  const startScreen = document.getElementById("startScreen");
  const appLock = document.getElementById("appLock");
  const appRoot = document.getElementById("appRoot");
  const appLockPasscode = document.getElementById("appLockPasscode");
  const appLockError = document.getElementById("appLockError");
  const remoteLockWarning = document.getElementById("remoteLockWarning");
  const remoteUpdated = document.getElementById("remoteUpdated");

  function showScreen(name) {
    startScreen.hidden = name !== "start";
    appLock.hidden = name !== "lock";
    appRoot.hidden = name !== "app";
  }

  function applyModeUI() {
    document.body.classList.toggle("edit-mode", editMode);
    document.body.classList.toggle("view-mode", !editMode);
    document.getElementById("modeBadge").textContent = editMode ? "編集中" : "閲覧のみ";
    document.getElementById("btnToggleEdit").textContent = editMode ? "編集を終える" : "編集する";
    document.getElementById("fileName").textContent = currentFileName() && !sampleMode ? `ファイル: ${currentFileName()}` : "";
    document.getElementById("sampleBanner").hidden = !sampleMode;
    renderFileBanners();
    if (editMode) {
      remoteLockWarning.hidden = true;
      remoteUpdated.hidden = true;
    }
    renderTable();
    if (window.AccountManagerStaff) window.AccountManagerStaff.render();
  }

  /**
   * 「見るだけで開いています」の帯と、「新しい年度のファイルを作る」の案内を出し分ける。
   * 見るだけのときは「編集する」を隠す(手で開いたファイルを直接書き換えないため。戻すときは「この内容に戻す」)。
   */
  function renderFileBanners() {
    const viewBanner = document.getElementById("viewOnlyBanner");
    const yearBanner = document.getElementById("newYearBanner");
    const show = appOpen && !sampleMode;
    viewBanner.hidden = !show || !viewOnly;
    document.getElementById("btnToggleEdit").hidden = show && Boolean(viewOnly);
    if (show && viewOnly) {
      const name = fileHandle ? fileHandle.name : "";
      document.getElementById("viewOnlyText").textContent = viewOnly === "migrate"
        ? `見るだけで開いています(${name})。このフォルダには、決まった名前のデータファイルがまだありません。「${mainFileName(fiscalYear())}」の名前で保存し直してください。`
        : `見るだけで開いています(${name})。この内容は直せません。`;
      document.getElementById("btnSaveAsMain").hidden = viewOnly !== "migrate" || !dataDir;
      document.getElementById("btnSaveAsMain").textContent = `「${mainFileName(fiscalYear())}」の名前で保存し直す`;
      // フォルダを選ばずに開いているとき(scriptYear)も出す。押したときにデータのフォルダを取る
      document.getElementById("btnRestoreThis").hidden = viewOnly !== "manual" || !(mainHandle || scriptYear);
      document.getElementById("btnBackToMain").hidden = !(mainHandle || scriptYear);
    }
    const next = fiscalYear();
    yearBanner.hidden = !show || Boolean(viewOnly) || editMode || !(mainHandle || scriptYear) || mainYear >= next;
    if (!yearBanner.hidden) {
      document.getElementById("newYearText").textContent = `${next}年度になりました。今開いているのは ${mainYear}年度のファイルです。`;
      document.getElementById("btnCreateNewYear").textContent = `${next}年度のファイルを作る`;
    }
  }

  function showRemoteState(doc) {
    remoteLockWarning.hidden = editMode || !isForeignLock(doc.editLock);
    if (!remoteLockWarning.hidden) remoteLockWarning.textContent = `⚠ ${describeLock(doc.editLock)}`;
    remoteUpdated.hidden = editMode || !doc.savedAt || doc.savedAt === loadedSavedAt;
  }

  async function refreshRemoteState() {
    if (!appOpen || editMode || sampleMode) return;
    try {
      showRemoteState(await readCurrentDoc());
    } catch (e) {
      // 共有フォルダに一時的につながらないことがある。次の確認のときにまた試す。
    }
  }

  setInterval(refreshRemoteState, 60 * 1000);

  async function reloadLatest() {
    try {
      const doc = await readCurrentDoc();
      applyPayload(await decodeDoc(doc), doc.savedAt);
      editLog = normalizeEditLog(doc.editLog);
      renderTable();
      showRemoteState(doc);
    } catch (err) {
      alert("最新の内容を読み込めませんでした。開き直します。");
      location.reload();
    }
  }

  document.getElementById("btnReloadLatest").addEventListener("click", reloadLatest);

  async function showStart() {
    showScreen("start");
    document.getElementById("startUnsupported").hidden = supportsFileAccess;
    document.getElementById("startActions").hidden = !supportsFileAccess;
    const btn = document.getElementById("btnOpenLastFolder");
    btn.hidden = true;
    if (!supportsFileAccess) return;
    let last = null;
    try {
      last = await idbGet("dataDir");
    } catch (e) {
      last = null;
    }
    if (!last) return;
    // フォルダは覚えているが、読む許可がない(ブラウザを開き直したときなど)。
    // ブラウザの決まりで、許可の確認はボタンを押したときにしか出せないため、ボタンで開いてもらう。
    btn.hidden = false;
    btn.textContent = `データのフォルダ「${last.name}」を開く`;
    btn.onclick = async () => {
      try {
        if (await last.requestPermission({ mode: "readwrite" }) === "granted") await openFolder(last);
        else alert("フォルダを開く許可がなかったため、開けませんでした。もう一度押して「許可する」を選ぶか、「データのフォルダを選ぶ」で選び直してください。");
      } catch (err) {
        alert("データのフォルダを開けませんでした。\n" + err.message + "\n\n共有サーバーにつながっているか確かめて、「データのフォルダを選ぶ」で選び直してください。");
      }
    };
  }

  /**
   * データのフォルダの中を調べる。
   * mains … 決まった名前の本体(年度つき)。others … それ以外の .json / .dat(バックアップの名前のものは除く)
   * hasIndex … index.html があるか(アプリと同じフォルダかどうかの確かめに使う)
   */
  async function scanFolder(dir) {
    const mains = [];
    const others = [];
    let hasIndex = false;
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== "file") continue;
      if (name.toLowerCase() === "index.html") hasIndex = true;
      const m = MAIN_FILE_RE.exec(name);
      if (m) mains.push({ year: Number(m[1]), handle });
      else if (/\.(json|dat)$/i.test(name) && !name.includes("バックアップ")) others.push(handle);
    }
    mains.sort((a, b) => b.year - a.year);
    return { mains, others, hasIndex };
  }

  /** 決まった名前の本体がないとき、移し替えの元にする一番新しいファイル(このアプリのデータだけ) */
  async function findMigrationSource(others) {
    const withTime = [];
    for (const handle of others) {
      try {
        withTime.push({ handle, time: (await handle.getFile()).lastModified });
      } catch (e) {
        // 読めないファイルは飛ばす
      }
    }
    withTime.sort((a, b) => b.time - a.time);
    for (const { handle } of withTime) {
      try {
        await readDoc(handle);
        return handle;
      } catch (e) {
        // ほかのアプリのファイルなど。次を見る
      }
    }
    return null;
  }

  /** データのフォルダを開く: 一番新しい年度の本体を開く。なければ移し替えの案内か、新しく作る画面を出す。 */
  async function openFolder(dir) {
    let scan;
    try {
      scan = await scanFolder(dir);
    } catch (err) {
      alert("データのフォルダの中を読めませんでした。\n" + err.message + "\n\n共有サーバーにつながっているか確かめて、「データのフォルダを選ぶ」で選び直してください。");
      showStart();
      return;
    }
    if (!scan.hasIndex) {
      alert(NOT_APP_FOLDER_MESSAGE);
      if (!appOpen) showStart();
      return;
    }
    dataDir = dir;
    rememberedDir = dir;
    scriptYear = null;
    await idbSet("dataDir", dir).catch(() => {});
    if (scan.mains.length) {
      mainHandle = scan.mains[0].handle;
      mainYear = scan.mains[0].year;
      await openHandle(mainHandle, null);
      return;
    }
    mainHandle = null;
    mainYear = null;
    const source = await findMigrationSource(scan.others);
    if (source) {
      await openHandle(source, "migrate");
      return;
    }
    // フォルダにまだデータファイルがない → 新しく作る画面
    showStart();
    openNewFileModal();
  }

  const NOT_APP_FOLDER_MESSAGE = "選んだフォルダは、このアプリのフォルダではないようです。\n"
    + "アプリと同じフォルダ(index.html とデータのファイル「名簿・アカウント管理_〇〇年度.js」があるフォルダ)を選んでください。";

  /**
   * フォルダを選ばずに開いていた画面で、データのフォルダを使えるようにする(開き直しはしない)。
   * index.html と本体があるかを確かめる。違えば知らせて false。
   */
  async function useFolder(dir, { quiet = false } = {}) {
    let scan;
    try {
      scan = await scanFolder(dir);
    } catch (err) {
      if (!quiet) alert("データのフォルダの中を読めませんでした。\n" + err.message);
      return false;
    }
    if (!scan.hasIndex || !scan.mains.length) {
      if (!quiet) alert(NOT_APP_FOLDER_MESSAGE);
      return false;
    }
    dataDir = dir;
    rememberedDir = dir;
    mainHandle = scan.mains[0].handle;
    mainYear = scan.mains[0].year;
    await idbSet("dataDir", dir).catch(() => {});
    return true;
  }

  /**
   * 書き込みのためにデータのフォルダを取る(「編集する」「この内容に戻す」「新しい年度のファイルを作る」から)。
   * 覚えているフォルダがあれば許可を取り直す(ボタンを押した直後でないと許可の画面が出ないため、最初に呼ぶこと)。
   * なければ「データのフォルダを選ぶ」画面を出す。使えるようになれば true。
   */
  async function acquireFolder() {
    if (dataDir && mainHandle) return true;
    if (!supportsFileAccess) {
      alert("このブラウザでは編集できません。Google Chrome または Microsoft Edge で開いてください。");
      return false;
    }
    if (rememberedDir) {
      try {
        if (await rememberedDir.requestPermission({ mode: "readwrite" }) === "granted"
          && await useFolder(rememberedDir, { quiet: true })) return true;
      } catch (e) {
        // 覚えているフォルダが使えない(場所が変わったなど)。選んでもらう
      }
    }
    const modal = document.getElementById("folderNeededModal");
    return new Promise((resolve) => {
      const close = (ok) => {
        modal.hidden = true;
        pickBtn.onclick = null;
        cancelBtn.onclick = null;
        resolve(ok);
      };
      const pickBtn = document.getElementById("btnFolderNeededPick");
      const cancelBtn = document.getElementById("btnFolderNeededCancel");
      pickBtn.onclick = async () => {
        let dir;
        try {
          dir = await window.showDirectoryPicker({ mode: "readwrite" });
        } catch (err) {
          if (err.name !== "AbortError") alert("データのフォルダを開けませんでした。\n" + err.message);
          return;
        }
        if (await useFolder(dir)) close(true);
      };
      cancelBtn.onclick = () => close(false);
      modal.hidden = false;
    });
  }

  async function pickFolder() {
    try {
      const startIn = await idbGet("dataDir").catch(() => undefined);
      const dir = await window.showDirectoryPicker({ mode: "readwrite", ...(startIn ? { startIn } : {}) });
      if (editMode && !(await stopEditing())) return;
      await openFolder(dir);
    } catch (err) {
      if (err.name !== "AbortError") alert("データのフォルダを開けませんでした。\n" + err.message);
    }
  }

  /**
   * ファイルを開いて表示する。viewMode が null なら本体(編集できる)、"manual"・"migrate" なら見るだけ。
   */
  async function openHandle(handle, viewMode = "manual") {
    try {
      const doc = await readDoc(handle);
      sampleMode = false;
      fileHandle = handle;
      pendingViewOnly = viewMode;
      // 本体をファイルで開いたら、<script src> で読む開き方は終わり(見るだけのファイルのときは、戻る先として残す)
      if (viewMode === null) scriptYear = null;
      // 以前の形式(暗号化)のファイルだけ、パスコード入力画面を出す。
      if (isEncryptedDoc(doc)) showLockScreen(doc);
      else enterApp(doc, await decodeDoc(doc));
    } catch (err) {
      alert("開けませんでした: " + err.message);
      showStart();
    }
  }

  /** ファイルを選んで見る(バックアップ・古い年度など)。見るだけで開く。本体を選んだときは、いつもどおり開く。 */
  async function pickAndOpen() {
    try {
      let startIn;
      if (dataDir) startIn = await dataDir.getDirectoryHandle(BACKUP_DIR_NAME).catch(() => dataDir);
      const [handle] = await window.showOpenFilePicker({ types: OPEN_FILE_TYPES, ...(startIn ? { startIn } : {}) });
      if (editMode && !(await stopEditing())) return;
      const isMain = mainHandle && await handle.isSameEntry(mainHandle);
      await openHandle(handle, isMain ? null : "manual");
      return true;
    } catch (err) {
      if (err.name !== "AbortError") alert("開けませんでした: " + err.message);
      return false;
    }
  }

  /** 名簿の画面を表示する(閲覧のみの状態で始める) */
  function enterApp(doc, payload) {
    editLog = normalizeEditLog(doc.editLog);
    currentLogEntry = null;
    applyPayload(payload, doc.savedAt);
    viewOnly = pendingViewOnly;
    appOpen = true;
    editMode = false;
    lastActivity = Date.now();
    showScreen("app");
    applyModeUI();
    setSaveStatus(doc.savedAt ? `最終保存 ${formatDateTime(doc.savedAt)}` : "");
    showRemoteState(doc);
    if (isEncryptedDoc(doc) && !viewOnly) {
      alert("このデータファイルは以前の形式(パスコード付き)です。\n"
        + "「編集する」を押すと新しい形式で保存し直され、次からはパスコードなしで開けるようになります。");
    }
  }

  // 以前の形式(暗号化)のファイルを開くときだけ使う、パスコード入力画面。
  function showLockScreen(doc) {
    lockedDoc = doc;
    fileKey = null;
    appOpen = false;
    editMode = false;
    students = [];
    showScreen("lock");
    document.getElementById("appLockFileName").textContent = `ファイル: ${currentFileName()}`;
    const editing = document.getElementById("appLockEditing");
    editing.hidden = !isForeignLock(doc.editLock);
    if (!editing.hidden) editing.textContent = `⚠ ${describeLock(doc.editLock)}`;
    appLockError.hidden = true;
    appLockPasscode.value = "";
    appLockPasscode.focus();
  }

  document.getElementById("appLockForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    appLockError.hidden = true;
    const submit = document.getElementById("appLockSubmit");
    submit.disabled = true;
    let payload;
    try {
      const key = await window.AppCrypto.keyFromEnvelope(appLockPasscode.value, lockedDoc);
      payload = await window.AppCrypto.decryptWithKey(key, lockedDoc);
      fileKey = key;
    } catch (err) {
      appLockError.textContent = "パスコードが違います。もう一度入力してください。";
      appLockError.hidden = false;
      return;
    } finally {
      submit.disabled = false;
    }
    const doc = lockedDoc;
    lockedDoc = null;
    appLockPasscode.value = "";
    enterApp(doc, payload);
  });

  // ---------- 見本で試す ----------

  function enterSample() {
    const sample = window.ACCOUNT_MANAGER_SAMPLE;
    if (!sample) {
      alert("見本の名簿(sample-data.js)が見つかりません。アプリのファイルがすべてそろっているか確認してください。");
      return;
    }
    sampleMode = true;
    fileHandle = null;
    viewOnly = null;
    // 見本を直接書き換えないよう、コピーを使う(「見本を終える」→ もう一度試すと、元の見本に戻る)
    applyPayload(JSON.parse(JSON.stringify({ students: sample.students, settings: sample.settings, staff: sample.staff, org: sample.org, staffOptions: sample.staffOptions })), null);
    // 「編集の記録」も試せるよう、見本の架空の記録を表示する(見本では編集しても記録は足さない)
    editLog = normalizeEditLog(JSON.parse(JSON.stringify(sample.editLog || [])));
    currentLogEntry = null;
    appOpen = true;
    editMode = false;
    lastActivity = Date.now();
    showScreen("app");
    applyModeUI();
    setSaveStatus("");
    remoteLockWarning.hidden = true;
    remoteUpdated.hidden = true;
  }

  document.getElementById("btnTrySample").addEventListener("click", enterSample);

  document.getElementById("btnEndSample").addEventListener("click", () => {
    if (!confirm("見本を終えて、最初の画面に戻りますか？\n(見本で変えた内容は消えます)")) return;
    // 状態を確実にまっさらにするため、ページを読み込み直す
    location.reload();
  });

  // ---------- 編集の記録(誰が・いつ編集したか) ----------

  const editLogModal = document.getElementById("editLogModal");

  function formatLogDate(ts) {
    const d = new Date(ts);
    const week = "日月火水木金土"[d.getDay()];
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${week})`;
  }

  async function openEditLog() {
    // 閲覧中は、ほかの先生の最新の記録を見られるよう、ファイルから読み直す
    if (!editMode && !sampleMode && (fileHandle || scriptYear)) {
      try {
        editLog = normalizeEditLog((await readCurrentDoc()).editLog);
      } catch (e) {
        // 読めなければ、開いたときの記録を出す
      }
    }
    const body = document.getElementById("editLogBody");
    body.innerHTML = editLog.map((e) => `<tr><td>${escapeHtml(e.by ? e.by + " 先生" : "(名前なし)")}</td>`
      + `<td>${escapeHtml(formatLogDate(e.start))}</td>`
      + `<td>${escapeHtml(formatTime(e.start))}〜${escapeHtml(formatTime(e.end))}</td></tr>`).join("");
    document.getElementById("editLogEmpty").hidden = editLog.length > 0;
    document.getElementById("editLogTable").hidden = editLog.length === 0;
    editLogModal.hidden = false;
  }

  document.getElementById("btnEditLog").addEventListener("click", openEditLog);
  document.getElementById("btnCloseEditLog").addEventListener("click", () => { editLogModal.hidden = true; });

  document.getElementById("btnPickFolder").addEventListener("click", pickFolder);
  document.getElementById("btnOpenFile").addEventListener("click", pickAndOpen);
  document.getElementById("btnOpenOtherFile").addEventListener("click", pickAndOpen);

  // ---------- 自動バックアップ(データのフォルダの「バックアップ」フォルダ) ----------
  // 編集を始めるとき、その本体のその日のバックアップがまだなければ1つ取る(編集を始める前の状態)。
  // 何人が編集しても1日1つになるよう、フォルダの中を見て決める。復元の前・新しい年度を作る前にも取る。
  // アプリではバックアップを消さない(整理は先生が手で行う。README に書いてある)。

  function backupStamp(d = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }

  async function getBackupDir(create) {
    return dataDir.getDirectoryHandle(BACKUP_DIR_NAME, { create });
  }

  /** 本体の今のファイルの中身を、バックアップに写す(中身は同じで、キーだけバックアップのファイル名にする)。写したファイル名を返す。 */
  async function writeBackup() {
    if (!dataDir || !mainHandle) return null;
    const doc = parseDocText(await (await mainHandle.getFile()).text());
    const dir = await getBackupDir(true);
    const base = `${APP_FILE_NAME}_${mainYear}年度_バックアップ_${backupStamp()}`;
    let name = `${base}.js`;
    // 同じ分に2回取ったときは、上書きせず番号を付ける
    for (let i = 2; await dir.getFileHandle(name).then(() => true, () => false); i++) name = `${base}-${i}.js`;
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(serializeDoc(doc, name));
    await writable.close();
    return name;
  }

  /** その日のバックアップがまだなければ取る */
  async function ensureDailyBackup() {
    if (!dataDir || !mainHandle) return false;
    const dir = await getBackupDir(true);
    const prefix = `${APP_FILE_NAME}_${mainYear}年度_バックアップ_${todayString()}_`;
    for await (const name of dir.keys()) {
      if (name.startsWith(prefix)) return false;
    }
    await writeBackup();
    return true;
  }

  /** 「バックアップ」フォルダにある、このアプリのバックアップの数(フォルダがなければ 0) */
  async function countBackups() {
    if (!dataDir) return 0;
    let dir;
    try {
      dir = await getBackupDir(false);
    } catch (e) {
      return 0;
    }
    let n = 0;
    for await (const name of dir.keys()) if (BACKUP_FILE_RE.test(name)) n++;
    return n;
  }

  /** バックアップを取る。取れなかったときは、続けてよいかを聞く(false なら止める) */
  async function backupOrAsk(what) {
    try {
      await writeBackup();
      return true;
    } catch (err) {
      return confirm(`バックアップを取れませんでした。\n${err.message}\n\nバックアップなしで${what}か？`);
    }
  }

  // ---------- 見るだけのファイル・移し替え・新しい年度 ----------

  /** 編集する人の名前を聞く(前回の名前を入れておき、空のままでは進まない)。やめたときは null */
  function askEditorName() {
    let name = editorName();
    for (;;) {
      const input = prompt("編集する人の名前を入力してください。\n(ほかの先生の画面に「○○先生が編集中」と出て、「編集の記録」にも残ります)", name);
      if (input === null) return null;
      name = input.trim();
      if (name) break;
      alert("名前が空のままでは編集を始められません。名前を入力してください。");
    }
    localStorage.setItem(EDITOR_NAME_KEY, name);
    return name;
  }

  async function ensureFolderWritable() {
    if (!dataDir) throw new Error("データのフォルダが選ばれていません。");
    if (await dataDir.requestPermission({ mode: "readwrite" }) !== "granted") {
      throw new Error("データのフォルダへの書き込みが許可されませんでした。");
    }
  }

  function currentPayload() {
    return { students, settings: collectSettings(), ...collectStaffPayload() };
  }

  async function writeNewFile(handle, doc) {
    const writable = await handle.createWritable();
    await writable.write(serializeDoc(doc, handle.name));
    await writable.close();
  }

  // 見るだけで開いたファイルの内容で、本体を置き換える(「この内容に戻す」と「データを読み込む(復元)」)
  document.getElementById("btnRestoreThis").addEventListener("click", async () => {
    if (viewOnly !== "manual" || !(mainHandle || scriptYear)) return;
    // フォルダを選ばずに開いていたときは、ここでデータのフォルダを取る
    if (!(await acquireFolder())) return;
    try {
      await ensureFolderWritable();
    } catch (err) {
      alert(err.message);
      return;
    }
    let mainDoc;
    try {
      mainDoc = await readDoc(mainHandle);
    } catch (err) {
      alert(`本体のファイル「${mainHandle.name}」を読めませんでした。\n${err.message}`);
      return;
    }
    if (isForeignLock(mainDoc.editLock)) {
      alert(`${describeLock(mainDoc.editLock)}のため、今は戻せません。編集が終わってから、もう一度押してください。`);
      return;
    }
    const count = students.length;
    if (!confirm(`今見ている「${currentFileName()}」(${count}人)の内容で、本体「${mainHandle.name}」をすべて置き換えます。\n`
      + `置き換える前の本体は、「${BACKUP_DIR_NAME}」フォルダにバックアップを取ります。\n\n置き換えてよろしいですか？`)) return;
    const name = askEditorName();
    if (!name) return;
    if (!(await backupOrAsk("置き換えます"))) return;
    try {
      const now = new Date().toISOString();
      // 番号を付ける前のバックアップに戻しても、同じ生徒の生徒管理番号が変わらないよう、今の本体の番号を引き継ぐ
      const mainNos = new Map((mainDoc.students || []).filter((s) => s.manageNo).map((s) => [s.id, s.manageNo]));
      const taken = new Set(students.map((s) => s.manageNo).filter(Boolean));
      for (const s of students) if (!s.manageNo && mainNos.has(s.id) && !taken.has(mainNos.get(s.id))) s.manageNo = mainNos.get(s.id);
      const mainSeq = (mainDoc.settings && mainDoc.settings.manageNoSeq) || {};
      for (const y of Object.keys(mainSeq)) manageNoSeq[y] = Math.max(manageNoSeq[y] || 0, mainSeq[y]);
      // 戻したことも「編集の記録」に残す(だれが・いつ)
      const log = normalizeEditLog(mainDoc.editLog);
      log.unshift({ by: name, start: now, end: now });
      await writeNewFile(mainHandle, buildDoc(currentPayload(), now, { active: false }, log));
    } catch (err) {
      alert("本体に書き込めませんでした。\n" + err.message + "\n\n共有サーバーにつながっているか確かめて、もう一度お試しください。");
      return;
    }
    await openHandle(mainHandle, null);
    alert(`「${mainHandle.name}」をこの内容に戻しました。`);
  });

  // 以前の名前のファイル(アカウント名簿.json など)を、決まった名前の本体として保存し直す
  document.getElementById("btnSaveAsMain").addEventListener("click", async () => {
    if (viewOnly !== "migrate" || !dataDir) return;
    const year = fiscalYear();
    const newName = mainFileName(year);
    try {
      await ensureFolderWritable();
      if (await dataDir.getFileHandle(newName).then(() => true, () => false)) {
        alert(`「${newName}」はもうあります。開き直します。`);
        await openFolder(dataDir);
        return;
      }
      if (!confirm(`今見ている「${fileHandle.name}」の内容を、「${newName}」の名前で保存し直します。\n`
        + `元のファイルは消さずにそのまま残ります。次からは「${newName}」が開きます。\n\nよろしいですか？`)) return;
      const handle = await dataDir.getFileHandle(newName, { create: true });
      await writeNewFile(handle, buildDoc(currentPayload(), new Date().toISOString(), { active: false }));
    } catch (err) {
      alert("保存し直せませんでした。\n" + err.message);
      return;
    }
    fileKey = null;
    await openFolder(dataDir);
    alert(`「${newName}」を作りました。これからはこのファイルを使います。\n元のファイルは、残しておいても、整理してもかまいません(このアプリはもう開きません)。`);
  });

  document.getElementById("btnBackToMain").addEventListener("click", () => {
    if (dataDir && mainHandle) openFolder(dataDir);
    else location.reload(); // フォルダを選ばずに開いていたときは、起動し直していつもの本体を読む
  });

  // 新しい年度のファイルを作る(ボタンを押したときだけ。自動では作らない)。
  // 引き継ぐもの: 生徒・職員・役割分担(全年度)・設定。編集の記録は新しく始める。
  // 卒業・進級は、作ったあとに今ある「年度更新」で行う(続けて開けるようにしている)。
  document.getElementById("btnCreateNewYear").addEventListener("click", async () => {
    const year = fiscalYear();
    const newName = mainFileName(year);
    if (!(mainHandle || scriptYear) || mainYear >= year) return;
    // 許可の画面はボタンを押した直後にしか出せないため、確認メッセージより先にフォルダを取る
    if (!(await acquireFolder())) return;
    if (!confirm(`${year}年度のファイル「${newName}」を作ります。\n\n`
      + `・今の ${mainYear}年度のファイルは、そのまま残ります(あとから「ファイルを選んで見る」で見られます)。\n`
      + "・生徒・職員・役割分担・設定を引き継ぎます。編集の記録は新しく始めます。\n"
      + "・作ったあと、「年度更新」で卒業と進級をしてください。\n\nよろしいですか？")) return;
    try {
      await ensureFolderWritable();
      if (await dataDir.getFileHandle(newName).then(() => true, () => false)) {
        alert(`「${newName}」はもうあります。開き直します。`);
        await openFolder(dataDir);
        return;
      }
      const src = await readDoc(mainHandle);
      if (isForeignLock(src.editLock)) {
        alert(`${describeLock(src.editLock)}のため、今は作れません(編集中の内容が引き継がれないおそれがあります)。編集が終わってから、もう一度押してください。`);
        return;
      }
      if (!(await backupOrAsk("作ります"))) return;
      // 暗号化された以前の形式はここでは読めないので、開いている内容(復号済み)を使う
      const payload = isEncryptedDoc(src) ? currentPayload() : await decodeDoc(src);
      // 進級させる前のクラスで番号を付ける(入学年度を正しく数えるため)
      payload.settings = payload.settings || {};
      payload.settings.manageNoSeq = { ...(payload.settings.manageNoSeq || {}) };
      StudentNumber.update(payload.students || [], mainYear, payload.settings.manageNoSeq);
      const handle = await dataDir.getFileHandle(newName, { create: true });
      await writeNewFile(handle, buildDoc(payload, new Date().toISOString(), { active: false }, []));
    } catch (err) {
      alert("新しい年度のファイルを作れませんでした。\n" + err.message);
      return;
    }
    await openFolder(dataDir);
    if (confirm(`「${newName}」を作って開きました。\n\n続けて「年度更新」(最上学年を卒業にし、ほかの学年を1つ上げる)をしますか？\n(あとで「まとめて処理 ▼」→「年度更新」からでもできます)`)) {
      await startEditing();
      if (editMode) document.getElementById("btnYearUpdate").click();
    }
  });

  // ---------- 編集の開始・終了 ----------

  async function startEditing() {
    // 見本ではファイルがないので、許可の確認や編集中の記録は要らない。編集の画面に切り替えるだけ。
    if (sampleMode) {
      editMode = true;
      lastActivity = Date.now();
      applyModeUI();
      return;
    }
    // 見るだけで開いたファイル(バックアップ・古い年度など)は直さない。戻すときは「この内容に戻す」
    if (viewOnly) {
      alert("このファイルは見るだけで開いています。直すときは、いつものファイルに戻ってから「編集する」を押してください。");
      return;
    }
    // フォルダを選ばずに開いていたとき: データのフォルダを取ってから、本体をファイルで開き直して続ける
    if (!fileHandle && scriptYear) {
      if (!(await acquireFolder())) return;
      await openFolder(dataDir);
      if (!fileHandle || viewOnly || !appOpen) return;
    }
    // 書き込みの許可を最初に求める(ボタンを押した直後でないと、ブラウザが許可の確認を出せないため)。
    try {
      if (await fileHandle.requestPermission({ mode: "readwrite" }) !== "granted") {
        alert("データファイルへの書き込みが許可されなかったため、編集できません。");
        return;
      }
    } catch (err) {
      alert("データファイルへの書き込みを許可できませんでした: " + err.message);
      return;
    }
    // 共通ルール: 編集を始めるたびに名前を確かめる。前回の名前を最初から入れておき、空のままでは始めない。
    // (共有のPCでは前の人の名前が残っていることがあるため、毎回確かめる)
    if (!askEditorName()) return;

    let doc;
    try {
      doc = await readDoc();
    } catch (err) {
      alert("データファイルを読み込めませんでした: " + err.message);
      return;
    }
    if (isForeignLock(doc.editLock)) {
      const ok = confirm(`⚠ 警告: ${describeLock(doc.editLock)}です。\n\n`
        + "このまま編集を始めると、相手が入力した内容が上書きされて失われるおそれがあります。\n本当に編集を始めますか？");
      if (!ok) return;
    }
    // 共通ルール: 編集を始めるとき、その日のバックアップがまだなければ取る(編集を始める前の状態を残す)
    try {
      const madeToday = await ensureDailyBackup();
      // はじめて生徒管理番号を付けるときは、その前の状態を必ず残す(今日のバックアップがもうあっても、もう1つ取る)
      if (!madeToday && dataDir && mainHandle && (doc.students || []).some((s) => !s.manageNo)) await writeBackup();
    } catch (err) {
      if (!confirm(`今日のバックアップを取れませんでした。\n${err.message}\n\nバックアップなしで編集を始めますか？`)) return;
    }
    const wasEncrypted = isEncryptedDoc(doc);
    try {
      // この画面を開いた後にほかの場所で保存された変更を消さないよう、最新の保存内容から編集を始める。
      applyPayload(await decodeDoc(doc), doc.savedAt);
      // 編集を始めたことを記録する(見本ではここまで来ないので記録されない)
      editLog = normalizeEditLog(doc.editLog);
      const startedAt = new Date().toISOString();
      currentLogEntry = { by: editorName(), start: startedAt, end: startedAt };
      editLog.unshift(currentLogEntry);
    } catch (err) {
      alert("データファイルの内容を読み取れなかったため、開き直します。パスコードを入力してください。");
      showLockScreen(doc);
      return;
    }
    editMode = true;
    const numbered = updateNumbers();
    applyModeUI();
    try {
      await flushSave({ takeOver: true });
    } catch (err) {
      handleSaveError(err);
      return;
    }
    if (numbered) {
      alert(`${numbered}人に「生徒管理番号」を付けました。\n卒業まで変わらない番号で、Excel の読み込みなどで同じ生徒かを見分けるのに使います。学籍番号(年・組・番号の4桁)とは別のもので、入力する必要はありません。`);
    }
    if (wasEncrypted) {
      alert("データファイルを新しい形式(パスコードなし)で保存し直しました。\n次からは、パスコードを入力せずに開けます。");
    }
  }

  async function stopEditing({ silent = false } = {}) {
    if (!editMode) return true;
    try {
      await flushSave({ releaseLock: true });
    } catch (err) {
      if (!silent) handleSaveError(err);
      return !editMode;
    }
    editMode = false;
    currentLogEntry = null;
    closeAllModals();
    applyModeUI();
    return true;
  }

  document.getElementById("btnToggleEdit").addEventListener("click", () => {
    if (editMode) stopEditing();
    else startEditing();
  });

  // ---------- 上部メニュー ----------
  // <details> は自分では閉じないため、項目を押したとき・メニューの外を押したとき・Esc キーで閉じる。
  // 開いたメニューが重なって見づらくならないよう、同時に開くのは1つだけにする。
  const headerMenus = Array.from(document.querySelectorAll(".header-actions .menu"));
  function closeHeaderMenus(except) {
    for (const menu of headerMenus) {
      if (menu !== except) menu.open = false;
    }
  }
  for (const menu of headerMenus) {
    menu.addEventListener("toggle", () => { if (menu.open) closeHeaderMenus(menu); });
    menu.querySelector(".menu-list").addEventListener("click", (event) => {
      if (event.target.closest(".menu-item")) menu.open = false;
    });
  }
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".header-actions .menu")) closeHeaderMenus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeHeaderMenus();
  });

  // ---------- 使い方(ヘルプ) ----------
  // 説明文は index.html の helpModal に直接書いている(JS で組み立てないほうが後任者が直しやすいため)。
  const helpModal = document.getElementById("helpModal");
  document.getElementById("btnHelp").addEventListener("click", () => {
    helpModal.hidden = false;
    helpModal.scrollTop = 0;
  });
  for (const id of ["btnCloseHelp", "btnCloseHelpTop"]) {
    document.getElementById(id).addEventListener("click", () => { helpModal.hidden = true; });
  }
  // 目次のリンクは、URL に「#…」を付けずにその見出しまでスクロールする。
  helpModal.querySelector(".help-toc").addEventListener("click", (event) => {
    const link = event.target.closest("a[href^='#']");
    if (!link) return;
    event.preventDefault();
    document.querySelector(link.getAttribute("href")).scrollIntoView({ block: "start" });
  });
  // 読むだけの画面なので、外側の暗い部分を押しても閉じられるようにする。
  helpModal.addEventListener("click", (event) => {
    if (event.target === helpModal) helpModal.hidden = true;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") helpModal.hidden = true;
  });

  // 編集中のまま席を離れると、ほかの先生が編集できなくなる。操作がないまま設定の時間がたったら、
  // 自動で保存して「編集を終える」。(以前はパスコード入力画面に戻す「自動ロック」だった)
  for (const type of ["mousemove", "keydown", "click", "scroll", "touchstart"]) {
    document.addEventListener(type, () => { lastActivity = Date.now(); }, { passive: true });
  }
  setInterval(async () => {
    if (!editMode || Date.now() - lastActivity <= idleMinutes * 60 * 1000) return;
    lastActivity = Date.now();
    await stopEditing({ silent: true });
  }, 15000);

  // ---------- データの書き出し(バックアップ)と読み込み(復元) ----------

  document.getElementById("btnSaveCopy").addEventListener("click", async () => {
    let handle;
    try {
      // 見本の書き出しは、実データのバックアップと取り違えないよう名前の頭に「見本_」を付ける
      const prefix = sampleMode ? "見本_" : "";
      const year = mainYear || fiscalYear();
      handle = await window.showSaveFilePicker({ suggestedName: `${prefix}${APP_FILE_NAME}_${year}年度_バックアップ_${backupStamp()}.js`, types: SAVE_FILE_TYPES });
    } catch (err) {
      if (err.name !== "AbortError") alert("書き出せませんでした。\n" + err.message + "\n\n保存先のフォルダにつながっているか確認して、もう一度お試しください。");
      return;
    }
    if (fileHandle && await handle.isSameEntry(fileHandle)) {
      alert("開いているデータファイルそのものには書き出せません。別の名前を付けてください。");
      return;
    }
    try {
      const doc = buildDoc({ students, settings: collectSettings(), ...collectStaffPayload() }, new Date().toISOString(), { active: false });
      const writable = await handle.createWritable();
      await writable.write(serializeDoc(doc, handle.name));
      await writable.close();
      alert(`バックアップ「${handle.name}」を書き出しました。`);
    } catch (err) {
      alert("書き出せませんでした。\n" + err.message + "\n\n保存先のフォルダにつながっているか確認して、もう一度お試しください。");
    }
  });

  // 「データを読み込む(復元)」: 共通ルールで「この内容に戻す」と同じ動きにした。
  // 選んだファイルを見るだけで開き、中身を確かめてから「この内容に戻す」で本体へ書き込む。
  document.getElementById("btnRestore").addEventListener("click", async () => {
    if (sampleMode) {
      alert("見本で試している間は、復元は使えません。");
      return;
    }
    if (await pickAndOpen() && viewOnly === "manual") {
      alert("選んだファイルを見るだけで開きました。\n中身を確かめて、この内容に戻すときは、画面の上の「この内容に戻す」を押してください。");
    }
  });

  // ---------- データファイルの新規作成 ----------

  function readLegacyData() {
    try {
      const raw = localStorage.getItem(LEGACY_KEYS.students);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.length ? { plain: parsed } : null;
      return { envelope: parsed };
    } catch (e) {
      return null;
    }
  }

  function readLegacySettings() {
    const get = (key) => {
      try {
        return JSON.parse(localStorage.getItem(key));
      } catch (e) {
        return null;
      }
    };
    return {
      sheetLayout: get(LEGACY_KEYS.layout),
      sheetOptions: get(LEGACY_KEYS.sheetOptions),
      passwordRules: get(LEGACY_KEYS.passwordRules),
      googleCsvOptions: get(LEGACY_KEYS.googleCsv),
      idleMinutes: (get(LEGACY_KEYS.security) || {}).idleMinutes,
    };
  }

  const newFileModal = document.getElementById("newFileModal");
  const newFileError = document.getElementById("newFileError");
  let legacyData = null;

  // データのフォルダにまだデータファイルがないときに出す(openFolder から呼ぶ)。
  // ファイルはフォルダの中に決まった名前(名簿・アカウント管理_YYYY年度.js)で作るので、保存場所は聞かない。
  function openNewFileModal() {
    document.getElementById("newFileTarget").textContent = `データのフォルダ「${dataDir ? dataDir.name : ""}」に「${mainFileName(fiscalYear())}」を作ります。`;
    legacyData = readLegacyData();
    document.getElementById("legacyImportRow").hidden = !legacyData;
    if (legacyData) {
      document.getElementById("legacyImportLabel").textContent = legacyData.plain
        ? `このブラウザに残っている以前のデータ(${legacyData.plain.length}人)を取り込む`
        : "このブラウザに残っている以前のデータ(パスコードで保護されたもの)を取り込む";
      document.getElementById("legacyPasscodeRow").hidden = !legacyData.envelope;
    }
    document.getElementById("legacyPasscode").value = "";
    newFileError.hidden = true;
    newFileModal.hidden = false;
  }

  document.getElementById("btnCancelNewFile").addEventListener("click", () => { newFileModal.hidden = true; });

  document.getElementById("btnDoNewFile").addEventListener("click", async () => {
    const showError = (message) => {
      newFileError.textContent = message;
      newFileError.hidden = false;
    };
    const useLegacy = Boolean(legacyData) && document.getElementById("legacyImport").checked;
    let migrated = [];
    if (useLegacy) {
      if (legacyData.plain) {
        migrated = legacyData.plain;
      } else {
        try {
          const key = await window.AppCrypto.keyFromEnvelope(document.getElementById("legacyPasscode").value, legacyData.envelope);
          migrated = await window.AppCrypto.decryptWithKey(key, legacyData.envelope);
        } catch (err) {
          return showError("以前のパスコードが違います。");
        }
      }
    }

    let handle;
    const year = fiscalYear();
    try {
      await ensureFolderWritable();
      handle = await dataDir.getFileHandle(mainFileName(year), { create: true });
    } catch (err) {
      showError("作れませんでした: " + err.message);
      return;
    }

    const btn = document.getElementById("btnDoNewFile");
    btn.disabled = true;
    try {
      fileKey = null;
      fileHandle = handle;
      mainHandle = handle;
      mainYear = year;
      viewOnly = null;
      scriptYear = null;
      sampleMode = false;
      applyPayload({ students: migrated, settings: useLegacy ? readLegacySettings() : {} }, null);
      editMode = true;
      await flushSave({ takeOver: true });
      appOpen = true;
      if (useLegacy) {
        // データはファイルに移ったので、ブラウザ内に古い写しを残さない(どちらが最新か分からなくなるため)。
        for (const key of Object.values(LEGACY_KEYS)) localStorage.removeItem(key);
      }
    } catch (err) {
      editMode = false;
      showError("作成できませんでした: " + err.message);
      return;
    } finally {
      btn.disabled = false;
    }
    newFileModal.hidden = true;
    lastActivity = Date.now();
    showScreen("app");
    applyModeUI();
    alert(`データファイル「${handle.name}」を作りました(編集中の状態で開いています)。\n次からは、起動するとこのファイルが開きます。`);
  });

  // ---------- 設定ダイアログ ----------

  const settingsModal = document.getElementById("settingsModal");
  const settingsError = document.getElementById("settingsError");
  const setIdle = document.getElementById("setIdle");

  function closeSettings() {
    settingsModal.hidden = true;
  }

  // 掲載の確認項目の編集。「保存」を押すまでは publicationItems を変えない(「閉じる」で取り消せるように)。
  const setPublicationItems = document.getElementById("setPublicationItems");

  function addPublicationItemRow(item) {
    const row = document.createElement("div");
    row.className = "publication-item-row";
    row.dataset.id = item ? item.id : "pub_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
    row.innerHTML = `
      <input type="text" value="${escapeHtml(item ? item.label : "")}" placeholder="例: 地域の広報誌に名前">
      <button type="button" class="btn btn-small btn-danger" aria-label="この項目を削除">削除</button>
    `;
    row.querySelector("button").addEventListener("click", () => {
      const label = row.querySelector("input").value.trim() || "(名前なし)";
      if (confirm(`「${label}」を確認する項目から外しますか？\n\n(生徒ごとの記録は消えません。「保存」を押すまでは取り消せます)`)) row.remove();
    });
    setPublicationItems.appendChild(row);
    return row;
  }

  function renderPublicationItemEditor() {
    setPublicationItems.innerHTML = "";
    for (const item of publicationItems) addPublicationItemRow(item);
  }

  document.getElementById("btnAddPublicationItem").addEventListener("click", () => {
    addPublicationItemRow(null).querySelector("input").focus();
  });

  /** 編集欄の内容を読む。名前が空の行は無視し、同じ名前が2つあるときはエラーの文を返す。 */
  function readPublicationItemEditor() {
    const items = Array.from(setPublicationItems.querySelectorAll(".publication-item-row"))
      .map((row) => ({ id: row.dataset.id, label: row.querySelector("input").value.trim() }))
      .filter((i) => i.label);
    const labels = items.map((i) => i.label);
    const dup = labels.find((l, idx) => labels.indexOf(l) !== idx);
    return dup ? { error: `掲載の確認項目「${dup}」が2つあります。名前を変えるか、1つを削除してください。` } : { items };
  }

  document.getElementById("btnSettings").addEventListener("click", () => {
    document.getElementById("setEditorName").value = editorName();
    setIdle.value = String(idleMinutes);
    renderPublicationItemEditor();
    settingsError.hidden = true;
    settingsModal.hidden = false;
    renderFolderInfo();
  });

  document.getElementById("btnCancelSettings").addEventListener("click", closeSettings);

  document.getElementById("btnSwitchFile").addEventListener("click", async () => {
    closeSettings();
    await pickAndOpen();
  });

  document.getElementById("btnChangeFolder").addEventListener("click", async () => {
    closeSettings();
    await pickFolder();
  });

  /** 設定の「データのフォルダ」欄(フォルダ名・本体・バックアップの数) */
  async function renderFolderInfo() {
    const el = document.getElementById("setFolderInfo");
    if (sampleMode || !dataDir) {
      el.textContent = sampleMode ? "見本で試しています(データのフォルダは使いません)。"
        : scriptYear ? `フォルダを選ばずに「${mainFileName(scriptYear)}」を見ています。編集する先生は、「編集する」を押したときにデータのフォルダを一度選びます。`
        : "データのフォルダが選ばれていません。";
      return;
    }
    const head = `データのフォルダ: ${dataDir.name}　/　本体: ${mainHandle ? mainHandle.name : "(まだありません)"}　/　`;
    el.textContent = head + "バックアップ: 数えています…";
    const n = await countBackups().catch(() => null);
    el.textContent = head + `「${BACKUP_DIR_NAME}」フォルダのバックアップ: ${n === null ? "数えられませんでした" : n + "件"}`;
  }

  document.getElementById("btnSaveSettings").addEventListener("click", async () => {
    settingsError.hidden = true;
    localStorage.setItem(EDITOR_NAME_KEY, document.getElementById("setEditorName").value.trim());

    if (!editMode) {
      closeSettings();
      return;
    }

    const publication = readPublicationItemEditor();
    if (publication.error) {
      settingsError.textContent = publication.error;
      settingsError.hidden = false;
      return;
    }
    idleMinutes = Number(setIdle.value);
    publicationItems = publication.items;
    renderPublicationFilterOptions();
    renderTable();
    try {
      await flushSave();
    } catch (err) {
      handleSaveError(err);
      return;
    }
    closeSettings();
  });

  // ---------- 職員・役割分担(staff.js)に渡す道具 ----------
  // 職員の名簿と役割分担は staff.js に分けている(このファイルが長くなりすぎたため)。
  // staff.js から使う関数だけをここで渡す。保存・編集中かどうか・印刷などは、生徒と同じ仕組みを使う。
  window.AccountManager = {
    escapeHtml,
    generateId,
    /** 学籍番号(年・組・番号の4桁) */
    studentNoOf: fourDigitNumber,
    generatePassword: () => generatePassword(),
    todayString,
    hasGaiji,
    markGaiji,
    setMasked,
    isEditMode: () => editMode,
    isSampleMode: () => sampleMode,
    /** 変更を保存する(編集中だけ。見本では writeDataFile で止まる) */
    save: () => { if (editMode) scheduleSave(); },
    sheetOptions: () => sheetOptions,
    printSheetHtmlList,
    printDocument,
    readSheetAsText,
    readSpreadsheetFile,
    applyTextFormat,
    downloadBlob,
    /** 生徒の一覧に今表示している生徒(クラス・出席番号の順)。生徒名簿(roster.js)が使う */
    filteredStudents: () => sortedFiltered(),
    /** ここから下は、項目を選んで書き出し(renumber.js)と兄弟・家庭数(family-view.js)が使う */
    allStudents: () => students,
    /** 生徒を変えたあとに呼ぶ(保存と一覧の描き直し) */
    saveStudents: () => { saveStudents(); renderTable(); },
    serviceColumns: () => collectServiceColumns(),
    isPasswordLabel,
    toKatakana,
    dataYear: () => mainYear || fiscalYear(),
    /** その年度のファイルの生徒。フォルダを選んでいればそこから、選んでいなければ <script src> で読む。なければ null */
    readYearStudents: async (year) => {
      const doc = dataDir
        ? await dataDir.getFileHandle(mainFileName(year)).then((h) => readDoc(h), () => null)
        : await loadScriptDoc(year);
      return doc && Array.isArray(doc.students) ? doc.students : null;
    },
    readStudentsFile: async (file) => {
      const doc = parseDocText(await file.text());
      if (!doc || doc.format !== FILE_FORMAT) throw new Error("名簿・アカウント管理のデータファイルではありません。");
      if (isEncryptedDoc(doc)) throw new Error("以前の形式(パスコード付き)のファイルは、ここでは読めません。");
      return doc.students || [];
    },
  };

  // ---------- 起動時の処理 ----------

  /** フォルダを選ばずに、<script src> で読んだ本体を見るだけで開く(見るだけの先生のふだんの開き方) */
  function enterScriptDoc(doc, year) {
    sampleMode = false;
    fileHandle = null;
    dataDir = null;
    mainHandle = null;
    scriptYear = year;
    mainYear = year;
    pendingViewOnly = null;
    if (isEncryptedDoc(doc)) showLockScreen(doc);
    else enterApp(doc, { students: doc.students, settings: doc.settings, staff: doc.staff, org: doc.org, staffOptions: doc.staffOptions });
  }

  (async function init() {
    applySettings({});
    // 1. 編集する先生: 覚えているデータのフォルダに許可が残っていれば、そのまま開く
    if (supportsFileAccess) {
      try {
        rememberedDir = (await idbGet("dataDir")) || null;
      } catch (e) {
        rememberedDir = null;
      }
      if (rememberedDir) {
        try {
          if (await rememberedDir.queryPermission({ mode: "readwrite" }) === "granted") {
            await openFolder(rememberedDir);
            return;
          }
        } catch (e) {
          // 開けなければ、次の方法で開く
        }
      }
    }
    // 2. 見るだけの先生: フォルダを選ばずに、アプリと同じフォルダの本体を <script src> で読む。
    //    フォルダの中の一覧はブラウザから見られないので、来年度・今年度・前年度の名前を順に試し、
    //    読めた中で一番新しい年度を開く。
    const fy = fiscalYear();
    for (const year of [fy + 1, fy, fy - 1]) {
      const doc = await loadScriptDoc(year);
      if (doc) {
        enterScriptDoc(doc, year);
        return;
      }
    }
    // 3. どれも読めなければ、開始画面(データのフォルダを選ぶ・見本で試す)
    showStart();
  })();
})();

