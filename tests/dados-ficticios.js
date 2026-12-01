'use strict';
// Popula um AMBIENTE DE TESTES com equipe e clientes FICTÍCIOS em várias etapas, para treinar a equipe.
// Uso (com o servidor de testes rodando): BASE=http://localhost:3001 ADMIN_LOGIN=admin ADMIN_SENHA=... npm run dados-de-teste
// Senha de todos os usuários fictícios: SENHA_TESTE (padrão "Treino2026abc").
const BASE = process.env.BASE || 'http://localhost:3001';
const SENHA = process.env.SENHA_TESTE || 'Treino2026abc';
class S { constructor() { this.c = ''; }
  async r(m, u, b) { const o = { method: m, headers: { Cookie: this.c } }; if (b instanceof FormData) o.body = b; else if (b !== undefined) { o.body = JSON.stringify(b); o.headers['Content-Type'] = 'application/json'; }
    const x = await fetch(BASE + u, o); const sc = x.headers.get('set-cookie'); if (sc) this.c = sc.split(';')[0]; const d = (x.headers.get('content-type') || '').includes('json') ? await x.json() : await x.text(); if (!x.ok) throw new Error(`${m} ${u}: ${JSON.stringify(d)}`); return d; }
  async login(l, s, nova) { await this.r('POST', '/api/login', { login: l, senha: s }); const eu = await fetch(BASE + '/api/eu', { headers: { Cookie: this.c } }).then(r => r.json()); if (eu.usuario?.trocar_senha) { await this.r('POST', '/api/eu/senha', { atual: s, nova: nova || s + 'x' }); return nova || s + 'x'; } return s; } }
const pdf = n => new Blob([`%PDF-1.4\n% ${n} — DOCUMENTO FICTÍCIO\n%%EOF`], { type: 'application/pdf' });
async function anexa(s, cid, tipo) { const f = new FormData(); f.append('tipo', tipo); f.append('arquivos', pdf(tipo), tipo + ' (fictício).pdf'); await s.r('POST', `/api/clientes/${cid}/documentos`, f); }
async function aberta(s, cid, et) { return (await s.r('GET', '/api/clientes/' + cid)).tarefas.find(t => t.etapa === et && !['concluida', 'cancelada'].includes(t.status)); }
async function tudo(s, tid) { const t = await s.r('GET', '/api/tarefas/' + tid); await s.r('PATCH', '/api/tarefas/' + tid, { checklist: t.checklist.map(() => ({ feito: true })) }); }

(async () => {
  const adm = new S(); await adm.login(process.env.ADMIN_LOGIN || 'admin', process.env.ADMIN_SENHA, process.env.ADMIN_NOVA_SENHA);
  const equipe = [['Ana Teste (captadora)', 'ana.teste', ['captador']], ['Bruno Teste (documentação)', 'bruno.teste', ['documentacao']], ['Carla Teste (peticionadora)', 'carla.teste', ['peticionador']],
    ['Diego Teste (protocolo)', 'diego.teste', ['protocolador']], ['Eva Teste (acompanhamento)', 'eva.teste', ['acompanhamento']]];
  const U = {};
  for (const [nome, login, papeis] of equipe) { try { await adm.r('POST', '/api/usuarios', { nome, login, senha: SENHA, papeis, cargo: papeis[0], departamento: '' }); } catch (e) { if (!String(e.message).includes('em uso')) throw e; } U[login] = new S(); await U[login].login(login, SENHA, SENHA); }
  const clientes = [['Maria Fictícia Souza', '390.533.447-05', 'captacao'], ['João Exemplo Lima', '153.509.460-56', 'confeccao'], ['Rita Simulada Alves', '853.513.468-93', 'documentos'],
    ['Pedro Teste Rocha', '466.817.320-70', 'peticionamento'], ['Luiza Demonstração Reis', '293.710.070-87', 'acompanhamento']];
  const ordem = ['captacao', 'confeccao', 'assinatura', 'documentos', 'pasta', 'peticionamento', 'protocolo', 'acompanhamento'];
  const a = U['ana.teste'], b = U['bruno.teste'], c = U['carla.teste'], d = U['diego.teste'];
  for (const [nome, cpf, ate] of clientes) {
    let cli; try { cli = await a.r('POST', '/api/clientes', { nome, cpf, telefone: '(00) 90000-0000', whatsapp: '00900000000', tipo_acao: 'Descontos indevidos em conta (Bradesco)', uf: 'MA', cidade: 'São Luís', comarca: 'São Luís', parte_contraria: 'Banco Fictício S/A', observacoes: 'CLIENTE FICTÍCIO PARA TREINAMENTO' }); } catch { continue; }
    const id = cli.id, alvo = ordem.indexOf(ate);
    for (let i = 0; i < alvo; i++) {
      const et = ordem[i], quem = { captacao: a, confeccao: b, assinatura: a, documentos: a, pasta: b, peticionamento: c, protocolo: d }[et], t = await aberta(adm, id, et);
      if (et === 'confeccao') { await anexa(b, id, 'Procuração'); await anexa(b, id, 'Contrato'); }
      if (et === 'assinatura') { await anexa(a, id, 'Procuração assinada'); await anexa(a, id, 'Contrato assinado'); await a.r('PATCH', '/api/tarefas/' + t.id, { dados: { proc_enviada: true, contr_enviado: true, data_envio: '2026-12-01', proc_assinada: true, contr_assinado: true, data_assinatura: '2026-12-01', conferido: true } }); }
      if (et === 'documentos') for (const x of t.checklist.filter(x => x.obrigatorio && !x.feito)) await anexa(a, id, x.item);
      if (et === 'pasta') await b.r('PATCH', '/api/clientes/' + id, { drive_link: 'https://drive.google.com/drive/folders/PASTA-FICTICIA' });
      if (et === 'peticionamento') { await anexa(c, id, 'Petição'); const doc = (await c.r('GET', '/api/clientes/' + id)).documentos.find(x => x.tipo === 'Petição'); await c.r('POST', `/api/documentos/${doc.id}/revisar`); }
      if (et === 'protocolo') { await anexa(d, id, 'Comprovante de protocolo'); await d.r('PATCH', '/api/tarefas/' + t.id, { dados: { numero_processo: '0800000-00.2026.8.10.0001', data_protocolo: '2026-12-01', tribunal: 'TJMA', sistema: 'PJe' } }); }
      await tudo(quem, t.id);
      await quem.r('POST', `/api/tarefas/${t.id}/concluir`, {});
    }
    console.log(`✓ ${nome} (fictício) em ${ate}`);
  }
  console.log(`\nPronto. Usuários de treino: ${equipe.map(e => e[1]).join(', ')} — senha: ${SENHA}`);
})().catch(e => { console.error(e.message); process.exit(1); });
