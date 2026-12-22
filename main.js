const { Plugin, ItemView, Modal, Menu, Notice, PluginSettingTab, Setting } = require('obsidian');

const VIEW_TYPE_READER = 'archival-reader-view';

const DEFAULT_SETTINGS = {
  libraryFolder: 'БИБЛИОТЕКА',
  notesFolder: 'Цитаты и идеи',
  templatesFolder: 'ШАБЛОНЫ',
  hubNoteName: 'Книги',
  theme: 'archival',
  fontSize: 19,
  positions: {},
  highlights: {}
};

class ArchivalReaderPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE_READER, (leaf) => new ArchivalReaderView(leaf, this));
    this.registerExtensions(['fb2', 'epub'], VIEW_TYPE_READER);
    this.addSettingTab(new ArchivalReaderSettingTab(this.app, this));
    this.registerInterval(window.setInterval(() => this.restorePageHighlights(), 900));
    this.registerDomEvent(document, 'click', (evt) => {
      const link = evt.target.closest('a');
      if (!link || !link.textContent.includes('Вернуться в книгу')) return;
      const noteEl = link.closest('.workspace-leaf-content');
      const quoteEl = noteEl?.querySelector('.callout-content, blockquote');
      if (quoteEl) {
        const qText = quoteEl.textContent.trim();
        setTimeout(() => this.flashWordsOnPage(qText), 700);
      }
    }, true);

    this.registerDomEvent(document, 'contextmenu', (evt) => {
      const selection = window.getSelection()?.toString().trim();
      if (!selection) return;
      const activeFile = this.app.workspace.getActiveFile();
      if (!activeFile) return;
      const ext = activeFile.extension.toLowerCase();
      if (!['fb2', 'epub', 'pdf'].includes(ext)) return;
      this.appendReaderMenu(evt, selection, activeFile);
    }, true);

    this.registerDomEvent(document, 'keydown', (evt) => {
      if (evt.key === 'Escape' && document.body.classList.contains('ar-zen-mode')) {
        this.toggleFullscreen(false);
      }
    });

    this.registerEvent(this.app.workspace.on('file-open', (file) => {
      if (!file) return;
      setTimeout(() => {
        const view = this.app.workspace.getActiveViewOfType(ItemView);
        if (view?.containerEl) this.applySavedHighlights(view.containerEl, file.path);
      }, 450);
    }));
  }


  flashWordsOnPage(quoteText) {
    if (!quoteText) return;
    const words = quoteText.toLowerCase().replace(/[^а-яА-ЯёЁa-zA-Z0-9\s]/g, ' ')
      .split(/\s+/).filter(w => w.length >= 4).slice(0, 6);
    if (!words.length) return;

    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      const spans = document.querySelectorAll('.textLayer span, .ar-content p, .ar-content h2');
      const matched = [];
      spans.forEach(el => {
        const txt = el.textContent.toLowerCase();
        if (words.some(w => txt.includes(w))) {
          const rect = el.getBoundingClientRect();
          if (rect.top >= -200 && rect.bottom <= window.innerHeight + 600) matched.push(el);
        }
      });

      if (matched.length > 0) {
        clearInterval(timer);
        matched[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
        matched.forEach(el => {
          el.style.transition = 'background-color 0.4s ease, box-shadow 0.4s ease';
          el.style.backgroundColor = 'rgba(255, 200, 60, 0.55)';
          el.style.borderRadius = '4px';
        });
        setTimeout(() => {
          matched.forEach(el => {
            el.style.transition = 'background-color 1.2s ease';
            el.style.backgroundColor = 'transparent';
          });
        }, 2800);
      } else if (attempts > 15) {
        clearInterval(timer);
      }
    }, 250);
  }


  async paintSelectionWithColor(hexColor) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const activeFile = this.app.workspace.getActiveFile();
    const range = sel.getRangeAt(0);
    const rawRects = Array.from(range.getClientRects()).filter(r => r.width > 2 && r.height > 4 && r.height < 60);
    const pageContainer = sel.anchorNode?.parentElement?.closest('.page, .ar-content');

    if (pageContainer && rawRects.length > 0 && activeFile) {
      const pRect = pageContainer.getBoundingClientRect();
      const pageNum = pageContainer.dataset?.pageNumber || '1';
      const lines = [];
      rawRects.forEach(r => {
        const midY = (r.top + r.bottom) / 2;
        const line = lines.find(l => Math.abs(l.midY - midY) < 10);
        if (line) {
          line.left = Math.min(line.left, r.left);
          line.right = Math.max(line.right, r.right);
          line.top = Math.min(line.top, r.top);
          line.bottom = Math.max(line.bottom, r.bottom);
        } else {
          lines.push({ midY, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
        }
      });

      const pctRects = lines.map(l => ({
        x: ((l.left - pRect.left - 2) / pRect.width) * 100,
        y: ((l.top - pRect.top - 1) / pRect.height) * 100,
        w: ((l.right - l.left + 4) / pRect.width) * 100,
        h: ((l.bottom - l.top + 2) / pRect.height) * 100
      }));

      const item = { id: 'hl-' + Date.now(), page: pageNum, color: hexColor, rects: pctRects };
      if (!this.settings.highlights) this.settings.highlights = {};
      if (!this.settings.highlights[activeFile.path]) this.settings.highlights[activeFile.path] = [];
      this.settings.highlights[activeFile.path].push(item);
      await this.saveSettings();
      this.renderHighlightItem(pageContainer, item);
    }
    sel.removeAllRanges();
  }

  renderHighlightItem(pageContainer, item) {
    if (!item.rects || pageContainer.querySelector(`[data-hl-id="${item.id}"]`)) return;
    if (getComputedStyle(pageContainer).position === 'static') pageContainer.style.position = 'relative';
    item.rects.forEach(r => {
      const mark = document.createElement('div');
      mark.className = 'ar-pdf-hl';
      mark.dataset.hlId = item.id;
      Object.assign(mark.style, {
        position: 'absolute',
        left: r.x + '%',
        top: r.y + '%',
        width: r.w + '%',
        height: r.h + '%',
        backgroundColor: item.color,
        opacity: '0.44',
        borderRadius: '4px',
        pointerEvents: 'none',
        mixBlendMode: 'multiply',
        zIndex: '5'
      });
      pageContainer.appendChild(mark);
    });
  }

  async erasePaintedHighlight() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const activeFile = this.app.workspace.getActiveFile();
    const sRect = sel.getRangeAt(0).getBoundingClientRect();
    const pageContainer = sel.anchorNode?.parentElement?.closest('.page, .ar-content');
    if (pageContainer && activeFile) {
      const idsToRemove = new Set();
      pageContainer.querySelectorAll('.ar-pdf-hl').forEach(mark => {
        const mRect = mark.getBoundingClientRect();
        if (sRect.left < mRect.right && sRect.right > mRect.left && sRect.top < mRect.bottom && sRect.bottom > mRect.top) {
          idsToRemove.add(mark.dataset.hlId);
          mark.remove();
        }
      });
      if (idsToRemove.size > 0 && this.settings.highlights?.[activeFile.path]) {
        this.settings.highlights[activeFile.path] = this.settings.highlights[activeFile.path].filter(h => !idsToRemove.has(h.id));
        await this.saveSettings();
      }
    }
    sel.removeAllRanges();
  }

  openNativeHighlightrMenu(evt) {
    const hl = this.app.plugins?.plugins?.['highlightr-plugin'];
    const colors = hl?.settings?.highlighterColors || {
      'Yellow': '#fff3a3', 'Pink': '#ff94b8', 'Blue': '#94d2ff', 'Green': '#a8f0b8', 'Purple': '#d5b8ff'
    };
    const m = new Menu();
    Object.entries(colors).forEach(([name, hex]) => {
      m.addItem(item => {
        item.setTitle(name).setIcon('highlighter').onClick(() => this.paintSelectionWithColor(hex));
      });
    });
    m.addSeparator();
    m.addItem(item => {
      item.setTitle('🧹 Убрать выделение').setIcon('eraser').onClick(() => this.erasePaintedHighlight());
    });
    m.showAtMouseEvent(evt);
  }


  restorePageHighlights() {
    if (window.__arScrollBusy && window.__arScrollBusy()) return;
    const file = this.app.workspace.getActiveFile();
    const map = this.settings.highlights || {};
    if (!file) return;
    const fLow = file.path.toLowerCase();
    const nLow = file.name.toLowerCase();
    const hit = Object.keys(map).find(k => k.toLowerCase() === fLow)
      || Object.keys(map).find(k => k.toLowerCase().endsWith('/' + nLow));
    if (!hit || !map[hit]) return;
    const list = map[hit];
    document.querySelectorAll('.page, .ar-content').forEach(pageEl => {
      const pNum = pageEl.dataset?.pageNumber || '1';
      list.filter(h => h.page === pNum && h.rects).forEach(h => this.renderHighlightItem(pageEl, h));
    });
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  async ensureFolder(folderPath) {
    if (!folderPath) return;
    const exists = this.app.vault.getAllLoadedFiles().some(f => f.path.toLowerCase() === folderPath.toLowerCase());
    if (!exists) {
      try { await this.app.vault.createFolder(folderPath); } catch (e) {}
    }
  }

  getSelectionLocation(bookFile) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return { page: null, snippet: '' };
    const snippet = sel.toString().trim().slice(0, 60);
    if (bookFile.extension.toLowerCase() === 'pdf') {
      let node = sel.anchorNode;
      while (node && node !== document.body) {
        if (node.dataset && node.dataset.pageNumber) return { page: node.dataset.pageNumber, snippet };
        node = node.parentElement;
      }
      const pageInput = document.querySelector('.pdf-page-input, input[type="number"]');
      if (pageInput && pageInput.value) return { page: pageInput.value, snippet };
    }
    return { page: null, snippet };
  }
  async highlightText(color, bookPath, rawText) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const range = sel.getRangeAt(0);
      const span = document.createElement('mark');
      span.className = 'ar-user-highlight';
      span.style.backgroundColor = color;
      span.style.borderRadius = '4px';
      span.style.padding = '1px 2px';
      try { range.surroundContents(span); sel.removeAllRanges(); } catch (e) {}
    }
    if (!this.settings.highlights) this.settings.highlights = {};
    if (!this.settings.highlights[bookPath]) this.settings.highlights[bookPath] = [];
    const clean = rawText.trim();
    if (clean && !this.settings.highlights[bookPath].some(h => h.text === clean)) {
      this.settings.highlights[bookPath].push({ text: clean, color });
      await this.saveSettings();
    }
  }

  applySavedHighlights(container, bookPath) {
    const list = this.settings.highlights?.[bookPath];
    if (!list || !list.length || !container) return;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) {
      if (n.parentElement && !n.parentElement.closest('mark.ar-user-highlight')) nodes.push(n);
    }
    for (const tNode of nodes) {
      const val = tNode.nodeValue;
      for (const item of list) {
        const needle = item.text.slice(0, 80);
        const idx = val.indexOf(needle);
        if (idx !== -1) {
          const span = document.createElement('mark');
          span.className = 'ar-user-highlight';
          span.style.backgroundColor = item.color;
          span.style.borderRadius = '4px';
          span.style.padding = '1px 2px';
          const parent = tNode.parentNode;
          parent.insertBefore(document.createTextNode(val.slice(0, idx)), tNode);
          span.textContent = val.slice(idx, idx + needle.length);
          parent.insertBefore(span, tNode);
          parent.insertBefore(document.createTextNode(val.slice(idx + needle.length)), tNode);
          parent.removeChild(tNode);
          break;
        }
      }
    }
  }

  appendReaderMenu(evt, selection, bookFile) {
    const menu = new Menu();

    menu.addItem((item) => item.setTitle('✦ Создать заметку из выделенного').setIcon('file-plus').onClick(() => {
      this.highlightText('rgba(212, 163, 89, 0.38)', bookFile.path, selection);
      new ExtractModal(this.app, this, selection, bookFile, 'note').open();
    }));

    const templates = this.app.vault.getMarkdownFiles()
      .filter(f => f.path.toLowerCase().startsWith(this.settings.templatesFolder.toLowerCase() + '/'));

    if (templates.length > 0) {
      menu.addItem((item) => {
        item.setTitle('✦ Создать по шаблону...').setIcon('layout-template');
        const sub = item.setSubmenu();
        templates.forEach(tpl => sub.addItem(s => s.setTitle(tpl.basename).onClick(() => {
          this.highlightText('rgba(212, 163, 89, 0.38)', bookFile.path, selection);
          new ExtractModal(this.app, this, selection, bookFile, 'template', tpl).open();
        })));
      });
    }

    menu.addItem((item) => item.setTitle('✦ Отправить на Canvas (со связью)').setIcon('layout-dashboard')
      .onClick(() => new ExtractModal(this.app, this, selection, bookFile, 'canvas').open()));

    menu.addItem((item) => item.setTitle('✦ Отправить в Excalidraw').setIcon('pencil')
      .onClick(() => new ExtractModal(this.app, this, selection, bookFile, 'excalidraw').open()));

    menu.addItem((item) => item.setTitle('🖍 Highlightr').setIcon('highlighter')
      .onClick(() => this.openNativeHighlightrMenu(evt)));
    menu.addSeparator();
    menu.addItem((item) => item.setTitle('Копировать').setIcon('copy').onClick(() => navigator.clipboard.writeText(selection)));

    evt.preventDefault();
    evt.stopPropagation();
    menu.showAtMouseEvent(evt);
  }

  toggleFullscreen(forceState) {
    const isZen = forceState !== undefined ? forceState : !document.body.classList.contains('ar-zen-mode');
    document.body.classList.toggle('ar-zen-mode', isZen);
    if (isZen) { this.app.workspace.leftSplit?.collapse(); this.app.workspace.rightSplit?.collapse(); }
    document.querySelectorAll('.ar-reader-container').forEach(el => el.classList.toggle('ar-fullscreen-active', isZen));
    let exitBtn = document.querySelector('.ar-exit-fs-btn');
    if (isZen && !exitBtn) {
      exitBtn = document.body.createEl('button', { cls: 'ar-btn ar-exit-fs-btn', text: '✕ Выйти (Esc)' });
      exitBtn.onclick = () => this.toggleFullscreen(false);
    } else if (!isZen && exitBtn) exitBtn.remove();
  }
}
class ExtractModal extends Modal {
  constructor(app, plugin, quote, bookFile, mode, templateFile = null) {
    super(app);
    this.plugin = plugin;
    this.quote = quote;
    this.bookFile = bookFile;
    this.mode = mode;
    this.templateFile = templateFile;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('ar-modal');

    const titles = {
      note: 'Новая заметка из книги',
      template: `Заметка по шаблону: ${this.templateFile?.basename || ''}`,
      canvas: 'Вынести на холст Canvas',
      excalidraw: 'Вынести в Excalidraw'
    };
    contentEl.createEl('h2', { text: titles[this.mode] || 'Вынос фрагмента' });
    contentEl.createEl('div', { cls: 'ar-quote-preview', text: `«${this.quote}»` });

    const cleanWords = this.quote.replace(/[^а-яА-ЯёЁa-zA-Z0-9\s-]/g, '').trim().split(/\s+/).slice(0, 6).join(' ');
    const defaultTitle = cleanWords ? cleanWords.charAt(0).toUpperCase() + cleanWords.slice(1) : 'Заметка из книги';
    let noteTitle = defaultTitle;
    let thought = '';
    let selectedTarget = '';

    if (this.mode === 'note' || this.mode === 'template') {
      const titleField = contentEl.createDiv({ cls: 'ar-field' });
      titleField.createEl('label', { text: 'Название заметки' });
      const titleInput = titleField.createEl('input', { type: 'text', value: defaultTitle });
      titleInput.oninput = (e) => { noteTitle = e.target.value.trim(); };
    } else {
      const ext = this.mode === 'canvas' ? '.canvas' : '.excalidraw.md';
      const files = this.app.vault.getFiles().filter(f => f.path.endsWith(ext));
      const targetField = contentEl.createDiv({ cls: 'ar-field' });
      targetField.createEl('label', { text: `Файл (${ext})` });
      const targetInput = targetField.createEl('input', {
        type: 'text',
        value: files[0] ? files[0].path : `${this.bookFile.basename}${ext}`
      });
      selectedTarget = targetInput.value;
      targetInput.oninput = (e) => { selectedTarget = e.target.value.trim(); };
    }

    const thoughtField = contentEl.createDiv({ cls: 'ar-field' });
    thoughtField.createEl('label', { text: 'Ваша мысль' });
    const thoughtArea = thoughtField.createEl('textarea', { rows: 3, placeholder: 'Запишите идею...' });
    thoughtArea.oninput = (e) => { thought = e.target.value; };

    const actions = contentEl.createDiv({ cls: 'ar-modal-actions' });
    const cancelBtn = actions.createEl('button', { cls: 'ar-btn', text: 'Отмена' });
    cancelBtn.onclick = () => this.close();

    const saveBtn = actions.createEl('button', { cls: 'mod-cta', text: 'Создать и связать' });
    saveBtn.onclick = async () => {
      try {
        saveBtn.disabled = true;
        await this.executeSave(noteTitle || defaultTitle, thought, selectedTarget);
        this.close();
      } catch (err) {
        new Notice('Ошибка: ' + err.message);
        saveBtn.disabled = false;
      }
    };
  }
  async executeSave(noteTitle, thought, selectedTarget) {
    const bookLink = `[[${this.bookFile.path}|${this.bookFile.basename}]]`;
    const loc = this.plugin.getSelectionLocation(this.bookFile);
    const encodedPath = encodeURI(this.bookFile.path);

    const hubNote = this.app.vault.getMarkdownFiles().find(
      f => f.basename.toLowerCase() === this.plugin.settings.hubNoteName.toLowerCase()
    );
    if (hubNote) {
      const hubText = await this.app.vault.read(hubNote);
      if (!hubText.includes(this.bookFile.path)) await this.app.vault.append(hubNote, `\n- ${bookLink}`);
    }

    const jumpLink = loc.page
      ? `[📍 Вернуться в книгу (стр. ${loc.page})](${encodedPath}#page=${loc.page})`
      : `[📍 Вернуться в книгу](${encodedPath})`;

    if (this.mode === 'note' || this.mode === 'template') {
      await this.plugin.ensureFolder(this.plugin.settings.notesFolder);
      const safeName = noteTitle.replace(/[\\/:*?"<>|]/g, '').trim() || 'Заметка из книги';
      let filePath = `${this.plugin.settings.notesFolder}/${safeName}.md`;
      let counter = 2;
      while (this.app.vault.getAbstractFileByPath(filePath)) {
        filePath = `${this.plugin.settings.notesFolder}/${safeName} ${counter}.md`;
        counter++;
      }

      let body = `---\nbook: "${bookLink}"\n---\n\n> [!quote] ${bookLink}\n> ${this.quote}\n\n${thought ? thought + '\n\n' : ''}---\n${jumpLink}\n`;
      if (this.mode === 'template' && this.templateFile) {
        const tplText = await this.app.vault.read(this.templateFile);
        body = tplText.replace(/\{\{quote\}\}/g, this.quote).replace(/\{\{book\}\}/g, bookLink)
          .replace(/\{\{thought\}\}/g, thought || '').replace(/\{\{jump\}\}/g, jumpLink);
        if (!body.includes(jumpLink)) body += `\n\n---\n${jumpLink}`;
      }

      const created = await this.app.vault.create(filePath, body);
      new Notice(`Заметка «${created.basename}» создана!`);
    } else if (this.mode === 'canvas') {
      const path = selectedTarget.endsWith('.canvas') ? selectedTarget : `${selectedTarget}.canvas`;
      let file = this.app.vault.getAbstractFileByPath(path);
      let data = { nodes: [], edges: [] };
      if (file) { try { data = JSON.parse(await this.app.vault.read(file)); } catch (e) {} }
      else { file = await this.app.vault.create(path, JSON.stringify(data, null, 2)); }

      let hubNode = data.nodes.find(n => n.type === 'file' && n.file === this.bookFile.path);
      if (!hubNode) {
        hubNode = { id: 'hub-' + Date.now(), type: 'file', file: this.bookFile.path, x: 0, y: 0, width: 320, height: 180 };
        data.nodes.push(hubNode);
      }
      const newNode = {
        id: 'node-' + (Date.now() + 1), type: 'text',
        text: `> ${this.quote}\n\n${thought || ''}`.trim(),
        x: hubNode.x + 420, y: hubNode.y + (data.nodes.length * 60) - 120, width: 340, height: 180
      };
      data.nodes.push(newNode);
      data.edges.push({ id: 'edge-' + (Date.now() + 2), fromNode: hubNode.id, fromSide: 'right', toNode: newNode.id, toSide: 'left' });
      await this.app.vault.modify(file, JSON.stringify(data, null, 2));
      new Notice(`Добавлено на ${path}`);
    } else if (this.mode === 'excalidraw') {
      const path = selectedTarget.endsWith('.excalidraw.md') ? selectedTarget : `${selectedTarget}.excalidraw.md`;
      let file = this.app.vault.getAbstractFileByPath(path);
      const block = `\n\n### Цитата из ${bookLink}\n> ${this.quote}\n${thought ? '\n' + thought : ''}\n`;
      if (file) await this.app.vault.append(file, block);
      else await this.app.vault.create(path, `---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n${block}`);
      new Notice(`Добавлено в ${path}`);
    }
  }
}

class ArchivalReaderView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.file = null; }
  getViewType() { return VIEW_TYPE_READER; }
  getDisplayText() { return this.file ? this.file.basename : 'Archival Reader'; }
  getIcon() { return 'book-open'; }

