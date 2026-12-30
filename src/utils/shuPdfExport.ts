import { jsPDF } from 'jspdf';
import { KOPERASI_OFFICIALS } from '../types';
import { MemberShuFormulaResult, MemberShuFormulaRow } from '../services/shuService';
import { formatDateIndo, formatRupiah, terbilangRupiah } from './formatters';

export interface ShuPdfUnitRow {
  name: string;
  laba: number;
  perputaranModal: number;
  biayaOps: number;
  hasilUsaha: number;
}

export interface ShuPdfCostRow {
  uraian: string;
  nominal: number;
  qty: number;
  counted: boolean;
  jumlah: number;
  note?: string;
}

export interface ShuPdfDistRow {
  uraian: string;
  persentase: number;
  nominal: number;
  highlight?: boolean;
}

const COLORS = {
  navy: [15, 23, 42] as [number, number, number],       // #0f172a
  brandBlue: [30, 58, 138] as [number, number, number], // #1e3a8a
  maroon: [127, 29, 29] as [number, number, number],    // #7f1d1d
  emerald: [4, 120, 87] as [number, number, number],    // #047857
  emeraldBg: [236, 253, 245] as [number, number, number],
  slateDark: [51, 65, 85] as [number, number, number],  // #334155
  slateMuted: [100, 116, 139] as [number, number, number], // #64748b
  border: [148, 163, 184] as [number, number, number],  // #94a3b8
  borderLight: [203, 213, 225] as [number, number, number], // #cbd5e1
  headerBg: [226, 232, 240] as [number, number, number], // #e2e8f0
  subHeaderBg: [241, 245, 249] as [number, number, number], // #f1f5f9
  zebraBg: [248, 250, 252] as [number, number, number], // #f8fafc
  totalBg: [226, 232, 240] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
};

function normalizeZero(n: number): number {
  const num = Number(n) || 0;
  return Object.is(num, -0) || num === 0 ? 0 : num;
}

function formatSafeRupiah(n: number): string {
  return formatRupiah(normalizeZero(Math.round(Number(n) || 0)));
}

function formatIdNum(n: number, zeroAsDash = true): string {
  const rounded = normalizeZero(Math.round(Number(n) || 0));
  if (zeroAsDash && rounded === 0) return '-';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(rounded);
}

function formatIdPercent(n: number, decimals = 1): string {
  return `${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(normalizeZero(Number(n) || 0))}%`;
}

function formatIdTarif(n: number, decimals = 4): string {
  const val = normalizeZero(Number(n) || 0);
  if (val >= 100) {
    return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(val));
  }
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(val);
}

function showDownloadToast(message: string) {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('bjs-pdf-toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.id = 'bjs-pdf-toast';
  toast.textContent = message;
  toast.style.cssText = [
    'position:fixed',
    'bottom:24px',
    'right:24px',
    'z-index:99999',
    'background:#0f172a',
    'color:#ffffff',
    'padding:12px 18px',
    'border-radius:12px',
    'font-size:12px',
    'font-weight:700',
    'box-shadow:0 12px 28px rgba(15,23,42,0.28)',
    'border:1px solid rgba(148,163,184,0.3)',
    'transition:opacity 0.25s ease',
    'font-family:system-ui,-apple-system,sans-serif',
  ].join(';');
  document.body.appendChild(toast);
  window.setTimeout(() => {
    toast.style.opacity = '0';
    window.setTimeout(() => toast.remove(), 260);
  }, 3200);
}

function savePdfWithToast(pdf: jsPDF, filename: string) {
  const safeName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  try {
    const blob = pdf.output('blob');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch {
    pdf.save(safeName);
  }
  showDownloadToast(`PDF berhasil diunduh: ${safeName}`);
}

async function loadLogoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch('/logo-bjs.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function drawKopSurat(
  pdf: jsPDF,
  pageWidth: number,
  marginX: number,
  yStart: number,
  logoDataUrl: string | null
): number {
  const centerX = pageWidth / 2;
  let y = yStart;

  if (logoDataUrl) {
    try {
      pdf.addImage(logoDataUrl, 'PNG', marginX + 2, y - 1, 16, 16);
    } catch {
      // skip if logo image decode fails
    }
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13.5);
  pdf.setTextColor(...COLORS.navy);
  pdf.text('KOPERASI BRAMA JAYA SEJAHTERA', centerX, y + 4.2, { align: 'center' });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  pdf.setTextColor(...COLORS.slateDark);
  pdf.text('Badan Hukum No. AHU-0018942.AH.01.26.TAHUN 2023  |  Standar Akuntansi SAK ETAP Koperasi', centerX, y + 8.8, { align: 'center' });

  pdf.setFontSize(7.6);
  pdf.setTextColor(...COLORS.slateMuted);
  pdf.text('Kabupaten Cirebon, Jawa Barat  •  Sistem Informasi Koperasi BJS Digital', centerX, y + 12.6, { align: 'center' });

  y += 16.5;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.75);
  pdf.line(marginX, y, pageWidth - marginX, y);
  pdf.setLineWidth(0.25);
  pdf.line(marginX, y + 1.1, pageWidth - marginX, y + 1.1);

  return y + 6;
}

function drawSignatures(
  pdf: jsPDF,
  pageWidth: number,
  marginX: number,
  y: number,
  dateText?: string
): number {
  const usable = pageWidth - marginX * 2;
  const colW = usable / 3;
  const centers = [marginX + colW * 0.5, marginX + colW * 1.5, marginX + colW * 2.5];

  if (dateText) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(...COLORS.slateDark);
    pdf.text(`Cirebon, ${dateText}`, pageWidth - marginX, y, { align: 'right' });
    y += 5;
  }

  const roles = ['Ketua Koperasi,', 'Sekretaris,', 'Bendahara,'];
  const names = [
    KOPERASI_OFFICIALS.ketua,
    KOPERASI_OFFICIALS.sekretaris,
    KOPERASI_OFFICIALS.bendahara,
  ];

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  pdf.setTextColor(...COLORS.slateDark);
  roles.forEach((role, idx) => {
    pdf.text(role, centers[idx], y + 3, { align: 'center' });
  });

  const nameY = y + 22;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.3);
  names.forEach((name, idx) => {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.4);
    pdf.setTextColor(...COLORS.navy);
    pdf.text(name, centers[idx], nameY, { align: 'center' });
    const halfLine = Math.max(22, pdf.getTextWidth(name) / 2 + 3);
    pdf.line(centers[idx] - halfLine, nameY + 1, centers[idx] + halfLine, nameY + 1);
  });

  return nameY + 5;
}

