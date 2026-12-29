// Conciliação das listas existentes. O formato do Firestore permanece o mesmo.
(function(root) {
  var modules = ['vendas','produtos','entradas','os','historico_estoque','clientes','despesas','composicoes','receitas','agendamentos','prolabore'];
  var bases = {}, queues = {}, busy = {}, stops = [], blocked = {}, refresh;
  function supported(name, data) { return modules.indexOf(name) !== -1 && Array.isArray(data); }
  function baseKey(name) { return 'otica_sync_base_v1_' + name; }
  function getBase(name) {
    if (Object.prototype.hasOwnProperty.call(bases, name)) return bases[name];
    try {
      var stored = JSON.parse(localStorage.getItem(baseKey(name)) || 'null');
      if (Array.isArray(stored)) return (bases[name] = stored);
    } catch (e) {}
    return null;
  }
  function setBase(name, data) {
    bases[name] = data;
    try { localStorage.setItem(baseKey(name), JSON.stringify(data)); } catch (e) {}
  }
  function cloudForm(name, data) {
    if (name !== 'produtos') return data;
    return data.map(function(p) {
      var copy = Object.assign({}, p);
      if (typeof copy.foto === 'string' && copy.foto.startsWith('data:')) copy.foto = '';
      return copy;
    });
  }
  function restorePhotos(name, data, local) {
    if (name !== 'produtos') return data;
    var photos = new Map(local.filter(function(p){ return p.foto; }).map(function(p){ return [p.cod, p]; }));
    return data.map(function(p) {
      var old = photos.get(p.cod);
      return old && !p.foto ? Object.assign({}, p, {foto:old.foto}) : p;
    });
  }
  function merge(name, base, local, remote) {
    return root.OticaSyncCore.merge(base, local, remote, {stock:name === 'produtos'});
  }
  function receive(name, local, remote) {
    var original = local;
    local = cloudForm(name, local);
    var base = getBase(name);
    if (base === null) {
      var known = new Set(remote.map(function(x){ return String(x.id !== undefined ? 'id:'+x.id : 'cod:'+x.cod); }));
      var extras = local.filter(function(x){ return !known.has(String(x.id !== undefined ? 'id:'+x.id : 'cod:'+x.cod)); });
      var joined = remote.concat(extras);
      root.OticaSyncCore.merge([], joined, [], {}); // Confere identificações antes de gravar a base.
      setBase(name, remote);
      return restorePhotos(name, joined, original);
    }
    var combined = merge(name, base, local, remote);
    setBase(name, remote);
    return restorePhotos(name, combined, original);
  }
  function write(name, data, transact) {
    busy[name] = (busy[name] || 0) + 1;
    var previous = queues[name] || Promise.resolve();
    var task = previous.catch(function(){}).then(async function() {
      if (blocked[name]) throw new Error('Conciliação pendente em '+name+'.');
      var startingBase = getBase(name);
      var requested = JSON.parse(JSON.stringify(cloudForm(name, load(name))));
      if (startingBase === null) throw new Error('Abra o sistema conectado e aguarde a sincronização inicial de '+name+'.');
      var saved = await transact(function(remote) { return merge(name, startingBase, requested, remote); });
      var original = load(name);
      var local = cloudForm(name, original);
      // Preserva alterações feitas enquanto a gravação estava em andamento.
      var reconciled;
      try { reconciled = merge(name, requested, local, saved); }
      catch (e) { blocked[name] = true; throw e; }
      setBase(name, saved);
      if (!root.OticaSyncCore.equal(local, reconciled)) {
        _saveBase(name, restorePhotos(name, reconciled, original));
        if (typeof root.atualizarTelasSync === 'function') root.atualizarTelasSync(name);
      }
      return true;
    }).finally(function(){
      busy[name]--;
      if (!busy[name] && refresh && !blocked[name]) {
        refresh(name).then(function(remote) {
          if (busy[name] || !Array.isArray(remote)) return;
          var local = load(name), combined = receive(name, local, remote);
          if (!root.OticaSyncCore.equal(local, combined)) {
            _saveBase(name, combined);
            if (typeof root.atualizarTelasSync === 'function') root.atualizarTelasSync(name);
          }
        }).catch(function(e){ console.warn('Atualização pendente:', name, e.message); });
      }
    });
    queues[name] = task;
    return task;
  }
  function watch(keys, subscribe, fetchLatest) {
    if (stops.length) return;
    refresh = fetchLatest;
    modules.forEach(function(name) {
      if (!keys[name]) return;
      var stop = subscribe(name, function(remote) {
        if (busy[name] || blocked[name]) return;
        try {
          var local = load(name);
          var combined = receive(name, local, remote);
          if (!root.OticaSyncCore.equal(local, combined)) {
            _saveBase(name, combined);
            if (typeof root.atualizarTelasSync === 'function') root.atualizarTelasSync(name);
          }
        } catch (e) {
          if (typeof root.showToast === 'function') root.showToast('Sincronização pendente em '+name+'. Confira os registros locais.', 'warning');
          console.warn('Conciliação pendente:', name, e.message);
        }
      });
      stops.push(stop);
    });
  }
  function stop() { stops.forEach(function(fn){ if (typeof fn === 'function') fn(); }); stops = []; refresh = null; }
  function settled(name, data) {
    var base = getBase(name);
    return base !== null && !busy[name] && !blocked[name] && root.OticaSyncCore.equal(cloudForm(name, data), base);
  }
  function confirm(name, data) { setBase(name, data); blocked[name] = false; }
  root.OticaSync = {supported:supported, receive:receive, write:write, watch:watch, stop:stop,
    settled:settled, confirm:confirm, cloudForm:cloudForm, restorePhotos:restorePhotos};
})(globalThis);
