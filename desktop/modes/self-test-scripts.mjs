export const FIT_CHECK_SCRIPT = `(async () => {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }
  if (!window.__frames) return null;
  let sw = document.querySelector('[data-slot="switch"]');
  if (!sw) {
    window.__frames.selectPage('screener-exploration');
    return null;
  }
  window.__frames.zoomToFit(false);
  const grid = document.querySelector('.fr-board-grid');
  const r = grid.getBoundingClientRect();
  const insets = window.__frames.getSafeInsets();
  const usableW = window.innerWidth - insets.leading - insets.trailing;
  const usableH = window.innerHeight - insets.top - insets.bottom;
  const targetCx = insets.leading + usableW / 2;
  const targetCy = insets.top + usableH / 2;
  const driftX = Math.abs((r.left + r.width / 2) - targetCx);
  const driftY = Math.abs((r.top + r.height / 2) - targetCy);
  return {
    fitZoom: Number(window.__frames.getViewport().zoom.toFixed(3)),
    driftX: Number(driftX.toFixed(2)),
    driftY: Number(driftY.toFixed(2)),
    notClippedBySidebar: r.left >= insets.leading - 1,
    centered: driftX < 3 && driftY < 3,
  };
})()`;

export const PAN_SENSITIVITY_SCRIPT = `(() => {
  const sw = document.querySelector('[data-slot="switch"]');
  const vp = document.querySelector('.fr-viewport');
  const results = {};
  for (const z of [0.35, 1.0, 2.5]) {
    window.__frames.zoomTo(z, window.innerWidth / 2, window.innerHeight / 2, false);
    const before = sw.getBoundingClientRect().left;
    vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 100, deltaY: 0 }));
    const after = sw.getBoundingClientRect().left;
    results[String(z)] = Number((before - after).toFixed(2));
  }
  const ok = Math.abs(results['0.35'] - 100) < 1 && Math.abs(results['1'] - 100) < 1 && Math.abs(results['2.5'] - 100) < 1;
  return { ok, screenPxPer100Wheel: results };
})()`;

