// Planeja a conciliação de uma venda agrupada sem gravar dados.
(function(root,factory){var api=factory(); if(typeof module==='object'&&module.exports) module.exports=api; root.OticaConciliacao=api;})(globalThis,function(){
  const clone=x=>JSON.parse(JSON.stringify(x));
  const cents=x=>Math.round(Number(x)*100);
  function date(x){return typeof x==='string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !isNaN(Date.parse(x+'T12:00:00Z')) && new Date(x+'T12:00:00Z').toISOString().slice(0,10)===x;}
  function total(v){if(v.totalReal!==undefined)return Number(v.totalReal);var b=Number(v.preco||0)*Number(v.qtd||1);return b*(1-Number(v.desc||0)/100)-Number(v.descGlobal||0);}
  function planejar(vendas,entradas,sourceId,form){
    const source=vendas.find(v=>String(v.id)===String(sourceId));
    if(!source || !source.grupoVenda || !source.crediario || !Array.isArray(source.crediario.parcelas)) throw Error('Selecione uma venda agrupada com crediário.');
    const group=source.grupoVenda, members=vendas.filter(v=>v.grupoVenda===group), ids=members.map(v=>String(v.id));
    if(members.length<2 || new Set(ids).size!==ids.length || members.some(v=>v.status==='Cancelado' || v.pag!=='Crediário Próprio' || !v.crediario || !Array.isArray(v.crediario.parcelas))) throw Error('Grupo incompleto ou cancelado.');
    const count=source.crediario.parcelas.length, initial=Number(source.crediario.entrada||0);
    if(!count || !Number.isFinite(initial) || initial<0 || !Array.isArray(form.parcelas) || form.parcelas.length!==count) throw Error('Plano de parcelas inválido.');
    members.forEach(v=>{
      if(cents(v.crediario.entrada||0)!==cents(initial) || v.crediario.parcelas.length!==count) throw Error('Valores ou quantidade de parcelas diferentes no grupo.');
      v.crediario.parcelas.forEach((p,i)=>{if(cents(p.valor)!==cents(source.crediario.parcelas[i].valor) || !Number.isFinite(Number(p.valor)) || Number(p.valor)<=0) throw Error('Valor divergente na parcela '+(i+1)+'.');});
    });
    const expected=cents(initial)+source.crediario.parcelas.reduce((s,p)=>s+cents(p.valor),0);
    const saleTotal=cents(members.reduce((s,v)=>s+total(v),0));
    if(!Number.isFinite(saleTotal) || Math.abs(expected-saleTotal)>1) throw Error('Entrada e parcelas não fecham com o total da venda.');
    if(initial>0 && !date(form.entradaData)) throw Error('Informe a data da entrada inicial.');
    const newSales=clone(vendas), newEntries=clone(entradas), summary=[];
    const ref=[...ids].sort()[0];
    function upsert(matches,id,data){
      if(matches.length>1) throw Error('Há lançamentos financeiros repetidos. Confira antes de continuar.');
      if(matches.length){const e=matches[0]; if(cents(e.valor)!==cents(data.valor)) throw Error('Valor financeiro divergente.');
        summary.push('Atualizar data de '+data.label+' de '+(e.data||'sem data')+' para '+data.data+'.'); e.data=data.data; return;}
      if(newEntries.some(e=>String(e.id)===id)) throw Error('Identificador financeiro já utilizado.');
      const record={id:id,data:data.data,valor:data.valor,categoria:'Crediário',auto:true,vendaRef:ref,
        descricao:'Crediário — '+data.label};
      if(data.initial){record.tipoEntrada='entrada_inicial';}else{record.parcIdx=data.index;}
      newEntries.push(record);summary.push('Incluir registro de '+data.label+' em '+data.data+' (R$ '+Number(data.valor).toFixed(2)+').');
    }
    if(initial>0){const id='ENT-CRED-ENTRADA-'+group;
      const matches=newEntries.filter(e=>String(e.id)===id || (e.auto===true && e.categoria==='Crediário' && e.tipoEntrada==='entrada_inicial' && ids.includes(String(e.vendaRef))));
      upsert(matches,id,{data:form.entradaData,valor:initial,label:'entrada inicial',initial:true});}
    form.parcelas.forEach((f,i)=>{
      const p=source.crediario.parcelas[i], wasPaid=members.some(v=>v.crediario.parcelas[i].status==='Pago');
      if(!date(f.data) || (wasPaid && !f.pago) || (f.pago && !date(f.pagamento))) throw Error('Confira datas e pagamento da parcela '+(i+1)+'.');
      const id='ENT-CRED-'+group+'-'+i;
      const matches=newEntries.filter(e=>String(e.id)===id || (e.auto===true && e.categoria==='Crediário' && e.tipoEntrada!=='entrada_inicial' && ids.includes(String(e.vendaRef)) && e.parcIdx!==undefined && Number(e.parcIdx)===i));
      if(!f.pago && matches.length) throw Error('Há recebimento vinculado à parcela '+(i+1)+'.');
      if(f.pago) upsert(matches,id,{data:f.pagamento,valor:p.valor,label:'parcela '+(i+1),index:i});
      members.forEach(m=>{const target=newSales.find(v=>String(v.id)===String(m.id)).crediario.parcelas[i];
        target.data=f.data;target.status=f.pago?'Pago':'Pendente';if(f.pago)target.dataPagamento=f.pagamento;});
      summary.push('Parcela '+(i+1)+': vencimento '+f.data+(f.pago?', paga em '+f.pagamento:', pendente')+'.');
    });
    return {vendas:newSales,entradas:newEntries,resumo:summary};
  }
  return {planejar,date};
});
