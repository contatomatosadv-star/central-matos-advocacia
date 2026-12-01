'use strict';
// Motor do fluxo operacional: cria, valida e encaminha as tarefas de cada etapa,
// sempre vinculadas ao cadastro único do cliente.
const { db, j, getConfig } = require('./db');
const D = require('./defaults');
const C = require('./core');
const { ErroRegra } = C;

const etapas = () => getConfig('etapas', D.ETAPAS);
const etapa = k => etapas().find(e => e.chave === k);
const nomeEtapa = k => etapa(k)?.nome || k;
const proxima = k => { const l = etapas(); const i = l.findIndex(e => e.chave === k); return i >= 0 ? l[i + 1] : null; };
const anterior = k => { const l = etapas(); const i = l.findIndex(e => e.chave === k); return i > 0 ? l[i - 1] : null; };

const SITUACAO = {
  captacao: 'Em captação', confeccao: 'Aguardando procuração e contrato', assinatura: 'Assinaturas pendentes',
  documentos: 'Documentos pendentes', pasta: 'Pasta aguardando criação', peticionamento: 'Petição aguardando elaboração',
  protocolo: 'Petição aguardando protocolo', acompanhamento: 'Processo protocolado — em acompanhamento',
};
// Campo do cliente que guarda quem cuidou de cada etapa (para devoluções voltarem à mesma pessoa).
const CAMPO_RESP = { confeccao: 'doc_resp_id', pasta: 'doc_resp_id', peticionamento: 'peticao_resp_id', protocolo: 'protocolo_resp_id', acompanhamento: 'acomp_resp_id', captacao: 'captador_id', assinatura: 'captador_id', documentos: 'captador_id' };

const cliente = id => { const c = db.prepare('SELECT * FROM clientes WHERE id=?').get(id); if (!c) throw new ErroRegra('Cliente não encontrado.', 404); return c; };
const tarefa = id => { const t = db.prepare('SELECT * FROM tarefas WHERE id=?').get(id); if (!t) throw new ErroRegra('Tarefa não encontrada.', 404); return t; };
const ativo = id => id && db.prepare('SELECT id FROM usuarios WHERE id=? AND ativo=1').get(id);
const docsDoTipo = (cid, tipo) => db.prepare('SELECT * FROM documentos WHERE cliente_id=? AND tipo=? AND excluido=0').all(cid, tipo);

// Quem tem a função e menos tarefas abertas recebe a próxima.
function menosCarregado(papel) {
  const us = C.usuariosComPapel(papel);
  if (!us.length) return null;
  const carga = id => db.prepare("SELECT COUNT(*) n FROM tarefas WHERE responsavel_id=? AND status NOT IN ('concluida','cancelada')").get(id).n;
  return us.map(u => ({ u, n: carga(u.id) })).sort((a, b) => a.n - b.n || a.u.id - b.u.id)[0].u.id;
}

function checklistInicial(chave, c) {
  const e = etapa(chave);
  if (chave === 'documentos') {
    const tipos = getConfig('tipos_acao', D.TIPOS_ACAO);
    const t = tipos.find(x => x.nome === c.tipo_acao) || tipos.find(x => x.nome === 'Outra') || { docs: [], opcionais: [] };
    const l = t.docs.map(d => ({ item: d, obrigatorio: true, feito: false })).concat((t.opcionais || []).map(d => ({ item: d, obrigatorio: false, feito: false })));
    // Procuração e contrato assinados já anexados na etapa de assinatura contam como recebidos.
    for (const x of l) if (docsDoTipo(c.id, x.item).length) { x.feito = true; x.em = new Date().toISOString(); x.auto = true; }
    return l;
  }
  return (e?.checklist || []).map(item => ({ item, obrigatorio: true, feito: false }));
}