export const ZOOM_REPORT_SCRIPT = `(async () => {
  const vp = document.querySelector('.fr-viewport');
  window.__frames.zoomTo(1.0, window.innerWidth / 2, window.innerHeight / 2, false);

  vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, metaKey: true, deltaY: -100, clientX: window.innerWidth / 2, clientY: window.innerHeight / 2 }));
  let prevSpringZ = 1.0;
  let stableFrames = 0;
  for (let f = 0; f < 90; f += 1) {
    await new Promise((r) => requestAnimationFrame(r));
    const curZ = window.__frames.getViewport().zoom;
    if (Math.abs(curZ - prevSpringZ) < 0.0005 && curZ > 1.001) {
      stableFrames += 1;
      if (stableFrames >= 2) break;
    } else {
      stableFrames = 0;
    }
    prevSpringZ = curZ;
  }
  const afterOneNotch = Number(window.__frames.getViewport().zoom.toFixed(3));
  const granularWheelOk = afterOneNotch > 1.06 && afterOneNotch <= 1.25;

  window.__frames.zoomTo(1.75, 420, 310, false);
  window.__frames.panBy(140, -90);
  const vpBeforeTheme = window.__frames.getViewport();
  window.__frames.setTheme("dark");
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
  const vpAfterDark = window.__frames.getViewport();
  window.__frames.setTheme("light");
  await new Promise((r) => requestAnimationFrame(r));
  const themePreservesViewport =
    Math.abs(vpAfterDark.x - vpBeforeTheme.x) < 0.5 &&
    Math.abs(vpAfterDark.y - vpBeforeTheme.y) < 0.5 &&
    Math.abs(vpAfterDark.zoom - vpBeforeTheme.zoom) < 0.001;

  const swLive = document.querySelector('[data-slot="switch"]');
  window.__frames.zoomTo(1.0, window.innerWidth / 2, window.innerHeight / 2, false);
  const r0 = swLive.getBoundingClientRect();
  window.__frames.panBy(window.innerWidth / 2 - (r0.left + r0.width / 2), window.innerHeight / 2 - (r0.top + r0.height / 2));

  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const seq = [
    1.15, 1.32, 1.55, 1.85, 2.20, 2.50,
    2.10, 1.65, 1.20, 0.85, 0.60, 0.45,
    0.70, 1.05, 1.40, 1.75, 2.05, 2.25, 2.40, 2.50,
  ];
  let prevZ = 1.0;
  const jsDurations = [];
  for (const targetZ of seq) {
    const t0 = performance.now();
    window.__frames.zoomBy(targetZ / prevZ, cx, cy);
    jsDurations.push(performance.now() - t0);
    prevZ = targetZ;
    await new Promise((r) => requestAnimationFrame(r));
  }

  const sr = swLive.getBoundingClientRect();
  const thumb = document.querySelector('[data-slot="switch-thumb"]');
  const tr = thumb.getBoundingClientRect();
  const driftX = Math.abs((sr.left + sr.width / 2) - cx);
  const driftY = Math.abs((sr.top + sr.height / 2) - cy);
  const avgZoomJsMs = jsDurations.reduce((a, b) => a + b, 0) / jsDurations.length;

  return {
    afterOneNotch,
    granularWheelOk,
    themePreservesViewport,
    finalZoom: Number(window.__frames.getViewport().zoom.toFixed(3)),
    burstSteps: seq.length,
    driftX: Number(driftX.toFixed(2)),
    driftY: Number(driftY.toFixed(2)),
    centeredWithoutJump: driftX < 1 && driftY < 1,
    thumbInsideSwitch: tr.left >= sr.left - 3 && tr.right <= sr.right + 3 && tr.top >= sr.top - 3 && tr.bottom <= sr.bottom + 3,
    avgZoomJsMs: Number(avgZoomJsMs.toFixed(3)),
  };
})()`;

export const DRAG_CHECK_SCRIPT = `(async () => {
  const vp = document.querySelector('.fr-viewport');
  const sw = document.querySelector('[data-slot="switch"]');
  const beforeChecked = sw.getAttribute('aria-checked');
  const beforeLeft = sw.getBoundingClientRect().left;
  const r = sw.getBoundingClientRect();

  vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: r.left + 10, clientY: r.top + 10 }));
  for (let i = 1; i <= 30; i++) {
    vp.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, clientX: r.left + 10 + i * 4, clientY: r.top + 10 + i * 2 }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  vp.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: r.left + 130, clientY: r.top + 70 }));

  return {
    movedScreenX: Number((sw.getBoundingClientRect().left - beforeLeft).toFixed(1)),
    selectionLength: (window.getSelection()?.toString() ?? '').length,
    switchUnchanged: sw.getAttribute('aria-checked') === beforeChecked,
  };
})()`;

