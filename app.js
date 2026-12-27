(() => {
  "use strict";

  const LS_KEY = "kaiyun-inspiration-v1";
  const UI_KEY = "kaiyun-ui-v2";
  const DB_NAME = "kaiyun-inspiration";
  const DB_STORE = "uploads";
  const PREVIEW_LIMIT = 5;
  const WALL_PREVIEW_LIMIT = 8;

  function activePreviewLimit() {
    return ui.mode === "wall" ? WALL_PREVIEW_LIMIT : PREVIEW_LIMIT;
  }

  let DATA = { studio: "", title: "", updated: "", cases: [] };
  let state = {
    articles: {},
    photos: {},
  };
  let ui = {
    theme: "light",      // "light" | "dark"
    mode: "editorial",   // "editorial" | "wall"
    filter: "all",       // "all" | "whole" | "fragment" | "uploads"
    query: "",
    drawerTab: "all",
  };

  let cachedUploads = [];
  let uploadObjectUrls = new Map();
  const expandedBlocks = new Set();

  const $ = (sel) => document.querySelector(sel);
  const app = $("#app");
  const toastEl = $("#toast");
  let toastTimer = null;

  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), msg.length > 36 ? 4800 : 2400);
  }

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hasCJK(s) {
    return /[\u4e00-\u9fff]/.test(String(s || ""));
  }

  function formatDateDot(d) {
    return String(d || "").replace(/-/g, ".");
  }

  /**
   * Parse bilingual & external titles cleanly:
   * - "基菲夏公寓改造（Kifisia Apartment）" -> { main: "基菲夏公寓改造", sub: "Kifisia Apartment" }
   * - "Piazza di Spagna Apartment（梦幻罗马公寓）" -> { main: "梦幻罗马公寓", sub: "Piazza di Spagna Apartment" }
   * - "外部灵感 · 绿大理石壁炉与中岛" -> { main: "绿大理石壁炉与中岛", sub: "" }
   */
  function parseTitle(rawTitle, isExternal) {
    let t = String(rawTitle || "").trim();
    if (isExternal) {
      t = t.replace(/^外部灵感\s*[·・\-—]\s*/, "").trim();
    }
    const m = t.match(/^(.+?)\s*[（(]([^（）()]+)[）)]\s*$/);
    if (m) {
      const a = m[1].trim();
      const b = m[2].trim();
      if (!hasCJK(a) && hasCJK(b)) {
        return { main: b, sub: a };
      }
      return { main: a, sub: b };
    }
    return { main: t, sub: "" };
  }

  function formatRichText(text) {
    const safe = esc(text || "");
    return safe.replace(/(https?:\/\/[^\s）)》>，。；;]+)/g, (url) => {
      let host = "来源链接";
      try {
        host = new URL(url).hostname.replace(/^www\./, "");
      } catch (e) {}
      return `<a href="${url}" target="_blank" rel="noopener">${esc(host)} ↗</a>`;
    });
  }

  // ---------- Persistence ----------

  function photoKey(caseId, file) {
    return caseId + "::" + file;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        state.articles = parsed.articles || {};
        state.photos = parsed.photos || {};
      }
    } catch (e) {
      console.warn(e);
    }
    for (const c of DATA.cases) {
      if (c.defaultCollected && state.articles[c.id] === undefined) {
        state.articles[c.id] = true;
      }
    }
    saveState();
  }

  function saveState() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ articles: state.articles, photos: state.photos }));
    } catch (e) {}
  }

  function loadUiPrefs() {
    try {
      const raw = localStorage.getItem(UI_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.theme === "dark" || parsed.theme === "light") ui.theme = parsed.theme;
        if (parsed.mode === "editorial" || parsed.mode === "wall") ui.mode = parsed.mode;
      }
    } catch (e) {}
  }

  function saveUiPrefs() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ theme: ui.theme, mode: ui.mode }));
    } catch (e) {}
  }

  function applyTheme(theme) {
    ui.theme = theme === "dark" ? "dark" : "light";
    if (ui.theme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    const meta = $("#meta-theme-color");
    if (meta) meta.setAttribute("content", ui.theme === "dark" ? "#0f0f0e" : "#f9f8f5");
    const btn = $("#btn-theme-toggle");
    if (btn) btn.setAttribute("aria-label", ui.theme === "dark" ? "切换白昼画廊模式" : "切换暗房模式");
    saveUiPrefs();
  }

  function applyMode(mode, shouldRender) {
    ui.mode = mode === "wall" ? "wall" : "editorial";
    document.body.classList.toggle("mode-wall", ui.mode === "wall");
    document.querySelectorAll("[data-set-mode]").forEach((btn) => {
      btn.setAttribute("aria-pressed", btn.dataset.setMode === ui.mode ? "true" : "false");
    });
    saveUiPrefs();
    if (shouldRender && !sharedArticleId()) {
      render();
    } else {
      scheduleLayout();
    }
  }

  function isArticleCollected(id) {
    return !!state.articles[id];
  }

  function isPhotoCollected(caseId, file) {
    return !!state.photos[photoKey(caseId, file)];
  }

  function getCase(id) {
    return DATA.cases.find((c) => c.id === id);
  }

  // ---------- Image Paths & Dimensions ----------

  function photoDataUrl(caseId, file) {
    const files = (window.IMAGE_FILES || {})[caseId] || {};
    if (files[file]) return files[file];
    const store = (window.__PHOTO_DATA || {})[caseId] || {};
    const c = getCase(caseId);
    if (c && c.photos[0] === file && store.__cover__) return store.__cover__;
    return store[file] || "";
  }

  function gridUrl(caseId, file) {
    const g = (window.IMAGE_GRID || {})[caseId] || {};
    return g[file] || photoDataUrl(caseId, file);
  }

  function thumbUrl(caseId, firstFile) {
    const g = firstFile ? gridUrl(caseId, firstFile) : "";
    return g || "img/thumbs/" + caseId + ".webp";
  }

  function dimOf(src) {
    const d = (window.IMAGE_DIMS || {})[src];
    return d && d[0] > 0 && d[1] > 0 ? d : null;
  }

  function responsiveImgAttrs(caseId, file, sizesHint) {
    const gSrc = gridUrl(caseId, file);
    const fSrc = photoDataUrl(caseId, file);
    const gDim = dimOf(gSrc);
    const fDim = dimOf(fSrc);
    let attrs = `src="${esc(gSrc)}"`;
    if (gDim) {
      attrs += ` width="${gDim[0]}" height="${gDim[1]}" style="--ar:${gDim[0]}/${gDim[1]}"`;
    } else if (fDim) {
      attrs += ` width="${fDim[0]}" height="${fDim[1]}" style="--ar:${fDim[0]}/${fDim[1]}"`;
    }
    if (fSrc && fSrc !== gSrc && gDim && fDim && fDim[0] > gDim[0]) {
      attrs += ` srcset="${esc(gSrc)} ${gDim[0]}w, ${esc(fSrc)} ${fDim[0]}w" sizes="${esc(sizesHint || "(max-width: 720px) 52vw, 38vw")}"`;
    }
    return attrs;
  }

  function itemAspect(item) {
    const img = item.querySelector("img");
    if (!img) return 1;
    const d = dimOf(img.getAttribute("src") || "");
    if (d) return d[0] / d[1];
    if (img.naturalWidth && img.naturalHeight) return img.naturalWidth / img.naturalHeight;
    return 1;
  }

  // ---------- IndexedDB Local Uploads ----------

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function listUploads() {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      console.warn(e);
      return [];
    }
  }

  async function addUpload(file) {
    const db = await openDB();
    const buf = await file.arrayBuffer();
    const id = "up-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
    const rec = {
      id,
      name: file.name,
      type: file.type || "image/jpeg",
      added: new Date().toISOString(),
      blob: new Blob([buf], { type: file.type || "image/jpeg" }),
    };
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return rec;
  }

  async function deleteUpload(id) {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const oldUrl = uploadObjectUrls.get(id);
    if (oldUrl) {
      URL.revokeObjectURL(oldUrl);
      uploadObjectUrls.delete(id);
    }
  }

  function uploadUrlFor(u) {
    if (!uploadObjectUrls.has(u.id)) {
      uploadObjectUrls.set(u.id, URL.createObjectURL(u.blob));
    }
    return uploadObjectUrls.get(u.id);
  }

  // ---------- Download & Share ----------

  function dataUrlToBlob(dataUrl) {
    const comma = dataUrl.indexOf(",");
    const head = dataUrl.slice(0, comma);
    const mime = (head.match(/data:([^;]+)/) || [])[1] || "application/octet-stream";
    const bin = atob(dataUrl.slice(comma + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return new Blob([out], { type: mime });
  }

  async function photoBlob(caseId, file) {
    const url = photoDataUrl(caseId, file);
    if (!url) throw new Error("没有找到这张图");
    if (url.startsWith("data:")) return dataUrlToBlob(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error("图片下载失败");
    return await res.blob();
  }

  function nameForBlob(name, blob) {
    const type = (blob && blob.type) || "";
    const ext = type === "image/webp" ? ".webp" : type === "image/png" ? ".png" : type === "image/jpeg" ? ".jpg" : "";
    if (!ext) return name;
    return String(name).replace(/\.[^.]+$/, "") + ext;
  }

  function safeName(s) {
    return String(s).replace(/[\\/:*?"<>|]/g, "_");
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function sharePhoto(caseId, file) {
    const c = getCase(caseId);
    const name = safeName((c ? parseTitle(c.title, c.scope === "external").main : caseId) + "-" + file);
    toast("正在准备原图…");
    try {
      const blob = await photoBlob(caseId, file);
      const outName = nameForBlob(name, blob);
      downloadBlob(blob, outName);
      toast("已保存原图：" + outName);
    } catch (e) {
      console.error(e);
      toast("保存失败：" + (e.message || e));
    }
  }

  function siteBaseUrl() {
    const u = new URL(location.href);
    u.search = "";
    u.hash = "";
    if (/\/index\.html$/.test(u.pathname)) u.pathname = u.pathname.replace(/index\.html$/, "");
    return u.toString();
  }

  function articleShareUrl(caseId) {
    const u = new URL(siteBaseUrl());
    u.searchParams.set("article", caseId);
    return u.toString();
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  async function shareLink(url, title) {
    const copied = await copyText(url);
    if (navigator.share) {
      try {
        await navigator.share({ title: title || "灵感流 · 开云空间设计", url });
        toast(copied ? "已复制链接，并打开系统分享" : "已打开系统分享");
        return;
      } catch (e) {
        if (e && e.name === "AbortError") {
          toast(copied ? "链接已复制" : "已取消分享");
          return;
        }
      }
    }
    toast(copied ? "链接已复制，发给对方即可直接浏览" : "复制失败，请手动复制地址栏链接");
  }

  async function shareArticle(caseId) {
    const c = getCase(caseId);
    if (!c) return;
    const t = parseTitle(c.title, c.scope === "external").main;
    await shareLink(articleShareUrl(c.id), t + " · 灵感流");
  }

  async function shareBoard() {
    await shareLink(siteBaseUrl(), "灵感流 · 开云空间设计");
  }

  function sharedArticleId() {
    try {
      return new URLSearchParams(location.search).get("article");
    } catch (e) {
      return null;
    }
  }

  // ---------- Curatorial Data Classification & Filtering ----------

  function collectedGroups() {
    const groups = [];
    for (const c of DATA.cases) {
      const files = [];
      if (isArticleCollected(c.id)) {
        files.push(...c.photos);
      } else {
        for (const f of c.photos) {
          if (isPhotoCollected(c.id, f)) files.push(f);
        }
      }
      if (!files.length) continue;
      const isFragment = c.scope === "external";
      // Whole projects or multi-photo credited inspirations get Monograph Folio treatment
      const isStandaloneFolio = !isFragment || (files.length >= 3 && (c.designer || c.location));
      const whole = isArticleCollected(c.id) && !isFragment;
      groups.push({
        kind: "case",
        case: c,
        files,
        whole,
        isFragment,
        isStandaloneFolio,
      });
    }
    return groups;
  }

  function matchesQuery(c, q) {
    if (!q) return true;
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = [
      c.title,
      c.location,
      c.designer,
      c.area,
      c.photographer,
      c.text,
      c.date,
      c.id,
    ].join(" ").toLowerCase();
    return tokens.every((tok) => hay.includes(tok));
  }

  function filterGroups(allGroups) {
    const q = ui.query.trim();
    return allGroups.filter((g) => {
      if (ui.filter === "whole" && g.isFragment) return false;
      if (ui.filter === "fragment" && !g.isFragment) return false;
      if (ui.filter === "uploads") return false;
      if (q && !matchesQuery(g.case, q)) return false;
      return true;
    });
  }

  /**
   * Group consecutive compact external fragments into full-width Contact Bands
   * while preserving exact chronological stream order alongside Monograph Folios.
   */
  function buildStreamSegments(groups) {
    const segments = [];
    let fragBuf = [];

    function flushFrags() {
      if (!fragBuf.length) return;
      segments.push({ type: "fragment-band", items: fragBuf.slice() });
      fragBuf = [];
    }

    for (const g of groups) {
      if (!g.isStandaloneFolio) {
        fragBuf.push(g);
      } else {
        flushFrags();
        segments.push({ type: "folio", group: g });
      }
    }
    flushFrags();
    return segments;
  }

  // ---------- Justified Exhibition Row Layout (DP + Orphan Row Cap) ----------

  function currentGap(grid) {
    const cs = getComputedStyle(grid);
    const row = grid.querySelector(".justified-row");
    if (row) {
      const g = parseFloat(getComputedStyle(row).columnGap);
      if (!Number.isNaN(g) && g >= 0) return g;
    }
    const g = parseFloat(cs.rowGap);
    if (!Number.isNaN(g) && g >= 0) return g;
    return ui.mode === "wall" ? 4 : 8;
  }

  function justifyRows(items, W, targetH, gap, isWall) {
    const n = items.length;
    if (n <= 1) return n ? [items.slice()] : [];
    const dp = new Array(n + 1).fill(Infinity);
    const prev = new Array(n + 1).fill(-1);
    dp[0] = 0;
    const minRatio = isWall ? 0.66 : 0.44;
    const tallWeight = isWall ? 1.6 : 2.1;
    const shortWeight = isWall ? 1.35 : 1.0;

    for (let j = 1; j <= n; j++) {
      let sum = 0;
      for (let i = j - 1; i >= 0; i--) {
        sum += items[i].ar;
        const count = j - i;
        const hh = (W - gap * (count - 1)) / sum;
        if (count > 1 && hh < targetH * minRatio) break;
        let cost = dp[i] + Math.pow(hh / targetH - 1, 2) * count * (hh > targetH ? tallWeight : shortWeight);
        if (count === 1 && hh > targetH * 1.28) cost += 4.5;
        if (cost < dp[j]) {
          dp[j] = cost;
          prev[j] = i;
        }
      }
    }

    const rows = [];
    let j = n;
    while (j > 0) {
      const i = prev[j];
      if (i < 0) return [items.slice()];
      rows.push(items.slice(i, j));
      j = i;
    }
    return rows.reverse();
  }

  function blockItemsInOrder(grid) {
    const items = Array.from(grid.querySelectorAll(".gallery-item"));
    items.sort((a, b) => Number(a.dataset.order || 0) - Number(b.dataset.order || 0));
    return items;
  }

  function layoutGrid(grid) {
    const block = grid.closest(".project-block");
    const expanded = !block || block.classList.contains("is-expanded");
    const all = blockItemsInOrder(grid);
    all.forEach((it, i) => {
      if (it.dataset.order === undefined) it.dataset.order = String(i);
    });
    const visible = all.filter((it) => expanded || !it.classList.contains("is-extra"));
    const hidden = all.filter((it) => !(expanded || !it.classList.contains("is-extra")));
    const W = grid.clientWidth;
    if (!W || !visible.length) return;

    const isFragmentGrid = grid.classList.contains("fragment-grid");
    const isSharedGrid = grid.classList.contains("shared-grid");
    const isWall = ui.mode === "wall";
    const mobile = window.matchMedia("(max-width: 720px)").matches;
    const gap = isWall
      ? (mobile ? 2.5 : 3)
      : (mobile ? (isFragmentGrid ? 6 : 5) : (isFragmentGrid ? 10 : 8));

    let targetH;
    if (mobile) {
      targetH = isWall
        ? Math.max(92, Math.min(118, W * 0.295))
        : isFragmentGrid
          ? Math.max(155, Math.min(250, W * 0.60))
          : Math.max(165, Math.min(275, W * 0.64));
    } else if (isSharedGrid) {
      targetH = Math.max(320, Math.min(480, W * 0.34));
    } else if (isWall) {
      targetH = Math.max(148, Math.min(184, W * 0.124));
    } else if (isFragmentGrid) {
      targetH = Math.max(290, Math.min(400, W * 0.295));
    } else {
      targetH = Math.max(335, Math.min(475, W * 0.355));
    }

    const maxOrphanH = isWall
      ? (mobile ? targetH * 1.38 : targetH * 1.32)
      : (mobile ? targetH * 1.55 : targetH * 1.42);
    const rows = justifyRows(
      visible.map((el) => ({ el, ar: itemAspect(el) })),
      W,
      targetH,
      gap,
      isWall
    );

    const frag = document.createDocumentFragment();
    rows.forEach((row, rIdx) => {
      const div = document.createElement("div");
      div.className = "justified-row";
      const avail = W - gap * (row.length - 1);
      const sum = row.reduce((a, it) => a + it.ar, 0);
      let h = avail / sum;
      const isLastShort = rIdx === rows.length - 1 && h > maxOrphanH;
      const isOnlyShort = rows.length === 1 && h > maxOrphanH;
      const capped = isLastShort || isOnlyShort;
      if (capped) h = maxOrphanH;

      let used = 0;
      row.forEach((it, i) => {
        let w;
        if (!capped && i === row.length - 1) {
          w = Math.max(1, avail - used);
        } else {
          w = Math.round(it.ar * h * 100) / 100;
        }
        used += w;
        it.el.style.width = w + "px";
        it.el.style.flex = "0 0 " + w + "px";
        div.appendChild(it.el);
      });
      frag.appendChild(div);
    });

    for (const it of hidden) {
      it.style.width = "";
      it.style.flex = "";
      frag.appendChild(it);
    }

    grid.replaceChildren(frag);
    grid.dataset.layoutWidth = String(W);
  }

  function layoutAllGrids() {
    document.querySelectorAll(".project-grid").forEach(layoutGrid);
  }

  let layoutRaf = 0;
  function scheduleLayout() {
    cancelAnimationFrame(layoutRaf);
    layoutRaf = requestAnimationFrame(layoutAllGrids);
  }

  window.addEventListener("resize", scheduleLayout);
  document.addEventListener("load", (e) => {
    const img = e.target;
    if (img && img.tagName === "IMG" && img.closest && img.closest(".project-grid") && !dimOf(img.getAttribute("src") || "")) {
      scheduleLayout();
    }
  }, true);

  // ---------- HTML Builders ----------

  function plateHtml(caseId, file, index, opts) {
    const { extra = false, caption = "", groupTag = "", groupMember = false, hoverLabel = "", sizes = "" } = opts || {};
    const num = String(index + 1).padStart(2, "0");
    const badgeText = hoverLabel || num;
    return `
      <button type="button"
        class="gallery-item${extra ? " is-extra" : ""}${groupMember ? " is-group-member" : ""}"
        data-view-photo="${esc(caseId)}"
        data-file="${esc(file)}"
        data-index="${index}">
        <span class="plate-frame">
          <img ${responsiveImgAttrs(caseId, file, sizes)} alt="${esc(caption || badgeText)}" loading="lazy" decoding="async" />
          ${groupMember && groupTag ? `<span class="plate-wall-pair-tag">${esc(groupTag.replace(/^同组\s*/, ""))}</span>` : ""}
          <span class="plate-hover-badge">${esc(badgeText)}</span>
        </span>
        ${caption ? `
          <span class="plate-caption">
            <span class="plate-caption-title">${esc(caption)}</span>
            ${groupTag ? `<span class="plate-caption-tag">${esc(groupTag)}</span>` : ""}
          </span>` : ""}
      </button>`;
  }

  function renderFolioHtml(g, seqNumber) {
    const c = g.case;
    const files = g.files;
    const titleObj = parseTitle(c.title, g.isFragment);
    const limit = activePreviewLimit();
    const collapsible = g.whole && files.length > (ui.mode === "wall" ? limit + 2 : limit);
    const expanded = collapsible && expandedBlocks.has(c.id);
    const numStr = String(seqNumber).padStart(2, "0");

    const metaParts = [c.location, c.designer, c.area].filter(Boolean);
    const metaHtml = metaParts.map((m) => `<span>${esc(m)}</span>`).join(`<span class="folio-meta-sep">/</span>`);
    const extraCount = Math.max(0, files.length - limit);

    let gridHtml = "";
    files.forEach((f, i) => {
      gridHtml += plateHtml(c.id, f, i, {
        extra: collapsible && i >= limit,
        hoverLabel: ui.mode === "wall"
          ? `${String(i + 1).padStart(2, "0")} · ${titleObj.main}`
          : `${String(i + 1).padStart(2, "0")} / ${String(files.length).padStart(2, "0")}`,
        sizes: ui.mode === "wall" ? "(max-width: 720px) 28vw, 18vw" : "(max-width: 720px) 54vw, 38vw",
      });
    });

    return `
      <section class="project-block folio-block${expanded ? " is-expanded" : ""}" id="entry-${esc(c.id)}" data-block="${esc(c.id)}" data-block-kind="folio" data-limit="${limit}">
        <header class="folio-head">
          <div class="folio-head-left">
            <span class="folio-num">${numStr}</span>
            <h2 class="folio-title">${esc(titleObj.main)}</h2>
            ${titleObj.sub ? `<span class="folio-subtitle">${esc(titleObj.sub)}</span>` : ""}
          </div>
          <div class="folio-head-right">
            <div class="folio-meta">
              ${metaHtml}
              ${c.date ? `<span class="folio-date">${esc(formatDateDot(c.date))}</span>` : ""}
            </div>
            <div class="folio-wall-tools">
              <span class="wall-plate-count">${collapsible && !expanded ? `${limit}/${files.length}` : `${files.length}P`}</span>
              ${collapsible ? `
                <button type="button" class="wall-expand-btn" data-expand-block="${esc(c.id)}" aria-expanded="${expanded ? "true" : "false"}">${expanded ? "收起" : `+${extraCount}`}</button>` : ""}
              <a class="wall-action-link" href="${esc(articleShareUrl(c.id))}">单篇</a>
              <button type="button" class="wall-action-link" data-share-article="${esc(c.id)}">分享</button>
            </div>
          </div>
        </header>
        ${c.text ? `<p class="folio-note">${esc(c.text)}</p>` : ""}
        <div class="project-grid">${gridHtml}</div>
        <footer class="folio-foot">
          <div class="folio-foot-left">
            ${collapsible ? `
              <button type="button" class="more-toggle" data-expand-block="${esc(c.id)}" aria-expanded="${expanded ? "true" : "false"}">
                <span class="more-label">${expanded ? `收起至精选 ${limit} 幅` : `展开其余 ${extraCount} 幅`}</span>
                <span class="more-arrow" aria-hidden="true">↓</span>
              </button>` : ""}
            <span class="folio-plate-count">${collapsible && !expanded ? `${limit} / ${files.length}` : `${files.length}`} PLATES</span>
          </div>
          <div class="folio-foot-right">
            <a class="folio-link-btn" href="${esc(articleShareUrl(c.id))}">单篇浏览</a>
            <button type="button" class="folio-link-btn" data-share-article="${esc(c.id)}">分享这篇</button>
            ${c.url ? `<a class="folio-link-btn" href="${esc(c.url)}" target="_blank" rel="noopener">原文 ↗</a>` : ""}
          </div>
        </footer>
      </section>`;
  }

  function renderFragmentBandHtml(items, bandIndex) {
    const dates = [...new Set(items.map((g) => g.case.date).filter(Boolean))];
    const dateLabel = dates.length > 1
      ? `${formatDateDot(dates[dates.length - 1])} – ${formatDateDot(dates[0])}`
      : formatDateDot(dates[0] || "");
    const totalPlates = items.reduce((acc, g) => acc + g.files.length, 0);

    let gridHtml = "";
    items.forEach((g) => {
      const c = g.case;
      const titleObj = parseTitle(c.title, true);
      const isMulti = g.files.length > 1;
      g.files.forEach((f, i) => {
        gridHtml += plateHtml(c.id, f, i, {
          caption: titleObj.main,
          groupTag: isMulti ? `同组 ${i + 1}/${g.files.length}` : "",
          groupMember: isMulti,
          hoverLabel: isMulti ? `${titleObj.main} · 同组 ${i + 1}/${g.files.length}` : titleObj.main,
          sizes: "(max-width: 720px) 52vw, 28vw",
        });
      });
    });

    const anchorIds = items.map((g) => g.case.id).join(" ");
    const firstId = items[0] ? items[0].case.id : `band-${bandIndex}`;

    return `
      <section class="project-block fragment-band" id="entry-${esc(firstId)}" data-band-ids="${esc(anchorIds)}" data-block-kind="fragment-band">
        <header class="fragment-band-head">
          <div class="fragment-band-left">
            <span class="fragment-band-kicker">VISUAL FRAGMENTS</span>
            <h2 class="fragment-band-title">局部灵感切片</h2>
          </div>
          <span class="fragment-band-meta">${esc(dateLabel)}${dateLabel ? " · " : ""}${items.length} 组 · ${totalPlates} 幅</span>
        </header>
        <div class="project-grid fragment-grid">${gridHtml}</div>
      </section>`;
  }

  function renderUploadsBandHtml(uploads) {
    if (!uploads.length) return "";
    let gridHtml = "";
    uploads.forEach((u, i) => {
      const url = uploadUrlFor(u);
      const cleanTitle = (u.name || "本地灵感").replace(/\.[^.]+$/, "");
      gridHtml += `
        <button type="button" class="gallery-item" data-view-upload="${esc(u.id)}" data-index="${i}">
          <span class="plate-frame">
            <img src="${esc(url)}" alt="${esc(cleanTitle)}" loading="lazy" decoding="async" />
            <span class="plate-hover-badge">${esc(cleanTitle)}</span>
          </span>
          <span class="plate-caption">
            <span class="plate-caption-title">${esc(cleanTitle)}</span>
            <span class="plate-caption-tag">LOCAL</span>
          </span>
        </button>`;
    });

    return `
      <section class="project-block fragment-band" id="entry-local-uploads" data-block-kind="uploads">
        <header class="fragment-band-head">
          <div class="fragment-band-left">
            <span class="fragment-band-kicker">LOCAL ARCHIVE</span>
            <h2 class="fragment-band-title">本机存入灵感</h2>
          </div>
          <span class="fragment-band-meta">${uploads.length} 幅 · 仅存于当前浏览器</span>
        </header>
        <div class="project-grid fragment-grid">${gridHtml}</div>
      </section>`;
  }

  // ---------- Masthead, Filter & Index Drawer Updates ----------

  function updateMastheadAndCounts(allGroups, filteredGroups, uploads) {
    const wholeCount = allGroups.filter((g) => !g.isFragment).length;
    const fragCount = allGroups.filter((g) => g.isFragment).length;
    const totalPhotos = allGroups.reduce((s, g) => s + g.files.length, 0) + uploads.length;

    const statsEl = $("#masthead-stats");
    if (statsEl) {
      statsEl.textContent = `${allGroups.length} 组收录 · ${totalPhotos} 幅影像`;
    }
    const updEl = $("#masthead-updated");
    if (updEl) {
      const latestDate = DATA.updated || (allGroups[0] && allGroups[0].case.date) || "";
      updEl.textContent = latestDate ? `UPDATED ${formatDateDot(latestDate)}` : "";
    }

    const setCount = (k, val) => {
      const el = document.querySelector(`[data-count-for="${k}"]`);
      if (el) el.textContent = String(val);
    };
    setCount("all", allGroups.length + (uploads.length ? 1 : 0));
    setCount("whole", wholeCount);
    setCount("fragment", fragCount);
    setCount("uploads", uploads.length);

    const upTab = $("#tab-uploads");
    if (upTab) {
      upTab.classList.toggle("hidden", uploads.length === 0);
      if (uploads.length === 0 && ui.filter === "uploads") {
        ui.filter = "all";
      }
    }

    document.querySelectorAll(".filter-tab").forEach((tab) => {
      tab.setAttribute("aria-selected", tab.dataset.filter === ui.filter ? "true" : "false");
    });

    // Status summary when filtering/searching
    const statusEl = $("#filter-status");
    if (statusEl) {
      const q = ui.query.trim();
      if (q) {
        const matchPhotos = filteredGroups.reduce((s, g) => s + g.files.length, 0);
        statusEl.innerHTML = `<span class="filter-status-tag">检索「${esc(q)}」：${filteredGroups.length} 组 · ${matchPhotos} 幅</span><button type="button" class="filter-reset-btn" data-reset-filters>清除</button>`;
      } else if (ui.filter !== "all") {
        const matchPhotos = ui.filter === "uploads"
          ? uploads.length
          : filteredGroups.reduce((s, g) => s + g.files.length, 0);
        const label = ui.filter === "whole" ? "整案精读" : ui.filter === "fragment" ? "局部切片" : "本地存入";
        statusEl.innerHTML = `<span class="filter-status-tag">${label} · ${matchPhotos} 幅影像</span>`;
      } else if (ui.mode === "wall") {
        statusEl.innerHTML = `<span class="filter-status-tag wall-telemetry">${allGroups.length} 组 · ${totalPhotos} 幅</span><button type="button" class="text-action wall-upload-inline" data-trigger-upload>+ 存入本地</button>`;
      } else {
        statusEl.innerHTML = "";
      }
    }

    // Highlight active keyword chip
    const qLower = ui.query.trim().toLowerCase();
    document.querySelectorAll(".kw-chip").forEach((chip) => {
      chip.classList.toggle("is-active", qLower !== "" && chip.dataset.kw.toLowerCase() === qLower);
    });
  }

  function renderIndexDrawer(allGroups) {
    const listEl = $("#drawer-list");
    if (!listEl) return;
    const filtered = allGroups.filter((g) => {
      if (ui.drawerTab === "whole") return !g.isFragment;
      if (ui.drawerTab === "fragment") return g.isFragment;
      return true;
    });

    let html = "";
    filtered.forEach((g, idx) => {
      const c = g.case;
      const t = parseTitle(c.title, g.isFragment);
      const subBits = [c.location, c.designer].filter(Boolean);
      const meta = subBits.length ? subBits.join(" · ") : (g.isFragment ? `局部切片 · ${formatDateDot(c.date)}` : formatDateDot(c.date));
      const thumb = thumbUrl(c.id, g.files[0]);
      html += `
        <button type="button" class="drawer-item" data-jump-case="${esc(c.id)}">
          <span class="drawer-idx">${String(idx + 1).padStart(2, "0")}</span>
          <span class="drawer-thumb"><img src="${esc(thumb)}" alt="" loading="lazy" decoding="async" /></span>
          <span class="drawer-info">
            <span class="drawer-item-title">${esc(t.main)}</span>
            <span class="drawer-item-meta">${esc(meta)}</span>
          </span>
          <span class="drawer-count">${g.files.length}P</span>
        </button>`;
    });

    listEl.innerHTML = html || `<div class="empty"><p class="empty-sub">暂无对应目录</p></div>`;
  }

  function openIndexDrawer() {
    renderIndexDrawer(collectedGroups());
    $("#index-backdrop").classList.remove("hidden");
    $("#index-drawer").classList.remove("hidden");
    $("#btn-index-open").setAttribute("aria-expanded", "true");
    document.body.classList.add("drawer-open");
  }

  function closeIndexDrawer() {
    $("#index-backdrop").classList.add("hidden");
    $("#index-drawer").classList.add("hidden");
    $("#btn-index-open").setAttribute("aria-expanded", "false");
    document.body.classList.remove("drawer-open");
  }

  function jumpToCase(caseId) {
    closeIndexDrawer();
    const needsReset = ui.filter !== "all" || ui.query.trim() !== "";
    if (needsReset) {
      ui.filter = "all";
      ui.query = "";
      const inp = $("#search-input");
      if (inp) inp.value = "";
      $("#search-clear").classList.add("hidden");
      render();
    }

    requestAnimationFrame(() => {
      let target = document.getElementById("entry-" + caseId);
      if (!target) {
        // Case may live inside a fragment band
        const item = app.querySelector(`.gallery-item[data-view-photo="${CSS.escape(caseId)}"]`);
        if (item) target = item;
      }
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        const highlightBox = target.closest(".folio-block") || target;
        highlightBox.classList.remove("is-highlighted");
        void highlightBox.offsetWidth;
        highlightBox.classList.add("is-highlighted");
      }
    });
  }

  // ---------- Main Views: Shared Article Monograph vs Collection Stream ----------

  function renderSharedArticle(id) {
    const c = getCase(id);
    const masthead = $("#masthead");
    if (masthead) masthead.classList.add("hidden");
    const modeSwitch = $("#mode-switch");
    if (modeSwitch) modeSwitch.classList.add("hidden");
    const btnSearch = $("#btn-search-toggle");
    if (btnSearch) btnSearch.classList.add("hidden");
    const btnIdx = $("#btn-index-open");
    if (btnIdx) btnIdx.classList.add("hidden");

    const hb = $("#header-share");
    if (hb && c) {
      const fullSpan = hb.querySelector(".share-full");
      if (fullSpan) fullSpan.textContent = "分享这篇";
      else hb.textContent = "分享这篇";
    }

    if (!c) {
      app.innerHTML = `
        <div class="empty">
          <p class="empty-title">未找到该灵感档案</p>
          <p class="empty-sub">链接可能已失效，或该条目尚未收录。</p>
          <a class="empty-btn" href="${esc(siteBaseUrl())}">浏览全部灵感流</a>
        </div>`;
      return;
    }

    const isFrag = c.scope === "external";
    const t = parseTitle(c.title, isFrag);
    document.title = `${t.main} · 灵感流 · 开云空间设计`;

    const specs = [
      ["地点", c.location],
      ["设计", c.designer],
      ["面积", c.area],
      ["摄影", c.photographer],
      ["收录日期", formatDateDot(c.date)],
    ].filter((pair) => pair[1]);

    let gridHtml = "";
    c.photos.forEach((f, i) => {
      gridHtml += plateHtml(c.id, f, i, {
        hoverLabel: `${String(i + 1).padStart(2, "0")} / ${String(c.photos.length).padStart(2, "0")}`,
        sizes: "(max-width: 720px) 92vw, 48vw",
      });
    });

    app.innerHTML = `
      <article class="shared-article-view">
        <div class="shared-back-row">
          <a class="shared-back-link" href="${esc(siteBaseUrl())}">← 返回全部灵感流</a>
        </div>

        <header class="shared-hero">
          <p class="shared-eyebrow">${isFrag ? "VISUAL FRAGMENT" : "ARCHITECTURAL MONOGRAPH"} · ${c.photos.length} PLATES</p>
          <h1 class="shared-title">${esc(t.main)}</h1>
          ${t.sub ? `<p class="shared-subtitle">${esc(t.sub)}</p>` : ""}
          ${specs.length ? `
            <div class="shared-specs">
              ${specs.map(([k, v]) => `
                <div class="shared-spec-item">
                  <span class="shared-spec-label">${esc(k)}</span>
                  <span class="shared-spec-val">${esc(v)}</span>
                </div>`).join("")}
            </div>` : ""}
          ${c.text ? `<p class="shared-essay">${formatRichText(c.text)}</p>` : ""}
          <div class="shared-hero-actions">
            <button type="button" class="more-toggle" data-share-article="${esc(c.id)}">复制这篇链接</button>
            ${c.url ? `<a class="folio-link-btn" href="${esc(c.url)}" target="_blank" rel="noopener">查看原文出处 ↗</a>` : ""}
          </div>
        </header>

        <section class="project-block is-expanded" data-block="${esc(c.id)}" data-block-kind="folio">
          <div class="project-grid shared-grid">${gridHtml}</div>
        </section>

        <div class="shared-end-cap">
          <span class="folio-plate-count">END OF MONOGRAPH · ${c.photos.length} PLATES</span>
          <a class="shared-end-link" href="${esc(siteBaseUrl())}">进入全部灵感流 →</a>
        </div>
      </article>`;

    layoutAllGrids();
  }

  let renderSeq = 0;
  async function render() {
    const seq = ++renderSeq;
    const sharedId = sharedArticleId();
    if (sharedId) {
      renderSharedArticle(sharedId);
      return;
    }

    cachedUploads = await listUploads();
    if (seq !== renderSeq) return;

    const allGroups = collectedGroups();
    const filtered = filterGroups(allGroups);
    updateMastheadAndCounts(allGroups, filtered, cachedUploads);

    let html = "";
    if (ui.filter === "uploads") {
      html = renderUploadsBandHtml(cachedUploads);
    } else {
      const segments = buildStreamSegments(filtered);
      let folioSeq = 0;
      let bandSeq = 0;
      for (const seg of segments) {
        if (seg.type === "folio") {
          folioSeq++;
          html += renderFolioHtml(seg.group, folioSeq);
        } else {
          bandSeq++;
          html += renderFragmentBandHtml(seg.items, bandSeq);
        }
      }
      if (ui.filter === "all" && !ui.query.trim() && cachedUploads.length) {
        html += renderUploadsBandHtml(cachedUploads);
      }
    }

    if (!html) {
      const q = ui.query.trim();
      html = `
        <div class="empty">
          <p class="empty-title">${q ? `未检索到与「${esc(q)}」相关的灵感` : "当前分类下暂无内容"}</p>
          <p class="empty-sub">可以尝试其他材质、空间或城市关键词，或回到全部灵感流。</p>
          <button type="button" class="empty-btn" data-reset-filters>显示全部灵感</button>
        </div>`;
    }

    app.innerHTML = html;
    layoutAllGrids();
  }

  // ---------- Museum Darkroom Lightbox (Filmstrip + 2x Detail Zoom + Swipe) ----------

  let lbList = [];
  let lbIndex = 0;
  let lbReturnFocus = null;
  let lbZoomed = false;
  let lbInfoHidden = false;
  let lbSuppressClickUntil = 0;

  function caseColophonHtml(c, file) {
    const isFrag = c.scope === "external";
    const t = parseTitle(c.title, isFrag);
    const num = file && c.photos ? c.photos.indexOf(file) : -1;
    const total = c.photos ? c.photos.length : 1;
    const kicker = num >= 0
      ? `PLATE ${String(num + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}${c.date ? " · " + formatDateDot(c.date) : ""}`
      : (c.date ? formatDateDot(c.date) : "ARCHIVE");

    const specRows = [
      ["地点", c.location],
      ["设计", c.designer],
      ["面积", c.area],
      ["摄影", c.photographer],
    ].filter((r) => r[1]);

    return `
      <p class="lb-kicker">${esc(kicker)}</p>
      <h2>${esc(t.main)}</h2>
      ${t.sub ? `<p class="lb-subtitle">${esc(t.sub)}</p>` : ""}
      ${specRows.length ? `
        <div class="lb-specs">
          ${specRows.map(([k, v]) => `
            <div class="lb-spec-row">
              <span class="lb-spec-k">${esc(k)}</span>
              <span class="lb-spec-v">${esc(v)}</span>
            </div>`).join("")}
        </div>` : ""}
      ${c.text ? `<p class="lb-body">${formatRichText(c.text)}</p>` : ""}
      <div class="lb-actions">
        <div class="lb-actions-row">
          <button type="button" class="lb-btn" data-share-photo="${esc(c.id)}" data-file="${esc(file)}">保存原图</button>
          <button type="button" class="lb-btn lb-btn-subtle" data-share-article="${esc(c.id)}">复制单篇链接</button>
        </div>
        ${c.url ? `<a class="lb-source-link" href="${esc(c.url)}" target="_blank" rel="noopener">查看原文出处 ↗</a>` : ""}
      </div>`;
  }

  function uploadColophonHtml(u) {
    const cleanTitle = (u.name || "本机灵感图").replace(/\.[^.]+$/, "");
    const added = u.added ? formatDateDot(u.added.slice(0, 10)) : "";
    return `
      <p class="lb-kicker">LOCAL UPLOAD${added ? " · " + esc(added) : ""}</p>
      <h2>${esc(cleanTitle)}</h2>
      <p class="lb-body">本机存入的本地灵感图，仅保存在当前浏览器的本地存储中。</p>
      <div class="lb-actions">
        <div class="lb-actions-row">
          <button type="button" class="lb-btn" data-download-upload="${esc(u.id)}">保存原图</button>
          <button type="button" class="lb-btn lb-btn-subtle lb-btn-danger" data-del-upload="${esc(u.id)}">移除这张</button>
        </div>
      </div>`;
  }

  function lbPhotoEntry(caseId, file) {
    const c = getCase(caseId);
    const title = c ? parseTitle(c.title, c.scope === "external").main : "";
    const src = photoDataUrl(caseId, file);
    const thumb = gridUrl(caseId, file);
    const d = dimOf(thumb) || dimOf(src);
    const ar = d ? d[0] / d[1] : 1;
    return {
      src,
      thumb,
      ar,
      title,
      html: c ? caseColophonHtml(c, file) : "",
      caseId,
      file,
    };
  }

  function lbUploadEntry(id) {
    const u = cachedUploads.find((x) => x.id === id);
    const src = u ? uploadUrlFor(u) : "";
    const title = u ? (u.name || "本地灵感").replace(/\.[^.]+$/, "") : "";
    return {
      src,
      thumb: src,
      ar: 1,
      title,
      html: u ? uploadColophonHtml(u) : "",
      upload: id,
    };
  }

  function lbSame(a, b) {
    if (a.upload || b.upload) return a.upload && a.upload === b.upload;
    return a.caseId === b.caseId && a.file === b.file;
  }

  function lbBuildList(target) {
    const block = target.closest(".project-block");
    if (!block) return { list: [], index: 0 };
    const kind = block.dataset.blockKind;

    if (kind === "folio") {
      const items = blockItemsInOrder(block.querySelector(".project-grid") || block);
      const list = items
        .filter((it) => it.dataset.viewPhoto)
        .map((it) => lbPhotoEntry(it.dataset.viewPhoto, it.dataset.file));
      const key = { caseId: target.dataset.viewPhoto, file: target.dataset.file };
      const index = Math.max(0, list.findIndex((e) => lbSame(e, key)));
      return { list, index };
    }

    if (kind === "uploads") {
      const list = cachedUploads.map((u) => lbUploadEntry(u.id));
      const index = Math.max(0, list.findIndex((e) => e.upload === target.dataset.viewUpload));
      return { list, index };
    }

    // Fragment band: browse seamlessly across all currently visible fragment plates
    const list = [];
    app.querySelectorAll('.project-block[data-block-kind="fragment-band"] .project-grid').forEach((grid) => {
      blockItemsInOrder(grid).forEach((it) => {
        if (it.dataset.viewPhoto) {
          list.push(lbPhotoEntry(it.dataset.viewPhoto, it.dataset.file));
        }
      });
    });
    const key = { caseId: target.dataset.viewPhoto, file: target.dataset.file };
    const index = Math.max(0, list.findIndex((e) => lbSame(e, key)));
    return { list, index };
  }

  function setLbZoom(zoomed) {
    lbZoomed = !!zoomed;
    const stage = $("#lightbox-stage");
    const img = $("#lightbox-img");
    const btn = $("#lightbox-zoom");
    if (stage) stage.classList.toggle("is-zoomed", lbZoomed);
    if (btn) btn.setAttribute("aria-pressed", lbZoomed ? "true" : "false");
    if (!lbZoomed && img) {
      img.style.transform = "";
      img.style.transformOrigin = "center center";
    } else if (lbZoomed && img) {
      img.style.transformOrigin = "center center";
      img.style.transform = "scale(2)";
    }
  }

  function setLbInfoHidden(hidden) {
    lbInfoHidden = !!hidden;
    const box = $("#lightbox");
    const btn = $("#lightbox-toggle-info");
    const lbl = $("#lightbox-info-label");
    if (box) box.classList.toggle("is-info-hidden", lbInfoHidden);
    if (btn) btn.setAttribute("aria-pressed", lbInfoHidden ? "true" : "false");
    if (lbl) lbl.textContent = lbInfoHidden ? "显示信息" : "隐去信息";
  }

  function renderFilmstrip() {
    const wrap = $("#lb-filmstrip-wrap");
    const strip = $("#lb-filmstrip");
    const box = $("#lightbox");
    if (!wrap || !strip) return;
    const show = lbList.length > 1;
    wrap.classList.toggle("hidden", !show);
    if (box) box.classList.toggle("is-no-strip", !show);
    if (!show) {
      strip.innerHTML = "";
      return;
    }
    const mobile = window.matchMedia("(max-width: 820px)").matches;
    const h = mobile ? 38 : 44;
    strip.innerHTML = lbList
      .map((entry, idx) => {
        const w = Math.round(Math.max(30, Math.min(84, h * (entry.ar || 1))));
        return `
        <button type="button" class="lb-strip-item${idx === lbIndex ? " is-active" : ""}" style="width:${w}px" data-lb-jump="${idx}" aria-label="第 ${idx + 1} 张">
          <img src="${esc(entry.thumb || entry.src)}" alt="" decoding="async" />
        </button>`;
      })
      .join("");
    syncFilmstripActive();
  }

  function syncFilmstripActive() {
    const strip = $("#lb-filmstrip");
    if (!strip) return;
    const btns = strip.querySelectorAll(".lb-strip-item");
    btns.forEach((b, i) => {
      const active = i === lbIndex;
      b.classList.toggle("is-active", active);
      if (active) {
        b.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }
    });
  }

  function lbRender(offsetPx) {
    const img = $("#lightbox-img");
    const text = $("#lightbox-text");
    const cur = lbList[lbIndex];
    if (!cur) return;

    if (lbZoomed) setLbZoom(false);

    if (img.getAttribute("src") !== cur.src) {
      img.src = cur.src || "";
    }
    text.innerHTML = cur.html || "";
    text.scrollTop = 0;

    const multi = lbList.length > 1;
    $("#lightbox-prev").classList.toggle("hidden", !multi);
    $("#lightbox-next").classList.toggle("hidden", !multi);
    $("#lightbox-counter").textContent = `${String(lbIndex + 1).padStart(2, "0")} / ${String(lbList.length).padStart(2, "0")}`;
    $("#lightbox-top-title").textContent = cur.title || "";
    img.style.transform = offsetPx ? `translateX(${offsetPx}px)` : "";

    syncFilmstripActive();

    if (multi) {
      for (const d of [-1, 1]) {
        const e = lbList[(lbIndex + d + lbList.length) % lbList.length];
        if (e && e.src) {
          const pre = new Image();
          pre.src = e.src;
        }
      }
    }
  }

  function lbStep(dir) {
    if (lbList.length < 2) {
      lbRender(0);
      return;
    }
    lbIndex = (lbIndex + dir + lbList.length) % lbList.length;
    lbRender(0);
  }

  function lbJump(idx) {
    if (idx < 0 || idx >= lbList.length) return;
    lbIndex = idx;
    lbRender(0);
  }

  function openLightbox(list, index) {
    if (!list || !list.length) return;
    const box = $("#lightbox");
    lbReturnFocus = document.activeElement;
    lbList = list;
    lbIndex = index || 0;
    setLbZoom(false);
    renderFilmstrip();
    lbRender(0);
    box.classList.remove("hidden");
    document.body.classList.add("lb-open");
  }

  function lbIsOpen() {
    return !$("#lightbox").classList.contains("hidden");
  }

  function closeLightbox() {
    const box = $("#lightbox");
    if (!box || box.classList.contains("hidden")) return;
    setLbZoom(false);
    box.classList.add("hidden");
    document.body.classList.remove("lb-open");
    $("#lightbox-img").removeAttribute("src");
    $("#lightbox-img").style.transform = "";
    lbList = [];
    lbIndex = 0;
    if (lbReturnFocus && lbReturnFocus.focus && document.contains(lbReturnFocus)) {
      try {
        lbReturnFocus.focus({ preventScroll: true });
      } catch (err) {}
    }
    lbReturnFocus = null;
  }

  function lbBindInteractions() {
    const stage = $("#lightbox-stage");
    const img = $("#lightbox-img");
    if (!stage || !img) return;

    // Mouse move panning while zoomed
    stage.addEventListener("mousemove", (e) => {
      if (!lbZoomed) return;
      const rect = stage.getBoundingClientRect();
      const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      img.style.transformOrigin = `${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%`;
    });

    // Double click to zoom
    img.addEventListener("dblclick", (e) => {
      e.preventDefault();
      setLbZoom(!lbZoomed);
    });

    // Swipe / Drag navigation
    let active = false, pid = null, sx = 0, sy = 0, dx = 0, moved = false, horizontal = null, t0 = 0;
    stage.addEventListener("pointerdown", (e) => {
      if (lbZoomed) return;
      if (e.target.closest(".lightbox-nav")) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      active = true;
      pid = e.pointerId;
      sx = e.clientX;
      sy = e.clientY;
      dx = 0;
      moved = false;
      horizontal = null;
      t0 = Date.now();
      try { stage.setPointerCapture(pid); } catch (err) {}
    });

    stage.addEventListener("pointermove", (e) => {
      if (!active || e.pointerId !== pid) return;
      dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (horizontal === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
        horizontal = Math.abs(dx) > Math.abs(dy);
        if (horizontal) stage.classList.add("is-dragging");
      }
      if (horizontal) {
        moved = true;
        if (lbList.length > 1) img.style.transform = `translateX(${dx * 0.58}px)`;
      }
    });

    const finish = (e) => {
      if (!active || (e && e.pointerId !== pid)) return;
      active = false;
      stage.classList.remove("is-dragging");
      try { stage.releasePointerCapture(pid); } catch (err) {}
      const dt = Date.now() - t0;
      const threshold = Math.min(80, Math.max(40, stage.clientWidth * 0.12));
      if (horizontal && lbList.length > 1 && (Math.abs(dx) >= threshold || (Math.abs(dx) >= 24 && dt < 300))) {
        lbSuppressClickUntil = Date.now() + 360;
        lbStep(dx < 0 ? 1 : -1);
      } else {
        if (moved) lbSuppressClickUntil = Date.now() + 360;
        lbRender(0);
      }
    };

    stage.addEventListener("pointerup", finish);
    stage.addEventListener("pointercancel", finish);
    stage.addEventListener("dragstart", (e) => e.preventDefault());

    // Click backdrop area to exit zoom or close
    stage.addEventListener("click", (e) => {
      if (Date.now() < lbSuppressClickUntil) return;
      if (e.target.closest(".lightbox-nav")) return;
      if (lbZoomed) {
        setLbZoom(false);
        return;
      }
      if (e.target === stage || e.target.id === "lightbox-img-frame") {
        closeLightbox();
      }
    });
  }

  // ---------- Search Panel ----------

  function setSearchOpen(open) {
    const panel = $("#search-panel");
    const btn = $("#btn-search-toggle");
    const input = $("#search-input");
    if (!panel || !btn) return;
    panel.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open && input) {
      setTimeout(() => input.focus(), 30);
    }
  }

  function scrollToResultsIfScrolled() {
    const bar = $("#filter-bar");
    if (!bar) return;
    const top = bar.getBoundingClientRect().top;
    if (top < 0) {
      const header = $("#site-header");
      const offset = (header ? header.offsetHeight : 60) + 12;
      window.scrollTo({ top: Math.max(0, window.scrollY + top - offset), behavior: "smooth" });
    }
  }

  function applyQuery(q) {
    ui.query = q;
    const clearBtn = $("#search-clear");
    if (clearBtn) clearBtn.classList.toggle("hidden", !q.trim());
    render();
    if (q.trim()) scrollToResultsIfScrolled();
  }

  // ---------- Local File Upload & Drag-and-Drop ----------

  async function onFilesSelected(files) {
    if (!files || !files.length) return;
    let added = 0;
    for (const f of files) {
      if (!f.type || !f.type.startsWith("image/")) continue;
      await addUpload(f);
      added++;
    }
    if (added > 0) {
      toast(`已存入 ${added} 张本地灵感`);
      render();
    }
  }

  function bindDragDrop() {
    const overlay = $("#drop-overlay");
    if (!overlay) return;
    let depth = 0;
    window.addEventListener("dragenter", (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
      depth++;
      overlay.classList.remove("hidden");
    });
    window.addEventListener("dragover", (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
    });
    window.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) overlay.classList.add("hidden");
    });
    window.addEventListener("drop", (e) => {
      e.preventDefault();
      depth = 0;
      overlay.classList.add("hidden");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        onFilesSelected(e.dataTransfer.files);
      }
    });
  }

  // ---------- Scroll Progress Bar ----------

  function bindScrollProgress() {
    const bar = $("#scroll-progress-bar");
    if (!bar) return;
    let ticking = false;
    const update = () => {
      ticking = false;
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      const pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0;
      bar.style.width = pct.toFixed(2) + "%";
    };
    window.addEventListener("scroll", () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    }, { passive: true });
    update();
  }

  // ---------- Global Click & Keyboard Delegation ----------

  function onClick(e) {
    const t = e.target.closest(
      "[data-view-photo],[data-view-upload],[data-expand-block],[data-share-photo],[data-share-article],[data-share-board],[data-set-mode],[data-filter],[data-kw],[data-reset-filters],[data-drawer-tab],[data-jump-case],[data-lb-jump],[data-del-upload],[data-download-upload],[data-trigger-upload]"
    );
    if (!t) return;

    if (t.hasAttribute("data-trigger-upload")) {
      const inp = $("#file-inspiration");
      if (inp) inp.click();
      return;
    }

    if (t.dataset.setMode) {
      applyMode(t.dataset.setMode, true);
      return;
    }

    if (t.dataset.filter) {
      ui.filter = t.dataset.filter;
      render();
      return;
    }

    if (t.dataset.kw !== undefined) {
      const kw = t.dataset.kw;
      const nextQ = ui.query.trim().toLowerCase() === kw.toLowerCase() ? "" : kw;
      const inp = $("#search-input");
      if (inp) inp.value = nextQ;
      applyQuery(nextQ);
      return;
    }

    if (t.hasAttribute("data-reset-filters")) {
      ui.filter = "all";
      ui.query = "";
      const inp = $("#search-input");
      if (inp) inp.value = "";
      const clearBtn = $("#search-clear");
      if (clearBtn) clearBtn.classList.add("hidden");
      render();
      return;
    }

    if (t.dataset.drawerTab) {
      ui.drawerTab = t.dataset.drawerTab;
      document.querySelectorAll(".drawer-tab").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.drawerTab === ui.drawerTab);
      });
      renderIndexDrawer(collectedGroups());
      return;
    }

    if (t.dataset.jumpCase) {
      jumpToCase(t.dataset.jumpCase);
      return;
    }

    if (t.dataset.lbJump !== undefined) {
      lbJump(Number(t.dataset.lbJump));
      return;
    }

    if (t.dataset.expandBlock) {
      const id = t.dataset.expandBlock;
      const sec = t.closest(".project-block");
      const expand = !expandedBlocks.has(id);
      if (expand) expandedBlocks.add(id);
      else expandedBlocks.delete(id);
      if (sec) {
        const c = getCase(id);
        const total = c ? c.photos.length : 0;
        const limit = Number(sec.dataset.limit) || activePreviewLimit();
        const extraCount = Math.max(0, total - limit);
        sec.classList.toggle("is-expanded", expand);
        sec.querySelectorAll("[data-expand-block]").forEach((btn) => {
          btn.setAttribute("aria-expanded", expand ? "true" : "false");
          const label = btn.querySelector(".more-label");
          if (label) {
            label.textContent = expand ? `收起至精选 ${limit} 幅` : `展开其余 ${extraCount} 幅`;
          } else if (btn.classList.contains("wall-expand-btn")) {
            btn.textContent = expand ? "收起" : `+${extraCount}`;
          }
        });
        const countEl = sec.querySelector(".folio-plate-count");
        if (countEl && total) countEl.textContent = `${expand ? total : `${limit} / ${total}`} PLATES`;
        const wallCountEl = sec.querySelector(".wall-plate-count");
        if (wallCountEl && total) wallCountEl.textContent = expand ? `${total}P` : `${limit}/${total}`;
        const grid = sec.querySelector(".project-grid");
        if (grid) layoutGrid(grid);
        if (!expand) {
          const r = sec.getBoundingClientRect();
          if (r.top < 0) window.scrollTo({ top: window.scrollY + r.top - 64, behavior: "smooth" });
        }
      }
      return;
    }

    if (t.dataset.viewPhoto) {
      const nav = lbBuildList(t);
      openLightbox(nav.list, nav.index);
      return;
    }

    if (t.dataset.viewUpload) {
      const nav = lbBuildList(t);
      openLightbox(nav.list, nav.index);
      return;
    }

    if (t.dataset.sharePhoto) {
      sharePhoto(t.dataset.sharePhoto, t.dataset.file);
      return;
    }

    if (t.dataset.shareArticle) {
      shareArticle(t.dataset.shareArticle);
      return;
    }

    if (t.hasAttribute("data-share-board")) {
      const sid = sharedArticleId();
      if (sid && getCase(sid)) shareArticle(sid);
      else shareBoard();
      return;
    }

    if (t.dataset.downloadUpload) {
      const u = cachedUploads.find((x) => x.id === t.dataset.downloadUpload);
      if (u && u.blob) {
        downloadBlob(u.blob, nameForBlob(safeName(u.name || "local-inspiration"), u.blob));
        toast("已保存本地原图");
      }
      return;
    }

    if (t.dataset.delUpload) {
      const id = t.dataset.delUpload;
      deleteUpload(id).then(() => {
        closeLightbox();
        toast("已移除这张本地灵感");
        render();
      });
    }
  }

  // ---------- Init ----------

  async function init() {
    if (!window.CASES_DATA) throw new Error("缺少 cases-data.js");
    DATA = window.CASES_DATA;
    loadState();
    loadUiPrefs();
    applyTheme(ui.theme);
    applyMode(ui.mode);

    document.addEventListener("click", onClick);

    // Brand click: on main view scroll smoothly to top & clear query
    const brandHome = $("#brand-home");
    if (brandHome) {
      brandHome.addEventListener("click", (e) => {
        if (!sharedArticleId()) {
          e.preventDefault();
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else {
          brandHome.href = siteBaseUrl();
        }
      });
    }

    // Header tools
    const btnTheme = $("#btn-theme-toggle");
    if (btnTheme) {
      btnTheme.addEventListener("click", () => {
        applyTheme(ui.theme === "dark" ? "light" : "dark");
        toast(ui.theme === "dark" ? "已切换至暗房模式" : "已切换至白昼画廊");
      });
    }

    const btnSearch = $("#btn-search-toggle");
    if (btnSearch) {
      btnSearch.addEventListener("click", () => {
        const isOpen = !$("#search-panel").classList.contains("hidden");
        setSearchOpen(!isOpen);
      });
    }

    const searchInput = $("#search-input");
    if (searchInput) {
      let debounce = null;
      searchInput.addEventListener("input", () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => applyQuery(searchInput.value), 120);
      });
    }

    const searchClear = $("#search-clear");
    if (searchClear) {
      searchClear.addEventListener("click", () => {
        if (searchInput) searchInput.value = "";
        applyQuery("");
        if (searchInput) searchInput.focus();
      });
    }

    // Index Drawer
    const btnIndexOpen = $("#btn-index-open");
    if (btnIndexOpen) btnIndexOpen.addEventListener("click", openIndexDrawer);
    const btnIndexClose = $("#btn-index-close");
    if (btnIndexClose) btnIndexClose.addEventListener("click", closeIndexDrawer);
    const backdrop = $("#index-backdrop");
    if (backdrop) backdrop.addEventListener("click", closeIndexDrawer);

    // Local Upload button & input
    const btnUpload = $("#btn-upload-local");
    const fileInput = $("#file-inspiration");
    if (btnUpload && fileInput) {
      btnUpload.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        onFilesSelected(fileInput.files);
        fileInput.value = "";
      });
    }
    bindDragDrop();

    // Back to top
    const btnTop = $("#btn-back-top");
    if (btnTop) {
      btnTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    }

    // Lightbox controls
    const closeBtn = $("#lightbox-close");
    if (closeBtn) closeBtn.addEventListener("click", closeLightbox);
    const prevBtn = $("#lightbox-prev");
    if (prevBtn) prevBtn.addEventListener("click", () => lbStep(-1));
    const nextBtn = $("#lightbox-next");
    if (nextBtn) nextBtn.addEventListener("click", () => lbStep(1));
    const zoomBtn = $("#lightbox-zoom");
    if (zoomBtn) zoomBtn.addEventListener("click", () => setLbZoom(!lbZoomed));
    const infoBtn = $("#lightbox-toggle-info");
    if (infoBtn) infoBtn.addEventListener("click", () => setLbInfoHidden(!lbInfoHidden));
    lbBindInteractions();

    // Global Keyboard Navigation
    document.addEventListener("keydown", (e) => {
      const tag = (e.target && e.target.tagName) || "";
      const typing = tag === "INPUT" || tag === "TEXTAREA";

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (!sharedArticleId()) {
          e.preventDefault();
          setSearchOpen(true);
        }
        return;
      }

      if (e.key === "/" && !typing && !lbIsOpen() && !sharedArticleId()) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }

      if (e.key === "Escape") {
        if (lbIsOpen()) {
          if (lbZoomed) setLbZoom(false);
          else closeLightbox();
          return;
        }
        if (!$("#index-drawer").classList.contains("hidden")) {
          closeIndexDrawer();
          return;
        }
        if (!$("#search-panel").classList.contains("hidden")) {
          setSearchOpen(false);
          return;
        }
      }

      if (!lbIsOpen()) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        lbStep(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        lbStep(1);
      } else if (e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        setLbZoom(!lbZoomed);
      } else if (e.key.toLowerCase() === "i" && !typing) {
        e.preventDefault();
        setLbInfoHidden(!lbInfoHidden);
      }
    });

    bindScrollProgress();
    await render();
  }

  init().catch((e) => {
    console.error(e);
    app.innerHTML = `<div class="empty"><p class="empty-title">加载失败</p><p class="empty-sub">${esc(e.message || e)}</p></div>`;
  });
})();
