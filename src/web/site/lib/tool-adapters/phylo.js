/* Browser-local bridge adapter: phylo.js — loaded via registry manifest (adapter / adapter_script). */
(function (global) {
  'use strict';
  global.PVDBToolAdapters = global.PVDBToolAdapters || {};
  var adapter = {
    run: async function (env) {
      var job = env.job;
      var ctx = env.ctx;
      var appendOutput = env.appendOutput;
      var h = env.helpers;
      var find = h.find;
      var waitFor = h.waitFor;
      var sleep = h.sleep;
      var setValue = h.setValue;
      var makeFile = h.makeFile;
      var setFiles = h.setFiles;
      var extOf = h.extOf;
      var runnerFor = h.runnerFor;
      var toolFromLocation = h.toolFromLocation;

      var cfg = runnerFor('phylo');
      var input = find((cfg.inputs && cfg.inputs[0] && cfg.inputs[0].selector) || '#seqInput');
      var buildBtn = find(cfg.run || '#buildTree');
      var status = find(cfg.status || '#buildStatus');
      await waitFor(function () {
        return input && buildBtn && status && global.phyloApp &&
          typeof global.phyloApp.getAlignment === 'function';
      }, 25000, 250, ctx);
      var params = job.params || {};
      if (params.trim_method) setValue((cfg.params && cfg.params.trim_method) || '#trimMethod', params.trim_method, 'change');
      if (params.tree_method) setValue((cfg.params && cfg.params.tree_method) || '#treeMethod', params.tree_method, 'change');
      input.value = String(job.inputs[0].content || '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(120);
      ctx.status('running Phylogeny & Synteny (MUSCLE + trimAl/FastTree wasm)…');
      buildBtn.click();
      await waitFor(function () {
        var txt = String(status.textContent || '').trim();
        if (status.classList.contains('error') || /^Build failed/i.test(txt) ||
            /Paste at least|Too many sequences|too long/i.test(txt)) {
          throw new Error(txt || 'Phylogeny build failed');
        }
        return new RegExp(cfg.success || '^Done\\b').test(txt);
      }, 20 * 60 * 1000, 300, ctx);
      var app = global.phyloApp || {};
      var nwk = app.lastNewick || (app.state && app.state.treeText) || '';
      if (nwk) await appendOutput('tree.nwk', nwk.endsWith('\n') ? nwk : (nwk + '\n'), 'text/plain');
      var aln = typeof app.getAlignment === 'function' ? app.getAlignment() : '';
      if (aln) await appendOutput('alignment.trimmed.fa', aln, 'text/plain');
      await appendOutput('phylo_status.txt', 'Phylogeny status: ' + String(status.textContent || '').trim() + '\n', 'text/plain');
  
    }
  };
  global.PVDBToolAdapters.phylo = adapter;
})(window);
