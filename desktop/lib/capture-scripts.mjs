export function makeWarmRenderJs(req) {
  return `(async () => {
    try {
      if (!window.__framesCapture || typeof window.__framesCapture.render !== 'function') {
        return { ok: false, needsRecovery: true, error: 'Warm capture runtime not initialized' };
      }
      await window.__framesCapture.render(${JSON.stringify(req)});
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        needsRecovery: true,
        error: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      };
    }
  })()`;
}

export const READ_CAPTURE_STATE_JS = `(() => {
  const errEl = document.querySelector('.fr-frame-error');
  if (errEl) {
    const rawJson = errEl.getAttribute('data-error-json');
    const kind = errEl.getAttribute('data-error-kind') || 'render-error';
    let parsed = null;
    if (rawJson) { try { parsed = JSON.parse(rawJson); } catch {} }
    return {
      errorState: {
        kind,
        message: errEl.textContent?.trim() || 'Frame render error',
        details: parsed,
      },
    };
  }
  const el = document.getElementById('frames-capture-target');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return {
    targetBox: {
      x: Math.floor(r.left),
      y: Math.floor(r.top),
      width: Math.ceil(r.width),
      height: Math.ceil(r.height),
    },
  };
})()`;

export function makeSubtargetJs(blockId, selector, pad) {
  return `(() => {
    const root = document.getElementById('frames-capture-target');
    if (!root) return { error: 'Missing capture root' };
    const blockId = ${JSON.stringify(blockId)};
    const selector = ${JSON.stringify(selector)};
    const pad = ${JSON.stringify(pad)};
    const rootRect = root.getBoundingClientRect();
    const availableBlocks = Array.from(root.querySelectorAll('[data-frame-block]'))
      .map((n) => n.getAttribute('data-frame-block')).filter(Boolean);
    let el = null;
    try {
      el = blockId
        ? root.querySelector('[data-frame-block="' + CSS.escape(blockId) + '"]')
        : root.querySelector(selector);
    } catch (err) {
      return {
        error: 'Invalid selector: ' + (err instanceof Error ? err.message : String(err)),
        availableBlocks,
      };
    }
    if (!el) {
      return {
        error: blockId
          ? 'Block "' + blockId + '" not found in frame'
          : 'Selector "' + selector + '" matched no element in frame',
        availableBlocks,
      };
    }
    const r = el.getBoundingClientRect();
    const left = Math.max(Math.floor(rootRect.left), Math.floor(r.left - pad));
    const top = Math.max(Math.floor(rootRect.top), Math.floor(r.top - pad));
    const right = Math.min(Math.ceil(rootRect.right), Math.ceil(r.right + pad));
    const bottom = Math.min(Math.ceil(rootRect.bottom), Math.ceil(r.bottom + pad));
    return {
      box: { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) },
    };
  })()`;
}

export function makeInspectJs(selector) {
  return `(() => {
    const root = document.getElementById('frames-capture-target');
    const surface = root?.querySelector('.fr-frame-surface') || root;
    const sr = surface.getBoundingClientRect();
    const round = (n) => Math.round(n * 2) / 2;
    const measure = (el) => {
      const r = el.getBoundingClientRect();
      const x = round(r.left - sr.left), y = round(r.top - sr.top);
      const width = round(r.width), height = round(r.height);
      const right = round(x + width), bottom = round(y + height);
      return {
        x, y, width, height, right, bottom,
        centerX: round(x + width / 2),
        centerY: round(y + height / 2),
        overflowsFrame: x < -0.5 || y < -0.5 || right > sr.width + 0.5 || bottom > sr.height + 0.5,
      };
    };
    const blocks = Array.from(surface.querySelectorAll('[data-frame-block]')).map((el) => ({
      id: el.getAttribute('data-frame-block'),
      ...measure(el),
    }));
    const sel = ${JSON.stringify(selector)};
    let matches = null, selectorError = null;
    if (sel) {
      try {
        const els = Array.from(surface.querySelectorAll(sel)).slice(0, 60);
        matches = els.map((el, idx) => {
          const box = measure(el), prev = idx > 0 ? measure(els[idx - 1]) : null;
          const text = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
          return {
            index: idx,
            tag: el.tagName.toLowerCase(),
            ...(text ? { text } : {}),
            ...box,
            ...(prev ? {
              gapFromPrevY: round(box.y - prev.bottom),
              stepFromPrevY: round(box.y - prev.y),
              gapFromPrevX: round(box.x - prev.right),
            } : {}),
          };
        });
      } catch (err) {
        selectorError = err instanceof Error ? err.message : String(err);
      }
    }
    return {
      size: { width: round(sr.width), height: round(sr.height) },
      blocks,
      ...(matches !== null ? { matches } : {}),
      ...(selectorError ? { selectorError } : {}),
    };
  })()`;
}