  async onLoadFile(file) {
    this.file = file;
    const root = this.contentEl;
    root.empty();
    const wrap = root.createDiv({ cls: `ar-reader-container ar-theme-${this.plugin.settings.theme}` });
    wrap.style.setProperty('--ar-font-size', `${this.plugin.settings.fontSize}px`);

    const toolbar = wrap.createDiv({ cls: 'ar-toolbar' });
    const leftGrp = toolbar.createDiv({ cls: 'ar-toolbar-group' });
    const tocBtn = leftGrp.createEl('button', { cls: 'ar-btn', text: '☰ Оглавление' });
    leftGrp.createEl('span', { cls: 'ar-title', text: this.file.basename });

    const rightGrp = toolbar.createDiv({ cls: 'ar-toolbar-group' });
    const fontDown = rightGrp.createEl('button', { cls: 'ar-btn', text: 'A-' });
    const fontUp = rightGrp.createEl('button', { cls: 'ar-btn', text: 'A+' });
    const themeBtn = rightGrp.createEl('button', { cls: 'ar-btn', text: '◐ Фон' });
    const fsBtn = rightGrp.createEl('button', { cls: 'ar-btn', text: '⛶ На весь экран' });

    const body = wrap.createDiv({ cls: 'ar-body' });
    const tocEl = body.createDiv({ cls: 'ar-toc ar-hidden' });
    const scrollArea = body.createDiv({ cls: 'ar-scroll-area' });
    const contentArea = scrollArea.createDiv({ cls: 'ar-content' });
    const progress = wrap.createDiv({ cls: 'ar-progress-bar' });

    tocBtn.onclick = () => tocEl.toggleClass('ar-hidden', !tocEl.hasClass('ar-hidden'));
    fsBtn.onclick = () => this.plugin.toggleFullscreen(true);
    fontDown.onclick = async () => { this.plugin.settings.fontSize = Math.max(14, this.plugin.settings.fontSize - 1); wrap.style.setProperty('--ar-font-size', `${this.plugin.settings.fontSize}px`); this.plugin.saveSettings(); };
    fontUp.onclick = async () => { this.plugin.settings.fontSize = Math.min(28, this.plugin.settings.fontSize + 1); wrap.style.setProperty('--ar-font-size', `${this.plugin.settings.fontSize}px`); this.plugin.saveSettings(); };
    themeBtn.onclick = async () => { const o = ['archival', 'light', 'dark']; const n = o[(o.indexOf(this.plugin.settings.theme) + 1) % o.length]; wrap.removeClass(`ar-theme-${this.plugin.settings.theme}`); this.plugin.settings.theme = n; wrap.addClass(`ar-theme-${n}`); this.plugin.saveSettings(); };

    const buf = await this.app.vault.readBinary(this.file);
    if (this.file.extension.toLowerCase() === 'fb2') {
      let text = new TextDecoder('utf-8').decode(buf);
      if (/windows-1251/i.test(text)) text = new TextDecoder('windows-1251').decode(buf);
      const doc = new DOMParser().parseFromString(text, 'text/xml');
      doc.querySelectorAll('body section').forEach(sec => {
        const title = sec.querySelector(':scope > title');
        if (title) {
          const h = contentArea.createEl('h2', { text: title.textContent.trim() });
          const item = tocEl.createDiv({ cls: 'ar-toc-item', text: title.textContent.trim() });
          item.onclick = () => h.scrollIntoView({ behavior: 'smooth' });
        }
        sec.querySelectorAll(':scope > p').forEach(p => contentArea.createEl('p', { text: p.textContent }));
      });
    }

    this.plugin.applySavedHighlights(contentArea, this.file.path);
    const savedPos = this.plugin.settings.positions[this.file.path] || 0;
    setTimeout(() => { scrollArea.scrollTop = savedPos; }, 60);
    let arSaveTimer = null;
    scrollArea.onscroll = () => {
      const max = scrollArea.scrollHeight - scrollArea.clientHeight;
      progress.style.width = `${max > 0 ? Math.min(100, (scrollArea.scrollTop / max) * 100) : 0}%`;
      clearTimeout(arSaveTimer);
      arSaveTimer = setTimeout(() => {
        this.plugin.settings.positions[this.file.path] = scrollArea.scrollTop;
        if (this.plugin.saveSettings) this.plugin.saveSettings();
      }, 300);

    };
  }
}

class ArchivalReaderSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'Настройки Archival Reader' });
    new Setting(containerEl).setName('Папка библиотеки').addText(t => t.setValue(this.plugin.settings.libraryFolder).onChange(async v => { this.plugin.settings.libraryFolder = v.trim(); this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Главная заметка-полка').addText(t => t.setValue(this.plugin.settings.hubNoteName).onChange(async v => { this.plugin.settings.hubNoteName = v.trim(); this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Папка для цитат и идей').addText(t => t.setValue(this.plugin.settings.notesFolder).onChange(async v => { this.plugin.settings.notesFolder = v.trim(); this.plugin.saveSettings(); }));
    new Setting(containerEl).setName('Папка с шаблонами').addText(t => t.setValue(this.plugin.settings.templatesFolder).onChange(async v => { this.plugin.settings.templatesFolder = v.trim(); this.plugin.saveSettings(); }));
  }
}

module.exports = ArchivalReaderPlugin;

;(function setupMobileSelectionButton() {
  let bar = null;
  let lastRange = null;
  const ensureBar = () => {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.className = 'archival-mobile-fab';
    const act = document.createElement('button');
    act.type = 'button';
    act.textContent = 'В граф / Highlightr';
    act.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sel = window.getSelection();
      if (lastRange && sel && sel.rangeCount === 0) {
        sel.removeAllRanges();
        sel.addRange(lastRange);
      }
      const node = lastRange ? lastRange.commonAncestorContainer : document.body;
      const target = node.nodeType === 1 ? node : (node.parentElement || document.body);
      target.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(window.innerWidth / 2),
        clientY: 140
      }));
    });
    bar.appendChild(act);
    document.body.appendChild(bar);
    return bar;
  };
  const syncBar = () => {
    if (!document.body.classList.contains('is-mobile')) {
      if (bar) bar.style.display = 'none';
      return;
    }
    const sel = window.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if (text.length >= 2 && sel.rangeCount > 0) {
      lastRange = sel.getRangeAt(0).cloneRange();
      ensureBar().style.display = 'flex';
    } else if (bar) {
      bar.style.display = 'none';
    }
  };
  document.addEventListener('selectionchange', syncBar);
  document.addEventListener('touchend', () => setTimeout(syncBar, 80), { passive: true });
})();

