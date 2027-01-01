/**
 * Stitches multiple captured PNG buffers into a single labeled contact sheet PNG
 * inside an existing Electron BrowserWindow using Chromium's native 2D canvas
 * (no external ImageMagick dependency).
 */
export async function stitchContactSheet(win, tiles, opts = {}) {
  if (!Array.isArray(tiles) || tiles.length === 0) {
    throw new Error("No tiles to stitch into contact sheet");
  }

  const columns =
    Number.isInteger(opts.columns) && opts.columns > 0
      ? opts.columns
      : tiles.length <= 2
        ? tiles.length
        : Math.min(4, Math.ceil(Math.sqrt(tiles.length)));
  const maxTileWidth = Math.max(320, Number(opts.maxTileWidth) || 960);
  const darkBg = opts.dark === true;

  const payload = tiles.map((t) => ({
    label: t.label,
    dataUrl: `data:image/png;base64,${t.png.toString("base64")}`,
  }));

  const dataUrl = await win.webContents.executeJavaScript(`(async () => {
    const tiles = ${JSON.stringify(payload)};
    const cols = ${JSON.stringify(columns)};
    const maxW = ${JSON.stringify(maxTileWidth)};
    const dark = ${JSON.stringify(darkBg)};
    const pad = 28;
    const gap = 24;
    const labelH = 26;

    const loaded = await Promise.all(tiles.map((t) => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
        resolve({
          label: t.label,
          img,
          w: Math.max(1, Math.round(img.naturalWidth * scale)),
          h: Math.max(1, Math.round(img.naturalHeight * scale)),
        });
      };
      img.onerror = () => reject(new Error('Failed to decode tile: ' + t.label));
      img.src = t.dataUrl;
    })));

    const rows = [];
    for (let i = 0; i < loaded.length; i += cols) {
      rows.push(loaded.slice(i, i + cols));
    }

    const colWidths = Array(cols).fill(0);
    for (const row of rows) {
      row.forEach((cell, c) => {
        if (cell.w > colWidths[c]) colWidths[c] = cell.w;
      });
    }
    const rowHeights = rows.map((row) => Math.max(...row.map((c) => c.h)) + labelH);

    const totalW = pad * 2 + colWidths.reduce((s, w) => s + w, 0) + gap * Math.max(0, cols - 1);
    const totalH = pad * 2 + rowHeights.reduce((s, h) => s + h, 0) + gap * Math.max(0, rows.length - 1);

    const canvas = document.createElement('canvas');
    canvas.width = totalW;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = dark ? '#0b0b0d' : '#dcdce1';
    ctx.fillRect(0, 0, totalW, totalH);

    ctx.font = '600 14px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    ctx.textBaseline = 'middle';

    let y = pad;
    for (let r = 0; r < rows.length; r += 1) {
      let x = pad;
      for (let c = 0; c < rows[r].length; c += 1) {
        const cell = rows[r][c];
        ctx.fillStyle = dark ? '#c2c2cb' : '#3f3f46';
        ctx.fillText(cell.label, x + 2, y + labelH / 2 - 2);
        ctx.drawImage(cell.img, x, y + labelH, cell.w, cell.h);
        ctx.strokeStyle = dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + labelH + 0.5, cell.w - 1, cell.h - 1);
        x += colWidths[c] + gap;
      }
      y += rowHeights[r] + gap;
    }

    return { dataUrl: canvas.toDataURL('image/png'), width: totalW, height: totalH };
  })()`);

  const base64 = dataUrl.dataUrl.replace(/^data:image\/png;base64,/, "");
  return {
    png: Buffer.from(base64, "base64"),
    width: dataUrl.width,
    height: dataUrl.height,
  };
}