function criarTarefaEtapa({ c, chave, resp, por, ip, descricao = '', status = 'a_fazer', dados = {} }) {
  const e = etapa(chave);
  if (!e) throw new ErroRegra('Etapa inexistente: ' + chave);
  const prazo = C.somaDiasUteis(+e.prazo_dias || 0);
  const titulo = `${e.nome} — ${c.nome}`;
  const r = db.prepare(`INSERT INTO tarefas(cliente_id,etapa,titulo,descricao,responsavel_id,status,prazo,checklist,dados,criado_por) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(c.id, chave, titulo, descricao, resp || null, status, prazo, JSON.stringify(checklistInicial(chave, c)), JSON.stringify(dados), por || null);
  const tid = r.lastInsertRowid;
  const upd = { etapa: chave, situacao: SITUACAO[chave] || e.nome };
  const campo = CAMPO_RESP[chave];
  if (campo && resp && campo !== 'captador_id' && !(campo === 'doc_resp_id' && chave === 'pasta')) upd[campo] = resp;
  db.prepare(`UPDATE clientes SET etapa=?, situacao=?, atualizado_em=datetime('now')${Object.keys(upd).slice(2).map(k => `, ${k}=?`).join('')} WHERE id=?`)
    .run(...Object.values(upd), c.id);
  C.registrar({ cliente_id: c.id, tarefa_id: tid, usuario_id: por, ip, acao: 'tarefa_criada',
    descricao: `Tarefa "${e.nome}" criada para ${C.nomeUsuario(resp)}${status === 'devolvida' ? ' (devolvida para correção)' : ''}`, dados: { etapa: chave, responsavel_id: resp, prazo } });
  if (resp) C.notificar(resp, status === 'devolvida' ? 'devolvida' : 'atribuida',
    status === 'devolvida' ? `Tarefa devolvida para correção: ${e.nome} — ${c.nome}` : `Nova tarefa para você: ${e.nome} — ${c.nome}`, { cliente_id: c.id, tarefa_id: tid });
  else C.notificarPapel('admin', 'sem_responsavel', `Ninguém com a função "${D.PAPEIS[e.papel] || e.papel}" para receber: ${e.nome} — ${c.nome}`, { cliente_id: c.id, tarefa_id: tid });
  C.transmitir('mudanca', { tipo: 'tarefa', cliente_id: c.id });
  return tid;
}

// Define quem recebe a etapa, aplicando as regras fixas do escritório.
function responsavelPara(chave, c, escolhido) {
  const e = etapa(chave);
  switch (chave) {
    case 'assinatura': case 'documentos':
      if (!ativo(c.captador_id)) throw new ErroRegra('O captador original deste cliente está inativo. Um administrador precisa reatribuir o captador no cadastro.');
      return c.captador_id;
    case 'pasta':
      // Regra obrigatória: a mesma pessoa que confeccionou a procuração e o contrato.
      if (!c.doc_resp_id) throw new ErroRegra('Não há registro de quem confeccionou a procuração e o contrato deste cliente.');
      if (!ativo(c.doc_resp_id)) throw new ErroRegra(`${C.nomeUsuario(c.doc_resp_id)}, que confeccionou a procuração e o contrato, está com a conta inativa. A regra do escritório exige que a mesma pessoa crie a pasta: reative a conta ou peça a um administrador para decidir.`);
      return c.doc_resp_id;
    default: {
      if (escolhido) {
        const u = db.prepare('SELECT * FROM usuarios WHERE id=? AND ativo=1').get(escolhido);
        if (!u) throw new ErroRegra('Responsável escolhido não existe ou está inativo.');
        if (e?.papel && !C.papeisDe(u).includes(e.papel) && !C.papeisDe(u).includes('admin')) throw new ErroRegra(`${u.nome} não tem a função ${D.PAPEIS[e.papel] || e.papel}.`);
        return u.id;
      }
      const campo = CAMPO_RESP[chave];
      if (campo && ativo(c[campo]) && chave !== 'confeccao') return c[campo]; // volta para quem já cuidava
      return menosCarregado(e?.papel);
    }
  }
}

function checklistCompleto(t) { return j(t.checklist, []).filter(x => x.obrigatorio !== false).every(x => x.feito); }
function exigir(cond, msg) { if (!cond) throw new ErroRegra(msg); }

// Validações de cada etapa antes de encaminhar.
function validar(t, c) {
  const d = j(t.dados, {});
  const pend = j(t.checklist, []).filter(x => x.obrigatorio !== false && !x.feito).map(x => x.item);
  switch (t.etapa) {
    case 'captacao':
      exigir(c.nome && c.nome.trim().length > 3, 'Informe o nome completo do cliente.');
      exigir(C.cpfValido(c.cpf), 'Informe um CPF válido.');
      exigir(c.telefone || c.whatsapp, 'Informe telefone ou WhatsApp.');
      exigir(c.tipo_acao, 'Informe o tipo de ação.');
      break;
    case 'confeccao':
      exigir(docsDoTipo(c.id, 'Procuração').length, 'Anexe a procuração confeccionada.');
      exigir(docsDoTipo(c.id, 'Contrato').length, 'Anexe o contrato confeccionado.');
      break;
    case 'assinatura':
      exigir(d.proc_enviada && d.contr_enviado && d.data_envio, 'Registre o envio da procuração e do contrato, com a data.');
      exigir(d.proc_assinada && d.contr_assinado && d.data_assinatura, 'A procuração e o contrato precisam estar assinados, com a data da assinatura.');
      exigir(docsDoTipo(c.id, 'Procuração assinada').length && docsDoTipo(c.id, 'Contrato assinado').length, 'Anexe a procuração assinada e o contrato assinado.');
      exigir(d.conferido, 'Marque que as assinaturas foram conferidas.');
      exigir(!d.correcao, 'Há uma correção pendente marcada. Devolva para a confecção ou desmarque após resolver.');
      return;
    case 'documentos': {
      const falta = j(t.checklist, []).filter(x => x.obrigatorio !== false && (!x.feito || !docsDoTipo(c.id, x.item).length)).map(x => x.item);
      exigir(!falta.length, 'Faltam documentos obrigatórios (marcados e anexados): ' + falta.join(', ') + '.');
      return;
    }
    case 'pasta':
      exigir(/^https:\/\/drive\.google\.com\//.test(c.drive_link || ''), 'Registre o link da pasta do cliente no Google Drive.');
      break;
    case 'peticionamento': {
      const p = docsDoTipo(c.id, 'Petição');
      exigir(p.length, 'Anexe a petição finalizada.');
      exigir(p.some(x => x.revisado), 'A petição anexada precisa ser marcada como revisada.');
      exigir(c.uf && c.comarca, 'Informe o estado e a comarca.');
      break;
    }
    case 'protocolo':
      exigir(docsDoTipo(c.id, 'Comprovante de protocolo').length, 'Anexe o comprovante ou recibo de protocolo.');
      exigir(/^\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}$/.test(String(d.numero_processo || '').trim()), 'Registre o número do processo no padrão CNJ (NNNNNNN-DD.AAAA.J.TR.OOOO).');
      exigir(d.data_protocolo, 'Registre a data do protocolo.');
      exigir(d.tribunal && d.sistema, 'Informe o tribunal e o sistema judicial.');
      break;
    case 'acompanhamento':
      exigir(d.consulta_registrada, 'Registre a consulta de movimentações antes de concluir.');
      return;
  }
  exigir(!pend.length, 'Itens do checklist ainda pendentes: ' + pend.join(', ') + '.');
}

// Conclui a tarefa da etapa atual e cria a próxima, conforme o fluxo.
const concluir = db.transaction(({ usuario, tarefa_id, responsavel_id, ip }) => {
  const t = tarefa(tarefa_id);
  if (['concluida', 'cancelada'].includes(t.status)) throw new ErroRegra('Esta tarefa já foi encerrada.');
  if (t.responsavel_id !== usuario.id && !C.pode(usuario, 'tarefas.atribuir')) throw new ErroRegra('Só o responsável pela tarefa (ou um administrador) pode concluí-la.', 403);
  if (!t.etapa) { // tarefa avulsa (com ou sem cliente): não mexe no fluxo
    exigir(checklistCompleto(t), 'Itens do checklist ainda pendentes: ' + j(t.checklist, []).filter(x => x.obrigatorio !== false && !x.feito).map(x => x.item).join(', ') + '.');
    db.prepare("UPDATE tarefas SET status='concluida', concluida_em=datetime('now'), concluida_por=?, atualizado_em=datetime('now') WHERE id=?").run(usuario.id, t.id);
    C.registrar({ cliente_id: t.cliente_id, tarefa_id: t.id, usuario_id: usuario.id, ip, acao: 'tarefa_concluida', descricao: `${usuario.nome} concluiu a tarefa: ${t.titulo}` });
    if (t.criado_por && t.criado_por !== usuario.id) C.notificar(t.criado_por, 'concluida', `${usuario.nome} concluiu: ${t.titulo}`, { tarefa_id: t.id });
    return { proxima: null };
  }
  const c = cliente(t.cliente_id);
  if (t.etapa && t.etapa !== c.etapa && t.etapa !== 'acompanhamento') throw new ErroRegra('O cliente já não está nesta etapa.');
  validar(t, c);
  db.prepare("UPDATE tarefas SET status='concluida', concluida_em=datetime('now'), concluida_por=?, atualizado_em=datetime('now') WHERE id=?").run(usuario.id, t.id);
  const e = etapa(t.etapa);
  C.registrar({ cliente_id: c.id, tarefa_id: t.id, usuario_id: usuario.id, ip, acao: 'etapa_concluida', descricao: `${e?.nome || t.etapa} concluída por ${usuario.nome}` });
  if (t.criado_por && t.criado_por !== usuario.id) C.notificar(t.criado_por, 'concluida', `${usuario.nome} concluiu: ${e?.nome} — ${c.nome}`, { cliente_id: c.id, tarefa_id: t.id });

  let out = { proxima: null };
  if (t.etapa === 'confeccao') {
    // Guarda quem confeccionou: será obrigatoriamente quem cria a pasta.
    db.prepare("UPDATE clientes SET doc_resp_id=? WHERE id=?").run(t.responsavel_id, c.id);
    C.registrar({ cliente_id: c.id, usuario_id: usuario.id, ip, acao: 'confeccao_registrada', descricao: `Procuração e contrato confeccionados por ${C.nomeUsuario(t.responsavel_id)}; documentos disponíveis no cadastro do cliente` });
  }
  if (t.etapa === 'protocolo') out.processo_id = criarProcesso(t, c, usuario, ip);
  if (t.etapa === 'acompanhamento') {
    // Acompanhamento é contínuo: agenda a próxima consulta.
    const tid = criarTarefaEtapa({ c: cliente(c.id), chave: 'acompanhamento', resp: t.responsavel_id, por: usuario.id, ip, descricao: 'Nova consulta periódica de movimentações.' });
    db.prepare('UPDATE tarefas SET processo_id=? WHERE id=?').run(t.processo_id, tid);
    return { proxima: tid };
  }
  const nx = proxima(t.etapa);
  if (!nx) { db.prepare("UPDATE clientes SET situacao='Fluxo concluído' WHERE id=?").run(c.id); return out; }
  const c2 = cliente(c.id);
  const resp = responsavelPara(nx.chave, c2, responsavel_id);
  const tid = criarTarefaEtapa({ c: c2, chave: nx.chave, resp, por: usuario.id, ip, dados: nx.chave === 'acompanhamento' ? {} : {} });
  if (nx.chave === 'acompanhamento' && out.processo_id) db.prepare('UPDATE tarefas SET processo_id=? WHERE id=?').run(out.processo_id, tid);
  if (nx.chave === 'assinatura') C.notificar(c.captador_id, 'documentos_prontos', `Procuração e contrato prontos para assinatura: ${c.nome}`, { cliente_id: c.id, tarefa_id: tid });
  if (nx.chave === 'peticionamento') C.notificar(resp, 'nova_peticao', `Pasta pronta. Nova petição disponível: ${c.nome}`, { cliente_id: c.id, tarefa_id: tid });
  if (nx.chave === 'acompanhamento') C.notificar(c.captador_id, 'protocolo', `Processo protocolado: ${c.nome}`, { cliente_id: c.id });
  out.proxima = tid;
  return out;
});

function criarProcesso(t, c, usuario, ip) {
  const d = j(t.dados, {});
  const trib = getConfig('tribunais', D.TRIBUNAIS).find(x => x.sigla === d.tribunal);
  const portal = d.link_portal || getConfig('portais', D.PORTAIS)[d.sistema] || '';
  const r = db.prepare(`INSERT INTO processos(cliente_id,numero,uf,tribunal,comarca,vara,sistema,classe,assunto,data_protocolo,link_portal,situacao) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(c.id, String(d.numero_processo).trim(), c.uf || trib?.uf || '', d.tribunal, c.comarca || '', d.vara || '', d.sistema, d.classe || '', d.assunto || c.tipo_acao || '', d.data_protocolo, portal, 'Aguardando acompanhamento');
  C.registrar({ cliente_id: c.id, processo_id: r.lastInsertRowid, usuario_id: usuario.id, ip, acao: 'processo_protocolado',
    descricao: `Processo protocolado por ${usuario.nome}: nº ${d.numero_processo} (${d.tribunal} · ${d.sistema}) em ${d.data_protocolo}` });
  return r.lastInsertRowid;
}

// Devolve o cliente para a etapa anterior, para a mesma pessoa que cuidou dela.
const devolver = db.transaction(({ usuario, tarefa_id, motivo, ip, para }) => {
  const t = tarefa(tarefa_id);
  if (t.responsavel_id !== usuario.id && !C.pode(usuario, 'tarefas.atribuir')) throw new ErroRegra('Só o responsável pela tarefa pode devolvê-la.', 403);
  exigir(motivo && motivo.trim().length >= 5, 'Explique o motivo da devolução.');
  const c = cliente(t.cliente_id);
  const alvo = para ? etapa(para) : anterior(t.etapa);
  exigir(alvo, 'Não há etapa anterior para devolver.');
  const l = etapas();
  exigir(l.findIndex(e => e.chave === alvo.chave) < l.findIndex(e => e.chave === t.etapa), 'Só é possível devolver para uma etapa anterior.');
  let resp;
  if (['assinatura', 'documentos', 'captacao'].includes(alvo.chave)) resp = c.captador_id;
  else if (['confeccao', 'pasta'].includes(alvo.chave)) resp = c.doc_resp_id || menosCarregado(alvo.papel);
  else resp = (ativo(c[CAMPO_RESP[alvo.chave]]) && c[CAMPO_RESP[alvo.chave]]) || menosCarregado(alvo.papel);
  db.prepare("UPDATE tarefas SET status='cancelada', atualizado_em=datetime('now'), dados=json_set(dados,'$.devolvida_motivo',?) WHERE id=?").run(motivo, t.id);
  C.registrar({ cliente_id: c.id, tarefa_id: t.id, usuario_id: usuario.id, ip, acao: 'devolvida', descricao: `${usuario.nome} devolveu para "${alvo.nome}": ${motivo}` });
  const tid = criarTarefaEtapa({ c, chave: alvo.chave, resp, por: usuario.id, ip, status: 'devolvida', descricao: 'Devolvida para correção: ' + motivo, dados: { motivo_devolucao: motivo, devolvida_por: usuario.id } });
  return { tarefa_id: tid };
});

module.exports = { etapas, etapa, nomeEtapa, proxima, anterior, criarTarefaEtapa, responsavelPara, concluir, devolver, validar, checklistCompleto, menosCarregado, docsDoTipo, SITUACAO, cliente, tarefa };
