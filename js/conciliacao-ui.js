// Conferência assistida de crediário agrupado. A gravação exige revisão e confirmação.
(function(){
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const field=(type,value='')=>{const n=el('input');n.type=type;n.value=value||'';return n;};
  function label(text,input){const l=el('label',text+' ');l.append(input);return l;}
  function button(text,fn){const b=el('button',text);b.type='button';b.className='btn btn-outline';b.onclick=fn;return b;}
  window.abrirConciliacaoCrediario=function(){
    if(!isAdmin()) return;
    const sales=load('vendas'), groups=new Map();
    sales.filter(v=>v.grupoVenda && v.pag==='Crediário Próprio' && v.crediario && v.status!=='Cancelado').forEach(v=>{
      if(!groups.has(v.grupoVenda))groups.set(v.grupoVenda,[]);groups.get(v.grupoVenda).push(v);
    });
    for(const [k,v] of groups)if(v.length<2)groups.delete(k);
    if(!groups.size){showToast('Nenhuma venda agrupada disponível.','warning');return;}
    const dlg=el('dialog');dlg.style.cssText='width:min(680px,95vw);max-height:90vh;overflow:auto;border:1px solid #9aabc0;border-radius:12px;padding:20px;color:#16314c;background:white;z-index:10000';
    const title=el('h3','Conferir crediário agrupado'), note=el('p','Selecione o grupo e confira o recibo e os recebimentos antes de salvar. Esta ação corrige registros históricos.');
    const groupSelect=el('select'), sourceSelect=el('select'), area=el('div'), result=el('div'), status=el('p');
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.style.cssText='margin:10px 0;font-weight:600';
    const addOption=(select,value,text)=>{const o=el('option',text);o.value=value;select.append(o);};
    for(const [g,items] of groups)addOption(groupSelect,g,items.map(v=>v.id).join(' / '));
    let fields=[],initial,source,approved,preview=null,busy=false,done=false;
    const clear=()=>{preview=null;result.replaceChildren();apply.disabled=true;};
    function showFields(){
      clear();area.replaceChildren();fields=[];const members=groups.get(groupSelect.value), v=members.find(x=>String(x.id)===sourceSelect.value);
      if(!v){area.append(el('p','Selecione a venda de referência.'));return;}
      source=v.id;const credit=v.crediario, entries=load('entradas');
      if(Number(credit.entrada)>0){const existing=entries.find(e=>e.tipoEntrada==='entrada_inicial' && members.some(m=>String(m.id)===String(e.vendaRef)));
        initial=field('date',existing?existing.data:'');area.append(label('Data da entrada inicial de '+fmtMoney(credit.entrada),initial));
      }else initial=null;
      credit.parcelas.forEach((p,i)=>{
        const row=el('div');row.style.cssText='display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0;border-bottom:1px solid #ddd;padding-bottom:8px';
        const copies=members.map(m=>m.crediario?.parcelas?.[i]).filter(Boolean), paid=copies.some(c=>c.status==='Pago');
        const due=field('date',p.data), check=field('checkbox');check.checked=paid;check.disabled=paid;
        const known=copies.find(c=>c.dataPagamento), payment=field('date',known?known.dataPagamento:'');
        payment.disabled=!paid;check.onchange=()=>{payment.disabled=!check.checked;clear();};
        row.append(el('strong',`Parcela ${i+1} · ${fmtMoney(p.valor)}`),label('Vence',due),label('Paga',check),label('Recebida em',payment));
        area.append(row);fields.push({due,check,payment});
      });
      area.append(el('p','Confira também lançamentos manuais sem vínculo. Se houver algum, interrompa a conciliação e confira-o antes.'));
      approved=field('checkbox');area.append(label('Conferi o recibo e não há recebimentos manuais duplicados.',approved));
    }
    function selectGroup(){sourceSelect.replaceChildren();const members=groups.get(groupSelect.value);members.forEach(v=>addOption(sourceSelect,String(v.id),'Vencimentos da '+v.id));showFields();}
    function makePlan(){
      if(!approved || !approved.checked)throw Error('Confirme a conferência dos lançamentos manuais.');
      return OticaConciliacao.planejar(load('vendas'),load('entradas'),source,{entradaData:initial?.value||'',
        parcelas:fields.map(f=>({data:f.due.value,pago:f.check.checked,pagamento:f.payment.value}))});
    }
    const review=button('Prévia da correção',()=>{try{const plan=makePlan();preview=JSON.stringify(plan);result.replaceChildren(el('h4','Confira antes de salvar'));
      const list=el('ul');plan.resumo.forEach(s=>list.append(el('li',s)));result.append(list);apply.disabled=false;
    }catch(e){clear();result.append(el('p',e.message));}});
    const apply=button('Salvar correção conferida',async()=>{
      if(busy||done)return;
      let started=false,locked=false,attempted=false,inputs=[];
      try{
        const plan=makePlan();if(!preview || JSON.stringify(plan)!==preview)throw Error('Os dados mudaram. Gere uma nova prévia.');
        if(window._operacaoConjuntaEmAndamento)throw Error('Há outra operação em andamento.');
        window._operacaoConjuntaEmAndamento=true;locked=true;busy=true;apply.disabled=true;review.disabled=true;
        inputs=Array.from(dlg.querySelectorAll('input, select')).map(n=>[n,n.disabled]);inputs.forEach(([n])=>n.disabled=true);
        status.textContent='Aguardando confirmação da gravação…';status.style.color='#184a74';
        const previous=await OticaOperacao.recover();
        if(previous){done=true;status.textContent='Uma operação anterior foi confirmada. Feche esta janela e confira os registros antes de continuar.';return;}
        const current=makePlan();if(JSON.stringify(current)!==preview)throw Error('Os dados mudaram. Gere uma nova prévia.');
        OticaOperacao.start('');started=true;
        save('vendas',current.vendas);save('entradas',current.entradas);
        attempted=true;await OticaOperacao.finish('', 'conciliacao');done=true;
        status.style.color='#17613d';status.textContent='Correção salva e confirmada na nuvem. Confira as parcelas e o financeiro.';
        try{renderContasCrediario();if(typeof renderFinanceiro==='function')renderFinanceiro();if(typeof renderPainelFinanceiroAdmin==='function')renderPainelFinanceiroAdmin();}catch(e){console.warn('Atualização da tela:',e);}
      }catch(e){
        if(attempted)done=true;
        status.style.color='#9b2424';status.textContent='Não foi possível confirmar a correção. '+(e.message||'Confira a conexão.')+' Não repita antes de conferir o resultado.';
      }finally{
        if(started)OticaOperacao.cancel();if(locked)window._operacaoConjuntaEmAndamento=false;
        inputs.forEach(([n,disabled])=>n.disabled=disabled);busy=false;apply.disabled=done||!preview;review.disabled=done;
      }
    });apply.disabled=true;
    dlg.addEventListener('input',clear);groupSelect.onchange=selectGroup;sourceSelect.onchange=showFields;
    dlg.append(title,note,label('Grupo',groupSelect),label('Referência dos vencimentos',sourceSelect),area,review,result,status,apply,
      button('Fechar',()=>{if(!busy)dlg.close();}));dlg.onclose=()=>dlg.remove();document.body.append(dlg);selectGroup();dlg.showModal();
    dlg.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  };
})();
