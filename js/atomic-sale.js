// Prepara alterações da venda sem modificar o armazenamento local até a confirmação.
(function(root) {
  var stage = null, signature = '';
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function invalid(message) { var e = new Error(message); e.code = 'operacao-invalida'; return e; }
  function database() {
    return new Promise(function(resolve, reject) {
      var request = indexedDB.open('otica_operacoes_v1', 1);
      request.onupgradeneeded = function(){ request.result.createObjectStore('pendentes'); };
      request.onsuccess = function(){ resolve(request.result); };
      request.onerror = function(){ reject(request.error); };
      request.onblocked = function(){ reject(new Error('Feche outras abas e tente novamente.')); };
    });
  }
  async function pending(action, value) {
    var db = await database();
    return new Promise(function(resolve, reject) {
      var tx = db.transaction('pendentes', action === 'get' ? 'readonly' : 'readwrite');
      var store = tx.objectStore('pendentes');
      var req = action === 'get' ? store.get('venda') : action === 'put' ? store.put(value, 'venda') : store.delete('venda');
      tx.oncomplete = function(){ db.close(); resolve(req.result || null); };
      tx.onerror = tx.onabort = function(){ db.close(); reject(tx.error || req.error || new Error('Falha ao guardar operação pendente.')); };
    });
  }
  function start(cartSignature) { if (stage) throw invalid('Há uma operação em andamento.'); stage = {}; signature = cartSignature || ''; }
  function read(name, local) { return stage && stage[name] ? copy(stage[name].after) : local; }
  function record(name, value, local) {
    if (!stage) return false;
    if (!Array.isArray(value)) throw invalid('Lista inválida em '+name+'.');
    if (!stage[name]) stage[name] = {before:copy(local), after:copy(value)};
    else stage[name].after = copy(value);
    return true;
  }
  function cancel() { stage = null; }
  function removeFields(item, fields) {
    var result = Object.assign({}, item);
    fields.forEach(function(k){ delete result[k]; });
    return result;
  }
  function reconcile(name, change, remote) {
    var before = change.before, after = change.after, core = root.OticaSyncCore;
    try {
      if (name === 'produtos') {
        var oldMap = new Map(before.map(function(p){ return [String(p.cod), p]; }));
        var newMap = new Map(after.map(function(p){ return [String(p.cod), p]; }));
        var remoteMap = new Map(remote.map(function(p){ return [String(p.cod), p]; }));
        var result = remote.map(function(p){ return Object.assign({}, p); });
        var resultMap = new Map(result.map(function(p){ return [String(p.cod), p]; }));
        oldMap.forEach(function(old, code) {
          var updated = newMap.get(code);
          if (!updated) throw invalid('Produto removido durante a venda.');
          if (core.equal(old, updated)) return;
          if (!core.equal(removeFields(old, ['qtd']), removeFields(updated, ['qtd']))) throw invalid('Alteração inesperada no produto '+code+'.');
          var delta = Number(old.qtd) - Number(updated.qtd), current = remoteMap.get(code), target = resultMap.get(code);
          if (!current || !Number.isFinite(delta) || delta < 0 || !Number.isFinite(Number(current.qtd)) || Number(current.qtd) < delta)
            throw invalid('Estoque insuficiente ou alterado para '+code+'.');
          target.qtd = Number(current.qtd) - delta;
        });
        return result;
      }
      if (name === 'clientes') {
        var oldClients = new Map(before.map(function(c){ return [String(c.id), c]; }));
        var newClients = new Map(after.map(function(c){ return [String(c.id), c]; }));
        var remoteIds = new Set(remote.map(function(c){ return String(c.id); }));
        oldClients.forEach(function(old, id) {
          var updated = newClients.get(id);
          if (updated && !core.equal(old, updated) && !remoteIds.has(id)) throw invalid('Cliente removido durante a venda.');
        });
        return remote.map(function(c) {
          var old = oldClients.get(String(c.id)), updated = newClients.get(String(c.id));
          if (!old || !updated || core.equal(old, updated)) return c;
          if (!core.equal(removeFields(old, ['totalGasto','ultimaCompra']), removeFields(updated, ['totalGasto','ultimaCompra'])))
            throw invalid('Cadastro alterado durante a venda.');
          return Object.assign({}, c, {totalGasto:(Number(c.totalGasto)||0)+(Number(updated.totalGasto)||0)-(Number(old.totalGasto)||0),
            ultimaCompra:[c.ultimaCompra||'', updated.ultimaCompra||''].sort().pop()});
        });
      }
      var merged = core.merge(before, after, remote, {});
      if (name === 'entradas' && root.OticaEntradaInicial) root.OticaEntradaInicial.validarNovas(before, after, merged);
      return merged;
    } catch (e) { if (e.code === 'operacao-invalida') throw e; throw invalid(e.message); }
  }
  async function send(op) {
    if (!root._firebaseReady || !root._fb || !navigator.onLine) throw new Error('Conecte à internet para confirmar a operação.');
    var saved;
    try { saved = await root._fb.gravarOperacao(op, reconcile); }
    catch (e) {
      if (e && e.code === 'operacao-invalida') { await pending('delete'); throw e; }
      throw new Error('A confirmação está pendente. Clique novamente para verificar a operação antes de registrar outra.');
    }
    Object.keys(saved).forEach(function(name) {
      var original = load(name), current = root.OticaSync.cloudForm(name, original), change = op.modules[name];
      var local;
      try { local = root.OticaSyncCore.merge(change.before, current, saved[name], {}); }
      catch (e) { throw new Error('Operação confirmada na nuvem. Há alterações locais em '+name+' que precisam ser conferidas.'); }
      _saveBase(name, root.OticaSync.restorePhotos(name, local, original));
      root.OticaSync.confirm(name, saved[name]);
      if (typeof root.atualizarTelasSync === 'function') root.atualizarTelasSync(name);
    });
    await pending('delete');
    return op;
  }
  async function finish(receipt, type) {
    var captured = stage; stage = null;
    if (!root._firebaseReady || !root._fb || !navigator.onLine) throw invalid('Conecte à internet para registrar esta operação.');
    if (!captured || !Object.keys(captured).length) throw invalid('Nenhuma alteração para confirmar.');
    var modules = {};
    Object.keys(captured).forEach(function(name) {
      var item = captured[name];
      if (!root.OticaSync.settled(name, item.before)) throw invalid('Aguarde a sincronização de '+name+' antes de registrar.');
      modules[name] = {before:root.OticaSync.cloudForm(name, item.before), after:root.OticaSync.cloudForm(name, item.after)};
    });
    var id = root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    var op = {id:id, receipt:receipt || '', type:type || 'venda', signature:signature, modules:modules};
    await pending('put', op);
    return send(op);
  }
  async function recover() { var op = await pending('get'); return op ? send(op) : null; }
  root.OticaOperacao = {start:start, read:read, record:record, cancel:cancel, finish:finish, recover:recover};
})(globalThis);