;(function guardMobilePdfScroll() {
  let busyUntil = 0;
  const markBusy = () => { busyUntil = Date.now() + 450; };
  document.addEventListener('touchmove', markBusy, { passive: true, capture: true });
  document.addEventListener('scroll', markBusy, { passive: true, capture: true });
  const proto = Object.getOwnPropertyNames(window);
  window.__arScrollBusy = () => Date.now() < busyUntil;
})();

;(function setupSharedHighlightsSync() {
  const SYNC_PATH = 'Цитаты и идеи/archival-highlights.md';
  const norm = (s) => String(s || '').toLowerCase();
  const itemKey = (h) => h.id || (String(h.page || '') + '|' + String(h.text || '').slice(0, 40));

  const mergeMaps = (base, incoming) => {
    const out = Object.assign({}, base || {});
    Object.keys(incoming || {}).forEach((bookPath) => {
      const targetKey = Object.keys(out).find((k) => norm(k) === norm(bookPath)) || bookPath;
      const seen = new Set((out[targetKey] || []).map(itemKey));
      const merged = (out[targetKey] || []).slice();
      (incoming[bookPath] || []).forEach((h) => {
        const k = itemKey(h);
        if (!seen.has(k)) {
          seen.add(k);
          merged.push(h);
        }
      });
      out[targetKey] = merged;
    });
    return out;
  };
  window.__arSyncHelpers = { SYNC_PATH, norm, mergeMaps };
})();

