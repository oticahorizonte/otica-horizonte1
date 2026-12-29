(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.OticaSyncCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  function keyOf(item) {
    if (!item || typeof item !== 'object') return null;
    if (item.id !== undefined && item.id !== null && item.id !== '') return 'id:' + String(item.id);
    if (item.cod !== undefined && item.cod !== null && item.cod !== '') return 'cod:' + String(item.cod);
    return null;
  }
  function index(items) {
    if (!Array.isArray(items)) throw new Error('Lista de registros inválida.');
    var map = new Map();
    items.forEach(function(item) {
      var key = keyOf(item);
      if (!key || map.has(key)) throw new Error('Registro sem identificação única.');
      map.set(key, item);
    });
    return map;
  }
  function equal(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function withoutQuantity(item) {
    var copy = Object.assign({}, item);
    delete copy.qtd;
    return copy;
  }
  function merge(base, local, remote, options) {
    var b = index(base), l = index(local), r = index(remote);
    var keys = new Set(Array.from(r.keys()).concat(Array.from(l.keys()), Array.from(b.keys())));
    var result = [];
    keys.forEach(function(key) {
      var before = b.get(key), mine = l.get(key), theirs = r.get(key), chosen;
      if (equal(mine, before)) chosen = theirs;
      else if (options && options.stock && before && mine && theirs &&
          equal(withoutQuantity(before), withoutQuantity(mine)) &&
          Number(mine.qtd) !== Number(before.qtd) && Number(theirs.qtd) !== Number(before.qtd)) {
        // Quantidades iguais podem representar duas vendas diferentes.
        // Sem identificar a movimentação, é preciso conferir o estoque.
        if (Number(mine.qtd) === Number(theirs.qtd)) throw new Error('Alterações simultâneas no estoque de ' + key + '. Confira as vendas e a quantidade.');
        var quantity = Number(theirs.qtd) + Number(mine.qtd) - Number(before.qtd);
        if (!Number.isFinite(quantity) || quantity < 0) throw new Error('Estoque insuficiente para conciliar ' + key + '.');
        chosen = Object.assign({}, theirs, {qtd:quantity});
      }
      else if (equal(theirs, before) || equal(mine, theirs)) chosen = mine;
      else if (options && options.stock && before && mine && theirs &&
          equal(withoutQuantity(before), withoutQuantity(mine)) &&
          Number.isFinite(Number(before.qtd)) && Number.isFinite(Number(mine.qtd)) && Number.isFinite(Number(theirs.qtd))) {
        var quantity = Number(theirs.qtd) + Number(mine.qtd) - Number(before.qtd);
        if (quantity < 0) throw new Error('Estoque insuficiente para conciliar ' + key + '.');
        chosen = Object.assign({}, theirs, {qtd:quantity});
      } else throw new Error('Alterações simultâneas em ' + key + '. Confira o registro antes de sincronizar.');
      if (chosen !== undefined) result.push(chosen);
    });
    return result;
  }
  return {merge:merge, equal:equal};
});
