/* PlantVirusDB — shared browser-local tool progress/ETA controllers (v2, narrow API).
 *
 * Two deep modules over one private core:
 *   createStageProgress(options)  — stage plan + per-stage estimate/ETA
 *   createMeterProgress(options)  — determinate percent/bytes/pairs + rate ETA
 *
 * Private core owns DOM updates, ARIA, elapsed/ETA math, timers, indeterminate and
 * done/error states, and the one-frame yield that lets the browser paint before a
 * blocking WASM call.
 *
 * Classic script. Exposes window.PVDBToolProgress:
 *   createStageProgress({ stages, weighted, estimate, selectors, classes, labels, format, autoTickMs })
 *   createMeterProgress({ selectors, classes, labels, format, autoTickMs })
 *   fmtDuration(seconds), fmtRange(low, high), nextFrame()
 */
(function (global) {
  'use strict';

  if (global.PVDBToolProgress && global.PVDBToolProgress.version === '2.0.0') return;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function fmtDuration(seconds) {
    var value = Math.max(0, Number(seconds) || 0);
    if (value < 1) return '<1s';
    if (value < 60) return Math.round(value) + 's';
    var minutes = Math.floor(value / 60);
    var rest = Math.round(value % 60);
    if (minutes < 60) return rest ? minutes + 'm ' + rest + 's' : minutes + 'm';
    var hours = Math.floor(minutes / 60);
    var remMin = minutes % 60;
    return remMin ? hours + 'h ' + remMin + 'm' : hours + 'h';
  }

  function fmtRange(low, high) {
    var a = fmtDuration(low);
    var b = fmtDuration(high);
    return a === b ? a : a + '–' + b;
  }

  function nextFrame() {
    return new Promise(function (resolve) {
      if (typeof global.requestAnimationFrame !== 'function') {
        setTimeout(resolve, 16);
        return;
      }
      global.requestAnimationFrame(function () { setTimeout(resolve, 0); });
    });
  }

  function resolveElements(options) {
    var source = options && (options.resolveElements || options.elements);
    var selectors = options && options.selectors;
    var output = {};
    Object.keys(source || {}).forEach(function (key) {
      var value = source[key];
      if (typeof value === 'function') value = value();
      if (typeof value === 'string') value = document.querySelector(value);
      output[key] = value || null;
    });
    Object.keys(selectors || {}).forEach(function (key) {
      if (output[key]) return;
      output[key] = document.querySelector(selectors[key]);
    });
    return output;
  }

  function finalizeStages(list, seconds) {
    var stages = list.map(function (stage, index) {
      return {
        key: String(stage.key || ('stage-' + index)),
        label: String(stage.label || stage.key || 'Running…'),
        estimateSec: Math.max(0.05, Number(seconds[index]) || 0.05),
        startFrac: 0,
        endFrac: 0,
      };
    });
    var sum = stages.reduce(function (a, b) { return a + b.estimateSec; }, 0) || 1;
    var acc = 0;
    stages.forEach(function (stage) {
      stage.startFrac = acc / sum;
      acc += stage.estimateSec;
      stage.endFrac = acc / sum;
    });
    return { stages: stages, totalEstimateSec: sum };
  }

  function normalizeStages(stages, weighted, totalEstimate) {
    var list = Array.isArray(stages) && stages.length ? stages.slice() : [{ key: 'run', label: 'Running…', estimateSec: 1 }];
    var explicit = list.map(function (stage) {
      var value = stage.estimateSec != null ? stage.estimateSec
        : stage.seconds != null ? stage.seconds
          : stage.sec != null ? stage.sec
            : stage.estimate != null ? stage.estimate : null;
      return Number(value);
    });
    var hasNumbers = explicit.some(function (value) { return Number.isFinite(value) && value > 0; });
    var weights = list.map(function (stage) {
      var w = Number(stage.weight);
      return Number.isFinite(w) && w > 0 ? w : 1;
    });
    if (hasNumbers) {
      var resolved = list.map(function (stage, index) {
        return Number.isFinite(explicit[index]) && explicit[index] > 0 ? explicit[index] : 0;
      });
      if (Number.isFinite(totalEstimate) && totalEstimate > 0) {
        var knownSum = resolved.reduce(function (a, b) { return a + b; }, 0);
        var unknownWeight = list.reduce(function (sum, stage, i) { return sum + (resolved[i] > 0 ? 0 : weights[i]); }, 0);
        if (unknownWeight > 0) {
          var remaining = Math.max(0, totalEstimate - knownSum);
          resolved = resolved.map(function (value, i) { return value > 0 ? value : remaining * (weights[i] / unknownWeight); });
        }
      }
      return finalizeStages(list, resolved);
    }
    if (Number.isFinite(totalEstimate) && totalEstimate > 0) {
      var weightSum = weights.reduce(function (a, b) { return a + b; }, 0) || 1;
      return finalizeStages(list, weights.map(function (w) { return totalEstimate * (w / weightSum); }));
    }
    return finalizeStages(list, weights);
  }

  function createCore(options) {
    options = options || {};
    var plan = normalizeStages(options.stages, !!options.weighted, options.estimate);
    var labels = Object.assign({
      preparing: 'Preparing…',
      done: 'Completed',
      failed: 'Failed',
    }, options.labels || {});
    var classes = Object.assign({
      indeterminate: 'pvdb-progress-indeterminate',
      done: 'pvdb-progress-done',
      error: 'pvdb-progress-error',
    }, options.classes || {});
    var format = options.format || {};
    var autoTickMs = options.autoTickMs === undefined ? 500 : Number(options.autoTickMs);
    var stageLookup = {};

    function rebuildLookup() {
      stageLookup = {};
      plan.stages.forEach(function (stage, index) { stageLookup[stage.key] = index; });
    }
    rebuildLookup();

    var state = {
      status: 'idle',
      stageKey: plan.stages[0].key,
      stageIndex: 0,
      detail: '',
      stageStart: 0,
      start: 0,
      timer: 0,
      indeterminate: false,
      manual: false,
      fraction: 0,
      processed: 0,
      total: 0,
      rate: 0,
      rateStart: 0,
      lastPercent: 0,
      rawPercent: null,
      stageEstimateLow: null,
      stageEstimateHigh: null,
      explicitRemaining: null,
    };

    function currentStage() {
      return plan.stages[state.stageIndex] || plan.stages[0];
    }

    function snapshot(now) {
      now = now || performance.now();
      var stage = currentStage();
      var totalEstimate = Number(options.estimate) || plan.totalEstimateSec || 0;
      var elapsedTotal = state.start ? Math.max(0, (now - state.start) / 1000) : 0;
      var elapsedStage = state.stageStart ? Math.max(0, (now - state.stageStart) / 1000) : 0;
      var percent;
      var remainingLow = 0;
      var remainingHigh = 0;
      if (state.manual) {
        percent = clamp(state.fraction * 100, 0, 100);
        if (state.explicitRemaining != null) {
          remainingLow = remainingHigh = Math.max(0, state.explicitRemaining);
        } else if (state.rate > 0 && state.total > 0 && state.processed > 0) {
          remainingLow = remainingHigh = Math.max(0, (state.total - state.processed) / state.rate);
        } else {
          remainingLow = remainingHigh = Math.max(0, totalEstimate - elapsedTotal);
        }
      } else {
        var est = Math.max(0.05, stage.estimateSec);
        var low = state.stageEstimateLow != null ? state.stageEstimateLow : est;
        var high = state.stageEstimateHigh != null ? state.stageEstimateHigh : est;
        var within = clamp(elapsedStage / Math.max(0.4, (low + high) / 2), 0.04, 0.94);
        percent = clamp((stage.startFrac + (stage.endFrac - stage.startFrac) * within) * 100, 2, 96);
        var futureSec = 0;
        for (var i = state.stageIndex + 1; i < plan.stages.length; i += 1) futureSec += plan.stages[i].estimateSec;
        remainingLow = Math.max(0, low - elapsedStage) + futureSec;
        remainingHigh = Math.max(0, high - elapsedStage) + futureSec;
      }
      percent = Math.max(state.lastPercent, percent);
      state.lastPercent = percent;
      return {
        status: state.status,
        stageKey: stage.key,
        stageLabel: stage.label,
        stageIndex: state.stageIndex,
        stages: plan.stages,
        detail: state.detail,
        label: state.detail || stage.label,
        elapsedTotal: elapsedTotal,
        elapsedStage: elapsedStage,
        estimateSec: stage.estimateSec,
        estimateLow: state.stageEstimateLow != null ? state.stageEstimateLow : stage.estimateSec,
        estimateHigh: state.stageEstimateHigh != null ? state.stageEstimateHigh : stage.estimateSec,
        totalEstimateSec: totalEstimate,
        remainingSec: remainingLow,
        remainingLowSec: remainingLow,
        remainingHighSec: remainingHigh,
        percent: state.indeterminate ? state.lastPercent : percent,
        fraction: percent / 100,
        indeterminate: state.indeterminate,
        manual: state.manual,
        processed: state.processed,
        total: state.total,
        rate: state.rate,
        rawPercent: state.rawPercent,
        now: now,
      };
    }

    function applyClasses(root, snap) {
      if (!root || !root.classList) return;
      if (classes.indeterminate) root.classList.toggle(classes.indeterminate, snap.status === 'running' && !!snap.indeterminate);
      if (classes.done) root.classList.toggle(classes.done, snap.status === 'done');
      if (classes.error) root.classList.toggle(classes.error, snap.status === 'error');
    }

    function render() {
      var snap = snapshot();
      var elements = resolveElements(options);
      var root = elements.root || null;
      if (root && options.showOnStart !== false && snap.status !== 'idle') root.hidden = false;
      applyClasses(root, snap);
      var track = elements.track || (root && root.querySelector ? root.querySelector('[role="progressbar"]') : null);
      var fill = elements.fill || null;
      var label = elements.label || null;
      var eta = elements.eta || null;
      if (fill) {
        if (snap.indeterminate && snap.status === 'running') fill.style.width = '';
        else fill.style.width = clamp(snap.percent, 0, 100).toFixed(1) + '%';
      }
      if (track) {
        if (snap.indeterminate && snap.status === 'running') track.removeAttribute('aria-valuenow');
        else track.setAttribute('aria-valuenow', String(Math.round(clamp(snap.percent, 0, 100))));
        if (track.setAttribute) track.setAttribute('aria-valuetext', typeof format.aria === 'function' ? format.aria(snap) : (snap.label + ' ' + Math.round(snap.percent) + '%'));
      }
      if (label) {
        if (typeof format.label === 'function') label.textContent = format.label(snap);
        else if (snap.status === 'done') label.textContent = labels.done;
        else if (snap.status === 'error') label.textContent = labels.failed;
        else label.textContent = snap.label || labels.preparing;
      }
      if (eta) {
        eta.textContent = typeof format.eta === 'function' ? format.eta(snap) : (
          snap.status === 'done' || snap.status === 'error'
            ? 'Elapsed ' + fmtDuration(snap.elapsedTotal)
            : 'Elapsed ' + fmtDuration(snap.elapsedTotal) + ' · ETA ~' + fmtDuration(snap.remainingHighSec)
        );
      }
      if (typeof options.onRender === 'function') options.onRender(snap);
      return snap;
    }

    function startTimer() {
      if (state.timer || !(autoTickMs > 0)) return;
      state.timer = setInterval(function () {
        if (state.status === 'running') render();
      }, autoTickMs);
    }

    function stopTimer() {
      if (state.timer) {
        clearInterval(state.timer);
        state.timer = 0;
      }
    }

    function findStageIndex(key) {
      if (key == null) return state.stageIndex;
      return Object.prototype.hasOwnProperty.call(stageLookup, key) ? stageLookup[key] : state.stageIndex;
    }

    function showRoot() {
      var root = resolveElements(options).root;
      if (root) root.hidden = false;
    }

    function resetTransient() {
      state.detail = state.detail || '';
      state.indeterminate = false;
      state.manual = false;
      state.fraction = 0;
      state.processed = 0;
      state.total = 0;
      state.rate = 0;
      state.rateStart = performance.now();
      state.rawPercent = null;
      state.explicitRemaining = null;
      state.stageEstimateLow = null;
      state.stageEstimateHigh = null;
    }

    function beginRunning(stageKey, opts) {
      var now = performance.now();
      state.status = 'running';
      state.stageIndex = findStageIndex(stageKey);
      state.stageKey = plan.stages[state.stageIndex].key;
      state.stageStart = now;
      state.start = now;
      state.rateStart = now;
      state.detail = opts.detail || opts.label || '';
      state.indeterminate = !!opts.indeterminate;
      state.manual = !!opts.manual;
      state.fraction = 0;
      state.processed = 0;
      state.total = 0;
      state.rate = 0;
      state.rawPercent = null;
      state.explicitRemaining = null;
      state.lastPercent = opts.manual ? 0 : 2;
      state.stageEstimateLow = opts.estimateLow != null ? Number(opts.estimateLow) : (opts.estimateSec != null ? Number(opts.estimateSec) : null);
      state.stageEstimateHigh = opts.estimateHigh != null ? Number(opts.estimateHigh) : (opts.estimateSec != null ? Number(opts.estimateSec) : null);
      showRoot();
      render();
      startTimer();
    }

    function applyPlan(stages, opts) {
      opts = opts || {};
      plan = normalizeStages(stages, opts.weighted === undefined ? !!options.weighted : !!opts.weighted, opts.totalEstimate);
      rebuildLookup();
      state.stageIndex = findStageIndex(opts.stageKey != null ? opts.stageKey : state.stageKey);
      state.stageKey = plan.stages[state.stageIndex].key;
    }

    function startStage(stageKey, opts) {
      opts = opts || {};
      if (opts.stages) {
        applyPlan(opts.stages, { weighted: opts.weighted, totalEstimate: opts.totalEstimate });
      } else if (opts.totalEstimate != null) {
        var total = Number(opts.totalEstimate);
        if (total > 0) applyPlan(plan.stages.map(function (stage) {
          return { key: stage.key, label: stage.label, estimateSec: stage.estimateSec * (total / plan.totalEstimateSec) };
        }), { weighted: false, totalEstimate: total });
      }
      beginRunning(stageKey, opts);
    }

    function enterStage(stageKey, opts) {
      opts = opts || {};
      if (state.status !== 'running') {
        startStage(stageKey, opts);
        return opts.yield === false ? Promise.resolve() : nextFrame();
      }
      var index = findStageIndex(stageKey);
      var changed = index !== state.stageIndex;
      state.stageIndex = index;
      state.stageKey = plan.stages[index].key;
      if (changed || opts.resetStage !== false) state.stageStart = performance.now();
      if (opts.detail !== undefined) state.detail = opts.detail || '';
      if (opts.indeterminate !== undefined) state.indeterminate = !!opts.indeterminate;
      if (opts.estimateSec != null) {
        state.stageEstimateLow = Number(opts.estimateSec);
        state.stageEstimateHigh = Number(opts.estimateSec);
      } else if (opts.estimateLow != null || opts.estimateHigh != null) {
        state.stageEstimateLow = Number(opts.estimateLow != null ? opts.estimateLow : opts.estimateHigh);
        state.stageEstimateHigh = Number(opts.estimateHigh != null ? opts.estimateHigh : opts.estimateLow);
      } else if (changed) {
        state.stageEstimateLow = null;
        state.stageEstimateHigh = null;
      }
      if (!opts.keepManual) {
        state.manual = false;
        state.processed = 0;
        state.total = 0;
        state.rate = 0;
        state.rawPercent = null;
        state.explicitRemaining = null;
      }
      state.lastPercent = Math.max(state.lastPercent, Math.round((plan.stages[index].startFrac || 0) * 100));
      render();
      return opts.yield === false ? Promise.resolve() : nextFrame();
    }

    function setDetail(detail) {
      state.detail = detail == null ? '' : String(detail);
      render();
    }

    function setIndeterminate(flag, opts) {
      opts = opts || {};
      if (state.status === 'idle') {
        beginRunning(state.stageKey, { detail: opts.detail || opts.label || '', indeterminate: !!flag });
        return;
      }
      state.indeterminate = !!flag;
      if (opts.detail !== undefined) state.detail = opts.detail || '';
      if (opts.label !== undefined) state.detail = opts.label || '';
      if (opts.estimateSec != null) {
        state.stageEstimateLow = Number(opts.estimateSec);
        state.stageEstimateHigh = Number(opts.estimateSec);
      } else if (opts.estimateLow != null || opts.estimateHigh != null) {
        state.stageEstimateLow = Number(opts.estimateLow != null ? opts.estimateLow : opts.estimateHigh);
        state.stageEstimateHigh = Number(opts.estimateHigh != null ? opts.estimateHigh : opts.estimateLow);
      }
      render();
    }

    function setEstimate(low, high, opts) {
      opts = opts || {};
      state.stageEstimateLow = Number(low != null ? low : high);
      state.stageEstimateHigh = Number(high != null ? high : low);
      if (opts.detail !== undefined) state.detail = opts.detail || '';
      if (opts.indeterminate !== undefined) state.indeterminate = !!opts.indeterminate;
      render();
    }

    function applyManual(opts, forceFraction) {
      if (state.status === 'idle') beginRunning(state.stageKey, { detail: opts.label || opts.detail || '', manual: true });
      var now = performance.now();
      if (opts.label !== undefined) state.detail = opts.label || '';
      if (opts.detail !== undefined) state.detail = opts.detail || '';
      state.manual = true;
      state.indeterminate = opts.indeterminate === undefined ? false : !!opts.indeterminate;
      if (opts.remainingSec != null) {
        state.explicitRemaining = Number(opts.remainingSec);
      } else if (opts.fraction != null || opts.pct != null || opts.processed != null) {
        state.explicitRemaining = null;
      }
      if (opts.processed != null && opts.total != null) {
        state.processed = Math.max(0, Number(opts.processed) || 0);
        state.total = Math.max(1, Number(opts.total) || 1);
        state.fraction = state.processed / state.total;
        var elapsed = Math.max(0, (now - state.rateStart) / 1000);
        if (state.processed > 0 && elapsed > 0.05) state.rate = state.processed / elapsed;
      } else if (opts.pct != null) {
        state.fraction = clamp((Number(opts.pct) || 0) / 100, 0, 1);
      } else if (forceFraction != null) {
        state.fraction = clamp(Number(forceFraction) || 0, 0, 1);
      } else if (opts.fraction != null) {
        state.fraction = clamp(Number(opts.fraction) || 0, 0, 1);
      }
      state.lastPercent = state.fraction * 100;
      if (opts.rawPercent != null) state.rawPercent = Number(opts.rawPercent);
      render();
    }

    function tick() {
      if (state.status === 'running') render();
    }

    function finish(ok, opts) {
      opts = opts || {};
      ok = ok !== false;
      stopTimer();
      state.status = ok ? 'done' : 'error';
      if (opts.detail !== undefined) state.detail = opts.detail || '';
      state.lastPercent = ok ? 100 : Math.max(state.lastPercent || 0, opts.pct != null ? Number(opts.pct) : 0);
      var snap = render();
      if (opts.hide) {
        var root = resolveElements(options).root;
        if (root) root.hidden = true;
      }
      if (typeof options.onFinish === 'function') options.onFinish(snap, ok);
    }

    function reset() {
      stopTimer();
      state.status = 'idle';
      state.lastPercent = 0;
      state.detail = '';
      state.manual = false;
      state.indeterminate = false;
      state.explicitRemaining = null;
      state.rawPercent = null;
      state.stageEstimateLow = null;
      state.stageEstimateHigh = null;
      var elements = resolveElements(options);
      if (elements.root) {
        elements.root.hidden = true;
        applyClasses(elements.root, { status: 'idle', indeterminate: false });
      }
      if (elements.fill) elements.fill.style.width = '0%';
      if (elements.track) elements.track.setAttribute('aria-valuenow', '0');
    }

    function destroy() {
      stopTimer();
      state.status = 'idle';
      if (options.hideOnDestroy !== false) {
        var root = resolveElements(options).root;
        if (root) root.hidden = true;
      }
    }

    return {
      startStage: startStage,
      enterStage: enterStage,
      setDetail: setDetail,
      setIndeterminate: setIndeterminate,
      setEstimate: setEstimate,
      applyManual: applyManual,
      applyPlan: applyPlan,
      startMeter: function (opts) {
        opts = opts || {};
        beginRunning(opts.stageKey || plan.stages[0].key, Object.assign({}, opts, { manual: true }));
        if (opts.pct != null || opts.fraction != null) applyManual(opts, opts.fraction != null ? opts.fraction : (Number(opts.pct) || 0) / 100);
      },
      tick: tick,
      finish: finish,
      reset: reset,
      destroy: destroy,
      snapshot: snapshot,
      state: function () { return state; },
      plan: function () { return plan; },
    };
  }

  function createStageProgress(options) {
    var core = createCore(options);
    var api = {
      start: function (stageKey, opts) { core.startStage(stageKey, opts); return api; },
      enter: function (stageKey, opts) { return core.enterStage(stageKey, opts).then(function () { return api; }); },
      setDetail: function (detail) { core.setDetail(detail); return api; },
      setEstimate: function (low, high, opts) { core.setEstimate(low, high, opts); return api; },
      setIndeterminate: function (flag, opts) { core.setIndeterminate(flag, opts); return api; },
      setProgress: function (fraction, opts) { core.applyManual(Object.assign({}, opts || {}, { fraction: fraction }), fraction); return api; },
      setPlan: function (stages, opts) { core.applyPlan(stages, opts); core.tick(); return api; },
      tick: function () { core.tick(); return api; },
      finish: function (ok, opts) { core.finish(ok, opts); return api; },
      reset: function () { core.reset(); return api; },
      destroy: function () { core.destroy(); return api; },
      isRunning: function () { return core.state().status === 'running'; },
      getStageKey: function () { return core.snapshot().stageKey; },
    };
    return api;
  }

  function createMeterProgress(options) {
    var core = createCore(options);
    var api = {
      start: function (opts) { core.startMeter(opts || {}); return api; },
      setProgress: function (processed, total, opts) {
        core.applyManual(Object.assign({}, opts || {}, { processed: processed, total: total }));
        return api;
      },
      setFraction: function (fraction, opts) {
        core.applyManual(Object.assign({}, opts || {}, { fraction: fraction }), fraction);
        return api;
      },
      setIndeterminate: function (flag, opts) { core.setIndeterminate(flag, opts); return api; },
      setLabel: function (label) { core.setDetail(label); return api; },
      tick: function () { core.tick(); return api; },
      finish: function (ok, opts) { core.finish(ok, opts); return api; },
      reset: function () { core.reset(); return api; },
      destroy: function () { core.destroy(); return api; },
      isRunning: function () { return core.state().status === 'running'; },
    };
    return api;
  }

  global.PVDBToolProgress = {
    createStageProgress: createStageProgress,
    createMeterProgress: createMeterProgress,
    fmtDuration: fmtDuration,
    fmtRange: fmtRange,
    nextFrame: nextFrame,
    version: '2.0.0',
  };
})(typeof window !== 'undefined' ? window : globalThis);