export const FEEDBACK_CHECK_SCRIPT = `(async () => {
  window.__frames.setTheme("dark");
  window.__frames.zoomToFit(false);
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
  const surface = document.querySelector('[data-frame-id="controls"] .fr-frame-surface');
  if (!surface) return { ok: false };
  const r = surface.getBoundingClientRect();
  const cx = Math.round(r.left + r.width * 0.35);
  const cy = Math.round(r.top + r.height * 0.45);
  const vp = document.querySelector('.fr-viewport');
  vp.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
  await new Promise((r) => requestAnimationFrame(r));
  const menuVisible = Boolean(document.querySelector('.fr-context-menu-anchor'));
  const addNoteBtn = Array.from(document.querySelectorAll('.fr-context-menu-item')).find((el) => el.textContent?.includes('Add Note'));
  addNoteBtn?.click();
  await new Promise((r) => requestAnimationFrame(r));
  const textarea = document.querySelector('.fr-note-textarea');
  if (textarea) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(textarea, 'Tighten spacing between filter pills');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await new Promise((r) => requestAnimationFrame(r));
  document.querySelector('.fr-note-action-btn--primary')?.click();
  await new Promise((r) => requestAnimationFrame(r));
  const pin = document.querySelector('.fr-note-pin');
  const leftBefore = pin ? parseFloat(pin.style.left) : 0;
  if (pin) {
    const pr = pin.getBoundingClientRect();
    pin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: pr.left + 10, clientY: pr.top + 10 }));
    pin.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: pr.left + 70, clientY: pr.top + 10 }));
    pin.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: pr.left + 70, clientY: pr.top + 10 }));
  }
  await new Promise((r) => requestAnimationFrame(r));
  const leftAfter = document.querySelector('.fr-note-pin') ? parseFloat(document.querySelector('.fr-note-pin').style.left) : 0;
  const pinMoved = leftAfter > leftBefore + 20;
  const movedPin = document.querySelector('.fr-note-pin');
  if (movedPin) {
    const pr = movedPin.getBoundingClientRect();
    movedPin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: pr.left + 10, clientY: pr.top + 10 }));
    movedPin.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: pr.left + 10, clientY: pr.top + 10 }));
  }
  await new Promise((r) => requestAnimationFrame(r));
  const taColor = document.querySelector('.fr-note-textarea') ? getComputedStyle(document.querySelector('.fr-note-textarea')).color : '';
  const hasCopyPill = Boolean(document.querySelector('.fr-feedback-copy-btn'));
  return {
    ok: Boolean(menuVisible && pinMoved && hasCopyPill && taColor && !taColor.startsWith('rgb(0, 0, 0')),
    menuVisible,
    pinMoved,
    hasCopyPill,
    taColor,
  };
})()`;

export const CMD_PAN_AND_MENU_SCRIPT = `(async () => {
  await new Promise((r) => requestAnimationFrame(r));
  const surface = document.querySelector('[data-frame-id="controls"] .fr-frame-surface');
  if (!surface) return { ok: false, reason: 'no-surface' };
  const vp = document.querySelector('.fr-viewport');
  const r0 = surface.getBoundingClientRect();

  vp.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, metaKey: true, pointerId: 21, clientX: r0.left + 30, clientY: r0.top + 30 }));
  vp.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, metaKey: true, pointerId: 21, clientX: r0.left + 110, clientY: r0.top + 30 }));
  vp.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, metaKey: true, pointerId: 21, clientX: r0.left + 110, clientY: r0.top + 30 }));
  await new Promise((r) => requestAnimationFrame(r));
  const r1 = surface.getBoundingClientRect();
  const cmdDragDeltaX = Number((r1.left - r0.left).toFixed(1));
  const toastAfterCmdDrag = document.querySelector('[role="status"]')?.textContent ?? '';

  vp.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r1.left + 40), clientY: Math.round(r1.top + 40) }));
  await new Promise((r) => requestAnimationFrame(r));
  const menuRect = document.querySelector('.fr-context-menu-anchor')?.getBoundingClientRect();
  return {
    cmdDragDeltaX,
    cmdDragNoCopyToast: toastAfterCmdDrag === '' || !toastAfterCmdDrag.includes('Copied'),
    menuRect: menuRect ? { x: Math.max(0, Math.floor(menuRect.left - 16)), y: Math.max(0, Math.floor(menuRect.top - 16)), width: Math.ceil(menuRect.width + 32), height: Math.ceil(menuRect.height + 32) } : null,
  };
})()`;

export const COPY_PNG_CLICK_SCRIPT = `(async () => {
  const pngBtn = Array.from(document.querySelectorAll('.fr-context-menu-item')).find((el) => el.textContent?.includes('Copy Frame PNG'));
  pngBtn?.click();
  let finalToast = '';
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 80));
    const txt = document.querySelector('[role="status"]')?.textContent ?? '';
    if (txt && txt.includes('PNG') && txt !== 'Copying PNG…') {
      finalToast = txt;
      break;
    }
  }
  return finalToast;
})()`;
