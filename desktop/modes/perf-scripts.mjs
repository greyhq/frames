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

  const vp = document.querySelector('.fr-viewport');

  window.__frames.zoomToFit(false);
  await new Promise((r) => requestAnimationFrame(r));
  const panClear = await runFrames(60, (i) => {
    vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: i < 30 ? 12 : -12, deltaY: 0 }));
  });

  window.__frames.zoomTo(1.2, window.innerWidth / 2, window.innerHeight / 2, false);
  const card = document.querySelector('[data-frame-id="controls"]');
  if (card) {
    const r = card.getBoundingClientRect();
    window.__frames.panBy(100 - r.left, -r.top - 20);
  }
  await new Promise((r) => requestAnimationFrame(r));
  const panUnderGlass = await runFrames(60, (i) => {
    vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: i < 30 ? 8 : -8, deltaY: i % 2 === 0 ? 1 : -1 }));
  });

  const zoomUnderGlass = await runFrames(40, (i) => {
    const deltaY = i < 20 ? -8 : 8;
    vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY, clientX: 300, clientY: 80 }));
  });

  const trigger = document.querySelector('.fr-title-trigger');
  trigger?.click();
  const selectMorphOpen = await runFrames(30, () => {});
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  const selectMorphClose = await runFrames(30, () => {});

  window.__frames.zoomToFit(false);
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
