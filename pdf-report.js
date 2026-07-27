'use strict';

/**
 * Aithereal Nutrition — PDF statement generator.
 *
 * Produces a multi-page, bank-statement style PDF of every logged record in a
 * date range: cover summary, period totals against targets, monthly and weekly
 * cycles, a full daily ledger of food entries, hydration, check-ins, a food
 * spending ledger with a running total, food frequency, observations, and an
 * appendix of targets and data completeness.
 *
 * Depends on jsPDF + jsPDF-AutoTable, loaded on demand from optional local files or pinned CDN fallbacks.
 */
(function () {
  const PDF_LIBRARY_CACHE = 'aithereal-pdf-libraries-v2';

  // The repository can optionally contain local copies in ./vendor/. If they
  // are absent, use pinned CDN copies, then keep those copies in Cache Storage
  // so later statements can still be generated offline on this device.
  const PDF_LIBRARIES = [
    {
      name: 'jsPDF',
      sources: [
        './vendor/jspdf.umd.min.js',
        'https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js',
        'https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js'
      ],
      ready: () => Boolean(window.jspdf && window.jspdf.jsPDF)
    }
  ];

  /* ---------------------------------------------------------------- layout */

  const PAGE = { width: 612, height: 792 };
  const MARGIN = 42;
  const CONTENT_WIDTH = PAGE.width - MARGIN * 2;
  const HEADER_SPACE = 64;
  const FOOTER_SPACE = 52;
  const BODY_BOTTOM = PAGE.height - FOOTER_SPACE;

  const INK = [19, 32, 29];
  const ACCENT = [20, 124, 99];
  const ACCENT_DEEP = [10, 74, 59];
  const ACCENT_SOFT = [231, 244, 239];
  const MUTED = [96, 116, 110];
  const LINE = [214, 228, 223];
  const ALT_ROW = [246, 251, 249];
  const DANGER = [173, 55, 51];
  const WHITE = [255, 255, 255];

  /* --------------------------------------------------------------- helpers */

  let loaderPromise = null;

  function cacheAvailable() {
    return typeof window !== 'undefined' && 'caches' in window;
  }

  async function cachedScript(source) {
    if (!cacheAvailable()) return null;
    try {
      const cache = await caches.open(PDF_LIBRARY_CACHE);
      const response = await cache.match(source);
      return response ? await response.text() : null;
    } catch (error) {
      console.warn('Could not read the cached PDF library', error);
      return null;
    }
  }

  async function fetchAndCacheScript(source) {
    const response = await fetch(source, {
      mode: source.startsWith('http') ? 'cors' : 'same-origin',
      cache: 'no-store',
      credentials: source.startsWith('http') ? 'omit' : 'same-origin'
    });
    if (!response.ok) throw new Error(`${source} returned HTTP ${response.status}`);
    const text = await response.clone().text();
    if (cacheAvailable()) {
      try {
        const cache = await caches.open(PDF_LIBRARY_CACHE);
        await cache.put(source, response);
      } catch (error) {
        // PDF generation still works if the browser refuses to cache a CDN file.
        console.warn('Could not cache a PDF library for offline use', error);
      }
    }
    return text;
  }

  function executeScriptText(text, label) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([`${text}\n//# sourceURL=${label}`], { type: 'text/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const script = document.createElement('script');
      script.src = blobUrl;
      script.dataset.statementLib = label;
      script.onload = () => {
        URL.revokeObjectURL(blobUrl);
        resolve();
      };
      script.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        script.remove();
        reject(new Error(`Could not execute ${label}`));
      };
      document.head.appendChild(script);
    });
  }

  function loadExternalScript(source) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = source;
      script.crossOrigin = 'anonymous';
      script.dataset.statementLib = source;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error(`Could not load ${source}`));
      };
      document.head.appendChild(script);
    });
  }

  async function tryLibrarySource(source) {
    let text = await cachedScript(source);
    if (!text) {
      try {
        text = await fetchAndCacheScript(source);
      } catch (fetchError) {
        // Classic script loading can succeed when a browser blocks fetch CORS.
        if (source.startsWith('http')) {
          await loadExternalScript(source);
          return;
        }
        throw fetchError;
      }
    }
    await executeScriptText(text, source);
  }

  async function loadLibrary(library) {
    if (library.ready()) return;
    const failures = [];
    for (const source of library.sources) {
      try {
        await tryLibrarySource(source);
        if (library.ready()) return;
        failures.push(`${source}: loaded but did not initialize`);
      } catch (error) {
        failures.push(`${source}: ${error.message || error}`);
      }
    }
    console.error(`${library.name} loading failures`, failures);
    throw new Error(
      `Could not load ${library.name}. Connect to the internet once, reopen the app, and try again.`
    );
  }

  async function load() {
    if (isReady()) return true;
    if (!loaderPromise) {
      loaderPromise = (async () => {
        for (const library of PDF_LIBRARIES) await loadLibrary(library);
      })().catch((error) => {
        loaderPromise = null;
        throw error;
      });
    }
    await loaderPromise;
    return true;
  }

  function isReady() {
    return PDF_LIBRARIES.every((library) => library.ready());
  }


  // jsPDF's built-in fonts use WinAnsi encoding. Strip anything it cannot draw
  // (emoji, CJK, arrows) so food names never render as blank boxes.
  function safeText(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/\s+/g, ' ')
      .replace(/[^\x20-\x7E\u00A0-\u00FF\u2018\u2019\u201C\u201D\u2013\u2014\u2022\u00B7]/g, '')
      .trim();
  }

  function parseLocalDate(iso) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function localDateISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function addDays(iso, amount) {
    const date = parseLocalDate(iso);
    date.setDate(date.getDate() + amount);
    return localDateISO(date);
  }

  function fmtDate(iso, options) {
    return new Intl.DateTimeFormat('en-US', options || { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(parseLocalDate(iso));
  }

  function daysBetween(fromIso, toIso) {
    return Math.round((parseLocalDate(toIso) - parseLocalDate(fromIso)) / 86400000) + 1;
  }

  function money(value) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(value) || 0);
  }

  function num(value, places = 0) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '';
    return new Intl.NumberFormat('en-US', { minimumFractionDigits: places, maximumFractionDigits: places }).format(Number(value));
  }

  function round(value, places = 1) {
    const power = 10 ** places;
    return Math.round((Number(value) + Number.EPSILON) * power) / power;
  }

  function entryTotals(entry) {
    const quantity = Number(entry.quantity) || 1;
    const totals = {};
    ['calories', 'protein', 'carbs', 'fat', 'fiber', 'caffeine', 'cost'].forEach((field) => {
      const raw = entry[field];
      totals[field] = raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw))
        ? null
        : Number(raw) * quantity;
    });
    return totals;
  }

  const METRICS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'caffeine', 'cost'];

  function summarize(entries) {
    const summary = { count: entries.length, impulseCost: 0, known: {} };
    METRICS.forEach((field) => { summary[field] = 0; summary.known[field] = 0; });
    entries.forEach((entry) => {
      const totals = entryTotals(entry);
      METRICS.forEach((field) => {
        if (totals[field] !== null) { summary[field] += totals[field]; summary.known[field] += 1; }
      });
      if (entry.planningStatus === 'Impulse purchase' && totals.cost !== null) summary.impulseCost += totals.cost;
    });
    return summary;
  }

  const PLANNING_SHORT = {
    'Planned': 'Planned',
    'Unplanned but reasonable': 'Unplanned',
    'Convenience purchase': 'Convenience',
    'Craving-driven': 'Craving',
    'Emotional eating': 'Emotional',
    'Social eating': 'Social',
    'Impulse purchase': 'Impulse',
    'Unsure': 'Unsure'
  };

  /* ------------------------------------------------------------- the report */

  class Statement {
    constructor(doc, meta) {
      this.doc = doc;
      this.meta = meta;
      this.y = MARGIN;
      this.contents = [];
      this.currentSection = '';
    }

    get page() { return this.doc.internal.getCurrentPageInfo().pageNumber; }

    newPage() {
      this.doc.addPage();
      this.y = HEADER_SPACE;
    }

    space(height) {
      if (this.y + height > BODY_BOTTOM) this.newPage();
    }

    setFont(size, weight = 'normal', color = INK) {
      this.doc.setFont('helvetica', weight);
      this.doc.setFontSize(size);
      this.doc.setTextColor(...color);
    }

    /** Section opener. Records a contents-page entry. */
    section(eyebrow, title, blurb) {
      this.newPage();
      this.currentSection = title;
      this.contents.push({ title, page: this.page });

      this.setFont(7.5, 'bold', ACCENT);
      this.doc.text(safeText(eyebrow).toUpperCase(), MARGIN, this.y, { charSpace: 1.4 });
      this.y += 16;
      this.setFont(17, 'bold', INK);
      this.doc.text(safeText(title), MARGIN, this.y);
      this.y += 8;
      this.doc.setDrawColor(...ACCENT);
      this.doc.setLineWidth(1.6);
      this.doc.line(MARGIN, this.y, MARGIN + 46, this.y);
      this.y += 14;
      if (blurb) {
        this.setFont(8.5, 'normal', MUTED);
        const lines = this.doc.splitTextToSize(safeText(blurb), CONTENT_WIDTH);
        this.doc.text(lines, MARGIN, this.y);
        this.y += lines.length * 11 + 6;
      }
    }

    subheading(text) {
      this.space(40);
      this.setFont(10.5, 'bold', INK);
      this.doc.text(safeText(text), MARGIN, this.y + 4);
      this.y += 16;
    }

    paragraph(text, size = 8.5, color = MUTED) {
      const lines = this.doc.splitTextToSize(safeText(text), CONTENT_WIDTH);
      this.space(lines.length * (size + 3) + 6);
      this.setFont(size, 'normal', color);
      this.doc.text(lines, MARGIN, this.y + size);
      this.y += lines.length * (size + 3) + 6;
    }

    table(config) {
      const doc = this.doc;
      const tableWidth = Number(config.tableWidth) || CONTENT_WIDTH;
      const headRows = Array.isArray(config.head) ? config.head : [];
      const bodyRows = Array.isArray(config.body) ? config.body : [];
      const allRows = [...headRows, ...bodyRows];

      const spanCount = (row) => (Array.isArray(row) ? row : []).reduce((sum, cell) => {
        const span = cell && typeof cell === 'object' && !Array.isArray(cell) ? Number(cell.colSpan) || 1 : 1;
        return sum + Math.max(1, span);
      }, 0);
      const columnCount = Math.max(1, ...allRows.map(spanCount));
      const columnStyles = config.columnStyles || {};
      const widths = Array(columnCount).fill(null);
      let fixedTotal = 0;
      let flexibleCount = 0;

      for (let index = 0; index < columnCount; index += 1) {
        const requested = Number(columnStyles[index] && columnStyles[index].cellWidth);
        if (Number.isFinite(requested) && requested > 0) {
          widths[index] = requested;
          fixedTotal += requested;
        } else {
          flexibleCount += 1;
        }
      }

      if (flexibleCount > 0) {
        const flexibleWidth = Math.max(18, (tableWidth - fixedTotal) / flexibleCount);
        for (let index = 0; index < columnCount; index += 1) {
          if (widths[index] === null) widths[index] = flexibleWidth;
        }
      }

      const widthTotal = widths.reduce((sum, width) => sum + width, 0);
      if (widthTotal > 0 && Math.abs(widthTotal - tableWidth) > 0.5) {
        const factor = tableWidth / widthTotal;
        for (let index = 0; index < widths.length; index += 1) widths[index] *= factor;
      }

      const baseStyles = Object.assign({
        font: 'helvetica',
        fontSize: 8,
        fontStyle: 'normal',
        textColor: INK,
        lineColor: LINE,
        lineWidth: 0.4,
        cellPadding: { top: 4, bottom: 4, left: 5, right: 5 },
        halign: 'left',
        valign: 'top'
      }, config.styles || {});
      const headStyles = Object.assign({
        fillColor: ACCENT,
        textColor: WHITE,
        fontStyle: 'bold',
        fontSize: 7.6,
        cellPadding: { top: 5, bottom: 5, left: 5, right: 5 }
      }, config.headStyles || {});
      const alternateStyles = config.alternateRowStyles === undefined
        ? { fillColor: ALT_ROW }
        : (config.alternateRowStyles || {});

      const normalizePadding = (padding) => {
        if (Number.isFinite(Number(padding))) {
          const value = Number(padding);
          return { top: value, bottom: value, left: value, right: value };
        }
        const source = padding || {};
        return {
          top: Number(source.top) || 0,
          bottom: Number(source.bottom) || 0,
          left: Number(source.left) || 0,
          right: Number(source.right) || 0
        };
      };

      const normalizeCell = (cell) => {
        if (cell && typeof cell === 'object' && !Array.isArray(cell)) {
          return {
            content: cell.content === null || cell.content === undefined ? '' : cell.content,
            colSpan: Math.max(1, Number(cell.colSpan) || 1),
            styles: cell.styles || {}
          };
        }
        return { content: cell === null || cell === undefined ? '' : cell, colSpan: 1, styles: {} };
      };

      const styleFor = (cell, startColumn, isHead, bodyIndex) => {
        const alternating = !isHead && bodyIndex % 2 === 1 ? alternateStyles : {};
        const column = columnStyles[startColumn] || {};
        const style = Object.assign({}, baseStyles, alternating, column, isHead ? headStyles : {}, cell.styles || {});
        style.cellPadding = normalizePadding(style.cellPadding);
        return style;
      };

      const layoutRow = (row, isHead, bodyIndex) => {
        const cells = [];
        let column = 0;
        (Array.isArray(row) ? row : []).forEach((rawCell) => {
          if (column >= columnCount) return;
          const cell = normalizeCell(rawCell);
          const span = Math.min(cell.colSpan, columnCount - column);
          const width = widths.slice(column, column + span).reduce((sum, value) => sum + value, 0);
          const style = styleFor(cell, column, isHead, bodyIndex);
          const available = Math.max(4, width - style.cellPadding.left - style.cellPadding.right);
          doc.setFont(style.font || 'helvetica', style.fontStyle || 'normal');
          doc.setFontSize(Number(style.fontSize) || 8);
          const text = safeText(cell.content);
          const lines = text ? doc.splitTextToSize(text, available) : [''];
          const lineHeight = (Number(style.fontSize) || 8) * 1.22;
          const height = Math.max(lineHeight, lines.length * lineHeight) + style.cellPadding.top + style.cellPadding.bottom;
          cells.push({ cell, column, span, width, style, lines, lineHeight, height });
          column += span;
        });
        while (column < columnCount) {
          const cell = normalizeCell('');
          const width = widths[column];
          const style = styleFor(cell, column, isHead, bodyIndex);
          const lineHeight = (Number(style.fontSize) || 8) * 1.22;
          cells.push({ cell, column, span: 1, width, style, lines: [''], lineHeight, height: lineHeight + style.cellPadding.top + style.cellPadding.bottom });
          column += 1;
        }
        return { cells, height: Math.max(...cells.map((cell) => cell.height), 14) };
      };

      const setColor = (method, color, fallback) => {
        const chosen = Array.isArray(color) ? color : fallback;
        if (Array.isArray(chosen)) doc[method](...chosen);
      };

      let y = Number(config.startY);
      if (!Number.isFinite(y)) y = this.y;
      const left = MARGIN;
      const headerLayouts = headRows.map((row) => layoutRow(row, true, -1));
      const headerHeight = headerLayouts.reduce((sum, layout) => sum + layout.height, 0);

      const drawLayout = (layout) => {
        let x = left;
        layout.cells.forEach((cellLayout) => {
          const { style, width, lines, lineHeight } = cellLayout;
          if (Array.isArray(style.fillColor)) {
            setColor('setFillColor', style.fillColor, WHITE);
            doc.rect(x, y, width, layout.height, 'F');
          }

          const lineWidth = typeof style.lineWidth === 'object'
            ? Number(style.lineWidth.bottom) || 0
            : Number(style.lineWidth) || 0;
          if (lineWidth > 0) {
            setColor('setDrawColor', style.lineColor, LINE);
            doc.setLineWidth(lineWidth);
            doc.line(x, y + layout.height, x + width, y + layout.height);
          }

          doc.setFont(style.font || 'helvetica', style.fontStyle || 'normal');
          doc.setFontSize(Number(style.fontSize) || 8);
          setColor('setTextColor', style.textColor, INK);
          const padding = style.cellPadding;
          const textY = y + padding.top + (Number(style.fontSize) || 8);
          const align = style.halign === 'right' ? 'right' : style.halign === 'center' ? 'center' : 'left';
          const textX = align === 'right'
            ? x + width - padding.right
            : align === 'center'
              ? x + width / 2
              : x + padding.left;
          lines.forEach((line, lineIndex) => {
            doc.text(String(line), textX, textY + lineIndex * lineHeight, { align });
          });
          x += width;
        });
        y += layout.height;
      };

      const drawHeaders = () => {
        headerLayouts.forEach((layout) => drawLayout(layout));
      };

      if (headerHeight && y + headerHeight > BODY_BOTTOM) {
        this.newPage();
        y = this.y;
      }
      drawHeaders();

      bodyRows.forEach((row, bodyIndex) => {
        const layout = layoutRow(row, false, bodyIndex);
        if (y + layout.height > BODY_BOTTOM) {
          this.newPage();
          y = this.y;
          drawHeaders();
        }
        drawLayout(layout);
      });

      this.y = y + 16;
    }

    statTiles(tiles, columns = 3) {
      const gap = 10;
      const width = (CONTENT_WIDTH - gap * (columns - 1)) / columns;
      const height = 62;
      const rows = Math.ceil(tiles.length / columns);
      this.space(rows * (height + gap));
      const top = this.y;
      tiles.forEach((tile, index) => {
        const col = index % columns;
        const row = Math.floor(index / columns);
        const x = MARGIN + col * (width + gap);
        const y = top + row * (height + gap);
        this.doc.setFillColor(...(tile.highlight ? ACCENT_SOFT : WHITE));
        this.doc.setDrawColor(...LINE);
        this.doc.setLineWidth(0.6);
        this.doc.roundedRect(x, y, width, height, 7, 7, 'FD');
        this.setFont(7, 'bold', MUTED);
        this.doc.text(safeText(tile.label).toUpperCase(), x + 10, y + 16, { charSpace: 0.6 });
        this.setFont(tile.value && String(tile.value).length > 11 ? 12.5 : 15, 'bold', tile.tone || INK);
        this.doc.text(safeText(tile.value), x + 10, y + 36);
        if (tile.sub) {
          this.setFont(6.9, 'normal', MUTED);
          const lines = this.doc.splitTextToSize(safeText(tile.sub), width - 20).slice(0, 2);
          this.doc.text(lines, x + 10, y + 48);
        }
      });
      this.y = top + rows * (height + gap) + 6;
    }

    note(text) {
      const lines = this.doc.splitTextToSize(safeText(text), CONTENT_WIDTH - 24);
      const height = lines.length * 10 + 18;
      this.space(height + 8);
      this.doc.setFillColor(...ACCENT_SOFT);
      this.doc.setDrawColor(...ACCENT_SOFT);
      this.doc.roundedRect(MARGIN, this.y, CONTENT_WIDTH, height, 6, 6, 'F');
      this.setFont(7.8, 'normal', ACCENT_DEEP);
      this.doc.text(lines, MARGIN + 12, this.y + 14);
      this.y += height + 12;
    }

    /* -------------------------------------------------------------- cover */

    cover(data) {
      const doc = this.doc;
      doc.setFillColor(...ACCENT);
      doc.roundedRect(MARGIN, MARGIN, CONTENT_WIDTH, 108, 10, 10, 'F');
      this.setFont(7.6, 'bold', WHITE);
      doc.text('AITHEREAL NUTRITION COMMAND CENTER', MARGIN + 22, MARGIN + 30, { charSpace: 1.6 });
      this.setFont(25, 'bold', WHITE);
      doc.text('Nutrition Statement', MARGIN + 22, MARGIN + 62);
      this.setFont(9, 'normal', [214, 240, 232]);
      doc.text(safeText(this.meta.periodLabel), MARGIN + 22, MARGIN + 84);

      this.y = MARGIN + 108 + 22;

      const columnWidth = CONTENT_WIDTH / 3;
      const facts = [
        ['Statement period', this.meta.periodLabel],
        ['Generated', this.meta.generatedLabel],
        this.meta.scopeNote
          ? ['Filter applied to food entries', this.meta.scopeNote]
          : ['Records held on', 'This device only']
      ];
      facts.forEach(([label, value], index) => {
        const x = MARGIN + index * columnWidth;
        this.setFont(6.8, 'bold', MUTED);
        doc.text(safeText(label).toUpperCase(), x, this.y, { charSpace: 0.8 });
        this.setFont(9, 'bold', INK);
        doc.text(doc.splitTextToSize(safeText(value), columnWidth - 12), x, this.y + 14);
      });
      this.y += 42;
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.6);
      doc.line(MARGIN, this.y, PAGE.width - MARGIN, this.y);
      this.y += 20;

      this.setFont(11, 'bold', INK);
      doc.text('Period summary', MARGIN, this.y);
      this.y += 14;
      this.statTiles(data.coverTiles, 4);

      this.y += 4;
      this.setFont(11, 'bold', INK);
      doc.text('In this statement', MARGIN, this.y);
      this.y += 8;
      this.contentsAnchorY = this.y;
    }

    /** Written after the whole document exists, so page numbers are real. */
    fillContents() {
      const doc = this.doc;
      doc.setPage(1);
      const columns = this.contents.length > 6 ? 2 : 1;
      const gap = 26;
      const columnWidth = (CONTENT_WIDTH - gap * (columns - 1)) / columns;
      const perColumn = Math.ceil(this.contents.length / columns);
      this.contents.forEach((item, index) => {
        const column = Math.floor(index / perColumn);
        const row = index % perColumn;
        const left = MARGIN + column * (columnWidth + gap);
        const right = left + columnWidth;
        const y = this.contentsAnchorY + 14 + row * 16;
        if (y > BODY_BOTTOM - 8) return;
        this.setFont(8.4, 'normal', INK);
        const number = `${String(index + 1).padStart(2, '0')}`;
        const pageLabel = String(item.page);
        const pageWidth = doc.getTextWidth(pageLabel);
        doc.setTextColor(...MUTED);
        doc.text(number, left, y);
        doc.setTextColor(...INK);
        const title = safeText(item.title);
        const titleLines = doc.splitTextToSize(title, columnWidth - 22 - pageWidth - 10);
        doc.text(titleLines[0] + (titleLines.length > 1 ? '...' : ''), left + 18, y);
        const titleWidth = doc.getTextWidth(titleLines[0] + (titleLines.length > 1 ? '...' : ''));
        doc.setTextColor(...MUTED);
        doc.text(pageLabel, right - pageWidth, y);
        doc.setDrawColor(...LINE);
        doc.setLineWidth(0.5);
        doc.setLineDashPattern([1, 2.4], 0);
        doc.line(left + 18 + titleWidth + 6, y - 2.5, right - pageWidth - 6, y - 2.5);
        doc.setLineDashPattern([], 0);
      });
    }

    /** Running headers and footers, drawn last so "of N" is correct. */
    finish() {
      const doc = this.doc;
      const total = doc.getNumberOfPages();
      for (let page = 1; page <= total; page += 1) {
        doc.setPage(page);
        if (page > 1) {
          this.setFont(7.2, 'bold', ACCENT);
          doc.text('AITHEREAL NUTRITION STATEMENT', MARGIN, MARGIN - 4, { charSpace: 1.1 });
          this.setFont(7.2, 'normal', MUTED);
          const right = safeText(this.meta.periodLabel);
          doc.text(right, PAGE.width - MARGIN - doc.getTextWidth(right), MARGIN - 4);
          doc.setDrawColor(...LINE);
          doc.setLineWidth(0.6);
          doc.line(MARGIN, MARGIN + 2, PAGE.width - MARGIN, MARGIN + 2);
        }
        doc.setDrawColor(...LINE);
        doc.setLineWidth(0.6);
        doc.line(MARGIN, PAGE.height - 40, PAGE.width - MARGIN, PAGE.height - 40);
        this.setFont(7, 'normal', MUTED);
        doc.text('Personal record. Figures reflect only what was logged.', MARGIN, PAGE.height - 27);
        this.setFont(7.4, 'bold', INK);
        const pageLabel = `Page ${page} of ${total}`;
        doc.text(pageLabel, PAGE.width - MARGIN - doc.getTextWidth(pageLabel), PAGE.height - 27);
      }
    }
  }

  /* -------------------------------------------------------- data assembly */

  function collectRange(state, fromIso, toIso) {
    const entries = state.entries
      .filter((entry) => entry.date >= fromIso && entry.date <= toIso)
      .sort((a, b) => `${a.date}T${a.time || '00:00'}`.localeCompare(`${b.date}T${b.time || '00:00'}`));
    const water = (state.waterEntries || [])
      .filter((item) => item.date >= fromIso && item.date <= toIso)
      .sort((a, b) => `${a.date}T${a.time || '00:00'}`.localeCompare(`${b.date}T${b.time || '00:00'}`));
    const checkins = Object.entries(state.checkins || {})
      .filter(([date]) => date >= fromIso && date <= toIso)
      .sort((a, b) => a[0].localeCompare(b[0]));

    const byDate = new Map();
    entries.forEach((entry) => {
      if (!byDate.has(entry.date)) byDate.set(entry.date, { entries: [], water: 0, checkin: null });
      byDate.get(entry.date).entries.push(entry);
    });
    water.forEach((item) => {
      if (!byDate.has(item.date)) byDate.set(item.date, { entries: [], water: 0, checkin: null });
      byDate.get(item.date).water += Number(item.amount) || 0;
    });
    checkins.forEach(([date, checkin]) => {
      if (!byDate.has(date)) byDate.set(date, { entries: [], water: 0, checkin: null });
      byDate.get(date).checkin = checkin;
    });

    const days = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, bundle]) => ({ date, ...bundle, summary: summarize(bundle.entries) }));

    return { entries, water, checkins, days };
  }

  function resolveBounds(state, from, to) {
    const dates = [
      ...state.entries.map((entry) => entry.date),
      ...(state.waterEntries || []).map((item) => item.date),
      ...Object.keys(state.checkins || {})
    ].filter(Boolean).sort();
    const today = localDateISO(new Date());
    const first = dates[0] || today;
    const last = dates[dates.length - 1] || today;
    const fromIso = from || first;
    const toIso = to || last;
    return fromIso <= toIso ? { fromIso, toIso } : { fromIso: toIso, toIso: fromIso };
  }

  /* ----------------------------------------------------------- the builder */

  function build(options) {
    // History exports pass an already-filtered entry list; everything else
    // reads straight from the stored state.
    const state = options.entries
      ? Object.assign({}, options.state, { entries: options.entries })
      : options.state;
    const settings = state.settings || {};
    const showCalories = !settings.hideCalories;
    const showSpending = settings.showSpending !== false;
    const include = Object.assign(
      { daily: true, notes: true, water: true, checkins: true, spending: true, frequency: true, insights: true },
      options.include || {}
    );
    const { fromIso, toIso } = resolveBounds(state, options.from, options.to);
    const data = collectRange(state, fromIso, toIso);
    const totals = summarize(data.entries);
    const loggedDays = data.days.filter((day) => day.entries.length).length;
    const spanDays = daysBetween(fromIso, toIso);
    const divisor = loggedDays || 1;
    const waterTotal = data.water.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    const waterDays = new Set(data.water.map((item) => item.date)).size || 1;

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'letter', orientation: 'portrait', compress: true });
    doc.setProperties({
      title: `Aithereal Nutrition Statement ${fromIso} to ${toIso}`,
      subject: 'Personal nutrition, hydration and food spending records',
      creator: 'Aithereal Nutrition Command Center'
    });

    const periodLabel = fromIso === toIso
      ? fmtDate(fromIso, { month: 'long', day: 'numeric', year: 'numeric' })
      : `${fmtDate(fromIso, { month: 'short', day: 'numeric', year: 'numeric' })} - ${fmtDate(toIso, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    const now = new Date();
    const generatedLabel = `${new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(now)} at ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(now)}`;

    const report = new Statement(doc, { periodLabel, generatedLabel, scopeNote: safeText(options.scopeNote) });

    /* ------------------------------------------------------------- cover */

    const coverTiles = [
      { label: 'Days logged', value: `${loggedDays} / ${spanDays}`, sub: `${round(loggedDays / spanDays * 100, 0)}% of the period`, highlight: true },
      { label: 'Food entries', value: num(totals.count), sub: `${round(totals.count / divisor, 1)} per logged day` }
    ];
    if (showCalories) {
      coverTiles.push({ label: 'Avg calories', value: `${num(totals.calories / divisor)}`, sub: `Target ${num(settings.targetCalories)} kcal per day`, highlight: true });
    }
    coverTiles.push({ label: 'Avg protein', value: `${num(totals.protein / divisor)} g`, sub: `Target ${num(settings.targetProtein)} g per day` });
    coverTiles.push({ label: 'Avg water', value: `${num(waterTotal / waterDays)} oz`, sub: `Target ${num(settings.targetWater)} oz per day` });
    if (showSpending) {
      coverTiles.push({ label: 'Food spending', value: money(totals.cost), sub: `${money(totals.cost / divisor)} per logged day`, highlight: true });
      coverTiles.push({ label: 'Impulse spending', value: money(totals.impulseCost), sub: totals.cost ? `${round(totals.impulseCost / totals.cost * 100, 0)}% of logged spending` : 'None logged', tone: totals.impulseCost > 0 ? DANGER : INK });
    }
    coverTiles.push({ label: 'Check-ins', value: num(data.checkins.length), sub: data.checkins.length ? 'Days rated' : 'None recorded' });
    report.cover({ coverTiles });

    if (!data.entries.length && !data.water.length && !data.checkins.length) {
      report.section('Statement', 'No records in this period', 'Nothing was logged between these dates. Widen the range and export again.');
      report.fillContents();
      report.finish();
      return finalize(doc, fromIso, toIso);
    }

    /* --------------------------------------------------- period vs targets */

    report.section('Position', 'Period totals against targets', 'Averages use only the days that have at least one logged entry, so a skipped day does not quietly drag an average down.');

    const targetRows = [];
    const metricRows = [
      ['Calories', 'calories', 'kcal', settings.targetCalories, 0, showCalories],
      ['Protein', 'protein', 'g', settings.targetProtein, 1, true],
      ['Carbohydrate', 'carbs', 'g', settings.targetCarbs, 1, true],
      ['Fat', 'fat', 'g', settings.targetFat, 1, true],
      ['Fiber', 'fiber', 'g', settings.targetFiber, 1, true],
      ['Caffeine', 'caffeine', 'mg', settings.targetCaffeine, 0, true]
    ];
    metricRows.forEach(([label, key, unit, target, places, visible]) => {
      if (!visible) return;
      const average = totals[key] / divisor;
      const daysAtTarget = target ? data.days.filter((day) => day.entries.length && day.summary[key] >= target).length : 0;
      targetRows.push([
        label,
        `${num(totals[key], places)} ${unit}`,
        `${num(average, places)} ${unit}`,
        target ? `${num(target, 0)} ${unit}` : 'Not set',
        target ? `${num(average / target * 100, 0)}%` : '-',
        target ? `${daysAtTarget} of ${loggedDays}` : '-',
        `${num(totals.known[key])} of ${num(totals.count)}`
      ]);
    });
    targetRows.push([
      'Water',
      `${num(waterTotal)} oz`,
      `${num(waterTotal / waterDays)} oz`,
      settings.targetWater ? `${num(settings.targetWater)} oz` : 'Not set',
      settings.targetWater ? `${num(waterTotal / waterDays / settings.targetWater * 100, 0)}%` : '-',
      settings.targetWater ? `${data.days.filter((day) => day.water >= settings.targetWater).length} of ${spanDays}` : '-',
      `${num(data.water.length)} pours`
    ]);
    if (showSpending) {
      targetRows.push([
        'Food spending',
        money(totals.cost),
        `${money(totals.cost / divisor)} per day`,
        settings.foodBudget ? `${money(settings.foodBudget)} per month` : 'Not set',
        settings.foodBudget ? `${num(totals.cost / divisor * 30.4 / settings.foodBudget * 100, 0)}%` : '-',
        '-',
        `${num(totals.known.cost)} of ${num(totals.count)}`
      ]);
    }

    report.table({
      head: [['Metric', 'Period total', 'Daily average', 'Daily target', '% of target', 'Days at target', 'Entries with data']],
      body: targetRows,
      columnStyles: {
        0: { cellWidth: 92, fontStyle: 'bold' },
        1: { cellWidth: 78, halign: 'right' },
        2: { cellWidth: 82, halign: 'right' },
        3: { cellWidth: 76, halign: 'right' },
        4: { cellWidth: 60, halign: 'right' },
        5: { cellWidth: 70, halign: 'right' },
        6: { cellWidth: 70, halign: 'right', textColor: MUTED }
      }
    });

    report.note('"% of target" compares a daily average against a daily target. A monthly food budget is scaled to a 30.4-day month for the same comparison.');

    /* ------------------------------------------------------ monthly cycles */

    const months = new Map();
    data.days.forEach((day) => {
      const key = day.date.slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(day);
    });
    if (months.size) {
      report.section('Cycles', 'Monthly summary', 'One row per calendar month in the statement period.');
      const monthHead = ['Month', 'Days logged', 'Entries'];
      if (showCalories) monthHead.push('Avg kcal');
      monthHead.push('Avg protein', 'Avg fiber', 'Avg water');
      if (showSpending) monthHead.push('Spending', 'Impulse');
      const monthBody = [...months.entries()].map(([key, days]) => {
        const logged = days.filter((day) => day.entries.length).length || 1;
        const monthSummary = summarize(days.flatMap((day) => day.entries));
        const monthWater = days.reduce((sum, day) => sum + day.water, 0);
        const monthWaterDays = days.filter((day) => day.water > 0).length || 1;
        const row = [
          fmtDate(`${key}-01`, { month: 'long', year: 'numeric' }),
          `${days.filter((day) => day.entries.length).length}`,
          num(monthSummary.count)
        ];
        if (showCalories) row.push(num(monthSummary.calories / logged));
        row.push(`${num(monthSummary.protein / logged, 1)} g`, `${num(monthSummary.fiber / logged, 1)} g`, `${num(monthWater / monthWaterDays)} oz`);
        if (showSpending) row.push(money(monthSummary.cost), money(monthSummary.impulseCost));
        return row;
      });
      report.table({
        head: [monthHead],
        body: monthBody,
        columnStyles: Object.assign(
          { 0: { fontStyle: 'bold', cellWidth: showSpending ? 96 : 130 } },
          Object.fromEntries(monthHead.slice(1).map((_, index) => [index + 1, { halign: 'right' }]))
        )
      });

      /* ---------------------------------------------------- weekly cycles */

      const weeks = new Map();
      data.days.forEach((day) => {
        const date = parseLocalDate(day.date);
        const weekStart = addDays(day.date, -date.getDay());
        if (!weeks.has(weekStart)) weeks.set(weekStart, []);
        weeks.get(weekStart).push(day);
      });
      report.subheading('Weekly cycles');
      const weekHead = ['Week of', 'Days logged', 'Entries'];
      if (showCalories) weekHead.push('Avg kcal');
      weekHead.push('Avg protein', 'Avg carbs', 'Avg fat', 'Avg water');
      if (showSpending) weekHead.push('Spending');
      const weekBody = [...weeks.entries()].map(([start, days]) => {
        const logged = days.filter((day) => day.entries.length).length || 1;
        const weekSummary = summarize(days.flatMap((day) => day.entries));
        const weekWaterDays = days.filter((day) => day.water > 0).length || 1;
        const row = [
          fmtDate(start, { month: 'short', day: 'numeric', year: 'numeric' }),
          `${days.filter((day) => day.entries.length).length}`,
          num(weekSummary.count)
        ];
        if (showCalories) row.push(num(weekSummary.calories / logged));
        row.push(
          `${num(weekSummary.protein / logged, 1)} g`,
          `${num(weekSummary.carbs / logged, 1)} g`,
          `${num(weekSummary.fat / logged, 1)} g`,
          `${num(days.reduce((sum, day) => sum + day.water, 0) / weekWaterDays)} oz`
        );
        if (showSpending) row.push(money(weekSummary.cost));
        return row;
      });
      report.table({
        head: [weekHead],
        body: weekBody,
        styles: { fontSize: 7.6, cellPadding: { top: 3.4, bottom: 3.4, left: 5, right: 5 }, lineColor: LINE, lineWidth: { top: 0, bottom: 0.4, left: 0, right: 0 }, overflow: 'linebreak' },
        columnStyles: Object.assign(
          { 0: { fontStyle: 'bold', cellWidth: 82 } },
          Object.fromEntries(weekHead.slice(1).map((_, index) => [index + 1, { halign: 'right' }]))
        )
      });
    }

    /* -------------------------------------------------------- daily ledger */

    if (include.daily && data.days.length) {
      report.section('Ledger', 'Daily statement', 'Every logged item in date order, with a totals line for each day. Blank cells are values that were never entered.');

      const columns = [{ key: 'time', label: 'Time', width: 34, align: 'left' }, { key: 'meal', label: 'Meal', width: 50, align: 'left' }, { key: 'item', label: 'Item', width: 0, align: 'left' }, { key: 'qty', label: 'Qty', width: 44, align: 'left' }];
      if (showCalories) columns.push({ key: 'calories', label: 'kcal', width: 32, align: 'right' });
      columns.push(
        { key: 'protein', label: 'Pro', width: 26, align: 'right' },
        { key: 'carbs', label: 'Carb', width: 28, align: 'right' },
        { key: 'fat', label: 'Fat', width: 24, align: 'right' },
        { key: 'fiber', label: 'Fib', width: 24, align: 'right' },
        { key: 'caffeine', label: 'Caf', width: 26, align: 'right' }
      );
      if (showSpending) columns.push({ key: 'cost', label: 'Cost', width: 40, align: 'right' });
      columns.push({ key: 'plan', label: 'Type', width: 54, align: 'left' });
      const fixed = columns.reduce((sum, column) => sum + column.width, 0);
      columns.find((column) => column.key === 'item').width = CONTENT_WIDTH - fixed;

      const columnStyles = {};
      columns.forEach((column, index) => {
        columnStyles[index] = { cellWidth: column.width, halign: column.align };
      });

      const body = [];
      data.days.forEach((day) => {
        const summaryBits = [];
        if (showCalories && day.summary.known.calories) summaryBits.push(`${num(day.summary.calories)} kcal`);
        if (day.summary.known.protein) summaryBits.push(`${num(day.summary.protein, 1)} g protein`);
        if (day.water) summaryBits.push(`${num(day.water)} oz water`);
        if (showSpending && day.summary.known.cost) summaryBits.push(money(day.summary.cost));

        const leftSpan = Math.min(4, columns.length);
        body.push([
          { content: fmtDate(day.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), colSpan: leftSpan, styles: { fillColor: ACCENT_SOFT, textColor: ACCENT_DEEP, fontStyle: 'bold', fontSize: 8.4, cellPadding: { top: 6, bottom: 6, left: 5, right: 5 } } },
          { content: summaryBits.join('  ' + '\u00B7' + '  ') || 'No food logged', colSpan: columns.length - leftSpan, styles: { fillColor: ACCENT_SOFT, textColor: ACCENT_DEEP, fontStyle: 'bold', fontSize: 7.4, halign: 'right', cellPadding: { top: 6, bottom: 6, left: 5, right: 5 } } }
        ]);

        day.entries.forEach((entry) => {
          const t = entryTotals(entry);
          const itemLines = [safeText(entry.name)];
          if (entry.brand) itemLines.push(safeText(entry.brand));
          if (include.notes && entry.notes) itemLines.push(`Note: ${safeText(entry.notes)}`);
          const row = [
            safeText(entry.time) || '-',
            safeText(entry.meal),
            itemLines.join('\n'),
            `${num(entry.quantity, Number.isInteger(Number(entry.quantity)) ? 0 : 2)} ${safeText(entry.unit || '')}`.trim()
          ];
          if (showCalories) row.push(num(t.calories));
          row.push(num(t.protein, 1), num(t.carbs, 1), num(t.fat, 1), num(t.fiber, 1), num(t.caffeine));
          if (showSpending) row.push(t.cost === null ? '' : money(t.cost));
          row.push({
            content: PLANNING_SHORT[entry.planningStatus] || safeText(entry.planningStatus),
            styles: entry.planningStatus === 'Impulse purchase' ? { textColor: DANGER, fontStyle: 'bold' } : {}
          });
          body.push(row);
        });

        if (day.entries.length) {
          const totalsRow = [{ content: 'Day total', colSpan: 4, styles: { fontStyle: 'bold' } }];
          if (showCalories) totalsRow.push(num(day.summary.calories));
          totalsRow.push(num(day.summary.protein, 1), num(day.summary.carbs, 1), num(day.summary.fat, 1), num(day.summary.fiber, 1), num(day.summary.caffeine));
          if (showSpending) totalsRow.push(money(day.summary.cost));
          totalsRow.push('');
          body.push(totalsRow.map((cell) => (typeof cell === 'object' ? Object.assign(cell, { styles: Object.assign({ fillColor: [237, 243, 241], fontStyle: 'bold' }, cell.styles) }) : { content: cell, styles: { fillColor: [237, 243, 241], fontStyle: 'bold' } })));
        }

        const extras = [];
        if (day.water) extras.push(`Water ${num(day.water)} oz`);
        if (day.checkin) {
          extras.push(`Check-in: hunger ${day.checkin.hunger}, energy ${day.checkin.energy}, focus ${day.checkin.focus}, digestion ${day.checkin.digestion}`);
          if (day.checkin.note) extras.push(`Day note: ${safeText(day.checkin.note)}`);
        }
        if (extras.length) {
          body.push([{
            content: extras.join('   ' + '\u00B7' + '   '),
            colSpan: columns.length,
            styles: { textColor: MUTED, fontSize: 7.2, fontStyle: 'italic', cellPadding: { top: 4, bottom: 6, left: 5, right: 5 } }
          }]);
        }
      });

      report.table({
        head: [columns.map((column) => column.label)],
        body,
        styles: { fontSize: 7.5, cellPadding: { top: 3.6, bottom: 3.6, left: 5, right: 5 }, lineColor: LINE, lineWidth: { top: 0, bottom: 0.4, left: 0, right: 0 }, overflow: 'linebreak', valign: 'top' },
        alternateRowStyles: {},
        columnStyles
      });
    }

    /* ----------------------------------------------------------- hydration */

    if (include.water && data.water.length) {
      report.section('Hydration', 'Water log', 'Every recorded pour, and the daily totals they add up to.');
      const dayRows = data.days.filter((day) => day.water > 0).map((day) => [
        fmtDate(day.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
        `${num(day.water)} oz`,
        settings.targetWater ? `${num(day.water / settings.targetWater * 100, 0)}%` : '-',
        `${data.water.filter((item) => item.date === day.date).length}`,
        data.water.filter((item) => item.date === day.date).map((item) => `${safeText(item.time)} (${num(item.amount)} oz)`).join(', ')
      ]);
      report.table({
        head: [['Date', 'Total', '% of target', 'Pours', 'Times']],
        body: dayRows,
        columnStyles: {
          0: { cellWidth: 122, fontStyle: 'bold' },
          1: { cellWidth: 54, halign: 'right' },
          2: { cellWidth: 62, halign: 'right' },
          3: { cellWidth: 40, halign: 'right' },
          4: { textColor: MUTED, fontSize: 7.2 }
        }
      });
    }

    /* ------------------------------------------------------------ check-ins */

    if (include.checkins && data.checkins.length) {
      report.section('Subjective', 'Daily check-ins', 'Self-rated on a 1 to 10 scale. These are impressions, not measurements.');
      const scores = ['hunger', 'energy', 'focus', 'digestion'];
      const averages = scores.map((key) => {
        const values = data.checkins.map(([, checkin]) => Number(checkin[key])).filter(Number.isFinite);
        return values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length, 1) : null;
      });
      report.statTiles(scores.map((key, index) => ({
        label: `Avg ${key}`,
        value: averages[index] === null ? '-' : String(averages[index]),
        sub: `${data.checkins.length} check-ins`
      })), 4);
      report.table({
        head: [['Date', 'Hunger', 'Energy', 'Focus', 'Digestion', 'Note']],
        body: data.checkins.map(([date, checkin]) => [
          fmtDate(date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
          num(checkin.hunger), num(checkin.energy), num(checkin.focus), num(checkin.digestion),
          safeText(checkin.note)
        ]),
        columnStyles: {
          0: { cellWidth: 118, fontStyle: 'bold' },
          1: { cellWidth: 46, halign: 'center' },
          2: { cellWidth: 46, halign: 'center' },
          3: { cellWidth: 44, halign: 'center' },
          4: { cellWidth: 56, halign: 'center' },
          5: { fontSize: 7.4 }
        }
      });
    }

    /* ----------------------------------------------------- spending ledger */

    const priced = data.entries.filter((entry) => entryTotals(entry).cost !== null);
    if (include.spending && showSpending && priced.length) {
      report.section('Spending', 'Food spending ledger', 'Every priced entry in date order with a running total, the way a bank statement lists transactions.');

      const impulseShare = totals.cost ? totals.impulseCost / totals.cost * 100 : 0;
      report.statTiles([
        { label: 'Total spent', value: money(totals.cost), sub: `${priced.length} priced entries`, highlight: true },
        { label: 'Per logged day', value: money(totals.cost / divisor), sub: `across ${loggedDays} days` },
        { label: 'Impulse spending', value: money(totals.impulseCost), sub: `${round(impulseShare, 0)}% of total`, tone: totals.impulseCost > 0 ? DANGER : INK },
        { label: 'Average per item', value: money(totals.cost / priced.length), sub: 'priced entries only' }
      ], 4);

      const categories = new Map();
      priced.forEach((entry) => {
        const key = safeText(entry.spendingCategory) || 'Not recorded';
        const cost = entryTotals(entry).cost;
        const bucket = categories.get(key) || { count: 0, cost: 0 };
        bucket.count += 1;
        bucket.cost += cost;
        categories.set(key, bucket);
      });
      report.subheading('By spending type');
      report.table({
        head: [['Spending type', 'Entries', 'Total', 'Share', 'Average per entry']],
        body: [...categories.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([key, bucket]) => [
          key, num(bucket.count), money(bucket.cost),
          `${num(bucket.cost / (totals.cost || 1) * 100, 1)}%`,
          money(bucket.cost / bucket.count)
        ]),
        columnStyles: {
          0: { cellWidth: 168, fontStyle: 'bold' },
          1: { cellWidth: 66, halign: 'right' },
          2: { cellWidth: 84, halign: 'right' },
          3: { cellWidth: 74, halign: 'right' },
          4: { halign: 'right' }
        }
      });

      const planning = new Map();
      priced.forEach((entry) => {
        const key = safeText(entry.planningStatus) || 'Unsure';
        const bucket = planning.get(key) || { count: 0, cost: 0 };
        bucket.count += 1;
        bucket.cost += entryTotals(entry).cost;
        planning.set(key, bucket);
      });
      report.subheading('By planning status');
      report.table({
        head: [['Planning status', 'Entries', 'Total', 'Share']],
        body: [...planning.entries()].sort((a, b) => b[1].cost - a[1].cost).map(([key, bucket]) => [
          key, num(bucket.count), money(bucket.cost), `${num(bucket.cost / (totals.cost || 1) * 100, 1)}%`
        ]),
        columnStyles: {
          0: { cellWidth: 200, fontStyle: 'bold' },
          1: { cellWidth: 80, halign: 'right' },
          2: { cellWidth: 100, halign: 'right' },
          3: { halign: 'right' }
        }
      });

      report.subheading('Transactions');
      let running = 0;
      report.table({
        head: [['Date', 'Description', 'Type', 'Planning', 'Shift', 'Amount', 'Running total']],
        body: priced.map((entry) => {
          const cost = entryTotals(entry).cost;
          running += cost;
          return [
            `${fmtDate(entry.date, { month: 'short', day: 'numeric' })}  ${safeText(entry.time)}`,
            safeText([entry.name, entry.brand].filter(Boolean).join(' - ')),
            safeText(entry.spendingCategory) || '-',
            {
              content: PLANNING_SHORT[entry.planningStatus] || safeText(entry.planningStatus),
              styles: entry.planningStatus === 'Impulse purchase' ? { textColor: DANGER, fontStyle: 'bold' } : {}
            },
            entry.workday ? 'Work' : '',
            money(cost),
            money(running)
          ];
        }),
        styles: { fontSize: 7.5, cellPadding: { top: 3.6, bottom: 3.6, left: 5, right: 5 }, lineColor: LINE, lineWidth: { top: 0, bottom: 0.4, left: 0, right: 0 }, overflow: 'linebreak' },
        columnStyles: {
          0: { cellWidth: 76 },
          1: { cellWidth: 150, fontStyle: 'bold' },
          2: { cellWidth: 78 },
          3: { cellWidth: 60 },
          4: { cellWidth: 32, textColor: MUTED },
          5: { cellWidth: 58, halign: 'right' },
          6: { halign: 'right', fontStyle: 'bold' }
        }
      });
    }

    /* ---------------------------------------------------------- frequency */

    if (include.frequency && data.entries.length) {
      report.section('Repetition', 'Food frequency', 'What actually repeats, ranked by how often it was logged.');
      const foods = new Map();
      data.entries.forEach((entry) => {
        const key = safeText(entry.name).toLowerCase();
        const totalsForEntry = entryTotals(entry);
        const bucket = foods.get(key) || { name: safeText(entry.name), count: 0, calories: 0, caloriesKnown: 0, protein: 0, proteinKnown: 0, cost: 0, lastDate: entry.date };
        bucket.count += 1;
        if (totalsForEntry.calories !== null) { bucket.calories += totalsForEntry.calories; bucket.caloriesKnown += 1; }
        if (totalsForEntry.protein !== null) { bucket.protein += totalsForEntry.protein; bucket.proteinKnown += 1; }
        if (totalsForEntry.cost !== null) bucket.cost += totalsForEntry.cost;
        if (entry.date > bucket.lastDate) bucket.lastDate = entry.date;
        foods.set(key, bucket);
      });
      const ranked = [...foods.values()].sort((a, b) => b.count - a.count || b.cost - a.cost).slice(0, 40);
      const head = ['#', 'Food', 'Times logged'];
      if (showCalories) head.push('Avg kcal', 'Total kcal');
      head.push('Avg protein');
      if (showSpending) head.push('Total spent');
      head.push('Last logged');
      report.table({
        head: [head],
        body: ranked.map((food, index) => {
          const row = [String(index + 1), food.name, num(food.count)];
          if (showCalories) row.push(food.caloriesKnown ? num(food.calories / food.caloriesKnown) : '', food.caloriesKnown ? num(food.calories) : '');
          row.push(food.proteinKnown ? `${num(food.protein / food.proteinKnown, 1)} g` : '');
          if (showSpending) row.push(food.cost ? money(food.cost) : '');
          row.push(fmtDate(food.lastDate, { month: 'short', day: 'numeric', year: 'numeric' }));
          return row;
        }),
        columnStyles: Object.assign(
          { 0: { cellWidth: 22, textColor: MUTED }, 1: { fontStyle: 'bold' } },
          Object.fromEntries(head.slice(2).map((_, index) => [index + 2, { halign: 'right', cellWidth: index === head.length - 3 ? 74 : 62 }]))
        )
      });
      if (foods.size > 40) report.paragraph(`Showing the 40 most frequent of ${foods.size} distinct foods. The CSV export contains every row.`);
    }

    /* -------------------------------------------------------- observations */

    if (include.insights) {
      report.section('Observations', 'What the records show', 'Descriptive patterns pulled from the entries in this period. They describe logging behaviour, not medical cause and effect.');
      const observations = [];
      const impulse = data.entries.filter((entry) => entry.planningStatus === 'Impulse purchase');
      const vending = data.entries.filter((entry) => entry.spendingCategory === 'Vending machine');
      const workEntries = data.entries.filter((entry) => entry.workday);
      const restEntries = data.entries.filter((entry) => !entry.workday);

      observations.push([`${loggedDays} of ${spanDays} days carry at least one entry.`, `${num(totals.count)} entries recorded in total`]);
      if (showCalories && totals.known.calories) {
        const overTarget = data.days.filter((day) => day.entries.length && settings.targetCalories && day.summary.calories > settings.targetCalories).length;
        observations.push([`Logged calories exceeded the daily target on ${overTarget} of ${loggedDays} logged days.`, `${num(totals.known.calories)} entries carry a calorie value`]);
      }
      if (totals.known.protein) {
        const metProtein = data.days.filter((day) => day.entries.length && settings.targetProtein && day.summary.protein >= settings.targetProtein).length;
        observations.push([`Protein reached the daily target on ${metProtein} of ${loggedDays} logged days, averaging ${num(totals.protein / divisor, 1)} g.`, 'Average uses logged days only']);
      }
      if (impulse.length) {
        observations.push([`${impulse.length} ${impulse.length === 1 ? 'entry was' : 'entries were'} marked as impulse purchases, totalling ${money(summarize(impulse).cost)}.`, 'Descriptive count, self-classified at entry time']);
      }
      if (vending.length >= 2) {
        observations.push([`Vending-machine food appeared ${vending.length} times for ${money(summarize(vending).cost)}.`, `${vending.length} observations`]);
      }
      if (workEntries.length >= 3 && restEntries.length >= 3) {
        const workDays = new Set(workEntries.map((entry) => entry.date)).size || 1;
        const restDays = new Set(restEntries.map((entry) => entry.date)).size || 1;
        const difference = round(summarize(workEntries).protein / workDays - summarize(restEntries).protein / restDays, 1);
        observations.push([`Protein averaged ${Math.abs(difference)} g ${difference >= 0 ? 'higher' : 'lower'} on work-shift entries than on non-shift entries.`, 'Association between two logged groups, not causation']);
      }
      const missingCalories = totals.count - totals.known.calories;
      if (missingCalories > 0) {
        observations.push([`${missingCalories} of ${totals.count} entries have no calorie value, so calorie totals in this statement are a floor rather than a full count.`, 'Completeness note']);
      }

      report.table({
        head: [['Observation', 'Basis']],
        body: observations.map(([text, basis]) => [text, basis]),
        columnStyles: { 0: { cellWidth: 340 }, 1: { textColor: MUTED, fontSize: 7.4 } }
      });
      report.note('These are counts and averages from your own entries. They are not a clinical assessment and they cannot show why anything happened.');
    }

    /* ------------------------------------------------------------ appendix */

    report.section('Appendix', 'Targets, settings and data completeness', 'The configuration these figures were measured against, and how much of the underlying data was actually filled in.');
    report.subheading('Targets in force at export time');
    report.table({
      head: [['Setting', 'Value']],
      body: [
        ['Daily calories', `${num(settings.targetCalories)} kcal`],
        ['Daily protein', `${num(settings.targetProtein)} g`],
        ['Daily carbohydrate', `${num(settings.targetCarbs)} g`],
        ['Daily fat', `${num(settings.targetFat)} g`],
        ['Daily fiber', `${num(settings.targetFiber)} g`],
        ['Daily water', `${num(settings.targetWater)} oz`],
        ['Caffeine reference', `${num(settings.targetCaffeine)} mg`],
        ['Monthly food budget', money(settings.foodBudget)],
        ['Calorie totals shown', showCalories ? 'Yes' : 'Hidden in app settings'],
        ['Spending shown', showSpending ? 'Yes' : 'Hidden in app settings']
      ],
      columnStyles: { 0: { cellWidth: 220, fontStyle: 'bold' }, 1: { halign: 'right' } }
    });

    report.subheading('Data completeness');
    report.table({
      head: [['Field', 'Entries with a value', 'Entries left blank', 'Coverage']],
      body: METRICS.map((field) => [
        field === 'cost' ? 'Cost' : field.charAt(0).toUpperCase() + field.slice(1),
        num(totals.known[field]),
        num(totals.count - totals.known[field]),
        `${num(totals.count ? totals.known[field] / totals.count * 100 : 0, 0)}%`
      ]),
      columnStyles: {
        0: { cellWidth: 160, fontStyle: 'bold' },
        1: { cellWidth: 140, halign: 'right' },
        2: { cellWidth: 130, halign: 'right' },
        3: { halign: 'right' }
      }
    });

    report.paragraph('This statement was generated on this device from records stored in this browser. Nothing was uploaded to produce it. Keep a JSON backup as well: a PDF is a readable archive, not a restorable one.');

    report.fillContents();
    report.finish();
    return finalize(doc, fromIso, toIso);
  }

  function finalize(doc, fromIso, toIso) {
    const blob = doc.output('blob');
    return {
      blob,
      pages: doc.getNumberOfPages(),
      filename: `aithereal-nutrition-statement-${fromIso}-to-${toIso}.pdf`
    };
  }

  window.AitherealStatement = { load, isReady, build };
})();
