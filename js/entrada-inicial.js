// Evita repetir a entrada inicial da mesma venda em uma nova tentativa.
(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.OticaEntradaInicial=api;})(globalThis,function(){
  const isInitial=e=>e && e.auto===true && e.categoria==='Crediário' && e.tipoEntrada==='entrada_inicial';
  const cents=v=>Math.round(Number(v)*100);
  function registrar(entries,details){
    const {grupo,vendaRef,valor,data,descricao}=details, id='ENT-CRED-ENTRADA-'+grupo;
    if(!grupo || !vendaRef || !Number.isFinite(Number(valor)) || Number(valor)<=0 || !/^\d{4}-\d{2}-\d{2}$/.test(data||'')) throw Error('Entrada inicial inválida.');
    const matches=entries.filter(e=>String(e.id)===id || (isInitial(e)&&String(e.vendaRef)===String(vendaRef)));
    if(matches.length>1)throw Error('Há entradas iniciais repetidas para esta venda. Confira antes de salvar.');
    if(matches.length){const e=matches[0];if(!isInitial(e) || String(e.vendaRef)!==String(vendaRef) || cents(e.valor)!==cents(valor) || e.data!==data)
      throw Error('A entrada inicial já registrada diverge desta venda. Confira antes de salvar.');
      return entries.slice();}
    return entries.concat({id,data,valor,descricao,categoria:'Crediário',vendaRef,auto:true,tipoEntrada:'entrada_inicial'});
  }
  function validarNovas(before,after,merged){
    const old=new Set(before.map(e=>String(e.id)));
    after.filter(e=>isInitial(e)&&!old.has(String(e.id))).forEach(e=>{
      const matches=merged.filter(x=>isInitial(x)&&String(x.vendaRef)===String(e.vendaRef));
      if(matches.length!==1 || cents(matches[0].valor)!==cents(e.valor))throw Error('Entrada inicial repetida ou divergente para '+e.vendaRef+'.');
    });
    return merged;
  }
  return {registrar,validarNovas};
});
