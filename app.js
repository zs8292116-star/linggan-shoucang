(() => {
  "use strict";

  const LS_KEY = "kaiyun-inspiration-v1";
  const DB_NAME = "kaiyun-inspiration";
  const DB_STORE = "uploads";

  /** @type {{studio:string,title:string,cases:Case[]}} */
  let DATA = { studio: "", title: "", cases: [] };
  /** @type {State} */
  let state = {
    view: "collection",
    detailId: null,
    articles: {},
    photos: {},
  };

  /**
   * @typedef {{id:string,date:string,title:string,location:string,designer:string,url:string,text:string,area:string,photographer:string,photos:string[],defaultCollected:boolean,longShare:?string}} Case
   * @typedef {{view:string,detailId:?string,articles:Object.<string,boolean>,photos:Object.<string,boolean>}} State
   */

  const $ = (sel) => document.querySelector(sel);
  const app = $("#app");
  const toastEl = $("#toast");
  let toastTimer = null;

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), msg.length > 40 ? 6000 : 2400);
  }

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
    // seed default collected
    for (const c of DATA.cases) {
      if (c.defaultCollected && state.articles[c.id] === undefined) {
        state.articles[c.id] = true;
      }
    }
    saveState();
  }

  function saveState() {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ articles: state.articles, photos: state.photos })
    );
  }

  function isArticleCollected(id) {
    return !!state.articles[id];
  }

  function isPhotoCollected(caseId, file) {
    return !!state.photos[photoKey(caseId, file)];
  }

  function toggleArticle(id) {
    state.articles[id] = !isArticleCollected(id);
    saveState();
    render();
    toast(state.articles[id] ? "已整篇收藏" : "已取消整篇收藏");
  }

  function togglePhoto(caseId, file) {
    const k = photoKey(caseId, file);
    state.photos[k] = !state.photos[k];
    saveState();
    render();
    toast(state.photos[k] ? "已收藏这张" : "已取消这张收藏");
  }

  function getCase(id) {
    return DATA.cases.find((c) => c.id === id);
  }

  // ---------- 图片数据：base64 放在 photos/*.js，用 <script> 按需加载，file:// 下也能读 ----------
  const scriptLoads = {};
  function loadScript(src) {
    if (scriptLoads[src]) return scriptLoads[src];
    scriptLoads[src] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => {
        delete scriptLoads[src];
        reject(new Error("读取图片数据失败 " + src));
      };
      document.head.appendChild(s);
    });
    return scriptLoads[src];
  }

  async function ensureCasePhotos(caseId) {
    return;
  }

  function photoDataUrl(caseId, file) {
    const files = (window.IMAGE_FILES || {})[caseId] || {};
    if (files[file]) return files[file];
    const store = (window.__PHOTO_DATA || {})[caseId] || {};
    const c = getCase(caseId);
    if (c && c.photos[0] === file && store.__cover__) return store.__cover__;
    return store[file] || "";
  }

  function thumbUrl(caseId) {
    return "img/thumbs/" + caseId + ".webp";
  }

  function gridUrl(caseId, file) {
    const g = (window.IMAGE_GRID || {})[caseId] || {};
    return g[file] || photoDataUrl(caseId, file);
  }

  function imgTag(caseId, file, alt, useThumb) {
    const src = useThumb ? thumbUrl(caseId) : photoDataUrl(caseId, file);
    return (
      "<img" +
      (src ? ' src="' + esc(src) + '"' : "") +
      ' data-img-case="' + esc(caseId) + '" data-img-file="' + esc(file) + '"' +
      ' alt="' + esc(alt || "") + '" loading="lazy"' +
      (src ? "" : ' class="img-pending"') +
      " />"
    );
  }

  function hydrateImages() {
    document.querySelectorAll("img[data-img-case]").forEach((el) => {
      if (el.getAttribute("src")) return;
      const src = photoDataUrl(el.dataset.imgCase, el.dataset.imgFile);
      if (src) {
        el.src = src;
        el.classList.remove("img-pending");
      }
    });
  }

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
    await ensureCasePhotos(caseId);
    const url = photoDataUrl(caseId, file);
    if (!url) throw new Error("没有找到这张图");
    if (url.startsWith("data:")) return dataUrlToBlob(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error("图片下载失败");
    return await res.blob();
  }

  function numberedName(i, f) {
    return /^\d{2}-/.test(f) ? f : String(i + 1).padStart(2, "0") + "-" + f;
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
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readonly");
      const store = tx.objectStore(DB_STORE);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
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
    const name = safeName((c ? c.title : caseId) + "-" + file);
    toast("正在准备这张图…");
    try {
      const blob = await photoBlob(caseId, file);
      const outName = nameForBlob(name, blob);
      downloadBlob(blob, outName);
      toast("已下载：" + outName);
    } catch (e) {
      console.error(e);
      toast("分享这张失败：" + (e.message || e));
    }
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片加载失败 " + src));
      img.src = src;
    });
  }

  function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    const paras = String(text || "").split(/\n/);
    let cy = y;
    for (const para of paras) {
      if (!para) {
        cy += lineHeight;
        continue;
      }
      let line = "";
      for (const ch of para) {
        const test = line + ch;
        if (ctx.measureText(test).width > maxWidth && line) {
          ctx.fillText(line, x, cy);
          line = ch;
          cy += lineHeight;
        } else {
          line = test;
        }
      }
      if (line) {
        ctx.fillText(line, x, cy);
        cy += lineHeight;
      }
      cy += 6;
    }
    return cy;
  }

  // 长图：标题 + 文字 + 全部实拍（单列，编号）。先按 900 宽排版，太高就整体缩小到画布上限内。
  const CANVAS_MAX_EDGE = 32000;
  const CANVAS_MAX_AREA = 260e6;
  const SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  const SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", serif';

  async function buildArticleLongImage(c) {
    await ensureCasePhotos(c.id);
    const imgs = [];
    for (const f of c.photos) {
      const url = photoDataUrl(c.id, f);
      if (!url) throw new Error("缺少图片数据 " + f);
      imgs.push(await loadImage(url));
    }

    const W = 900, PAD = 56, GAP = 36, LABEL_H = 30;
    const contentW = W - PAD * 2;
    const m = document.createElement("canvas").getContext("2d");

    const meta = [];
    const m1 = [c.location, c.designer].filter(Boolean).join(" / ");
    const m2 = [c.area, c.photographer ? "摄影 " + c.photographer : ""].filter(Boolean).join(" · ");
    if (m1) meta.push(m1);
    if (m2) meta.push(m2);
    if (c.url) meta.push(c.url);

    m.font = "19px " + SANS;
    const bodyLines = c.text ? wrapLines(m, c.text, contentW) : [];

    const TITLE_H = 56, META_H = 28, BODY_H = 32;
    let H = PAD + TITLE_H + meta.length * META_H + (meta.length ? 20 : 0) + (bodyLines.length ? bodyLines.length * BODY_H + 16 : 0) + 20;
    const placed = imgs.map((img) => {
      let w = contentW;
      let h = Math.round((img.naturalHeight / img.naturalWidth) * w);
      if (h > 1300) {
        h = 1300;
        w = Math.round((img.naturalWidth / img.naturalHeight) * h);
      }
      H += LABEL_H + h + GAP;
      return { img, w, h };
    });
    H += PAD;

    let scale = 1;
    if (H > CANVAS_MAX_EDGE) scale = CANVAS_MAX_EDGE / H;
    if (W * H * scale * scale > CANVAS_MAX_AREA) scale = Math.sqrt(CANVAS_MAX_AREA / (W * H));

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(W * scale);
    canvas.height = Math.ceil(H * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#f4f0e8";
    ctx.fillRect(0, 0, W, H);

    let y = PAD;
    ctx.fillStyle = "#1c1914";
    ctx.font = "40px " + SERIF;
    ctx.textBaseline = "top";
    ctx.fillText(c.title, PAD, y);
    y += TITLE_H;
    ctx.fillStyle = "#5a5348";
    ctx.font = "17px " + SANS;
    for (const line of meta) {
      ctx.fillText(line, PAD, y);
      y += META_H;
    }
    if (meta.length) y += 20;
    ctx.fillStyle = "#1c1914";
    ctx.font = "19px " + SANS;
    for (const line of bodyLines) {
      ctx.fillText(line, PAD, y);
      y += BODY_H;
    }
    if (bodyLines.length) y += 16;
    y += 20;

    placed.forEach((s, i) => {
      ctx.fillStyle = "#5a5348";
      ctx.font = "16px " + SERIF;
      ctx.fillText(String(i + 1).padStart(2, "0"), PAD, y);
      y += LABEL_H;
      const x = PAD + Math.round((contentW - s.w) / 2);
      ctx.drawImage(s.img, x, y, s.w, s.h);
      y += s.h + GAP;
    });

    const blob = await new Promise((resolve, reject) => {
      try {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("导出失败"))), "image/jpeg", 0.8);
      } catch (err) {
        reject(err);
      }
    });
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  }


  let jszipReady = null;
  function ensureJSZip() {
    if (window.JSZip) return Promise.resolve();
    if (jszipReady) return jszipReady;
    jszipReady = loadScript("vendor/jszip.min.js");
    return jszipReady;
  }

  function wrapLines(ctx, text, maxWidth) {
    const out = [];
    for (const para of String(text || "").split(/\n/)) {
      if (!para) { out.push(""); continue; }
      let line = "";
      for (const ch of para) {
        if (ctx.measureText(line + ch).width > maxWidth && line) {
          out.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
      out.push(line);
    }
    return out;
  }

  async function zipArticle(c) {
    await ensureJSZip();
    const zip = new JSZip();
    const folder = zip.folder(safeName(c.title || c.id));
    const lines = [
      c.title,
      [c.location, c.designer].filter(Boolean).join(" / "),
      [c.area, c.photographer].filter(Boolean).join(" · "),
      c.url || "",
      "",
      c.text || "",
    ];
    folder.file("说明.txt", lines.join("\n"));
    for (let i = 0; i < c.photos.length; i++) {
      const f = c.photos[i];
      const blob = await photoBlob(c.id, f);
      folder.file(nameForBlob(numberedName(i, f), blob), blob);
    }
    return zip.generateAsync({ type: "blob" });
  }

  // 分享链接：同一站点，用查询参数区分一篇（?article=<caseId>）；收藏板就是首页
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
    } catch (e) {
      console.warn("clipboard failed", e);
    }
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
        await navigator.share({ title: title || "灵感收藏", url });
        toast(copied ? "已复制链接，也可以直接分享给对方" : "已打开分享");
        return;
      } catch (e) {
        if (e && e.name === "AbortError") {
          toast(copied ? "链接已复制：" + url : "已取消分享");
          return;
        }
        console.warn("navigator.share failed", e);
      }
    }
    toast(copied ? "链接已复制，发给对方打开就是网页：" + url : "复制失败，请手动复制：" + url);
  }

  async function shareArticle(caseId) {
    const c = getCase(caseId);
    if (!c) return;
    await shareLink(articleShareUrl(c.id), (c.title || "灵感收藏") + " · 灵感收藏");
  }

  async function shareBoard() {
    await shareLink(siteBaseUrl(), "灵感收藏 · 开云空间设计");
  }

  function setView(view) {
    state.view = view;
    state.detailId = null;
    render();
  }

  function openDetail(id) {
    state.detailId = id;
    state.view = "daily";
    $("#tab-daily").setAttribute("aria-selected", "true");
    $("#tab-collection").setAttribute("aria-selected", "false");
    $("#toolbar-daily").classList.remove("hidden");
    $("#toolbar-collection").classList.add("hidden");
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderDailyList() {
    const byDate = {};
    for (const c of DATA.cases) {
      (byDate[c.date] ||= []).push(c);
    }
    const dates = Object.keys(byDate).sort((a, b) => (a < b ? 1 : -1));
    let html = "";
    for (const d of dates) {
      html += `<section class="date-group"><h2 class="date-label">${esc(d)}</h2><div class="case-grid">`;
      for (const c of byDate[d]) {
                const collected = isArticleCollected(c.id);
        html += `
          <article class="case-card" data-case="${esc(c.id)}">
            <div class="thumb" data-open="${esc(c.id)}">${c.photos[0] ? imgTag(c.id, c.photos[0], "", true) : ""}</div>
            <div class="body">
              <h2 data-open="${esc(c.id)}">${esc(c.title)}</h2>
              <p class="meta">${esc(c.location)}${c.designer ? " / " + esc(c.designer) : ""} · ${c.photos.length} 张</p>
              <div class="card-actions">
                <button type="button" class="btn sm ${collected ? "collected" : ""}" data-toggle-article="${esc(c.id)}">${collected ? "已收藏" : "整篇收藏"}</button>
                <button type="button" class="btn ghost sm" data-open="${esc(c.id)}">查看</button>
              </div>
            </div>
          </article>`;
      }
      html += `</div></section>`;
    }
    app.innerHTML = html || `<div class="empty">暂无案例</div>`;
  }

  function renderDetail(c) {
    const collected = isArticleCollected(c.id);
        const metaBits = [
      c.location,
      c.designer,
      c.area,
      c.photographer ? "摄影 " + c.photographer : "",
    ].filter(Boolean);
    let textBlock = c.text
      ? `<p class="detail-text">${esc(c.text)}</p>`
      : "";
    let photos = "";
    c.photos.forEach((f, i) => {
      const num = String(i + 1).padStart(2, "0");
      const pc = isPhotoCollected(c.id, f);
      photos += `
        <figure class="photo-item" data-photo="${esc(f)}">
          <div class="photo-head">
            <span class="photo-num">${num}</span>
            <div class="photo-actions">
              <button type="button" class="btn sm ${pc ? "collected" : ""}" data-toggle-photo="${esc(c.id)}" data-file="${esc(f)}">${pc ? "已收藏这张" : "收藏这张"}</button>
              <button type="button" class="btn ghost sm" data-share-photo="${esc(c.id)}" data-file="${esc(f)}">分享这张</button>
            </div>
          </div>
          <div class="photo-frame">${imgTag(c.id, f, c.title + " " + num)}</div>
        </figure>`;
    });
    app.innerHTML = `
      <div class="detail-back"><button type="button" class="btn ghost sm" data-back>← 返回列表</button></div>
      <div class="detail-hero">
        <div class="detail-cover">${c.photos[0] ? imgTag(c.id, c.photos[0], "") : ""}</div>
        <div class="detail-info">
          <h2>${esc(c.title)}</h2>
          <p class="meta">${esc(metaBits.join(" · "))}</p>
          ${textBlock}
          <div class="detail-actions">
            <button type="button" class="btn ${collected ? "collected" : "primary"}" data-toggle-article="${esc(c.id)}">${collected ? "已收藏" : "整篇收藏"}</button>
            <button type="button" class="btn ghost" data-share-article="${esc(c.id)}">分享这篇</button>
          </div>
          ${c.url ? `<a class="link-out" href="${esc(c.url)}" target="_blank" rel="noopener">原文链接</a>` : ""}
        </div>
      </div>
      <div class="photo-list">${photos}</div>`;
  }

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
      // 整篇收藏：墙上只先显示前 5 张；单张收藏、外部单张：照常显示
      const whole = isArticleCollected(c.id) && c.scope !== "external";
      if (files.length) groups.push({ kind: "case", case: c, files, whole });
    }
    return groups;
  }

  const PREVIEW_LIMIT = 5;
  const expandedBlocks = new Set();

  function galleryImage(caseId, file, index, extra) {
    const src = gridUrl(caseId, file);
    return `<button type="button" class="gallery-item${extra ? " is-extra" : ""}" data-view-photo="${esc(caseId)}" data-file="${esc(file)}" data-index="${index}">
      <img src="${esc(src)}"${dimAttrs(src)} alt="" loading="lazy" decoding="async" />
    </button>`;
  }

  // 一个项目区块：图片墙（手机两列、桌面三列瀑布流）；整篇且超过 5 张时只先显示前 5 张 + 「查看更多」
  function projectBlockHtml(c, files, whole) {
    const collapsible = whole && files.length > PREVIEW_LIMIT;
    const expanded = collapsible && expandedBlocks.has(c.id);
    let html = `<section class="project-block${expanded ? " is-expanded" : ""}" data-block="${esc(c.id)}">`;
    html += `<div class="project-grid">`;
    files.forEach((f, i) => {
      html += galleryImage(c.id, f, i, collapsible && i >= PREVIEW_LIMIT);
    });
    html += `</div>`;
    if (collapsible) {
      html += `<div class="project-more"><button type="button" class="more-toggle" data-expand-block="${esc(c.id)}" aria-expanded="${expanded ? "true" : "false"}">${expanded ? "收起" : "查看更多"}</button></div>`;
    }
    html += `</section>`;
    return html;
  }


  // ---------- 按行两端对齐排版：每个项目色块内部照片排满，不留底色空白 ----------
  const GAP = 3;

  function dimOf(src) {
    const d = (window.IMAGE_DIMS || {})[src];
    return d && d[0] > 0 && d[1] > 0 ? d : null;
  }

  function dimAttrs(src) {
    const d = dimOf(src);
    return d ? ` width="${d[0]}" height="${d[1]}" style="--ar:${d[0]}/${d[1]}"` : "";
  }

  function itemAspect(item) {
    const img = item.querySelector("img");
    if (!img) return 1;
    const d = dimOf(img.getAttribute("src") || "");
    if (d) return d[0] / d[1];
    if (img.naturalWidth && img.naturalHeight) return img.naturalWidth / img.naturalHeight;
    return 1;
  }

  // 把一组照片排进若干行；同一行等高，行宽铺满 W。
  // 用动态规划挑选分行方式，让各行高度尽量接近目标高度；
  // 单独一张竖图占满整行会明显高于其他照片，这种情况额外罚分，尽量把它和旁边的照片放在同一行。
  function justifyRows(items, W, targetH) {
    const n = items.length;
    if (n <= 1) return n ? [items.slice()] : [];
    const INF = Infinity;
    const dp = new Array(n + 1).fill(INF);
    const prev = new Array(n + 1).fill(-1);
    dp[0] = 0;
    for (let j = 1; j <= n; j++) {
      let sum = 0;
      for (let i = j - 1; i >= 0; i--) {
        sum += items[i].ar;
        const count = j - i;
        const hh = (W - GAP * (count - 1)) / sum;
        if (count > 1 && hh < targetH * 0.42) break;
        let cost = dp[i] + Math.pow(hh / targetH - 1, 2) * count * (hh > targetH ? 2 : 1);
        if (count === 1 && hh > targetH * 1.3) cost += 3;
        if (cost < dp[j]) { dp[j] = cost; prev[j] = i; }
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
    items.sort((a, b) => (Number(a.dataset.order || 0) - Number(b.dataset.order || 0)));
    return items;
  }

  function layoutGrid(grid) {
    const block = grid.closest(".project-block");
    const expanded = !block || block.classList.contains("is-expanded");
    const all = blockItemsInOrder(grid);
    all.forEach((it, i) => { if (it.dataset.order === undefined) it.dataset.order = String(i); });
    const visible = all.filter((it) => expanded || !it.classList.contains("is-extra"));
    const hidden = all.filter((it) => !(expanded || !it.classList.contains("is-extra")));
    const W = grid.clientWidth;
    if (!W || !visible.length) return;
    const mobile = window.matchMedia("(max-width: 720px)").matches;
    const targetH = mobile
      ? Math.max(120, Math.min(240, W * 0.62))
      : Math.max(180, Math.min(340, W * 0.25));
    const rows = justifyRows(visible.map((el) => ({ el, ar: itemAspect(el) })), W, targetH);
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const div = document.createElement("div");
      div.className = "justified-row";
      const avail = W - GAP * (row.length - 1);
      const sum = row.reduce((a, it) => a + it.ar, 0);
      const h = avail / sum;
      let used = 0;
      row.forEach((it, i) => {
        let w = i === row.length - 1 ? avail - used : Math.round(it.ar * h * 100) / 100;
        used += w;
        it.el.style.width = w + "px";
        it.el.style.flex = "0 0 " + w + "px";
        div.appendChild(it.el);
      });
      frag.appendChild(div);
    }
    for (const it of hidden) {
      it.style.width = "";
      it.style.flex = "";
      frag.appendChild(it);
    }
    grid.replaceChildren(frag);
    grid.dataset.layoutWidth = String(W);
  }


  // ---------- 收藏墙上的单张项目：两张相邻的单张并排放在同一行，各自保留自己的背景色 ----------
  function isSingleBlock(el) {
    return !!el && el.classList && el.classList.contains("project-block") &&
      el.querySelectorAll(".gallery-item").length === 1;
  }

  function arrangeSingleBlocks() {
    // 先还原上一次的分组（重新渲染时 innerHTML 已重建，这里主要防止重复调用）
    app.querySelectorAll(".single-pair").forEach((pair) => {
      Array.from(pair.children).forEach((b) => pair.before(b));
      pair.remove();
    });
    app.querySelectorAll(".project-block.is-lone-single").forEach((b) => {
      b.classList.remove("is-lone-single");
      b.style.width = "";
    });
    // 背景色按项目顺序固定，避免并排后 nth-child 变化导致颜色改变
    const blocks = Array.from(app.querySelectorAll(".project-block"));
    // 已有项目的底色固定下来，新收藏加到最上面时，下面各项目和两张外部灵感的颜色不变
    const FIXED_TONES = {
      "2026-12-25-villa-mairea": 0,
      "2026-12-23-external-green-marble-fireplace-island": 1,
      "2026-12-23-external-fluted-glass-shower": 2,
      "2026-12-23-external-grey-green-curved-wall-burgundy-bed": 0,
      "2026-12-23-external-painted-ceiling-blue-wall-bedroom": 1,
      "2026-12-23-external-wood-panel-blue-floating-desk": 2,
      "2026-12-23-external-black-screen-mustard-sofa": 0,
      "2026-12-23-external-cream-living-dining-stone-niche": 1,
      "2026-12-23-external-travertine-relief-dining": 2,
      "2026-12-23-external-green-stone-fireplace-caramel-sofa": 0,
      "2026-12-23-external-hidden-folding-door-green-bar": 1,
      "2026-12-23-external-eames-lounge-curved-wall-kitchen": 2,
      "2026-12-23-external-doorway-view-olive-sofa": 0,
      "2026-12-23-external-corridor-view-double-height-living": 1,
      "2026-12-23-external-wood-doorframe-leather-chair": 2,
      "2026-12-23-external-travertine-doorframe-wood-doors": 0,
      "2026-12-23-external-green-textured-wallpaper-dining": 1,
      "2026-12-23-external-olive-wall-wavy-screen": 2,
      "2026-12-23-external-white-fireplace-cobalt-sofa": 0,
      "2026-12-23-external-straw-wall-fireplace-bookshelf": 1,
      "2026-12-23-a-light-addition": 1,
      "2026-12-22-external-green-stone": 2,
      "2026-12-22-villa-tugendhat": 0,
      "2026-12-21-ndrx-apartment": 2,
      "2026-12-17-paris-office-gallery": 1,
      "2026-12-17-external-dining-banquette": 0,
      "2026-12-17-external-vanity": 2,
      "2026-12-15-external-wood": 0,
      "2026-12-15-rome-salvagni": 1,
      "2026-12-15-jewel-box-apartment": 1,
      "2026-12-14-sunset-apartment": 0,
      "2026-12-14-varda-apartment": 1,
      "2026-12-10-fabron": 2,
      "2026-12-09-jiang-deng-lu": 0,
      "2026-12-09-external-dining": 1,
      "2026-12-09-external-entry": 2,
    
      "2026-12-09-jesuino": 1,
      "2026-12-08-chp19": 2,
      "2026-12-08-cabanon": 0,
      "2026-12-07-house-a": 1,
      "2026-12-07-hammersmith-house": 2,
      "2026-12-04-casa-ricardos": 0,
      "2026-12-04-cacos-apartment": 1,
      "2026-12-03-yamada-house": 2,
      "2026-12-03-mrca-patio": 0,
      "2026-12-02-casa-de-las-lavanderas": 1,
      "2026-12-02-bay-house": 2,
      "2026-12-01-casa-prenada": 0,
      "2026-12-01-brevnov-duplex": 1,
      "2026-11-30-villa-ten-kumano": 2,
      "2026-11-30-gran-turismo": 0,
      "2026-11-27-villa-v": 1,
      "2026-11-27-rummelsburg": 2,
      "2026-11-26-san-saba": 0,
      "2026-11-26-jingjiao": 1,
      "2026-11-25-dajia": 2,
      "2026-11-25-casa-magnolia": 0,
      "2026-11-24-ldn-house": 1,
      "2026-11-24-casa-amigo": 2,
      "2026-11-23-miami-beach": 0,
      "2026-11-23-athens-penthouse": 1,
      "2026-11-20-gakudai": 2,
      "2026-11-20-apartment-tk": 0,
      "2026-11-19-xian-light-scale": 1,
      "2026-11-19-ensanche-bilbao": 2,
      "2026-11-18-tabasco-267": 0,
      "2026-11-18-minou-on": 1,
      "2026-11-17-sabo": 2,
      "2026-11-17-monza": 0,
      "2026-11-16-room-401": 1,
      "2026-11-16-isabel": 2,
};
    blocks.forEach((b, i) => {
      b.classList.remove("tone-0", "tone-1", "tone-2");
      const fixed = FIXED_TONES[b.dataset.block];
      b.classList.add("tone-" + (fixed === undefined ? i % 3 : fixed));
    });
    if (sharedArticleId()) return;
    let i = 0;
    while (i < blocks.length) {
      if (!isSingleBlock(blocks[i])) { i++; continue; }
      let j = i;
      while (j < blocks.length && isSingleBlock(blocks[j])) j++;
      // [i, j) 是连续的单张项目
      let k = i;
      while (k + 1 < j) {
        const wrap = document.createElement("div");
        wrap.className = "single-pair";
        blocks[k].before(wrap);
        wrap.appendChild(blocks[k]);
        wrap.appendChild(blocks[k + 1]);
        k += 2;
      }
      if (k < j) blocks[k].classList.add("is-lone-single");
      i = j;
    }
  }

  function blockPadX(block) {
    const cs = getComputedStyle(block);
    return (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  }

  function layoutSinglePair(pair) {
    const blocks = Array.from(pair.children).filter((b) => b.classList.contains("project-block"));
    if (blocks.length !== 2) return;
    const W = pair.clientWidth;
    if (!W) return;
    const gap = parseFloat(getComputedStyle(pair).columnGap) || 0;
    const items = blocks.map((b) => b.querySelector(".gallery-item"));
    const ars = items.map(itemAspect);
    const pads = blocks.map(blockPadX);
    const avail = W - gap - pads[0] - pads[1];
    const sum = ars[0] + ars[1];
    let h = avail / sum;
    // 电脑端：两张单图并排时不拉满整行，高度接近上面各项目预览行的照片（可略大一点）；
    // 色块跟着照片收窄，右侧露出页面底色。手机（<=720px）保持原来的并排铺满。
    const mobile = window.matchMedia("(max-width: 720px)").matches;
    if (!mobile) {
      const t = Math.max(180, Math.min(340, W * 0.25));
      h = Math.min(h, Math.round(t));
    }
    const w0 = Math.round(ars[0] * h * 100) / 100;
    // 第二张按同一高度和自身比例定宽；铺满整行时与 avail - w0 相同，缩小后不会被拉宽
    const imgW = [w0, Math.round(ars[1] * h * 100) / 100];
    blocks.forEach((b, k) => {
      b.style.width = (imgW[k] + pads[k]) + "px";
      b.style.flex = "0 0 " + (imgW[k] + pads[k]) + "px";
      const grid = b.querySelector(".project-grid");
      const it = items[k];
      if (!grid || !it) return;
      let row = grid.querySelector(".justified-row");
      if (!row) {
        row = document.createElement("div");
        row.className = "justified-row";
      }
      row.appendChild(it);
      grid.replaceChildren(row);
      it.style.width = imgW[k] + "px";
      it.style.flex = "0 0 " + imgW[k] + "px";
    });
  }

  // 只剩一张单张时：不拉成整页宽，按旁边照片差不多的大小显示；色块跟着照片收窄，旁边不留空底色
  function layoutLoneSingle(block) {
    const grid = block.querySelector(".project-grid");
    const it = block.querySelector(".gallery-item");
    if (!grid || !it) return;
    block.style.width = "";
    const full = grid.clientWidth;
    if (!full) return;
    const ar = itemAspect(it);
    const mobile = window.matchMedia("(max-width: 720px)").matches;
    let imgW;
    if (mobile) {
      imgW = (full - GAP) / 2; // 与手机上两列并排时一张照片的宽度相近
    } else {
      const t = max3(180, Math.min(340, full * 0.25));
      imgW = Math.min(full, Math.max(full / 3, ar * t));
    }
    const pad = blockPadX(block);
    block.style.width = Math.min(full + pad, imgW + pad) + "px";
    let row = grid.querySelector(".justified-row");
    if (!row) {
      row = document.createElement("div");
      row.className = "justified-row";
    }
    row.appendChild(it);
    grid.replaceChildren(row);
    it.style.width = "";
    it.style.flex = "";
  }

  function max3(a, b) { return Math.max(a, b); }

  function layoutAllGrids() {
    document.querySelectorAll(".project-grid").forEach((grid) => {
      const block = grid.closest(".project-block");
      if (block && (block.closest(".single-pair") || block.classList.contains("is-lone-single"))) return;
      layoutGrid(grid);
    });
    app.querySelectorAll(".single-pair").forEach(layoutSinglePair);
    app.querySelectorAll(".project-block.is-lone-single").forEach(layoutLoneSingle);
  }

  let layoutRaf = 0;
  function scheduleLayout() {
    cancelAnimationFrame(layoutRaf);
    layoutRaf = requestAnimationFrame(layoutAllGrids);
  }
  window.addEventListener("resize", scheduleLayout);
  // 没有预设尺寸的图（如本机上传的灵感）加载后再排一次
  document.addEventListener("load", (e) => {
    const img = e.target;
    if (img && img.tagName === "IMG" && img.closest && img.closest(".project-grid") && !dimOf(img.getAttribute("src") || "")) {
      scheduleLayout();
    }
  }, true);

  // 分享出去的单篇页面：?article=<caseId>。只显示这一篇的图片，文字仍只在点开图片后显示
  function sharedArticleId() {
    try {
      return new URLSearchParams(location.search).get("article");
    } catch (e) {
      return null;
    }
  }

  function renderSharedArticle(id) {
    const c = getCase(id);
    const hb = $("#header-share");
    if (hb && c) hb.textContent = "分享这篇";
    if (!c) {
      app.innerHTML = `<div class="empty">没有找到这篇内容。<a href="${esc(siteBaseUrl())}">查看全部收藏</a></div>`;
      return;
    }
    document.title = (c.title || "灵感收藏") + " · 灵感收藏";
    app.innerHTML = projectBlockHtml(c, c.photos.slice(), true);
    arrangeSingleBlocks(); // 单篇分享页只给色块定色，不并排
    layoutAllGrids();
  }

  async function renderCollection() {
    const groups = collectedGroups();
    let uploads = [];
    try {
      uploads = await listUploads();
    } catch (e) {
      console.warn(e);
    }

    let html = "";
    for (const g of groups) {
      html += projectBlockHtml(g.case, g.files, g.whole);
    }
    if (uploads.length) {
      html += `<section class="project-block"><div class="project-grid">`;
      for (const u of uploads) {
        const url = URL.createObjectURL(u.blob);
        html += `<button type="button" class="gallery-item" data-view-upload="${esc(u.id)}">
          <img src="${url}" alt="" loading="lazy" decoding="async" />
        </button>`;
      }
      html += `</div></section>`;
    }
    app.innerHTML = html;
    arrangeSingleBlocks();
    layoutAllGrids();
  }

  function caseTextHtml(c, file) {
    const bits = [
      c.location,
      c.designer,
      c.area,
      c.photographer ? "摄影 " + c.photographer : "",
    ].filter(Boolean);
    const num = file && c.photos ? c.photos.indexOf(file) : -1;
    const numLabel = num >= 0 ? String(num + 1).padStart(2, "0") : "";
    return `
      <p class="lb-kicker">${esc(numLabel)}</p>
      <h2>${esc(c.title || "")}</h2>
      <p class="lb-meta">${esc(bits.join(" · "))}</p>
      ${c.text ? `<p class="lb-body">${esc(c.text)}</p>` : ""}
      ${c.url ? `<p class="lb-link"><a href="${esc(c.url)}" target="_blank" rel="noopener">原文链接</a></p>` : ""}
      <div class="lb-actions">
        <button type="button" class="btn ghost sm" data-share-photo="${esc(c.id)}" data-file="${esc(file)}">分享这张</button>
        <button type="button" class="btn ghost sm" data-share-article="${esc(c.id)}">分享这篇</button>
      </div>`;
  }

  // ---------- 大图左右滑看 ----------
  // lbList：当前可左右切换的图片序列；lbIndex：当前第几张。到头循环（最后一张再往后回到第一张）。
  let lbList = [];
  let lbIndex = 0;
  let lbReturnFocus = null;

  function lbPhotoEntry(caseId, file) {
    const c = getCase(caseId);
    return { src: photoDataUrl(caseId, file), html: c ? caseTextHtml(c, file) : "", caseId, file };
  }

  // 墙上一个项目色块里收藏的全部照片（含「查看更多」里没展开的），按原顺序
  function lbBlockEntries(block) {
    const items = blockItemsInOrder(block.querySelector(".project-grid") || block);
    const out = [];
    for (const it of items) {
      if (it.dataset.viewPhoto) {
        out.push(lbPhotoEntry(it.dataset.viewPhoto, it.dataset.file));
      } else if (it.dataset.viewUpload) {
        const img = it.querySelector("img");
        out.push({ src: img ? img.src : "", html: "", upload: it.dataset.viewUpload });
      }
    }
    return out;
  }

  function lbSame(a, b) {
    if (a.upload || b.upload) return a.upload && a.upload === b.upload;
    return a.caseId === b.caseId && a.file === b.file;
  }

  // 打开某张图时决定左右滑的范围：
  // - 同一项目收藏了多张：在该项目的全部照片里滑（包括预览没展开的）
  // - 只有一张的收藏（如单张外部灵感）：在整面收藏墙的图片里滑，可滑到相邻的收藏图片
  function lbBuildList(target) {
    const block = target.closest(".project-block");
    if (!block) return { list: [], index: 0 };
    const own = lbBlockEntries(block);
    const key = target.dataset.viewPhoto
      ? { caseId: target.dataset.viewPhoto, file: target.dataset.file }
      : { upload: target.dataset.viewUpload };
    if (own.length > 1) {
      const idx = Math.max(0, own.findIndex((e) => lbSame(e, key)));
      return { list: own, index: idx };
    }
    const wall = [];
    app.querySelectorAll(".project-block").forEach((b) => wall.push(...lbBlockEntries(b)));
    const idx = Math.max(0, wall.findIndex((e) => lbSame(e, key)));
    return { list: wall, index: idx };
  }

  function lbRender(offsetPx) {
    const img = $("#lightbox-img");
    const text = $("#lightbox-text");
    const cur = lbList[lbIndex];
    if (!cur) return;
    if (img.getAttribute("src") !== cur.src) img.src = cur.src || "";
    text.innerHTML = cur.html || "";
    text.scrollTop = 0;
    const multi = lbList.length > 1;
    $("#lightbox-prev").classList.toggle("hidden", !multi);
    $("#lightbox-next").classList.toggle("hidden", !multi);
    $("#lightbox-counter").textContent = multi ? (lbIndex + 1) + " / " + lbList.length : "";
    img.style.transform = offsetPx ? "translateX(" + offsetPx + "px)" : "";
    // 预加载相邻两张
    if (multi) {
      for (const d of [-1, 1]) {
        const e = lbList[(lbIndex + d + lbList.length) % lbList.length];
        if (e && e.src) { const pre = new Image(); pre.src = e.src; }
      }
    }
  }

  function lbStep(dir) {
    if (lbList.length < 2) { lbRender(0); return; }
    lbIndex = (lbIndex + dir + lbList.length) % lbList.length;
    lbRender(0);
  }

  function openLightbox(src, textHtml, list, index) {
    const box = $("#lightbox");
    lbReturnFocus = document.activeElement;
    if (list && list.length) {
      lbList = list;
      lbIndex = index || 0;
    } else {
      lbList = [{ src, html: textHtml || "" }];
      lbIndex = 0;
    }
    lbRender(0);
    box.classList.remove("hidden");
    document.body.classList.add("lb-open");
  }

  function lbIsOpen() {
    return !$("#lightbox").classList.contains("hidden");
  }

  // 手指左右滑 / 鼠标拖动左右滑
  function lbBindSwipe() {
    const stage = $("#lightbox-stage");
    if (!stage) return;
    let active = false, pid = null, sx = 0, sy = 0, dx = 0, moved = false, horizontal = null, t0 = 0;
    stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".lightbox-nav")) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      active = true; pid = e.pointerId; sx = e.clientX; sy = e.clientY; dx = 0;
      moved = false; horizontal = null; t0 = Date.now();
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
        if (lbList.length > 1) $("#lightbox-img").style.transform = "translateX(" + dx * 0.6 + "px)";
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
        lbSuppressClickUntil = Date.now() + 400;
        lbStep(dx < 0 ? 1 : -1); // 向左滑 → 下一张；向右滑 → 上一张
      } else {
        if (moved) lbSuppressClickUntil = Date.now() + 400;
        lbRender(0);
      }
    };
    stage.addEventListener("pointerup", finish);
    stage.addEventListener("pointercancel", finish);
    stage.addEventListener("dragstart", (e) => e.preventDefault());
  }
  let lbSuppressClickUntil = 0;

  function closeLightbox() {
    const box = $("#lightbox");
    box.classList.add("hidden");
    document.body.classList.remove("lb-open");
    $("#lightbox-img").removeAttribute("src");
    $("#lightbox-img").style.transform = "";
    lbList = [];
    lbIndex = 0;
    if (lbReturnFocus && lbReturnFocus.focus && document.contains(lbReturnFocus)) {
      try { lbReturnFocus.focus({ preventScroll: true }); } catch (err) {}
    }
    lbReturnFocus = null;
  }

  let renderSeq = 0;
  async function render() {
    const seq = ++renderSeq;
    state.view = "collection";
    const sharedId = sharedArticleId();
    if (sharedId) {
      renderSharedArticle(sharedId);
      return;
    }
    if (state.view === "collection") {
      // 单张收藏可能不是封面图，需要该案例的完整图片数据
      const ids = new Set();
      for (const [k, v] of Object.entries(state.photos)) {
        if (v) ids.add(k.slice(0, k.indexOf("::")));
      }
      await Promise.all([...ids].map((id) => ensureCasePhotos(id).catch((e) => console.warn(e))));
      if (seq !== renderSeq) return;
      await renderCollection();
      return;
    }
    if (state.detailId) {
      const c = getCase(state.detailId);
      if (c) {
        try {
          await ensureCasePhotos(c.id);
        } catch (e) {
          console.error(e);
          toast("图片数据读取失败");
        }
        if (seq !== renderSeq) return;
        renderDetail(c);
        return;
      }
      state.detailId = null;
    }
    renderDailyList();
  }

  function onClick(e) {
    const t = e.target.closest("[data-view-photo],[data-view-upload],[data-view],[data-open],[data-back],[data-toggle-article],[data-toggle-photo],[data-share-photo],[data-share-article],[data-del-upload],[data-close-lightbox],[data-expand-block],[data-share-board]");
    if (!t) return;

    if (t.dataset.expandBlock) {
      const id = t.dataset.expandBlock;
      const sec = t.closest(".project-block");
      const expand = !expandedBlocks.has(id);
      if (expand) expandedBlocks.add(id);
      else expandedBlocks.delete(id);
      if (sec) {
        sec.classList.toggle("is-expanded", expand);
        t.setAttribute("aria-expanded", expand ? "true" : "false");
        t.textContent = expand ? "收起" : "查看更多";
        const grid = sec && sec.querySelector(".project-grid");
        if (grid) layoutGrid(grid);
        if (!expand) {
          // 收起后如果区块顶部跑到视口上方，滚回到区块开头
          const r = sec.getBoundingClientRect();
          if (r.top < 0) window.scrollTo({ top: window.scrollY + r.top - 72, behavior: "smooth" });
        }
      }
      return;
    }
    if (t.dataset.viewPhoto) {
      const c = getCase(t.dataset.viewPhoto);
      const file = t.dataset.file;
      const src = photoDataUrl(t.dataset.viewPhoto, file);
      const nav = lbBuildList(t);
      openLightbox(src, c ? caseTextHtml(c, file) : "", nav.list, nav.index);
      return;
    }
    if (t.dataset.viewUpload) {
      const img = t.querySelector("img");
      const nav = lbBuildList(t);
      openLightbox(img ? img.src : "", "", nav.list, nav.index);
      return;
    }
    if (t.dataset.view) {
      setView(t.dataset.view);
      return;
    }
    if (t.hasAttribute("data-back")) {
      state.detailId = null;
      render();
      return;
    }
    if (t.dataset.open) {
      openDetail(t.dataset.open);
      return;
    }
    if (t.dataset.toggleArticle) {
      toggleArticle(t.dataset.toggleArticle);
      return;
    }
    if (t.dataset.togglePhoto) {
      togglePhoto(t.dataset.togglePhoto, t.dataset.file);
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
      const sharedId = sharedArticleId();
      if (sharedId && getCase(sharedId)) shareArticle(sharedId);
      else shareBoard();
      return;
    }
    if (t.dataset.delUpload) {
      deleteUpload(t.dataset.delUpload).then(() => {
        toast("已移除");
        render();
      });
    }
  }

  async function onFilesSelected(files) {
    if (!files || !files.length) return;
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      await addUpload(f);
    }
    toast("已加入灵感");
    if (state.view !== "collection") setView("collection");
    else render();
  }

  async function init() {
    if (!window.CASES_DATA) throw new Error("缺少 cases-data.js");
    DATA = window.CASES_DATA;
    loadState();

    document.addEventListener("click", onClick);
    const closeBtn = $("#lightbox-close");
    if (closeBtn) closeBtn.addEventListener("click", closeLightbox);
    const box = $("#lightbox");
    if (box) box.addEventListener("click", (e) => {
      if (Date.now() < lbSuppressClickUntil) return;
      if (e.target === box) closeLightbox();
    });
    const prevBtn = $("#lightbox-prev");
    const nextBtn = $("#lightbox-next");
    if (prevBtn) prevBtn.addEventListener("click", () => lbStep(-1));
    if (nextBtn) nextBtn.addEventListener("click", () => lbStep(1));
    lbBindSwipe();
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { closeLightbox(); return; }
      if (!lbIsOpen()) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); lbStep(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); lbStep(1); }
    });

    render();
  }

  init().catch((e) => {
    console.error(e);
    app.innerHTML = `<div class="empty">加载失败：${esc(e.message || e)}</div>`;
  });
})();
