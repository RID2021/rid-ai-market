// 관리자 페이지: 올라간 애셋을 찾아 지우고(휴지통), 되돌리거나 영구 삭제한다 (2026-11-30)
//   관리자 = supabase/schema.sql의 is_admin() (회사 Microsoft 계정으로 들어온 승인된 @ri-d.com). 화면은 그 결과로만 열리고,
//   실제 지우기·되돌리기·영구 삭제는 서버 함수(admin_trash_assets 등)가 다시 관리자인지 확인한다 — 화면을 고쳐도 일반 회원은 못 지운다
//   로그인은 마켓(index.html)과 같은 주소라 같은 로그인 정보를 쓴다. 로그인하지 않았으면 마켓에서 로그인하라고 안내한다
(function () {
  const cfg = window.RID_CONFIG || {};
  const D = window.RidData;
  const $ = (s) => document.querySelector(s);
  const PAGE = 60;
  const LABEL = { character: "캐릭터", item: "아이템", animal: "동물", map: "맵", frame: "틀", mapbg: "배경", bg2000: "2000픽셀", photobg: "배경이미지", effect: "효과 GIF", sign: "안내 글자", sfx: "효과음", bgm: "BGM", pixel: "픽셀아트" };
  const ACT = { trash: "휴지통으로", restore: "되돌림", purge: "영구 삭제" };
  let sb = null, src = null;
  const emails = new Map(); // 관리자 id → 메일 (profiles, 관리자는 모두 볼 수 있다)

  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v);
    }
    n.append(...kids.filter((k) => k != null));
    return n;
  };
  const day = (s) => (s ? new Date(s).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" }) : "");
  const gate = (html) => { $("#gate").hidden = false; $("#gate").innerHTML = html; $("#panel").hidden = true; };

  // 화면에 쓸 그림만 서명한다 (sign_asset_urls도 승인·로그인을 다시 확인한다)
  async function sign(rows) {
    const paths = [...new Set(rows.map((it) => it.thumb ?? it.preview).filter(Boolean))];
    const map = new Map();
    for (let i = 0; i < paths.length; i += 500) {
      const chunk = paths.slice(i, i + 500);
      if (cfg.storage === "ncp") {
        const { data, error } = await sb.rpc("sign_asset_urls", { paths: chunk, ttl: 1800 });
        if (error) throw error;
        for (const d of data) if (d.url) map.set(d.path, d.url);
      } else {
        const { data, error } = await sb.storage.from("assets").createSignedUrls(chunk, 1800);
        if (error) throw error;
        for (const d of data) if (d.signedUrl) map.set(d.path, d.signedUrl);
      }
    }
    return (it) => map.get(it.thumb ?? it.preview) ?? "";
  }

  // 확인 대화상자: 고른 것의 이름을 보여 주고 '취소'에 먼저 초점을 둔다. 확인을 누르면 true
  function confirmBox({ title, desc, names, ok, safe = false }) {
    const dlg = $("#confirm");
    $("#c-title").textContent = title;
    $("#c-desc").textContent = desc;
    $("#c-ok").textContent = ok;
    $("#c-ok").className = safe ? "btn dark" : "btn danger"; // 되돌리기처럼 위험하지 않은 일은 빨간색을 쓰지 않는다
    const shown = names.slice(0, 12).map((n) => el("li", { text: n }));
    if (names.length > 12) shown.push(el("li", { text: `… 외 ${names.length - 12}개` }));
    $("#c-list").replaceChildren(...shown);
    dlg.returnValue = "";
    dlg.showModal();
    return new Promise((done) => dlg.addEventListener("close", () => { const v = dlg.returnValue; dlg.returnValue = ""; done(v === "ok"); }, { once: true }));
  }

  // 카드: 고르기 칸 + 미리보기 + 이름·분류·날짜·id
  function card(it, url, sel, onChange, extra) {
    const box = el("input", { type: "checkbox", "aria-label": `${it.name ?? it.id} 고르기` });
    box.checked = sel.has(it.id);
    box.onchange = () => { box.checked ? sel.set(it.id, it.name ?? it.id) : sel.delete(it.id); onChange(); };
    const img = el("img", { alt: "", loading: "lazy", decoding: "async" });
    if (url) img.src = url;
    return el("li", { class: "adm-card", "data-id": it.id },
      el("label", {}, box,
        el("div", { class: "adm-thumb" }, img),
        el("div", { class: "adm-meta" },
          el("b", { text: it.name ?? it.id }),
          el("small", { text: [it.category, it.added].filter(Boolean).join(" · ") }),
          el("small", { text: it.id }),
          extra ?? null)));
  }

  // ---------- 애셋 찾기·지우기 ----------
  const A = { sel: new Map(), offset: 0, total: 0, query: null, loading: false };
  function readFilters() {
    return { group: $("#f-group").value, q: $("#f-q").value.trim(), from: $("#f-from").value, to: $("#f-to").value, sort: $("#f-sort").value };
  }
  function updateA() {
    const n = A.sel.size;
    $("#a-trash").disabled = n === 0;
    $("#a-trash").textContent = `선택한 ${n}개 지우기`;
  }
  async function loadAssets(reset) {
    if (A.loading) return;
    A.loading = true;
    $("#a-more").disabled = true;
    try {
      if (reset) { A.query = readFilters(); A.offset = 0; A.sel.clear(); $("#a-grid").replaceChildren(); $("#a-count").textContent = "찾는 중…"; }
      const { items, total } = await src.page({ ...A.query, offset: A.offset, limit: PAGE });
      if (total != null) A.total = total;
      const urlOf = await sign(items);
      $("#a-grid").append(...items.map((it) => card(it, urlOf(it), A.sel, updateA)));
      A.offset += items.length;
      $("#a-count").textContent = `${A.total.toLocaleString("ko-KR")}개 찾음 · ${A.offset.toLocaleString("ko-KR")}개 보는 중`;
      $("#a-empty").hidden = A.total > 0;
      $("#a-more").hidden = !items.length || A.offset >= A.total;
    } catch (e) {
      $("#a-count").textContent = `목록을 받지 못했습니다: ${e.message}`;
    } finally {
      A.loading = false;
      $("#a-more").disabled = false;
      updateA();
    }
  }
  async function trashSelected() {
    const ids = [...A.sel.keys()];
    if (!ids.length) return;
    const yes = await confirmBox({
      title: `애셋 ${ids.length}개를 지울까요?`,
      desc: "마켓 목록에서 바로 사라지고 휴지통으로 옮겨집니다. 휴지통에서 되돌릴 수 있습니다.",
      names: [...A.sel.values()], ok: `${ids.length}개 지우기`,
    });
    if (!yes) return;
    $("#a-trash").disabled = true;
    let done = 0;
    try {
      for (let i = 0; i < ids.length; i += 500) {
        const { data, error } = await sb.rpc("admin_trash_assets", { p_ids: ids.slice(i, i + 500) });
        if (error) throw error;
        done += data ?? 0;
      }
      for (const id of ids) document.querySelector(`#a-grid [data-id="${CSS.escape(id)}"]`)?.remove();
      A.sel.clear();
      A.total = Math.max(0, A.total - done);
      A.offset = Math.max(0, A.offset - done);
      $("#a-count").textContent = `${done}개를 휴지통으로 옮겼습니다 · 남은 ${A.total.toLocaleString("ko-KR")}개`;
      $("#a-empty").hidden = A.total > 0;
    } catch (e) {
      alert(`지우지 못했습니다: ${e.message}`);
    } finally { updateA(); }
  }

  // ---------- 휴지통 ----------
  const T = { sel: new Map(), view: "trash", rows: [] };
  function updateT() {
    const n = T.sel.size, purged = T.view === "purged";
    $("#t-restore").hidden = $("#t-purge").hidden = $("#t-all").hidden = purged;
    $("#t-restore").disabled = $("#t-purge").disabled = n === 0;
    $("#t-restore").textContent = `${n}개 되돌리기`;
    $("#t-purge").textContent = `${n}개 영구 삭제`;
  }
  function renderTrashTabs() {
    const n = { trash: T.rows.filter((r) => !r.purged_at).length, purged: T.rows.filter((r) => r.purged_at).length };
    $("#t-tabs").replaceChildren(...[["trash", "휴지통"], ["purged", "영구 삭제됨"]].map(([k, label]) => {
      const b = el("button", { class: "chip", type: "button", "aria-pressed": String(T.view === k), text: `${label} ${n[k]}` });
      b.onclick = () => { T.view = k; T.sel.clear(); renderTrash(); };
      return b;
    }));
  }
  async function renderTrash() {
    renderTrashTabs();
    const rows = T.rows.filter((r) => (T.view === "purged") === !!r.purged_at);
    $("#t-empty").hidden = rows.length > 0;
    $("#t-empty").textContent = T.view === "purged" ? "영구 삭제한 애셋이 없습니다." : "휴지통이 비어 있습니다.";
    const urlOf = T.view === "purged" ? () => "" : await sign(rows.map((r) => r.data)).catch(() => () => "");
    const sel = T.view === "purged" ? new Map() : T.sel;
    $("#t-grid").replaceChildren(...rows.map((r) => {
      const who = emails.get(r.purged_by ?? r.deleted_by) ?? "관리자";
      const note = r.purged_at
        ? el("small", { class: "purged", text: `${day(r.purged_at)} 영구 삭제 · ${who}${r.files_removed_at ? " · 파일 지움" : " · 파일은 다음 동기화 때 지움"}` })
        : el("small", { text: `${day(r.deleted_at)} 지움 · ${who}` });
      const li = card({ ...r.data, id: r.id }, urlOf(r.data), sel, updateT, note);
      if (r.purged_at) li.querySelector("input").disabled = true;
      return li;
    }));
    updateT();
  }
  async function loadTrash() {
    $("#t-empty").hidden = false;
    $("#t-empty").textContent = "불러오는 중…";
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("asset_trash").select("id,data,deleted_by,deleted_at,purged_by,purged_at,files_removed_at")
        .order("deleted_at", { ascending: false }).range(from, from + 999);
      if (error) { $("#t-empty").textContent = `휴지통을 받지 못했습니다: ${error.message}`; return; }
      rows.push(...data);
      if (data.length < 1000) break;
    }
    T.rows = rows;
    T.sel.clear();
    await renderTrash();
  }
  async function trashAction(kind) {
    const ids = [...T.sel.keys()];
    if (!ids.length) return;
    const restore = kind === "restore";
    const yes = await confirmBox(restore
      ? { title: `애셋 ${ids.length}개를 되돌릴까요?`, desc: "마켓 목록에 바로 다시 나옵니다.", names: [...T.sel.values()], ok: `${ids.length}개 되돌리기`, safe: true }
      : { title: `애셋 ${ids.length}개를 영구 삭제할까요?`, desc: "되돌릴 수 없습니다. 다음 동기화 때 그림 파일(NCP)도 지워집니다. 지운 기록과 id는 남아 다시 올라오지 않습니다.", names: [...T.sel.values()], ok: `${ids.length}개 영구 삭제` });
    if (!yes) return;
    try {
      let done = 0;
      for (let i = 0; i < ids.length; i += 500) {
        const { data, error } = await sb.rpc(restore ? "admin_restore_assets" : "admin_purge_assets", { p_ids: ids.slice(i, i + 500) });
        if (error) throw error;
        done += data ?? 0;
      }
      await loadTrash();
      $("#t-empty").hidden = false;
      $("#t-empty").textContent = `${done}개를 ${restore ? "되돌렸습니다" : "영구 삭제했습니다"}.`;
      if (restore) loadAssets(true); // 애셋 목록에도 다시 보이게
    } catch (e) {
      alert(`처리하지 못했습니다: ${e.message}`);
    }
  }

  // ---------- 기록 ----------
  async function loadLog() {
    const { data, error } = await sb.from("asset_log").select("at,actor,action,asset_id,name").order("at", { ascending: false }).limit(300);
    $("#l-empty").hidden = !error && data.length > 0;
    if (error) { $("#l-empty").textContent = `기록을 받지 못했습니다: ${error.message}`; return; }
    $("#l-body").replaceChildren(...data.map((r) => el("tr", {},
      el("td", { text: day(r.at) }),
      el("td", {}, el("span", { class: `act-${r.action}`, text: ACT[r.action] ?? r.action })),
      el("td", {}, el("span", { text: r.name ?? "" }), el("small", { text: r.asset_id })),
      el("td", { text: emails.get(r.actor) ?? "관리자" }))));
  }

  // ---------- 탭 ----------
  const TABS = ["assets", "trash", "log"];
  function showTab(name) {
    for (const t of TABS) {
      $(`#view-${t}`).hidden = t !== name;
      $(`#tab-${t}`).setAttribute("aria-selected", String(t === name));
      $(`#tab-${t}`).tabIndex = t === name ? 0 : -1;
    }
    if (name === "trash") loadTrash();
    if (name === "log") loadLog();
  }
  function wire() {
    for (const t of TABS) $(`#tab-${t}`).onclick = () => showTab(t);
    // 탭 줄에서 화살표로 옮겨 가기
    $(".admin-switch").onkeydown = (e) => {
      const i = TABS.findIndex((t) => $(`#tab-${t}`) === document.activeElement);
      if (i < 0 || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
      showTab(next); $(`#tab-${next}`).focus(); e.preventDefault();
    };
    $("#f-group").append(...Object.keys(D.GROUP_WHERE).map((g) => el("option", { value: g, text: LABEL[g] ?? g })));
    $("#filters").onsubmit = (e) => { e.preventDefault(); loadAssets(true); };
    for (const id of ["#f-group", "#f-sort", "#f-from", "#f-to"]) $(id).onchange = () => loadAssets(true);
    $("#a-more").onclick = () => loadAssets(false);
    $("#a-all").onclick = () => {
      for (const box of document.querySelectorAll("#a-grid input[type=checkbox]")) if (!box.checked) { box.checked = true; box.dispatchEvent(new Event("change")); }
    };
    $("#a-none").onclick = () => { A.sel.clear(); for (const box of document.querySelectorAll("#a-grid input[type=checkbox]")) box.checked = false; updateA(); };
    $("#a-trash").onclick = trashSelected;
    $("#t-all").onclick = () => {
      for (const box of document.querySelectorAll("#t-grid input[type=checkbox]:not(:disabled)")) if (!box.checked) { box.checked = true; box.dispatchEvent(new Event("change")); }
    };
    $("#t-restore").onclick = () => trashAction("restore");
    $("#t-purge").onclick = () => trashAction("purge");
  }

  async function start() {
    if (!(cfg.supabaseUrl && cfg.supabaseAnonKey) || !window.supabase) return gate("사이트 설정을 불러오지 못했습니다. 새로고침해 주세요.");
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return gate('로그인이 필요합니다. <a href="./">마켓</a>에서 회사 계정(Microsoft)으로 로그인한 뒤 다시 오세요.');
    const { data: admin, error } = await sb.rpc("is_admin");
    if (error) return gate(`관리자 확인에 실패했습니다: ${error.message.replace(/[<>&]/g, "")}`);
    if (!admin) return gate('관리자만 볼 수 있는 페이지입니다. 회사 계정(Microsoft)으로 로그인한 직원만 들어올 수 있습니다. <a href="./">마켓으로 돌아가기</a>');
    $("#who").textContent = session.user.email ?? "";
    const { data: people } = await sb.from("profiles").select("id,email");
    for (const p of people ?? []) emails.set(p.id, p.email);
    src = D.serverSource(sb);
    $("#gate").hidden = true;
    $("#panel").hidden = false;
    wire();
    showTab("assets");
    loadAssets(true);
  }
  start().catch((e) => gate(`관리자 페이지를 열지 못했습니다: ${String(e.message).replace(/[<>&]/g, "")}`));
})();
