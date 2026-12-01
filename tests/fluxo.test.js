'use strict';
// Testes obrigatórios do fluxo completo, com dados FICTÍCIOS, num banco de testes separado.
// Uso: npm run testes
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'juridico-teste-'));
const PORTA = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORTA}`;
const resultados = [];
let falhas = 0;

function ok(cond, msg) { if (!cond) throw new Error(msg); }
async function teste(nome, fn) {
  try { const info = await fn(); resultados.push({ nome, ok: true, info }); console.log('  ✓', nome, info ? '— ' + info : ''); }
  catch (e) { falhas++; resultados.push({ nome, ok: false, info: e.message }); console.log('  ✗', nome, '—', e.message); }
}

class Sessao {
  constructor(nome) { this.nome = nome; this.cookie = ''; }
  async req(metodo, url, corpo, extra = {}) {
    const op = { method: metodo, headers: { Cookie: this.cookie, ...(extra.headers || {}) } };
    if (corpo instanceof FormData) op.body = corpo;
    else if (corpo !== undefined) { op.body = JSON.stringify(corpo); op.headers['Content-Type'] = 'application/json'; }
    const r = await fetch(BASE + url, op);
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const tipo = r.headers.get('content-type') || '';
    const dados = tipo.includes('json') ? await r.json() : await r.text();
    return { status: r.status, dados };
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b ?? {}); } patch(u, b) { return this.req('PATCH', u, b); } put(u, b) { return this.req('PUT', u, b); }
  async entrar(login, senha) { const r = await this.post('/api/login', { login, senha }); ok(r.status === 200, `login ${login} falhou: ${JSON.stringify(r.dados)}`); return r; }
}
const pdf = (titulo) => new Blob([`%PDF-1.4\n% ${titulo} — DOCUMENTO FICTÍCIO DE TESTE\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`], { type: 'application/pdf' });
async function anexar(s, cid, tipo, nome) {
  const f = new FormData(); f.append('tipo', tipo); f.append('arquivos', pdf(nome), nome + '.pdf');
  const r = await s.req('POST', `/api/clientes/${cid}/documentos`, f); ok(r.status === 200, `anexar ${tipo}: ${JSON.stringify(r.dados)}`); return r.dados.ids[0];
}
async function marcarTudo(s, tid) {
  const t = (await s.get('/api/tarefas/' + tid)).dados;
  const r = await s.patch('/api/tarefas/' + tid, { checklist: t.checklist.map(() => ({ feito: true })) }); ok(r.status === 200, 'checklist: ' + JSON.stringify(r.dados)); return r.dados;
}
async function tarefaAberta(s, cid, etapa) {
  const c = (await s.get('/api/clientes/' + cid)).dados;
  return c.tarefas.find(t => t.etapa === etapa && !['concluida', 'cancelada'].includes(t.status));
}

(async () => {
  // Simulador da API do Claude (só para teste): responde com pausa e depois com texto + fontes.
  const http = require('http'); const recebidos = [];
  const mock = http.createServer((rq, rs) => { let b = ''; rq.on('data', d => b += d); rq.on('end', () => {
    const corpo = JSON.parse(b); recebidos.push({ headers: rq.headers, corpo });
    const pausa = recebidos.length % 2 === 1;
    rs.setHeader('Content-Type', 'application/json');
    rs.end(JSON.stringify(pausa ? { model: corpo.model, stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'STJ repetição em dobro descontos indevidos' } }] }
      : { model: corpo.model, stop_reason: 'end_turn', content: [{ type: 'text', text: '## Resposta simulada\nO STJ fixou tese sobre devolução em dobro (teste).', citations: [{ type: 'web_search_result_location', url: 'https://www.stj.jus.br/exemplo-teste', title: 'STJ (simulado)', cited_text: 'trecho simulado' }] }] }));
  }); }).listen(0);
  await new Promise(r => mock.once('listening', r));
  const IA_URL = 'http://localhost:' + mock.address().port;
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, PORT: PORTA, DATA_DIR: DIR, AMBIENTE: 'testes', ADMIN_LOGIN: 'admin', ADMIN_SENHA: 'AdminTeste2026', DATAJUD_API_KEY: '', WHATSAPP_TOKEN: 'x', WHATSAPP_VERIFY_TOKEN: 'verifica-teste', WHATSAPP_APP_SECRET: 'segredo-teste', ANTHROPIC_API_KEY: 'chave-de-teste', ANTHROPIC_BASE_URL: IA_URL }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
  for (let i = 0; i < 50 && !log.includes('rodando'); i++) await new Promise(r => setTimeout(r, 100));
  console.log('\nAmbiente de testes separado:', DIR, '\n');

  const adm = new Sessao('admin');
  await adm.entrar('admin', 'AdminTeste2026');
  ok((await adm.get('/api/clientes')).status === 428, 'deveria exigir troca de senha no 1º acesso');
  await adm.post('/api/eu/senha', { atual: 'AdminTeste2026', nova: 'NovaSenhaAdm2026' });

  // Equipe fictícia
  const equipe = [
    ['Ana Captadora (fictícia)', 'ana', ['captador']], ['Bruno Documentação (fictício)', 'bruno', ['documentacao']],
    ['Bia Documentação (fictícia)', 'bia', ['documentacao']], ['Carla Peticionadora (fictícia)', 'carla', ['peticionador']],
    ['Diego Protocolador (fictício)', 'diego', ['protocolador']], ['Eva Acompanhamento (fictícia)', 'eva', ['acompanhamento']],
    ['Fábio Multifunção (fictício)', 'fabio', ['captador', 'peticionador']],
  ];
  const ids = {};
  for (const [nome, login, papeis] of equipe) {
    const r = await adm.post('/api/usuarios', { nome, login, senha: 'SenhaTeste2026', papeis, cargo: papeis.join(', '), departamento: papeis[0], email: login + '@exemplo.invalid' });
    ok(r.status === 200, 'criar usuário ' + login + ': ' + JSON.stringify(r.dados)); ids[login] = r.dados.id;
  }
  const S = {};
  for (const [, login] of equipe) { S[login] = new Sessao(login); await S[login].entrar(login, 'SenhaTeste2026'); await S[login].post('/api/eu/senha', { atual: 'SenhaTeste2026', nova: 'Senha' + login + '2026x' }); }
  // Bruno fica com menos carga que Bia: cria uma tarefa avulsa para Bia
  await adm.post('/api/tarefas', { titulo: 'Tarefa avulsa de teste', responsavel_id: ids.bia });

  let cid, procId;
  await teste('TESTE 1 — cadastrar cliente e encaminhar para confecção', async () => {
    const r = await S.ana.post('/api/clientes', { nome: 'Cliente Fictício da Silva', cpf: '529.982.247-25', telefone: '(63) 90000-0000', whatsapp: '63900000000', tipo_acao: 'Descontos indevidos em conta (Bradesco)', uf: 'TO', cidade: 'Palmas', parte_contraria: 'Banco Fictício S/A', observacoes: 'Dados fictícios para teste' });
    ok(r.status === 200, JSON.stringify(r.dados)); cid = r.dados.id;
    const dup = await S.fabio.post('/api/clientes', { nome: 'Outro Nome Qualquer', cpf: '52998224725' });
    ok(dup.status === 409 && /duplicidade/i.test(dup.dados.erro), 'alerta de CPF duplicado não disparou');
    const t = await tarefaAberta(S.ana, cid, 'captacao');
    let r2 = await S.ana.post(`/api/tarefas/${t.id}/concluir`);
    ok(r2.status === 400, 'deveria bloquear com checklist pendente');
    await marcarTudo(S.ana, t.id);
    r2 = await S.ana.post(`/api/tarefas/${t.id}/concluir`); ok(r2.status === 200, JSON.stringify(r2.dados));
    const tc = await tarefaAberta(adm, cid, 'confeccao');
    ok(tc && tc.responsavel_id === ids.bruno, 'confecção deveria ir para quem tem menos carga (Bruno)');
    const c = (await adm.get('/api/clientes/' + cid)).dados.cliente; ok(c.etapa === 'confeccao', 'etapa do cliente não mudou');
    const cl = (await adm.get('/api/clientes')).dados.filter(x => x.cpf === '529.982.247-25'); ok(cl.length === 1, 'deveria existir um único cadastro');
    return 'cadastro único, CPF duplicado bloqueado, tarefa criada para Bruno na Confecção';
  });

  await teste('TESTE 2 — confeccionar procuração e contrato e voltar ao captador original', async () => {
    const t = await tarefaAberta(S.bruno, cid, 'confeccao');
    await marcarTudo(S.bruno, t.id);
    let r = await S.bruno.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 400 && /procuração/i.test(r.dados.erro), 'deveria exigir a procuração anexada');
    await anexar(S.bruno, cid, 'Procuração', 'procuracao-ficticia'); await anexar(S.bruno, cid, 'Contrato', 'contrato-ficticio');
    r = await S.bruno.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 200, JSON.stringify(r.dados));
    const ta = await tarefaAberta(adm, cid, 'assinatura'); ok(ta.responsavel_id === ids.ana, 'assinatura deveria voltar para Ana (captadora original)');
    const n = (await S.ana.get('/api/notificacoes')).dados; ok(n.some(x => /prontos para assinatura/i.test(x.texto)), 'Ana não recebeu notificação');
    const c = (await adm.get('/api/clientes/' + cid)).dados; ok(c.cliente.doc_resp_id === ids.bruno, 'não registrou quem confeccionou');
    ok(c.documentos.some(d => d.tipo === 'Procuração') && c.historico.some(h => h.acao === 'confeccao_registrada'), 'documentos/histórico faltando');
    return 'retornou para Ana com notificação; documentos no cadastro; conclusão no histórico';
  });

  await teste('TESTE 3 — confirmar assinatura e solicitar documentos', async () => {
    const t = await tarefaAberta(S.ana, cid, 'assinatura');
    await S.ana.patch('/api/tarefas/' + t.id, { dados: { proc_enviada: true, contr_enviado: true, data_envio: '2026-12-01' } });
    let r = await S.ana.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 400, 'não pode avançar sem assinatura');
    await S.ana.patch('/api/tarefas/' + t.id, { dados: { proc_assinada: true, contr_assinado: true, data_assinatura: '2026-12-01', conferido: true } });
    r = await S.ana.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 400 && /anexe/i.test(r.dados.erro), 'deveria exigir os assinados anexados');
    await anexar(S.ana, cid, 'Procuração assinada', 'procuracao-assinada-ficticia'); await anexar(S.ana, cid, 'Contrato assinado', 'contrato-assinado-ficticio');
    r = await S.ana.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 200, JSON.stringify(r.dados));
    const td = await tarefaAberta(S.ana, cid, 'documentos'); ok(td && td.responsavel_id === ids.ana, 'solicitação de documentos deveria ficar com Ana');
    ok(td.checklist.find(x => x.item === 'Procuração assinada').feito, 'procuração assinada deveria contar como recebida');
    ok(td.checklist.some(x => x.item === 'Extratos bancários dos últimos 5 anos'), 'checklist do tipo de ação não aplicado');
    return 'bloqueios funcionaram; checklist de documentos montado pelo tipo de ação';
  });

  await teste('TESTE 4 — documentos recebidos → pasta para quem confeccionou', async () => {
    const td = await tarefaAberta(S.ana, cid, 'documentos');
    let r = await S.ana.post(`/api/tarefas/${td.id}/concluir`); ok(r.status === 400 && /faltam/i.test(r.dados.erro), 'deveria exigir documentos');
    for (const x of td.checklist.filter(x => x.obrigatorio && !x.feito)) await anexar(S.ana, cid, x.item, 'doc-ficticio-' + x.item);
    // Bia tem MENOS carga agora, mas a regra exige Bruno.
    await adm.post('/api/tarefas', { titulo: 'Carga extra Bruno', responsavel_id: ids.bruno }); await adm.post('/api/tarefas', { titulo: 'Carga extra Bruno 2', responsavel_id: ids.bruno });
    r = await S.ana.post(`/api/tarefas/${td.id}/concluir`); ok(r.status === 200, JSON.stringify(r.dados));
    const tp = await tarefaAberta(adm, cid, 'pasta'); ok(tp.responsavel_id === ids.bruno, `pasta foi para ${tp.responsavel_id}, esperado Bruno (${ids.bruno})`);
    const rr = await adm.patch('/api/tarefas/' + tp.id, { responsavel_id: ids.bia }); ok(rr.status === 400, 'não deveria permitir reatribuir a pasta');
    return 'pasta atribuída a Bruno mesmo com Bia menos carregada; reatribuição bloqueada';
  });

  await teste('TESTE 5 — pasta no Google Drive', async () => {
    const tp = await tarefaAberta(S.bruno, cid, 'pasta');
    const r = await S.bruno.post(`/api/clientes/${cid}/drive/criar-pasta`);
    ok(r.status === 409, 'sem credenciais, o sistema NÃO pode dizer que criou a pasta');
    let rc = await S.bruno.post(`/api/tarefas/${tp.id}/concluir`); ok(rc.status === 400, 'não pode avançar sem link da pasta');
    const inval = await S.bruno.patch('/api/clientes/' + cid, { drive_link: 'https://exemplo.com/pasta' }); ok(inval.status === 400, 'deveria recusar link que não é do Drive');
    await S.bruno.patch('/api/clientes/' + cid, { drive_link: 'https://drive.google.com/drive/folders/PASTA-FICTICIA-DE-TESTE' });
    await marcarTudo(S.bruno, tp.id);
    rc = await S.bruno.post(`/api/tarefas/${tp.id}/concluir`); ok(rc.status === 200, JSON.stringify(rc.dados));
    return 'SEM CREDENCIAIS: criação real não testada; recusa honesta e registro manual de link funcionando';
  });

  await teste('TESTE 6 — documentos pelo WhatsApp (webhook oficial)', async () => {
    const corpo = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '5563900000000', profile: { name: 'Cliente Fictício' } }], messages: [{ id: 'wamid.TESTE1', from: '5563900000000', type: 'text', text: { body: 'Segue meu RG (teste)' } }] } }] }] });
    const falsa = await fetch(BASE + '/webhooks/whatsapp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=00' }, body: corpo });
    ok(falsa.status === 401, 'mensagem com assinatura falsa deveria ser recusada');
    const sig = 'sha256=' + crypto.createHmac('sha256', 'segredo-teste').update(corpo).digest('hex');
    const boa = await fetch(BASE + '/webhooks/whatsapp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: corpo });
    ok(boa.status === 200, 'webhook assinado deveria ser aceito');
    const v = await fetch(BASE + '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verifica-teste&hub.challenge=123'); ok(await v.text() === '123', 'verificação do webhook falhou');
    await new Promise(r => setTimeout(r, 300));
    const l = (await S.ana.get('/api/whatsapp')).dados; ok(l.itens.some(x => x.mensagem_id === 'wamid.TESTE1' && x.cliente_id === cid), 'mensagem não identificada pelo telefone do cliente');
    return 'assinatura conferida, cliente identificado pelo telefone; download de mídia NÃO testado (exige conta da Meta)';
  });

  await teste('TESTE 7 — encaminhar para o peticionador', async () => {
    const tp = await tarefaAberta(adm, cid, 'peticionamento'); ok(tp && [ids.carla, ids.fabio].includes(tp.responsavel_id), 'petição deveria ir para um peticionador');
    const quem = tp.responsavel_id === ids.carla ? S.carla : S.fabio;
    const vis = await quem.get('/api/clientes/' + cid); ok(vis.status === 200, 'peticionador deveria ver o cliente');
    const n = (await quem.get('/api/notificacoes')).dados; ok(n.some(x => /nova petição/i.test(x.texto)), 'peticionador não foi notificado');
    const proibido = await S.eva.get('/api/clientes/' + cid); ok(proibido.status === 403, 'acompanhamento NÃO deveria ver o cliente ainda');
    return `atribuída a ${tp.responsavel_id === ids.carla ? 'Carla' : 'Fábio'} e notificada; Eva sem acesso nesta etapa`;
  });

  await teste('TESTE 8 — petição fictícia, devolução e encaminhamento ao protocolo', async () => {
    let tp = await tarefaAberta(adm, cid, 'peticionamento');
    const quem = tp.responsavel_id === ids.carla ? S.carla : S.fabio;
    const dv = await quem.post(`/api/tarefas/${tp.id}/devolver`, { motivo: 'Teste: extrato ilegível na pasta' }); ok(dv.status === 200, JSON.stringify(dv.dados));
    const tpasta = await tarefaAberta(adm, cid, 'pasta'); ok(tpasta.responsavel_id === ids.bruno && tpasta.status === 'devolvida', 'devolução deveria voltar para Bruno como "devolvida"');
    await marcarTudo(S.bruno, tpasta.id); ok((await S.bruno.post(`/api/tarefas/${tpasta.id}/concluir`)).status === 200, 'reenvio da pasta falhou');
    tp = await tarefaAberta(adm, cid, 'peticionamento'); ok(tp.responsavel_id === (quem === S.carla ? ids.carla : ids.fabio), 'deveria voltar ao mesmo peticionador');
    const sd = await quem.post(`/api/tarefas/${tp.id}/solicitar-documentos`, { descricao: 'Teste: enviar extrato de 2021' }); ok(sd.status === 200, 'solicitar documentos falhou');
    await marcarTudo(S.ana, sd.dados.tarefa_id); ok((await S.ana.post(`/api/tarefas/${sd.dados.tarefa_id}/concluir`)).status === 200, 'captador não concluiu complementares');
    tp = await tarefaAberta(adm, cid, 'peticionamento'); ok(tp.status === 'em_andamento', 'petição deveria voltar para em andamento');
    await marcarTudo(quem, tp.id);
    await quem.patch('/api/clientes/' + cid, { comarca: 'Palmas', competencia: 'Juizado Especial Cível' });
    let r = await quem.post(`/api/tarefas/${tp.id}/concluir`); ok(r.status === 400 && /petição/i.test(r.dados.erro), 'deveria exigir a petição anexada');
    const did = await anexar(quem, cid, 'Petição', 'peticao-ficticia');
    r = await quem.post(`/api/tarefas/${tp.id}/concluir`); ok(r.status === 400 && /revisada/i.test(r.dados.erro), 'deveria exigir revisão');
    await quem.post(`/api/documentos/${did}/revisar`);
    r = await quem.post(`/api/tarefas/${tp.id}/concluir`); ok(r.status === 200, JSON.stringify(r.dados));
    const tpr = await tarefaAberta(adm, cid, 'protocolo'); ok(tpr.responsavel_id === ids.diego, 'protocolo deveria ir para Diego');
    return 'devolução, documentos complementares, exigência de anexo e revisão funcionando';
  });

  await teste('TESTE 9 — protocolo fictício (sem protocolo judicial real)', async () => {
    const t = await tarefaAberta(S.diego, cid, 'protocolo');
    await marcarTudo(S.diego, t.id);
    let r = await S.diego.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 400, 'deveria exigir comprovante e número');
    await S.diego.patch('/api/tarefas/' + t.id, { dados: { numero_processo: '0000000-00.2026.8.27.0001', data_protocolo: '2026-12-01', tribunal: 'TJTO', sistema: 'eproc' } });
    r = await S.diego.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 400 && /comprovante/i.test(r.dados.erro), 'deveria exigir comprovante');
    await anexar(S.diego, cid, 'Comprovante de protocolo', 'comprovante-ficticio');
    r = await S.diego.post(`/api/tarefas/${t.id}/concluir`); ok(r.status === 200, JSON.stringify(r.dados)); procId = r.dados.processo_id;
    const ta = await tarefaAberta(adm, cid, 'acompanhamento'); ok(ta.responsavel_id === ids.eva && ta.processo_id === procId, 'acompanhamento deveria ir para Eva vinculado ao processo');
    return 'processo nº 0000000-00.2026.8.27.0001 (fictício) registrado e enviado a Eva';
  });

  await teste('TESTE 10 — central de tribunais, filtros e movimentações', async () => {
    const f1 = (await S.eva.get('/api/processos?uf=TO&sistema=eproc')).dados; ok(f1.length === 1, 'filtro estado+sistema falhou');
    const f2 = (await S.eva.get('/api/processos?uf=SP')).dados; ok(f2.length === 0, 'filtro por estado deveria vir vazio');
    const dj = await S.eva.post(`/api/processos/${procId}/consultar`); ok(dj.status === 409, 'sem chave do DataJud, não pode fingir consulta');
    const ta = await tarefaAberta(S.eva, cid, 'acompanhamento');
    let r = await S.eva.post(`/api/tarefas/${ta.id}/concluir`); ok(r.status === 400, 'não pode concluir sem registrar consulta');
    r = await S.eva.post(`/api/processos/${procId}/movimentacoes`, { data_mov: '2026-12-01', descricao: 'Distribuído por sorteio (fictício)', proxima_providencia: 'Aguardar citação', prazo: '2026-12-20' });
    ok(r.status === 200, JSON.stringify(r.dados));
    const p = (await S.eva.get('/api/processos/' + procId)).dados; ok(p.movimentacoes.length === 1 && !p.movimentacoes[0].prazo_validado, 'prazo deveria ficar pendente de validação');
    const v1 = await S.eva.post(`/api/movimentacoes/${p.movimentacoes[0].id}/validar-prazo`, {}); ok(v1.status === 403, 'Eva não tem permissão de validar prazo');
    const v2 = await adm.post(`/api/movimentacoes/${p.movimentacoes[0].id}/validar-prazo`, {}); ok(v2.status === 200, 'admin deveria validar');
    r = await S.eva.post(`/api/tarefas/${ta.id}/concluir`); ok(r.status === 200, JSON.stringify(r.dados));
    ok(await tarefaAberta(adm, cid, 'acompanhamento'), 'deveria agendar a próxima consulta');
    return 'filtros OK; movimentação manual registrada; prazo só vale após validação humana; DataJud NÃO testado (sem chave e sem acesso à rede aqui)';
  });

  await teste('TESTE 11 — logins e permissões por função', async () => {
    ok((await S.carla.get('/api/usuarios')).status === 403, 'peticionadora não pode gerenciar usuários');
    ok((await S.diego.put('/api/config/etapas', { valor: [] })).status === 403, 'protocolador não pode alterar configurações');
    ok((await S.diego.post('/api/clientes', { nome: 'Teste Proibido' })).status === 403, 'protocolador não cadastra clientes');
    const bad = new Sessao('x'); const r = await bad.post('/api/login', { login: 'ana', senha: 'errada' }); ok(r.status === 401, 'senha errada deveria falhar');
    ok((await new Sessao('y').get('/api/clientes')).status === 401, 'sem login não acessa nada');
    // Cliente de outra captadora não aparece para Ana
    await S.fabio.post('/api/clientes', { nome: 'Cliente Fictício do Fábio', cpf: '111.444.777-35', tipo_acao: 'Outra' });
    const listaAna = (await S.ana.get('/api/clientes')).dados; ok(!listaAna.some(x => x.nome.includes('Fábio')), 'Ana viu cliente de outro captador');
    // Admin personaliza permissões: tira da Ana o cadastro de clientes
    await adm.patch('/api/usuarios/' + ids.ana, { permissoes_negadas: ['clientes.criar'] });
    ok((await S.ana.post('/api/clientes', { nome: 'Teste Negado' })).status === 403, 'permissão negada individualmente não funcionou');
    await adm.patch('/api/usuarios/' + ids.ana, { permissoes_negadas: [] });
    // Desativar conta encerra a sessão
    await adm.patch('/api/usuarios/' + ids.bia, { ativo: false });
    ok((await S.bia.get('/api/eu')).status === 401, 'conta desativada deveria perder o acesso');
    return 'acesso por função, permissões individuais, bloqueio sem login e desativação de conta';
  });

  await teste('TESTE 12 — alterações salvas e visíveis para os demais', async () => {
    await S.carla.patch('/api/clientes/' + cid, { observacoes: 'Observação fictícia feita pela Carla' });
    const visto = (await adm.get('/api/clientes/' + cid)).dados.cliente.observacoes; ok(visto === 'Observação fictícia feita pela Carla', 'admin não viu a alteração');
    const hist = (await adm.get('/api/historico?cliente=' + cid)).dados; ok(hist.length > 20, 'histórico incompleto');
    ok(hist.some(h => /Carla.*alterou observacoes/.test(h.descricao)), 'histórico não registrou quem alterou');
    const ordem = ['cliente_cadastrado', 'etapa_concluida', 'confeccao_registrada', 'documento_anexado', 'devolvida', 'processo_protocolado', 'movimentacao_registrada', 'prazo_validado'];
    for (const a of ordem) ok(hist.some(h => h.acao === a), 'falta no histórico: ' + a);
    // Histórico não pode ser apagado nem pelo banco
    const Database = require('better-sqlite3'); const dbt = new Database(path.join(DIR, 'juridico.db'));
    let bloqueado = false; try { dbt.prepare('DELETE FROM historico').run(); } catch { bloqueado = true; } dbt.close(); ok(bloqueado, 'histórico pôde ser apagado');
    const dash = (await adm.get('/api/dashboard')).dados; ok(dash.indicadores.protocolados === 1 && dash.produtividade.por_funcionario.length >= 7, 'dashboard inconsistente');
    const b = await adm.post('/api/backup'); ok(b.status === 200 && fs.existsSync(path.join(DIR, 'backups', b.dados.arquivo)), 'backup falhou');
    return `${hist.length} eventos no histórico com autor e horário; histórico protegido contra exclusão; backup gerado`;
  });

  await teste('TESTE 13 — Assistente de IA (Claude) com pesquisa e fontes', async () => {
    const r = await S.carla.post('/api/ia', { pergunta: 'Qual o entendimento do STJ sobre devolução em dobro?', cliente_id: cid });
    ok(r.status === 200, JSON.stringify(r.dados));
    ok(r.dados.texto.includes('Resposta simulada') && r.dados.fontes[0].url.startsWith('https://www.stj.jus.br'), 'resposta ou fontes ausentes');
    ok(r.dados.pesquisas.length === 1, 'pesquisa feita não foi registrada');
    ok(recebidos.length === 2, 'não continuou após a pausa (pause_turn)');
    const env = recebidos[0];
    ok(env.headers['x-api-key'] === 'chave-de-teste' && env.headers['anthropic-version'], 'cabeçalhos da API incorretos');
    ok(env.corpo.tools[0].type === 'web_search_20250305' && env.corpo.tools[0].name === 'web_search', 'ferramenta de pesquisa não enviada');
    const enviado = JSON.stringify(env.corpo);
    ok(!enviado.includes('529.982.247-25') && !enviado.includes('52998224725') && !enviado.includes('90000-0000'), 'CPF ou telefone do cliente foi enviado à IA (LGPD)');
    const hist = (await S.carla.get('/api/ia?cliente=' + cid)).dados; ok(hist.length === 1, 'consulta não ficou salva');
    ok((await adm.get('/api/historico?cliente=' + cid)).dados.some(h => h.acao === 'ia_consulta'), 'consulta não entrou no histórico do cliente');
    await adm.patch('/api/usuarios/' + ids.diego, { permissoes_negadas: ['ia.usar'] });
    ok((await S.diego.post('/api/ia', { pergunta: 'teste' })).status === 403, 'permissão da IA não respeitada');
    return 'pesquisa com fontes, continuação após pausa, sem CPF/telefone enviados, salvo no histórico, permissão respeitada (API simulada: a chamada real depende da sua chave)';
  });

  mock.close();
  srv.kill();
  const rel = path.join(__dirname, '..', 'RESULTADO-DOS-TESTES.md');
  fs.writeFileSync(rel, `# Resultado dos testes (${new Date().toLocaleString('pt-BR')})\n\nTodos com dados fictícios, num banco de testes separado.\n\n` + resultados.map(r => `- ${r.ok ? '✅' : '❌'} **${r.nome}** — ${r.info || ''}`).join('\n') + '\n');
  console.log(`\n${resultados.length - falhas}/${resultados.length} testes aprovados. Relatório: ${rel}`);
  if (falhas) { console.log('\nRegistro do servidor:\n' + log.slice(-3000)); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
