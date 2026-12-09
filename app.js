(() => {
  "use strict";

  const LS_KEY = "kaiyun-inspiration-v1";
  const DB_NAME = "kaiyun-inspiration";
  const DB_STORE = "uploads";

  /** @type {{studio:string,title:string,cases:Case[]}} */
  let DATA = { studio: "", title: "", cases: [] };
  /** @type {State} */
  let state = {
    view: "daily",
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
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2400);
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

  async function shareArticle(caseId) {
    const c = getCase(caseId);
    if (!c) return;
    toast("正在生成整篇分享…");
    try {
      if (c.longShare) {
        try {
          const longPath = "img/long/" + c.id + ".jpg";
          const longRes = await fetch(longPath);
          if (longRes.ok) {
            const name = safeName(c.title + "-整篇长图.jpg");
            downloadBlob(await longRes.blob(), name);
            toast("已下载：" + name);
            return;
          }
        } catch (e) {
          console.warn("prebuilt long image unavailable", e);
        }
      }
      try {
        const blob = await buildArticleLongImage(c);
        const name = safeName(c.title + "-整篇长图.jpg");
        downloadBlob(blob, name);
        toast("已下载：" + name);
        return;
      } catch (e) {
        console.warn("long image failed, falling back to zip", e);
      }
      const z = await zipArticle(c);
      const zn = safeName(c.title + "-整篇.zip");
      downloadBlob(z, zn);
      toast("已下载：" + zn);
    } catch (e) {
      console.error(e);
      toast("分享这篇失败：" + (e.message || e));
    }
  }

  async function shareBoard() {
    toast("正在打包收藏板…");
    try {
      await ensureJSZip();
    const zip = new JSZip();
      const root = zip.folder("灵感收藏");
      const lines = ["开云空间设计 · 灵感收藏", "导出时间：" + new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }), ""];

      const articleIds = DATA.cases.filter((c) => isArticleCollected(c.id)).map((c) => c.id);
      const photoKeys = Object.keys(state.photos).filter((k) => state.photos[k]);
      const uploads = await listUploads();

      if (!articleIds.length && !photoKeys.length && !uploads.length) {
        toast("当前没有已收藏内容");
        return;
      }

      lines.push("【整篇收藏】");
      for (const id of articleIds) {
        const c = getCase(id);
        if (!c) continue;
        lines.push("- " + c.title + "（" + c.date + "） " + (c.url || ""));
        const folder = root.folder("整篇/" + safeName(c.title));
        folder.file(
          "说明.txt",
          [c.title, [c.location, c.designer].filter(Boolean).join(" / "), c.url || "", "", c.text || ""].join("\n")
        );
        for (let i = 0; i < c.photos.length; i++) {
          const f = c.photos[i];
          const blob = await photoBlob(c.id, f);
          folder.file(nameForBlob(numberedName(i, f), blob), blob);
        }
      }
      if (!articleIds.length) lines.push("（无）");

      lines.push("", "【单张收藏】");
      const singles = root.folder("单张");
      let singleCount = 0;
      for (const k of photoKeys) {
        const sep = k.indexOf("::");
        const caseId = k.slice(0, sep);
        const file = k.slice(sep + 2);
        const c = getCase(caseId);
        if (c && state.articles[caseId]) {
          lines.push("- " + (c.title || caseId) + " / " + file + "（已含于整篇）");
          continue;
        }
        lines.push("- " + (c ? c.title : caseId) + " / " + file);
        const blob = await photoBlob(caseId, file);
        const dir = singles.folder(safeName(c ? c.title : caseId));
        dir.file(nameForBlob(file, blob), blob);
        singleCount++;
      }
      if (!photoKeys.length) lines.push("（无）");

      lines.push("", "【本机加入的灵感】");
      if (uploads.length) {
        const upFolder = root.folder("本机灵感");
        uploads.forEach((u, i) => {
          lines.push("- " + u.name);
          upFolder.file(String(i + 1).padStart(2, "0") + "-" + u.name, u.blob);
        });
      } else {
        lines.push("（无）");
      }

      root.file("说明.txt", lines.join("\n"));
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
      downloadBlob(blob, "灵感收藏板.zip");
      toast("已下载：灵感收藏板.zip");
    } catch (e) {
      console.error(e);
      toast("打包失败：" + (e.message || e));
    }
  }

  function setView(view) {
    state.view = view;
    state.detailId = null;
    $("#tab-daily").setAttribute("aria-selected", view === "daily" ? "true" : "false");
    $("#tab-collection").setAttribute("aria-selected", view === "collection" ? "true" : "false");
    $("#toolbar-daily").classList.toggle("hidden", view !== "daily");
    $("#toolbar-collection").classList.toggle("hidden", view !== "collection");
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

  async function renderCollection() {
    const articleIds = DATA.cases.filter((c) => isArticleCollected(c.id));
    const photoEntries = [];
    for (const [k, v] of Object.entries(state.photos)) {
      if (!v) continue;
      const [caseId, file] = k.split("::");
      const c = getCase(caseId);
      if (!c) continue;
      if (isArticleCollected(caseId)) continue; // avoid duplicate display under singles
      photoEntries.push({ caseId, file, c });
    }
    let uploads = [];
    try {
      uploads = await listUploads();
    } catch (e) {
      console.warn(e);
    }

    let html = "";
    html += `<section class="collection-section"><h2>整篇收藏（${articleIds.length}）</h2>`;
    if (!articleIds.length) {
      html += `<div class="empty">还没有整篇收藏。去「每日案例」点「整篇收藏」。</div>`;
    } else {
      html += `<div class="case-grid">`;
      for (const c of articleIds) {
                html += `
          <article class="case-card">
            <div class="thumb" data-open="${esc(c.id)}">${c.photos[0] ? imgTag(c.id, c.photos[0], "", true) : ""}</div>
            <div class="body">
              <h2 data-open="${esc(c.id)}">${esc(c.title)}</h2>
              <p class="meta">${esc(c.date)} · ${c.photos.length} 张 · ${esc(c.location)}</p>
              <div class="card-actions">
                <button type="button" class="btn sm collected" data-toggle-article="${esc(c.id)}">已收藏</button>
                <button type="button" class="btn ghost sm" data-share-article="${esc(c.id)}">分享这篇</button>
                <button type="button" class="btn ghost sm" data-open="${esc(c.id)}">打开</button>
              </div>
            </div>
          </article>`;
      }
      html += `</div>`;
    }
    html += `</section>`;

    html += `<section class="collection-section"><h2>单张收藏（${photoEntries.length}）</h2>`;
    if (!photoEntries.length) {
      html += `<div class="empty">还没有单独收藏的图。打开案例后点「收藏这张」。</div>`;
    } else {
      html += `<div class="photo-grid">`;
      for (const p of photoEntries) {
        html += `
          <div class="photo-tile">
            <div class="frame">${imgTag(p.caseId, p.file, "")}</div>
            <div class="cap">
              <span>所属：${esc(p.c.title)}</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn sm collected" data-toggle-photo="${esc(p.caseId)}" data-file="${esc(p.file)}">已收藏这张</button>
                <button type="button" class="btn ghost sm" data-share-photo="${esc(p.caseId)}" data-file="${esc(p.file)}">分享这张</button>
              </div>
            </div>
          </div>`;
      }
      html += `</div>`;
    }
    html += `</section>`;

    html += `<section class="collection-section"><h2>本机加入的灵感（${uploads.length}）</h2>`;
    if (!uploads.length) {
      html += `<div class="empty">点「加入灵感」，从本机选一张喜欢的图放进来。</div>`;
    } else {
      html += `<div class="photo-grid">`;
      for (const u of uploads) {
        const url = URL.createObjectURL(u.blob);
        html += `
          <div class="photo-tile" data-upload="${esc(u.id)}">
            <div class="frame"><img src="${url}" alt="" /></div>
            <div class="cap">
              <span>${esc(u.name)}</span>
              <button type="button" class="btn ghost sm" data-del-upload="${esc(u.id)}">移除</button>
            </div>
          </div>`;
      }
      html += `</div>`;
    }
    html += `</section>`;

    app.innerHTML = html;
  }

  let renderSeq = 0;
  async function render() {
    const seq = ++renderSeq;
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
    const t = e.target.closest("[data-view],[data-open],[data-back],[data-toggle-article],[data-toggle-photo],[data-share-photo],[data-share-article],[data-del-upload]");
    if (!t) return;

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
    $("#btn-share-board").addEventListener("click", () => shareBoard());
    const fileInput = $("#file-inspiration");
    const pick = () => fileInput.click();
    $("#btn-add-inspiration").addEventListener("click", pick);
    $("#btn-add-inspiration-2").addEventListener("click", pick);
    fileInput.addEventListener("change", () => {
      onFilesSelected(fileInput.files);
      fileInput.value = "";
    });

    render();
  }

  init().catch((e) => {
    console.error(e);
    app.innerHTML = `<div class="empty">加载失败：${esc(e.message || e)}</div>`;
  });
})();