function addPageFooters(pdf: jsPDF, marginX: number, leftText: string) {
  const totalPages = pdf.getNumberOfPages();
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  for (let i = 1; i <= totalPages; i++) {
    pdf.setPage(i);
    const y = pageHeight - 7.5;
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.2);
    pdf.line(marginX, y - 3.2, pageWidth - marginX, y - 3.2);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    pdf.setTextColor(...COLORS.slateMuted);
    pdf.text(leftText, marginX, y);
    pdf.text(`Halaman ${i} dari ${totalPages}`, pageWidth - marginX, y, { align: 'right' });
  }
}

function drawCellText(
  pdf: jsPDF,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  align: 'left' | 'center' | 'right' = 'left',
  paddingX = 1.6
) {
  const baselineY = y + h / 2 + 1.05;
  let tx = x + paddingX;
  if (align === 'center') tx = x + w / 2;
  if (align === 'right') tx = x + w - paddingX;
  pdf.text(text, tx, baselineY, { align });
}

function fitText(pdf: jsPDF, text: string, maxWidth: number): string {
  if (pdf.getTextWidth(text) <= maxWidth) return text;
  let out = text;
  while (out.length > 3 && pdf.getTextWidth(`${out}...`) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}...`;
}

/**
 * Export Rincian SHU Per Anggota — A4 Landscape Formal Vector PDF
 * Dilengkapi Kop Surat, Ringkasan Rumus & Tarif, Header Grup "Rincian SHU" berulang di tiap halaman,
 * Baris Total, Tanda Tangan 3 Pengurus, dan Footer Halaman X dari Y.
 */
export interface ShuSummaryChain {
  totalHasilUsaha: number;
  totalBiayaAll: number;
  shuDibagikan: number;
  persentaseAnggota: number;
}

export async function exportMembersShuPdf(params: {
  year: number;
  formulaResult: MemberShuFormulaResult;
  filteredRows: MemberShuFormulaRow[];
  filterLabel?: string;
  printedBy?: string;
  summaryChain?: ShuSummaryChain;
}): Promise<void> {
  const { year, formulaResult, filteredRows, filterLabel, printedBy, summaryChain } = params;
  const logo = await loadLogoDataUrl();

  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();   // 297
  const pageHeight = pdf.internal.pageSize.getHeight(); // 210
  const marginX = 10;
  const contentW = pageWidth - marginX * 2;             // 277
  const bottomLimit = pageHeight - 15;

  // Column widths (sum = 277 mm)
  const cols = [
    { key: 'no', label: 'No', w: 9, align: 'center' as const },
    { key: 'id', label: 'No. Reg', w: 18, align: 'center' as const },
    { key: 'name', label: 'Nama Anggota', w: 54, align: 'left' as const },
    { key: 'job', label: 'Unit Kerja', w: 40, align: 'left' as const },
    { key: 'simpanan', label: `Simpanan\nTahun ${year}`, w: 28, align: 'right' as const },
    { key: 'jpBasis', label: `Jasa Pinjaman\n${year}`, w: 26, align: 'right' as const },
    { key: 'jasaUsaha', label: `Jasa Usaha\n(${formulaResult.porsiUsaha}%)`, w: 25, align: 'right' as const },
    { key: 'jasaSimpanan', label: `Jasa Simpanan\n(${formulaResult.porsiSimpanan}%)`, w: 25, align: 'right' as const },
    { key: 'jasaPinjaman', label: `Jasa Pinjaman\n(${formulaResult.porsiPinjaman}%)`, w: 24, align: 'right' as const },
    { key: 'totalShu', label: 'Total SHU\nAnggota (Rp)', w: 28, align: 'right' as const },
  ];

  // Header drawing function (repeated on every page)
  const drawTableHeader = (y: number): number => {
    const topH = 6.2;
    const subH = 8.4;
    const fullH = topH + subH;

    let x = marginX;
    pdf.setDrawColor(...COLORS.navy);
    pdf.setLineWidth(0.28);

    // First 6 columns span full height
    for (let i = 0; i < 6; i++) {
      const c = cols[i];
      pdf.setFillColor(...COLORS.headerBg);
      pdf.rect(x, y, c.w, fullH, 'FD');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.2);
      pdf.setTextColor(...COLORS.navy);
      const lines = c.label.split('\n');
      if (lines.length === 1) {
        drawCellText(pdf, lines[0], x, y, c.w, fullH, 'center', 0.8);
      } else {
        pdf.text(lines[0], x + c.w / 2, y + fullH / 2 - 0.8, { align: 'center' });
        pdf.text(lines[1], x + c.w / 2, y + fullH / 2 + 2.8, { align: 'center' });
      }
      x += c.w;
    }

    // Group header "Rincian SHU (Rp)" spanning cols 6..8
    const groupW = cols[6].w + cols[7].w + cols[8].w;
    pdf.setFillColor(...COLORS.brandBlue);
    pdf.rect(x, y, groupW, topH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.4);
    pdf.setTextColor(...COLORS.white);
    drawCellText(pdf, 'RINCIAN SHU (Rp)', x, y, groupW, topH, 'center', 0.5);

    // Sub headers under "Rincian SHU"
    let sx = x;
    for (let i = 6; i <= 8; i++) {
      const c = cols[i];
      pdf.setFillColor(...COLORS.subHeaderBg);
      pdf.rect(sx, y + topH, c.w, subH, 'FD');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.7);
      pdf.setTextColor(...COLORS.navy);
      const lines = c.label.split('\n');
      pdf.text(lines[0], sx + c.w / 2, y + topH + 3.4, { align: 'center' });
      pdf.text(lines[1], sx + c.w / 2, y + topH + 6.5, { align: 'center' });
      sx += c.w;
    }
    x += groupW;

    // Last column: Total SHU Anggota
    const last = cols[9];
    pdf.setFillColor(...COLORS.emeraldBg);
    pdf.rect(x, y, last.w, fullH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(...COLORS.emerald);
    const lLines = last.label.split('\n');
    pdf.text(lLines[0], x + last.w / 2, y + fullH / 2 - 0.8, { align: 'center' });
    pdf.text(lLines[1], x + last.w / 2, y + fullH / 2 + 2.8, { align: 'center' });

    return y + fullH;
  };

  // --- PAGE 1 ---
  let y = drawKopSurat(pdf, pageWidth, marginX, 9, logo);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11.5);
  pdf.setTextColor(...COLORS.maroon);
  pdf.text(`PERHITUNGAN & RINCIAN SHU ANGGOTA — TAHUN BUKU ${year}`, pageWidth / 2, y, { align: 'center' });
  y += 4.3;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  pdf.setTextColor(...COLORS.slateDark);
  const subParts = [
    `Tanggal Cetak: ${formatDateIndo(new Date().toISOString())}`,
    `Jumlah Anggota Berhak: ${formulaResult.jumlahAnggota} orang`,
  ];
  if (filterLabel) subParts.push(`Filter: ${filterLabel} (${filteredRows.length} baris)`);
  pdf.text(subParts.join('  •  '), pageWidth / 2, y, { align: 'center' });
  y += 4.2;

  // Optional end-to-end calculation trail strip (I -> II -> III -> IV)
  if (summaryChain) {
    const stripH = 6.2;
    pdf.setFillColor(...COLORS.subHeaderBg);
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.2);
    pdf.roundedRect(marginX, y, contentW, stripH, 1.2, 1.2, 'FD');

    const chainText = [
      `Alur Formula:`,
      `I. Hasil Usaha ${formatSafeRupiah(summaryChain.totalHasilUsaha)}`,
      `−  II. Total Biaya ${formatSafeRupiah(summaryChain.totalBiayaAll)}`,
      `=  SHU Dibagikan ${formatSafeRupiah(summaryChain.shuDibagikan)}`,
      `×  ${formatIdPercent(summaryChain.persentaseAnggota, 1)} (Hak Anggota)`,
      `=  ${formatSafeRupiah(formulaResult.shuUntukAnggota)}`,
    ].join('   ');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.7);
    pdf.setTextColor(...COLORS.brandBlue);
    pdf.text(chainText, pageWidth / 2, y + 4.1, { align: 'center' });
    y += stripH + 2.8;
  }

  // Two-column Formula Summary Box (mirrors Excel sheet top block)
  const leftBoxW = 148;
  const gapW = 5;
  const rightBoxW = contentW - leftBoxW - gapW; // 124
  const rowH = 4.9;
  const safeSelisih = normalizeZero(formulaResult.selisihPembulatan);

  const leftRows: Array<[string, string, boolean?]> = [
    ['SHU untuk Anggota', formatSafeRupiah(formulaResult.shuUntukAnggota), true],
    ['Jumlah Anggota Berhak', `${formatIdNum(formulaResult.jumlahAnggota, false)} orang`],
    [`Simpanan Anggota Tahun ${year} (Pokok + Wajib)`, formatSafeRupiah(formulaResult.totalSimpananAnggota)],
    ['Jasa Simpanan Berjangka', formatSafeRupiah(formulaResult.jasaSimpananBerjangka)],
    [
      formulaResult.usedFallbackLoanDenominator
        ? 'Pembagi Jasa Pinjaman (Total Bunga Anggota)'
        : 'Pembagi Jasa Pinjaman (Laba SP + Jasa Berjangka)',
      formatSafeRupiah(formulaResult.pembagiJasaPinjaman),
    ],
    ['Total SHU Diterima (setelah pembulatan)', formatSafeRupiah(formulaResult.totalShuDiterima), true],
    ['Selisih Pembulatan (Dana − Dibagikan)', formatSafeRupiah(safeSelisih)],
  ];

  leftRows.forEach(([label, val, bold], idx) => {
    const ry = y + idx * rowH;
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.2);
    pdf.setFillColor(...(bold ? COLORS.subHeaderBg : COLORS.white));
    pdf.rect(marginX, ry, leftBoxW - 42, rowH, 'FD');
    pdf.rect(marginX + leftBoxW - 42, ry, 42, rowH, 'FD');
    pdf.setFont('helvetica', bold ? 'bold' : 'normal');
    pdf.setFontSize(6.9);
    pdf.setTextColor(...(bold ? COLORS.navy : COLORS.slateDark));
    drawCellText(pdf, label, marginX, ry, leftBoxW - 42, rowH, 'left', 1.8);
    drawCellText(pdf, val, marginX + leftBoxW - 42, ry, 42, rowH, 'right', 1.8);
  });

  // Right table: Komponen | Porsi | Dana (Rp) | Tarif
  const rx0 = marginX + leftBoxW + gapW;
  const rCols = [38, 18, 38, 30]; // sum = 124
  const rHeaders = ['Komponen SHU', 'Porsi', 'Dana (Rp)', 'Tarif'];
  let rx = rx0;
  pdf.setDrawColor(...COLORS.borderLight);
  pdf.setLineWidth(0.2);
  rHeaders.forEach((h, i) => {
    pdf.setFillColor(...COLORS.headerBg);
    pdf.rect(rx, y, rCols[i], rowH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.9);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, h, rx, y, rCols[i], rowH, i === 0 ? 'left' : i === 1 ? 'center' : 'right', 1.6);
    rx += rCols[i];
  });

  const compRows: Array<[string, string, string, string, boolean?]> = [
    ['Jasa Usaha', `${formulaResult.porsiUsaha}%`, formatIdNum(formulaResult.danaJasaUsaha, false), formatIdTarif(formulaResult.tarifJasaUsaha, 0)],
    ['Jasa Simpanan', `${formulaResult.porsiSimpanan}%`, formatIdNum(formulaResult.danaJasaSimpanan, false), formatIdTarif(formulaResult.tarifJasaSimpanan, 4)],
    ['Jasa Pinjaman', `${formulaResult.porsiPinjaman}%`, formatIdNum(formulaResult.danaJasaPinjaman, false), formatIdTarif(formulaResult.tarifJasaPinjaman, 4)],
    [
      'Jumlah',
      `${formulaResult.porsiUsaha + formulaResult.porsiSimpanan + formulaResult.porsiPinjaman}%`,
      formatIdNum(formulaResult.shuUntukAnggota, false),
      '-',
      true,
    ],
  ];

  compRows.forEach((vals, idx) => {
    const ry = y + (idx + 1) * rowH;
    const isBold = Boolean(vals[4]);
    let cx = rx0;
    for (let i = 0; i < 4; i++) {
      pdf.setFillColor(...(isBold ? COLORS.subHeaderBg : COLORS.white));
      pdf.rect(cx, ry, rCols[i], rowH, 'FD');
      pdf.setFont('helvetica', isBold ? 'bold' : 'normal');
      pdf.setFontSize(6.9);
      pdf.setTextColor(...(isBold ? COLORS.navy : COLORS.slateDark));
      drawCellText(pdf, String(vals[i]), cx, ry, rCols[i], rowH, i === 0 ? 'left' : i === 1 ? 'center' : 'right', 1.6);
      cx += rCols[i];
    }
  });

  // Small formula note under right table
  const noteY = y + 5 * rowH;
  pdf.setFillColor(...COLORS.zebraBg);
  pdf.rect(rx0, noteY, rightBoxW, 2 * rowH, 'FD');
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.4);
  pdf.setTextColor(...COLORS.slateDark);
  pdf.text(
    'Rumus:  JU = Dana JU ÷ Jml Anggota   |   JS = Simpanan × Tarif JS',
    rx0 + 2,
    noteY + 3.6
  );
  pdf.text(
    'JP = Jasa Pinjaman × Tarif JP   |   Total SHU = Pembulatan (JU + JS + JP)',
    rx0 + 2,
    noteY + 7.4
  );

  y += leftRows.length * rowH + 4.5;

  // Draw Table Header on Page 1
  y = drawTableHeader(y);

  // Table rows
  const dataRowH = 5.4;
  let sumSimp = 0;
  let sumJpBasis = 0;
  let sumJu = 0;
  let sumJs = 0;
  let sumJp = 0;
  let sumTotal = 0;

  if (filteredRows.length === 0) {
    pdf.setFillColor(...COLORS.white);
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.16);
    pdf.rect(marginX, y, contentW, 10, 'FD');
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(7.5);
    pdf.setTextColor(...COLORS.slateMuted);
    drawCellText(pdf, 'Tidak ada data anggota yang sesuai dengan filter pencarian.', marginX, y, contentW, 10, 'center', 2);
    y += 10;
  }

  filteredRows.forEach((row, idx) => {
    if (y + dataRowH > bottomLimit) {
      pdf.addPage();
      // Compact continuation heading
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.5);
      pdf.setTextColor(...COLORS.navy);
      pdf.text(`KOPERASI BRAMA JAYA SEJAHTERA — RINCIAN SHU ANGGOTA TAHUN BUKU ${year} (Lanjutan)`, marginX, 11);
      y = drawTableHeader(13.5);
    }

    sumSimp += row.totalSimpanan;
    sumJpBasis += row.jasaPinjamanBasis;
    sumJu += row.jasaUsaha;
    sumJs += row.jasaSimpanan;
    sumJp += row.jasaPinjaman;
    sumTotal += row.totalShu;

    const bg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
    let x = marginX;
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.16);

    const cells: string[] = [
      String(idx + 1),
      row.memberId,
      row.name,
      row.job || '-',
      formatIdNum(row.totalSimpanan, true),
      formatIdNum(row.jasaPinjamanBasis, true),
      formatIdNum(row.jasaUsaha, true),
      formatIdNum(row.jasaSimpanan, true),
      formatIdNum(row.jasaPinjaman, true),
      formatIdNum(row.totalShu, false),
    ];

    cols.forEach((c, cIdx) => {
      const fillRgb: [number, number, number] =
        cIdx === 9 ? (idx % 2 === 1 ? [240, 253, 244] : COLORS.white) : bg;
      pdf.setFillColor(...fillRgb);
      pdf.rect(x, y, c.w, dataRowH, 'FD');

      const isTotalCol = cIdx === 9;
      pdf.setFont('helvetica', isTotalCol ? 'bold' : 'normal');
      pdf.setFontSize(cIdx === 2 ? 6.8 : 6.7);
      pdf.setTextColor(...(isTotalCol ? COLORS.emerald : COLORS.navy));

      const maxTextW = c.w - 3;
      const valueText = cIdx === 2 || cIdx === 3 ? fitText(pdf, cells[cIdx], maxTextW) : cells[cIdx];
      drawCellText(pdf, valueText, x, y, c.w, dataRowH, c.align, 1.5);
      x += c.w;
    });

    y += dataRowH;
  });

  // Grand Total row
  const totalH = 6.6;
  if (y + totalH > bottomLimit) {
    pdf.addPage();
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(...COLORS.navy);
    pdf.text(`KOPERASI BRAMA JAYA SEJAHTERA — RINCIAN SHU ANGGOTA TAHUN BUKU ${year} (Total)`, marginX, 11);
    y = drawTableHeader(13.5);
  }

  const labelSpanW = cols[0].w + cols[1].w + cols[2].w + cols[3].w;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.3);
  pdf.setFillColor(...COLORS.totalBg);
  pdf.rect(marginX, y, labelSpanW, totalH, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.4);
  pdf.setTextColor(...COLORS.navy);
  drawCellText(
    pdf,
    `JUMLAH TOTAL (${filteredRows.length} ANGGOTA)`,
    marginX,
    y,
    labelSpanW,
    totalH,
    'center',
    2
  );

  const totalVals = [
    formatIdNum(sumSimp, false),
    formatIdNum(sumJpBasis, false),
    formatIdNum(sumJu, false),
    formatIdNum(sumJs, false),
    formatIdNum(sumJp, false),
    formatIdNum(sumTotal, false),
  ];

  let tx = marginX + labelSpanW;
  for (let i = 0; i < totalVals.length; i++) {
    const col = cols[4 + i];
    pdf.setFillColor(...(i === 5 ? COLORS.emeraldBg : COLORS.totalBg));
    pdf.rect(tx, y, col.w, totalH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.1);
    pdf.setTextColor(...(i === 5 ? COLORS.emerald : COLORS.navy));
    drawCellText(pdf, totalVals[i], tx, y, col.w, totalH, 'right', 1.5);
    tx += col.w;
  }
  y += totalH + 3;

  if (safeSelisih !== 0) {
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(6.6);
    pdf.setTextColor(...COLORS.slateMuted);
    pdf.text(
      `Catatan: Selisih pembulatan ${formatSafeRupiah(safeSelisih)} terjadi akibat pembulatan rupiah pada masing-masing baris anggota.`,
      marginX,
      y + 2.5
    );
    y += 5;
  } else {
    y += 4;
  }

  // Signature block (ensure enough vertical space)
  if (y + 34 > bottomLimit) {
    pdf.addPage();
    y = 18;
  }
  drawSignatures(pdf, pageWidth, marginX, y, formatDateIndo(new Date().toISOString()));

  // Running footer on all pages
  const footerLeft = `Dokumen Resmi RAT Koperasi Brama Jaya Sejahtera  •  Dicetak oleh: ${printedBy || 'Sistem BJS Digital'}  •  ${formatDateIndo(new Date().toISOString())}`;
  addPageFooters(pdf, marginX, footerLeft);

  savePdfWithToast(pdf, `Rincian_SHU_Anggota_BJS_${year}.pdf`);
}

/**
 * Export Rekapitulasi SHU (Bagian I, II, dan III) — A4 Portrait Formal Vector PDF
 */
export async function exportShuSummaryPdf(params: {
  year: number;
  operationalRatePct: number;
  unitRows: ShuPdfUnitRow[];
  totalLaba: number;
  totalModal: number;
  totalBiayaOps: number;
  totalHasilUsaha: number;
  ratRows: ShuPdfCostRow[];
  otherCostRows: ShuPdfCostRow[];
  totalBiayaRat: number;
  totalBiayaAll: number;
  shuDibagikan: number;
  distRows: ShuPdfDistRow[];
  printedBy?: string;
}): Promise<void> {
  const {
    year,
    operationalRatePct,
    unitRows,
    totalLaba,
    totalModal,
    totalBiayaOps,
    totalHasilUsaha,
    ratRows,
    otherCostRows,
    totalBiayaRat,
    totalBiayaAll,
    shuDibagikan,
    distRows,
    printedBy,
  } = params;

  const logo = await loadLogoDataUrl();
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();   // 210
  const pageHeight = pdf.internal.pageSize.getHeight(); // 297
  const marginX = 14;
  const contentW = pageWidth - marginX * 2;             // 182
  const bottomLimit = pageHeight - 16;

  let y = drawKopSurat(pdf, pageWidth, marginX, 11, logo);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11.5);
  pdf.setTextColor(...COLORS.maroon);
  pdf.text(`LAPORAN PERHITUNGAN & PEMBAGIAN SHU`, pageWidth / 2, y, { align: 'center' });
  y += 4.6;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(...COLORS.slateDark);
  pdf.text(`Koperasi Brama Jaya Sejahtera — Tahun Buku ${year}`, pageWidth / 2, y, { align: 'center' });
  y += 7;

  // --- SECTION I: HASIL USAHA ---
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(...COLORS.navy);
  pdf.text('I. HASIL USAHA', marginX, y);
  y += 2;
  pdf.setDrawColor(...COLORS.brandBlue);
  pdf.setLineWidth(0.45);
  pdf.line(marginX, y, pageWidth - marginX, y);
  y += 2.2;

  const uCols = [10, 52, 30, 30, 28, 32]; // sum = 182
  const uHeaders = ['No', 'Unit Usaha', 'Laba (Rp)', 'Perputaran Modal', `Biaya Ops (${formatIdPercent(operationalRatePct)})`, 'Hasil Usaha (Rp)'];
  const headerH = 7;
  let x = marginX;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.24);
  uHeaders.forEach((h, i) => {
    pdf.setFillColor(...COLORS.headerBg);
    pdf.rect(x, y, uCols[i], headerH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.9);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, h, x, y, uCols[i], headerH, i === 0 ? 'center' : i === 1 ? 'left' : 'right', 1.5);
    x += uCols[i];
  });
  y += headerH;

  const rH = 5.6;
  unitRows.forEach((row, idx) => {
    x = marginX;
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.16);
    const bg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
    const vals = [
      String(idx + 1),
      row.name,
      formatIdNum(row.laba, true),
      formatIdNum(row.perputaranModal, true),
      formatIdNum(row.biayaOps, true),
      formatIdNum(row.hasilUsaha, true),
    ];
    vals.forEach((v, i) => {
      pdf.setFillColor(...bg);
      pdf.rect(x, y, uCols[i], rH, 'FD');
      pdf.setFont('helvetica', i === 5 ? 'bold' : 'normal');
      pdf.setFontSize(7.3);
      pdf.setTextColor(...(i === 5 ? COLORS.emerald : COLORS.navy));
      drawCellText(pdf, v, x, y, uCols[i], rH, i === 0 ? 'center' : i === 1 ? 'left' : 'right', 1.6);
      x += uCols[i];
    });
    y += rH;
  });

  // Total row Section I
  x = marginX;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.28);
  const uTotalVals = [
    '',
    'Jumlah',
    formatIdNum(totalLaba, false),
    formatIdNum(totalModal, false),
    formatIdNum(totalBiayaOps, false),
    formatIdNum(totalHasilUsaha, false),
  ];
  uTotalVals.forEach((v, i) => {
    pdf.setFillColor(...(i === 5 ? COLORS.emeraldBg : COLORS.totalBg));
    pdf.rect(x, y, uCols[i], 6.4, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(...(i === 5 ? COLORS.emerald : COLORS.navy));
    drawCellText(pdf, v, x, y, uCols[i], 6.4, i === 0 ? 'center' : i === 1 ? 'left' : 'right', 1.6);
    x += uCols[i];
  });
  y += 11.5;

  // --- SECTION II: BIAYA DAN SISA HASIL USAHA ---
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(...COLORS.navy);
  pdf.text('II. BIAYA DAN SISA HASIL USAHA', marginX, y);
  y += 2;
  pdf.setDrawColor(...COLORS.brandBlue);
  pdf.setLineWidth(0.45);
  pdf.line(marginX, y, pageWidth - marginX, y);
  y += 2.2;

  const cCols = [10, 82, 28, 14, 18, 30]; // sum = 182
  const cHeaders = ['No', 'Uraian', 'Nominal (Rp)', 'Qty', 'Dihitung?', 'Jumlah (Rp)'];
  x = marginX;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.24);
  cHeaders.forEach((h, i) => {
    pdf.setFillColor(...COLORS.headerBg);
    pdf.rect(x, y, cCols[i], headerH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.1);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, h, x, y, cCols[i], headerH, i === 0 || i === 3 || i === 4 ? 'center' : i === 1 ? 'left' : 'right', 1.6);
    x += cCols[i];
  });
  y += headerH;

  const cRowH = 5.0;
  let itemNo = 1;
  const drawCostRow = (row: ShuPdfCostRow, idx: number) => {
    if (y + cRowH > bottomLimit) {
      pdf.addPage();
      y = 16;
    }
    x = marginX;
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.15);
    const bg = idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
    const label = row.note ? `${row.uraian} (${row.note})` : row.uraian;
    const vals = [
      String(itemNo++),
      fitText(pdf, label, cCols[1] - 3),
      formatIdNum(row.nominal, false),
      String(row.qty),
      row.counted ? 'Ya' : 'Tidak',
      formatIdNum(row.counted ? row.jumlah : 0, true),
    ];
    vals.forEach((v, i) => {
      pdf.setFillColor(...bg);
      pdf.rect(x, y, cCols[i], cRowH, 'FD');
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.0);
      pdf.setTextColor(...(row.counted ? COLORS.navy : COLORS.slateMuted));
      drawCellText(pdf, v, x, y, cCols[i], cRowH, i === 0 || i === 3 || i === 4 ? 'center' : i === 1 ? 'left' : 'right', 1.5);
      x += cCols[i];
    });
    y += cRowH;
  };

  ratRows.forEach((r, i) => drawCostRow(r, i));

  // Subtotal Biaya RAT
  const subLabelW = cCols[0] + cCols[1] + cCols[2] + cCols[3] + cCols[4];
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.22);
  pdf.setFillColor(...COLORS.subHeaderBg);
  pdf.rect(marginX, y, subLabelW, 5.6, 'FD');
  pdf.rect(marginX + subLabelW, y, cCols[5], 5.6, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.3);
  pdf.setTextColor(...COLORS.navy);
  drawCellText(pdf, 'Jumlah Biaya RAT', marginX, y, subLabelW, 5.6, 'right', 2);
  drawCellText(pdf, formatIdNum(totalBiayaRat, false), marginX + subLabelW, y, cCols[5], 5.6, 'right', 1.6);
  y += 5.6;

  otherCostRows.forEach((r, i) => drawCostRow(r, i));

  // TOTAL BIAYA
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.26);
  pdf.setFillColor(...COLORS.totalBg);
  pdf.rect(marginX, y, subLabelW, 6.0, 'FD');
  pdf.rect(marginX + subLabelW, y, cCols[5], 6.0, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(...COLORS.navy);
  drawCellText(pdf, 'TOTAL BIAYA', marginX, y, subLabelW, 6.0, 'right', 2);
  pdf.setTextColor(...COLORS.maroon);
  drawCellText(pdf, formatIdNum(totalBiayaAll, false), marginX + subLabelW, y, cCols[5], 6.0, 'right', 1.6);
  y += 8.5;

  // Summary box: Hasil Usaha - Total Biaya = SHU yang Dibagikan
  const sumW = contentW;
  const valW = 46;
  const sLines: Array<[string, string, boolean?]> = [
    ['Hasil Usaha (dari Bagian I)', formatIdNum(totalHasilUsaha, false)],
    ['Dikurangi Total Biaya (Bagian II)', formatIdNum(totalBiayaAll, false)],
    ['SISA HASIL USAHA (SHU) YANG DIBAGIKAN', formatIdNum(shuDibagikan, false), true],
  ];
  sLines.forEach(([label, val, highlight]) => {
    pdf.setDrawColor(...COLORS.navy);
    pdf.setLineWidth(highlight ? 0.32 : 0.2);
    pdf.setFillColor(...(highlight ? COLORS.emeraldBg : COLORS.white));
    pdf.rect(marginX, y, sumW - valW, 6.2, 'FD');
    pdf.rect(marginX + sumW - valW, y, valW, 6.2, 'FD');
    pdf.setFont('helvetica', highlight ? 'bold' : 'normal');
    pdf.setFontSize(highlight ? 8.2 : 7.5);
    pdf.setTextColor(...(highlight ? COLORS.emerald : COLORS.navy));
    drawCellText(pdf, label, marginX, y, sumW - valW, 6.2, 'right', 2.4);
    drawCellText(pdf, val, marginX + sumW - valW, y, valW, 6.2, 'right', 2.4);
    y += 6.2;
  });

  y += 6;

  // --- SECTION III: PEMBAGIAN SHU ---
  if (y + 62 > bottomLimit) {
    pdf.addPage();
    y = 16;
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(...COLORS.navy);
  pdf.text('III. PEMBAGIAN SHU', marginX, y);
  y += 2;
  pdf.setDrawColor(...COLORS.brandBlue);
  pdf.setLineWidth(0.45);
  pdf.line(marginX, y, pageWidth - marginX, y);
  y += 2.2;

  const dCols = [12, 92, 32, 46]; // sum = 182
  const dHeaders = ['No', 'Pos Pembagian', 'Persentase', 'Jumlah (Rp)'];
  x = marginX;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.24);
  dHeaders.forEach((h, i) => {
    pdf.setFillColor(...COLORS.headerBg);
    pdf.rect(x, y, dCols[i], headerH, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.3);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, h, x, y, dCols[i], headerH, i === 0 || i === 2 ? 'center' : i === 1 ? 'left' : 'right', 2);
    x += dCols[i];
  });
  y += headerH;

  let pctSum = 0;
  let nomSum = 0;
  distRows.forEach((d, idx) => {
    pctSum += d.persentase;
    nomSum += d.nominal;
    x = marginX;
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.16);
    const bg = d.highlight ? COLORS.emeraldBg : idx % 2 === 1 ? COLORS.zebraBg : COLORS.white;
    const vals = [String(idx + 1), d.uraian, formatIdPercent(d.persentase, 1), formatIdNum(d.nominal, false)];
    vals.forEach((v, i) => {
      pdf.setFillColor(...bg);
      pdf.rect(x, y, dCols[i], 5.6, 'FD');
      pdf.setFont('helvetica', d.highlight ? 'bold' : 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(...(d.highlight ? COLORS.emerald : COLORS.navy));
      drawCellText(pdf, v, x, y, dCols[i], 5.6, i === 0 || i === 2 ? 'center' : i === 1 ? 'left' : 'right', 2);
      x += dCols[i];
    });
    y += 5.6;
  });

  // Total row Section III
  x = marginX;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.28);
  const dTotals = ['', 'Jumlah', formatIdPercent(pctSum, 1), formatIdNum(nomSum, false)];
  dTotals.forEach((v, i) => {
    pdf.setFillColor(...COLORS.totalBg);
    pdf.rect(x, y, dCols[i], 6.4, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, v, x, y, dCols[i], 6.4, i === 0 || i === 2 ? 'center' : i === 1 ? 'left' : 'right', 2);
    x += dCols[i];
  });
  y += 12;

  if (y + 34 > bottomLimit) {
    pdf.addPage();
    y = 18;
  }
  drawSignatures(pdf, pageWidth, marginX, y, formatDateIndo(new Date().toISOString()));

  const footerLeft = `Laporan Rekapitulasi SHU BJS  •  Dicetak oleh: ${printedBy || 'Sistem BJS Digital'}  •  ${formatDateIndo(new Date().toISOString())}`;
  addPageFooters(pdf, marginX, footerLeft);

  savePdfWithToast(pdf, `Rekap_SHU_BJS_${year}.pdf`);
}

/**
 * Export Slip Rincian SHU Individual Anggota — A4 Portrait Formal Vector PDF
 */
export async function exportSingleMemberShuPdf(params: {
  year: number;
  memberRow: MemberShuFormulaRow;
  formulaResult: MemberShuFormulaResult;
}): Promise<void> {
  const { year, memberRow, formulaResult } = params;
  const logo = await loadLogoDataUrl();

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const marginX = 16;
  const contentW = pageWidth - marginX * 2; // 178

  let y = drawKopSurat(pdf, pageWidth, marginX, 12, logo);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.setTextColor(...COLORS.maroon);
  pdf.text(`SLIP RINCIAN SISA HASIL USAHA (SHU) ANGGOTA`, pageWidth / 2, y, { align: 'center' });
  y += 5;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.8);
  pdf.setTextColor(...COLORS.slateDark);
  pdf.text(`Tahun Buku ${year}  •  No. Dokumen: SHU-${year}/${memberRow.memberId}`, pageWidth / 2, y, { align: 'center' });
  y += 8;

  // Member identity card
  pdf.setFillColor(...COLORS.zebraBg);
  pdf.setDrawColor(...COLORS.borderLight);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(marginX, y, contentW, 24, 2, 2, 'FD');

  const metaLeft = [
    ['No. Registrasi', memberRow.memberId],
    ['Nama Anggota', memberRow.name],
    ['Unit Kerja', memberRow.job || '-'],
  ];
  const metaRight = [
    ['Status Keanggotaan', memberRow.status.toUpperCase()],
    [`Simpanan (${year})`, formatRupiah(memberRow.totalSimpanan)],
    [`Jasa Pinjaman (${year})`, formatRupiah(memberRow.jasaPinjamanBasis)],
  ];

  metaLeft.forEach(([lbl, val], i) => {
    const ry = y + 6.5 + i * 6.2;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(...COLORS.slateMuted);
    pdf.text(lbl, marginX + 4, ry);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(...COLORS.navy);
    pdf.text(`:  ${val}`, marginX + 34, ry);
  });

  metaRight.forEach(([lbl, val], i) => {
    const ry = y + 6.5 + i * 6.2;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(...COLORS.slateMuted);
    pdf.text(lbl, marginX + 94, ry);
    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(...COLORS.navy);
    pdf.text(`:  ${val}`, marginX + 129, ry);
  });

  y += 31;

  // Formula breakdown table
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(...COLORS.navy);
  pdf.text('RINCIAN PERHITUNGAN HAK SHU', marginX, y);
  y += 2.2;

  const cols = [42, 100, 36]; // sum = 178
  const headers = ['Komponen', 'Dasar Formula & Perhitungan', 'Nilai (Rp)'];
  let x = marginX;
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.24);
  headers.forEach((h, i) => {
    pdf.setFillColor(...COLORS.headerBg);
    pdf.rect(x, y, cols[i], 7.2, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.8);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, h, x, y, cols[i], 7.2, i === 2 ? 'right' : 'left', 2);
    x += cols[i];
  });
  y += 7.2;

  const breakdownRows = [
    {
      title: `Jasa Usaha (${formulaResult.porsiUsaha}%)`,
      desc: `${formatRupiah(formulaResult.danaJasaUsaha)} ÷ ${formulaResult.jumlahAnggota} anggota berhak\nTarif per anggota: ${formatIdTarif(formulaResult.tarifJasaUsaha, 0)}`,
      val: formatIdNum(memberRow.jasaUsaha, false),
    },
    {
      title: `Jasa Simpanan (${formulaResult.porsiSimpanan}%)`,
      desc: `${formatRupiah(memberRow.totalSimpanan)} × (${formatRupiah(formulaResult.danaJasaSimpanan)} ÷ ${formatRupiah(formulaResult.totalSimpananAnggota)})\nTarif simpanan: ${formatIdTarif(formulaResult.tarifJasaSimpanan, 4)}`,
      val: formatIdNum(memberRow.jasaSimpanan, false),
    },
    {
      title: `Jasa Pinjaman (${formulaResult.porsiPinjaman}%)`,
      desc: `${formatRupiah(memberRow.jasaPinjamanBasis)} × (${formatRupiah(formulaResult.danaJasaPinjaman)} ÷ ${formatRupiah(formulaResult.pembagiJasaPinjaman)})\nTarif pinjaman: ${formatIdTarif(formulaResult.tarifJasaPinjaman, 4)}`,
      val: formatIdNum(memberRow.jasaPinjaman, true),
    },
  ];

  breakdownRows.forEach((r, idx) => {
    const h = 13;
    x = marginX;
    pdf.setDrawColor(...COLORS.borderLight);
    pdf.setLineWidth(0.18);
    pdf.setFillColor(...(idx % 2 === 1 ? COLORS.zebraBg : COLORS.white));
    pdf.rect(x, y, cols[0], h, 'FD');
    pdf.rect(x + cols[0], y, cols[1], h, 'FD');
    pdf.rect(x + cols[0] + cols[1], y, cols[2], h, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.2);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, r.title, x, y, cols[0], h, 'left', 2.2);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(...COLORS.slateDark);
    const lines = r.desc.split('\n');
    pdf.text(lines[0], x + cols[0] + 2.2, y + 5.1);
    pdf.text(lines[1], x + cols[0] + 2.2, y + 9.4);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.6);
    pdf.setTextColor(...COLORS.navy);
    drawCellText(pdf, r.val, x + cols[0] + cols[1], y, cols[2], h, 'right', 2.2);
    y += h;
  });

  // Grand total row
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.32);
  pdf.setFillColor(...COLORS.emeraldBg);
  pdf.rect(marginX, y, cols[0] + cols[1], 9.2, 'FD');
  pdf.rect(marginX + cols[0] + cols[1], y, cols[2], 9.2, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.2);
  pdf.setTextColor(...COLORS.emerald);
  drawCellText(pdf, 'TOTAL SHU DITERIMA ANGGOTA', marginX, y, cols[0] + cols[1], 9.2, 'right', 2.5);
  drawCellText(pdf, formatRupiah(memberRow.totalShu), marginX + cols[0] + cols[1], y, cols[2], 9.2, 'right', 2.5);
  y += 12;

  // Terbilang box (auto-wrap for long wording)
  const terbilangText = `Terbilang: "${terbilangRupiah(normalizeZero(memberRow.totalShu))}"`;
  pdf.setFont('helvetica', 'italic');
  pdf.setFontSize(8.2);
  const terbilangLines = pdf.splitTextToSize(terbilangText, contentW - 8) as string[];
  const tbBoxH = Math.max(11, terbilangLines.length * 4.5 + 5);
  pdf.setFillColor(...COLORS.subHeaderBg);
  pdf.setDrawColor(...COLORS.borderLight);
  pdf.setLineWidth(0.2);
  pdf.roundedRect(marginX, y, contentW, tbBoxH, 1.5, 1.5, 'FD');
  pdf.setTextColor(...COLORS.navy);
  terbilangLines.forEach((line, i) => {
    pdf.text(line, marginX + 4, y + 6.4 + i * 4.5);
  });
  y += tbBoxH + 6;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.6);
  pdf.setTextColor(...COLORS.slateMuted);
  pdf.text(
    'Catatan: Total SHU dihitung dari pembulatan penjumlahan nilai eksak (sebelum pembulatan per komponen) sesuai formula RAT Koperasi Brama Jaya Sejahtera.',
    marginX,
    y,
    { maxWidth: contentW }
  );
  y += 16;

  drawSignatures(pdf, pageWidth, marginX, y, formatDateIndo(new Date().toISOString()));

  addPageFooters(
    pdf,
    marginX,
    `Slip Resmi SHU Anggota — Koperasi Brama Jaya Sejahtera  •  ${formatDateIndo(new Date().toISOString())}`
  );

  const safeName = memberRow.name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  savePdfWithToast(pdf, `Slip_SHU_${memberRow.memberId}_${safeName}_${year}.pdf`);
}
