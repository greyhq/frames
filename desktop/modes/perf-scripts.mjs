export const INTERACTIVE_PERF_SCRIPT = `(async () => {
  const summarize = (deltas, jsTimes) => {
    const sorted = [...deltas].sort((a, b) => a - b);
    const pick = (p) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0).toFixed(2));
    const avg = deltas.reduce((s, v) => s + v, 0) / Math.max(1, deltas.length);
    const avgJs = jsTimes.reduce((s, v) => s + v, 0) / Math.max(1, jsTimes.length);
    return {
      frames: deltas.length,
      p50Ms: pick(0.5),
      p95Ms: pick(0.95),
      maxMs: pick(1),
      fps: Number((1000 / Math.max(1, avg)).toFixed(1)),
      over8ms: deltas.filter((d) => d > 9.0).length,
      over16ms: deltas.filter((d) => d > 17.5).length,
      avgJsMs: Number(avgJs.toFixed(2)),
    };
  };

  const runFrames = async (count, fn) => {
    const deltas = [];
    const jsTimes = [];
    await new Promise((r) => requestAnimationFrame(r));
    let prev = performance.now();
    for (let i = 0; i < count; i += 1) {
      const t0 = performance.now();
      fn(i);
      jsTimes.push(performance.now() - t0);
      const now = await new Promise((r) => requestAnimationFrame(r));
      deltas.push(now - prev);
      prev = now;
    }
    return summarize(deltas, jsTimes);
  };

  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const vp = document.querySelector('.fr-viewport');

  // 1. Pan over clear canvas
  window.__frames.zoomToFit(false);
  await raf();
  const panClear = await runFrames(60, (i) => {
    vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: i < 30 ? 12 : -12, deltaY: 0 }));
  });

  // 2. Pan directly under topbar WebGL2 Liquid Glass
  window.__frames.zoomTo(1.2, window.innerWidth / 2, window.innerHeight / 2, false);
  const card = document.querySelector('[data-frame-id="controls"]');
  if (card) {
    const r = card.getBoundingClientRect();
    window.__frames.panBy(100 - r.left, -r.top - 20);
  }
  await raf();
  const panUnderGlass = await runFrames(60, (i) => {
    vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: i < 30 ? 8 : -8, deltaY: i % 2 === 0 ? 1 : -1 }));
  });

  // 3. Pinch-zoom under Liquid Glass
  const zoomUnderGlass = await runFrames(40, (i) => {
    const deltaY = i < 20 ? -8 : 8;
    vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY, clientX: 300, clientY: 80 }));
  });

  // 4. Page switcher morph open + lazy switch to 2nd page + switch back
  const trigger = document.querySelector('.fr-title-trigger');
  trigger?.click();
  const selectMorphOpen = await runFrames(28, () => {});
  let lazyPageSwitch = null;
  const pageRows = Array.from(document.querySelectorAll('.fr-glass-select-row[role="option"]'));
  const secondRow = pageRows.find((el) => el.getAttribute('data-active') !== 'true');
  const firstRow = pageRows.find((el) => el.getAttribute('data-active') === 'true');
  if (secondRow && firstRow) {
    const firstFrameId = document.querySelector('[data-frame-id]')?.getAttribute('data-frame-id') || '';
    const tSwitch0 = performance.now();
    secondRow.click();
    let switchedMs = null;
    for (let i = 0; i < 120; i += 1) {
      await raf();
      const curFrameId = document.querySelector('[data-frame-id]')?.getAttribute('data-frame-id') || '';
      if (curFrameId && curFrameId !== firstFrameId) {
        switchedMs = Number((performance.now() - tSwitch0).toFixed(1));
        break;
      }
    }
    const postSwitchFrames = await runFrames(20, () => {});
    // Switch back to original page so remaining checks have [data-slot="switch"]
    trigger?.click();
    await raf();
    const backRow = Array.from(document.querySelectorAll('.fr-glass-select-row[role="option"]'))
      .find((el) => el.textContent?.includes(firstRow.textContent?.trim() || ''));
    backRow?.click();
    for (let i = 0; i < 120; i += 1) {
      await raf();
      if (document.querySelector('[data-slot="switch"]')) break;
    }
    lazyPageSwitch = { switchedMs, ...postSwitchFrames };
  } else {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  }
  const selectMorphClose = await runFrames(24, () => {});

  // 5. Zoom menu open + close
  const zoomBtn = document.querySelector('.fr-zoom-btn');
  zoomBtn?.click();
  const zoomMenuOpen = await runFrames(24, () => {});
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  const zoomMenuClose = await runFrames(20, () => {});

  // 6. Theme segmented GlassLens clicks (Light -> Dark -> Both -> Light)
  const clickTheme = async (ariaLabel) => {
    const btn = document.querySelector(\`button[aria-label="\${ariaLabel}"]\`);
    const t0 = performance.now();
    btn?.click();
    await raf();
    const commitMs = Number((performance.now() - t0).toFixed(1));
    const pacing = await runFrames(24, () => {});
    return { commitMs, ...pacing };
  };
  const themeToDark = await clickTheme('Dark mode');
  const themeToBoth = await clickTheme('Both Light and Dark');
  const themeToLight = await clickTheme('Light mode');

  // 7. Note Mode button -> drop pin on frame -> save note -> drag pin 20 frames -> clear
  window.__frames.zoomToFit(false);
  await raf();
  await raf();
  let notePinDrag = null;
  const noteBtn = document.querySelector('button[aria-label="Toggle Note Mode"]');
  const surface = document.querySelector('[data-frame-id="controls"] .fr-frame-surface');
  if (noteBtn && surface) {
    noteBtn.click();
    await raf();
    await raf();
    const sr = surface.getBoundingClientRect();
    vp.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, button: 0, pointerId: 31,
      clientX: Math.round(sr.left + sr.width * 0.25),
      clientY: Math.round(sr.top + sr.height * 0.45),
    }));
    await raf();
    await raf();
    const ta = document.querySelector('.fr-note-textarea');
    if (ta) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(ta, 'Perf pin');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await raf();
    document.querySelector('.fr-note-action-btn--primary')?.click();
    await raf();
    await raf();
    const pin = document.querySelector('.fr-note-pin');
    if (pin) {
      const pr = pin.getBoundingClientRect();
      const startX = pr.left + pr.width / 2;
      const startY = pr.top + pr.height / 2;
      pin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 32, clientX: startX, clientY: startY }));
      notePinDrag = await runFrames(20, (i) => {
        pin.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 32, clientX: startX + (i + 1) * 4, clientY: startY }));
      });
      pin.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 32, clientX: startX + 80, clientY: startY }));
      await raf();
    }
    document.querySelector('.fr-feedback-clear-btn')?.click();
    noteBtn.click();
    await raf();
  }

  // 8. Interact Mode button -> click live Switch inside frame -> verify state flips -> toggle off
  let interactClick = null;
  const interactBtn = document.querySelector('button[aria-label="Toggle Interact Mode"]');
  const liveSwitch = document.querySelector('[data-slot="switch"]');
  if (interactBtn && liveSwitch) {
    const before = liveSwitch.getAttribute('aria-checked');
    interactBtn.click();
    await raf();
    const t0 = performance.now();
    liveSwitch.click();
    await raf();
    const toggleMs = Number((performance.now() - t0).toFixed(1));
    const flipped = liveSwitch.getAttribute('aria-checked') !== before;
    liveSwitch.click();
    interactBtn.click();
    await raf();
    interactClick = { toggleMs, flipped };
  }

  // 9. Idle observation (1000ms after toast settles) — verify zero idle GlassSurface canvas redraws
  window.__frames.zoomToFit(false);
  for (let i = 0; i < 45; i += 1) {
    if (!document.querySelector('[role="status"]')) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 400));
  let idleGlassDraws = 0;
  let idleFirstStack = "";
  const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function(...args) {
    idleGlassDraws += 1;
    if (!idleFirstStack) {
      idleFirstStack = (new Error().stack || "").split("\\n").slice(1, 6).join(" | ");
    }
    return origDrawImage.apply(this, args);
  };
  await new Promise((r) => setTimeout(r, 1000));
  CanvasRenderingContext2D.prototype.drawImage = origDrawImage;

  const resources = performance
    .getEntriesByType('resource')
    .map((e) => ({
      name: e.name.replace(/^https?:\\/\\/[^/]+/, '').slice(0, 110),
      durationMs: Number(e.duration.toFixed(2)),
      transferBytes: e.transferSize || 0,
      encodedBytes: e.encodedBodySize || 0,
    }))
    .sort((a, b) => b.durationMs - a.durationMs);

  const mem = performance.memory
    ? {
        usedHeapMB: Number((performance.memory.usedJSHeapSize / 1048576).toFixed(1)),
        totalHeapMB: Number((performance.memory.totalJSHeapSize / 1048576).toFixed(1)),
      }
    : null;

  return {
    panClear,
    panUnderGlass,
    zoomUnderGlass,
    selectMorphOpen,
    selectMorphClose,
    lazyPageSwitch,
    zoomMenuOpen,
    zoomMenuClose,
    themeToDark,
    themeToBoth,
    themeToLight,
    notePinDrag,
    interactClick,
    idle1000ms: {
      canvas2dDrawImageCalls: idleGlassDraws,
      firstStack: idleFirstStack,
      memory: mem,
    },
    rendererResources: {
      count: resources.length,
      totalEncodedKB: Number((resources.reduce((s, r) => s + r.encodedBytes, 0) / 1024).toFixed(1)),
      topSlowest: resources.slice(0, 12),
    },
  };
})()`;
