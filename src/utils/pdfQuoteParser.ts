import type { QuoteTemplateItem } from '../types/project';
import { parseQuotePdfViaEngine } from '../services/localEngineApi';
import { autoMatchQuoteItemSource } from './quoteTemplates';

export interface ParsedQuoteItemDraft extends QuoteTemplateItem {
  selected: boolean;
  matched_summary: string;
}

export interface QuoteParseResult {
  mode: 'pdf_text' | 'ocr_engine' | 'pasted_text' | 'needs_fallback';
  title: string;
  items: ParsedQuoteItemDraft[];
  rawText: string;
  warning?: string;
}

const KNOWN_UNITS = [
  '平方公尺',
  '公尺',
  'M2',
  'm2',
  '㎡',
  'M',
  'm',
  '米',
  '才',
  '只',
  '個',
  '座',
  '樘',
  '工',
  '式',
  '處',
  '組',
  '支',
  '片',
  '條',
  '套',
  '扇',
  '間',
  '戶',
];

const UNIT_REGEX_PART = KNOWN_UNITS.map((u) =>
  u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
).join('|');

const IGNORE_LINE_KEYWORDS = [
  '合計',
  '總計',
  '小計',
  '營業稅',
  '未稅總',
  '含稅總',
  '稅金',
  '總價',
  '報價單',
  '估價單',
  '工程名稱',
  '業主',
  '客戶',
  '日期',
  '電話',
  '傳真',
  '地址',
  '統編',
  '統一編號',
  '聯絡人',
  '有效期限',
  '簽章',
  '蓋章',
  '付款條件',
  '付款方式',
  '備註事項',
  '品項名稱',
  '項目名稱',
  '工程項目',
];

function stripPdfExt(filename: string): string {
  return filename.replace(/\.pdf$/i, '').trim();
}