;(function bindSharedHighlightsIO() {
  const getPlugin = () => window.app?.plugins?.plugins?.['archival-reader'];
  let writing = false;

  const parseNote = (raw) => {
    const s = String(raw || '');
    const start = s.indexOf('```json');
    if (start === -1) return null;
    const bodyStart = s.indexOf('\n', start);
    const end = s.indexOf('```', bodyStart + 1);
    if (bodyStart === -1 || end === -1) return null;
    try { return JSON.parse(s.slice(bodyStart + 1, end).trim()); } catch (e) { return null; }
  };

  const pullFromVault = async () => {
    const pl = getPlugin();
    const hp = window.__arSyncHelpers;
    if (!pl || !hp || writing) return;
    const file = window.app.vault.getAbstractFileByPath(hp.SYNC_PATH);
    if (!file) return;
    const parsed = parseNote(await window.app.vault.read(file));
    if (!parsed) return;
    pl.settings = pl.settings || {};
    pl.settings.highlights = hp.mergeMaps(pl.settings.highlights, parsed);
    if (pl.restorePageHighlights) pl.restorePageHighlights();
  };

  const pushToVault = async () => {
    const pl = getPlugin();
    const hp = window.__arSyncHelpers;
    if (!pl || !hp || writing) return;
    writing = true;
    try {
      const payload = JSON.stringify(pl.settings?.highlights || {}, null, 2);
      const body = '# Хайлайты Archival Reader\n\n```json\n' + payload + '\n```\n';
      const existing = window.app.vault.getAbstractFileByPath(hp.SYNC_PATH);
      if (existing) await window.app.vault.modify(existing, body);
      else await window.app.vault.create(hp.SYNC_PATH, body);
    } finally {
      setTimeout(() => { writing = false; }, 400);
    }
  };

  const timer = setInterval(() => {
    const pl = getPlugin();
    if (!pl || pl.__arVaultSynced) return;
    pl.__arVaultSynced = true;
    const origSave = pl.saveData.bind(pl);
    pl.saveData = async (data) => {
      await origSave(data);
      await pushToVault();
    };
    window.app.vault.on('modify', (f) => {
      if (f && f.path === window.__arSyncHelpers.SYNC_PATH) pullFromVault();
    });
    pullFromVault().then(() => pushToVault());
    clearInterval(timer);
  }, 500);
})();