function normalizePrice(raw: string): number {
  const cleaned = raw.replace(/[NT$￥,\s元]/gi, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function buildDraftItem(
  name: string,
  unit: string,
  unitPrice: number,
  idx: number
): ParsedQuoteItemDraft {
  const cleanName = name
    .replace(/^[\d一二三四五六七八九十]+[.、)）\s]+/, '')
    .replace(/^\(\d+\)\s*/, '')
    .trim();
  const cleanUnit = unit.trim() === 'm' ? 'M' : unit.trim() || 'M';
  const matched = autoMatchQuoteItemSource(cleanName, cleanUnit);

  return {
    id: `pdf_${Date.now()}_${idx + 1}`,
    name: cleanName,
    unit: cleanUnit,
    unit_price: Math.max(0, unitPrice),
    loss_factor: 1.0,
    source_mode: matched.source_mode,
    source_keys: matched.source_keys,
    equipment_link: matched.equipment_link,
    default_manual_qty: matched.default_manual_qty ?? 0,
    selected: true,
    matched_summary: matched.summaryLabel,
  };
}

/**
 * Extracts title and quote items from raw multi-line text (from PDF text layer, OCR, or pasted text).
 */
export function parseQuoteTextLines(
  rawText: string,
  fallbackTitle = '匯入建商報價單'
): { title: string; items: ParsedQuoteItemDraft[] } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\u3000/g, ' ').trim())
    .filter(Boolean);

  // Try to detect a quotation title from the top 6 lines
  let detectedTitle = fallbackTitle;
  for (const line of lines.slice(0, 8)) {
    const compact = line.replace(/\s+/g, '');
    if (
      compact.length >= 3 &&
      compact.length <= 40 &&
      (compact.includes('報價單') ||
        compact.includes('估價單') ||
        compact.includes('工程行') ||
        compact.includes('建設') ||
        compact.includes('營造'))
    ) {
      detectedTitle = line.replace(/\s{2,}/g, ' ').trim();
      break;
    }
  }

  const items: ParsedQuoteItemDraft[] = [];
  const seenKey = new Set<string>();

  // Pattern A: Tab/pipe/multi-space separated columns OR single-space separated with unit + price
  // Supports:
  //   1. 鋁門窗塞水路矽膠 M 66
  //   鋁門窗拆紙 | 才 | 2.7
  //   14 鋁窗拆紙工程 1000 才 $3 3,000
  //   點工 工 2,800
  const unitAndPriceRegex = new RegExp(
    `^(?:(?:\\(?\\d{1,3}\\)?[.)、\\s]+)|(?:[一二三四五六七八九十]+[、.\\s]+))?(.+?)\\s+(?:[\\d,]+(?:\\.\\d+)?\\s+)?(${UNIT_REGEX_PART})\\s+(?:NT\\$|\\$)?([\\d,]+(?:\\.\\d+)?)\\b`,
    'i'
  );

  // Pattern B: Name + price + unit (e.g. "鋁門窗矽膠 $60/M" or "馬桶底座 115元/個")
  const priceSlashUnitRegex = new RegExp(
    `^(?:(?:\\(?\\d{1,3}\\)?[.)、\\s]+))?(.+?)\\s+(?:NT\\$|\\$)?([\\d,]+(?:\\.\\d+)?)\\s*(?:元)?\\s*[/／]\\s*(${UNIT_REGEX_PART})\\b`,
    'i'
  );

  for (const rawLine of lines) {
    const compact = rawLine.replace(/\s+/g, '');
    if (compact.length < 3) continue;
    if (IGNORE_LINE_KEYWORDS.some((kw) => compact.includes(kw))) continue;

    // Normalize pipe / tab delimiters to spaces for uniform parsing
    const line = rawLine.replace(/[|｜\t]+/g, '  ').replace(/\s{2,}/g, '  ').trim();

    let name = '';
    let unit = '';
    let price = NaN;

    // Try explicit delimited columns first (tab or pipe separated)
    if (/[|｜\t]/.test(rawLine)) {
      const cols = rawLine
        .split(/[|｜\t]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (cols.length >= 3) {
        // Strip leading serial number column if pure digits
        let startIdx = 0;
        if (/^\d{1,3}[.)、]?$/.test(cols[0])) startIdx = 1;
        const remain = cols.slice(startIdx);
        if (remain.length >= 3) {
          // Find unit column
          const unitIdx = remain.findIndex((c) =>
            KNOWN_UNITS.some((u) => u.toLowerCase() === c.toLowerCase())
          );
          if (unitIdx >= 1 && unitIdx + 1 < remain.length) {
            name = remain[0];
            unit = remain[unitIdx];
            price = normalizePrice(remain[unitIdx + 1]);
          } else {
            // Maybe [name, qty, unit, price] or [name, unit, price]
            name = remain[0];
            unit = remain[1];
            price = normalizePrice(remain[2]);
          }
        }
      }
    }

    if (!name || !Number.isFinite(price)) {
      const mSlash = line.match(priceSlashUnitRegex);
      if (mSlash) {
        name = mSlash[1].trim();
        price = normalizePrice(mSlash[2]);
        unit = mSlash[3].trim();
      }
    }

    if (!name || !Number.isFinite(price)) {
      const mCol = line.match(unitAndPriceRegex);
      if (mCol) {
        name = mCol[1].trim();
        unit = mCol[2].trim();
        price = normalizePrice(mCol[3]);
      }
    }

    if (!name || !Number.isFinite(price) || price <= 0 || price > 500000) continue;
    // Skip lines whose "name" is purely numeric or too short
    const strippedName = name.replace(/[\d.,\s$元]+/g, '').trim();
    if (strippedName.length < 2) continue;

    const dedupeKey = `${name}__${unit}__${price}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    items.push(buildDraftItem(name, unit, price, items.length));
  }

  return { title: detectedTitle, items };
}

/**
 * Extracts structured line text from a PDF file in the browser using `pdfjs-dist`.
 */
async function extractTextFromPdfClient(file: File): Promise<string> {
  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    interface PosItem {
      str: string;
      x: number;
      y: number;
    }

    const positioned: PosItem[] = [];
    for (const rawItem of content.items) {
      if (!('str' in rawItem) || !rawItem.str || !rawItem.str.trim()) continue;
      const transform = rawItem.transform as number[];
      const x = transform?.[4] ?? 0;
      const y = transform?.[5] ?? 0;
      positioned.push({ str: rawItem.str.trim(), x, y });
    }

    // Group items into visual rows by Y coordinate (tolerance 5pt)
    positioned.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 5) return b.y - a.y;
      return a.x - b.x;
    });

    const rows: PosItem[][] = [];
    for (const item of positioned) {
      const lastRow = rows[rows.length - 1];
      if (lastRow && Math.abs(lastRow[0].y - item.y) <= 5) {
        lastRow.push(item);
      } else {
        rows.push([item]);
      }
    }

    for (const row of rows) {
      row.sort((a, b) => a.x - b.x);
      pageTexts.push(row.map((r) => r.str).join('  '));
    }
  }

  return pageTexts.join('\n');
}

/**
 * End-to-end PDF quote parser:
 * 1. Tries client-side `pdfjs-dist` embedded text extraction.
 * 2. If scanned image PDF (no text layer or 0 parsed items), falls back to local/remote OCR engine `POST /api/parse-quote-pdf`.
 * 3. If offline / OCR unavailable, returns `needs_fallback` so the UI offers direct pasted-text quick parsing.
 */
export async function parseQuotePdfFile(
  file: File,
  options?: {
    engineBaseUrl?: string | null;
    apiSecret?: string;
  }
): Promise<QuoteParseResult> {
  const fallbackTitle = stripPdfExt(file.name) || '匯入建商報價單';
  let extractedText = '';

  try {
    extractedText = await extractTextFromPdfClient(file);
  } catch {
    extractedText = '';
  }

  const trimmedText = extractedText.trim();
  if (trimmedText.length >= 20) {
    const parsed = parseQuoteTextLines(trimmedText, fallbackTitle);
    if (parsed.items.length > 0) {
      return {
        mode: 'pdf_text',
        title: parsed.title,
        items: parsed.items,
        rawText: trimmedText,
      };
    }
  }

  // Detected scanned image PDF or non-standard layout -> try local/remote OCR engine if online
  if (options?.engineBaseUrl) {
    try {
      const ocrRes = await parseQuotePdfViaEngine(
        options.engineBaseUrl,
        options.apiSecret || '',
        file
      );
      if (ocrRes.ok) {
        if (Array.isArray(ocrRes.items) && ocrRes.items.length > 0) {
          const drafts = ocrRes.items
            .filter((it) => it && typeof it.name === 'string' && it.name.trim())
            .map((it, idx) =>
              buildDraftItem(
                it.name,
                it.unit || 'M',
                Number(it.unit_price) || 0,
                idx
              )
            );
          if (drafts.length > 0) {
            return {
              mode: 'ocr_engine',
              title: (ocrRes.title || fallbackTitle).trim(),
              items: drafts,
              rawText: ocrRes.text || '',
            };
          }
        }
        if (ocrRes.text && ocrRes.text.trim()) {
          const parsed = parseQuoteTextLines(ocrRes.text, ocrRes.title || fallbackTitle);
          if (parsed.items.length > 0) {
            return {
              mode: 'ocr_engine',
              title: parsed.title,
              items: parsed.items,
              rawText: ocrRes.text,
            };
          }
        }
      }
    } catch (err) {
      return {
        mode: 'needs_fallback',
        title: fallbackTitle,
        items: [],
        rawText: trimmedText,
        warning: `偵測為掃描圖片型 PDF，呼叫電腦 OCR 失敗（${
          err instanceof Error ? err.message : '連線異常'
        }）。您可直接貼上報價文字快速解析。`,
      };
    }
  }

  return {
    mode: 'needs_fallback',
    title: fallbackTitle,
    items: [],
    rawText: trimmedText,
    warning:
      trimmedText.length < 20
        ? '偵測為掃描圖片型 PDF（無內嵌文字層），且目前電腦 OCR 引擎離線。請改用下方「貼上報價文字快速解析」或先開啟電腦引擎再匯入。'
        : '已讀取 PDF 文字，但未能自動辨識出標準「品項 / 單位 / 單價」列。已為您填入原始文字，可於下方微調格式後點擊「解析文字」。',
  };
}
