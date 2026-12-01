'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { db, j, getConfig, setConfig, backup, DATA_DIR } = require('./db');
const D = require('./defaults');
const C = require('./core');
const F = require('./flow');
const I = require('./integracoes');
const { ErroRegra } = C;

const AMBIENTE = process.env.AMBIENTE || 'producao';
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// ---------- segurança básica ----------
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  if (process.env.HTTPS === '1') res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
// Webhooks precisam do corpo bruto para conferir a assinatura.
app.use('/webhooks', express.raw({ type: '*/*', limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));

const cookie = (req, nome) => (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(nome + '='))?.slice(nome.length + 1);
const ipDe = req => req.ip;
// Proteção contra requisições de outros sites: alterações só vindas da própria origem.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD'].includes(req.method)) return next();
  const o = req.headers.origin;
  if (o && o !== `${req.protocol}://${req.headers.host}`) return res.status(403).json({ erro: 'Origem não permitida.' });
  next();
});

function auth(req, res, next) {
  const u = C.usuarioDaSessao(cookie(req, 'sid'));
  if (!u) return res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' });
  req.u = u;
  if (u.trocar_senha && !['/api/eu', '/api/eu/senha', '/api/logout'].includes(req.originalUrl.split('?')[0])) return res.status(428).json({ erro: 'Defina uma nova senha para continuar.' });
  next();
}
const exige = perm => (req, res, next) => C.pode(req.u, perm) ? next() : res.status(403).json({ erro: 'Você não tem permissão para esta ação.' });
const h = fn => async (req, res) => {
  try { const r = await fn(req, res); if (r !== undefined && !res.headersSent) res.json(r); }
  catch (e) {
    if (e instanceof ErroRegra) return res.status(e.status).json({ erro: e.message });
    if (String(e.message).includes('UNIQUE constraint failed: usuarios.login')) return res.status(409).json({ erro: 'Esse login já está em uso.' });
    console.error(e); res.status(500).json({ erro: 'Erro interno. A equipe técnica pode ver o detalhe no registro do servidor.' });
  }
};
const verCliente = (req, cid) => { if (!C.podeVerCliente(req.u, cid)) throw new ErroRegra('Você não tem acesso a este cliente.', 403); return F.cliente(cid); };
const nomes = () => Object.fromEntries(db.prepare('SELECT id,nome FROM usuarios').all().map(u => [u.id, u.nome]));

// ---------- login e sessão ----------
app.post('/api/login', h(async req => {
  const { login, senha } = req.body || {};
  const u = db.prepare('SELECT * FROM usuarios WHERE login=?').get(String(login || '').trim());
  const log = ev => db.prepare('INSERT INTO atividades_acesso(usuario_id,login,evento,ip,agente) VALUES(?,?,?,?,?)').run(u?.id || null, String(login || '').slice(0, 80), ev, ipDe(req), String(req.headers['user-agent'] || '').slice(0, 200));
  if (u?.bloqueado_ate && u.bloqueado_ate > new Date().toISOString()) { log('bloqueado'); throw new ErroRegra('Conta temporariamente bloqueada por tentativas erradas. Tente em 15 minutos.', 429); }
  if (!u || !C.confereSenha(senha || '', u.senha_hash)) {
    if (u) { const n = u.tentativas_falhas + 1; db.prepare('UPDATE usuarios SET tentativas_falhas=?, bloqueado_ate=? WHERE id=?').run(n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 15 * 6e4).toISOString() : null, u.id); }
    log('falha'); await new Promise(r => setTimeout(r, 400)); throw new ErroRegra('Login ou senha incorretos.', 401);
  }
  if (!u.ativo) { log('inativo'); throw new ErroRegra('Conta desativada. Fale com o administrador.', 403); }
  db.prepare("UPDATE usuarios SET tentativas_falhas=0, bloqueado_ate=NULL, ultimo_acesso=datetime('now') WHERE id=?").run(u.id);
  const t = C.criarSessao(u.id, ipDe(req), String(req.headers['user-agent'] || '').slice(0, 200));
  log('entrada');
  req.res.setHeader('Set-Cookie', `sid=${t}; HttpOnly; Path=/; SameSite=Strict; Max-Age=43200${process.env.HTTPS === '1' ? '; Secure' : ''}`);
  return { ok: true, trocar_senha: !!u.trocar_senha };
}));
app.post('/api/logout', (req, res) => { C.encerrarSessao(cookie(req, 'sid')); res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Strict'); res.json({ ok: true }); });

app.get('/api/eu', auth, h(req => ({
  usuario: C.publico(req.u), permissoes: [...C.permissoesDe(req.u)], ambiente: AMBIENTE,
  config: configPublica(), integracoes: I.status(),
})));
function configPublica() {
  return {
    etapas: F.etapas(), papeis: D.PAPEIS, todas_permissoes: D.TODAS_PERMISSOES, permissoes: getConfig('permissoes', D.PERMISSOES),
    tipos_acao: getConfig('tipos_acao', D.TIPOS_ACAO), subpastas: getConfig('subpastas', D.SUBPASTAS), mapa_subpastas: getConfig('mapa_subpastas', D.MAPA_SUBPASTAS),
    ufs: D.UFS, sistemas: getConfig('sistemas', D.SISTEMAS), tribunais: getConfig('tribunais', D.TRIBUNAIS), portais: getConfig('portais', D.PORTAIS),
    status_tarefa: D.STATUS_TAREFA, abas: getConfig('abas', D.ABAS), marca: getConfig('marca', D.MARCA),
    campos_personalizados: getConfig('campos_personalizados', []), alerta_dias_sem_atualizacao: getConfig('alerta_dias_sem_atualizacao', 30),
    tipos_documento: tiposDocumento(), departamentos: getConfig('departamentos', ['Comercial', 'Documentação', 'Peticionamento', 'Protocolo', 'Acompanhamento processual', 'Administrativo']),
    abas_personalizadas: getConfig('abas_personalizadas', []), rotulos_status: { ...D.STATUS_TAREFA, ...getConfig('rotulos_status', {}) },
  };
}
function tiposDocumento() {
  const s = new Set(['Procuração', 'Contrato', 'Procuração assinada', 'Contrato assinado', 'Petição', 'Comprovante de protocolo', 'Ficha do caso', 'Documento processual', 'Outro']);
  for (const t of getConfig('tipos_acao', D.TIPOS_ACAO)) [...t.docs, ...(t.opcionais || [])].forEach(x => s.add(x));
  return [...s];
}
app.post('/api/eu/senha', auth, h(req => {
  const { atual, nova } = req.body || {};
  if (!C.confereSenha(atual || '', req.u.senha_hash)) throw new ErroRegra('Senha atual incorreta.');
  const fraca = C.senhaForte(nova); if (fraca) throw new ErroRegra(fraca);
  db.prepare('UPDATE usuarios SET senha_hash=?, trocar_senha=0 WHERE id=?').run(C.hashSenha(nova), req.u.id);
  C.registrar({ usuario_id: req.u.id, acao: 'senha_alterada', descricao: `${req.u.nome} alterou a própria senha`, ip: ipDe(req) });
  return { ok: true };
}));

// Tempo real: cada navegador conectado recebe mudanças e notificações na hora.
app.get('/api/eventos', auth, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders(); res.write('retry: 3000\n\n');
  C.conectar(req.u.id, res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); C.desconectar(req.u.id, res); });
});

// ---------- equipe e usuários ----------
app.get('/api/equipe', auth, h(() => db.prepare('SELECT id,nome,cargo,departamento,papeis,ativo FROM usuarios ORDER BY nome').all().map(u => ({ ...u, papeis: j(u.papeis, []), ativo: !!u.ativo, online: C.online().includes(u.id) }))));
app.get('/api/usuarios', auth, exige('usuarios.gerenciar'), h(() => db.prepare('SELECT * FROM usuarios ORDER BY nome').all().map(u => ({ ...C.publico(u), online: C.online().includes(u.id) }))));
const papeisValidos = p => (Array.isArray(p) ? p : []).filter(x => D.PAPEIS[x]);
const permsValidas = p => (Array.isArray(p) ? p : []).filter(x => D.TODAS_PERMISSOES[x]);
app.post('/api/usuarios', auth, exige('usuarios.gerenciar'), h(req => {
  const b = req.body || {};
  if (!b.nome || !b.login) throw new ErroRegra('Informe nome e login.');
  const fraca = C.senhaForte(b.senha); if (fraca) throw new ErroRegra(fraca);
  const r = db.prepare('INSERT INTO usuarios(nome,email,login,senha_hash,cargo,departamento,papeis,permissoes_extra,permissoes_negadas,ativo,trocar_senha) VALUES(?,?,?,?,?,?,?,?,?,?,1)')
    .run(b.nome.trim(), b.email || null, b.login.trim(), C.hashSenha(b.senha), b.cargo || null, b.departamento || null, JSON.stringify(papeisValidos(b.papeis)), JSON.stringify(permsValidas(b.permissoes_extra)), JSON.stringify(permsValidas(b.permissoes_negadas)), b.ativo === false ? 0 : 1);
  C.registrar({ usuario_id: req.u.id, acao: 'usuario_criado', descricao: `${req.u.nome} cadastrou o funcionário ${b.nome} (login ${b.login})`, ip: ipDe(req), dados: { id: r.lastInsertRowid, papeis: papeisValidos(b.papeis) } });
  C.transmitir('mudanca', { tipo: 'equipe' });
  return { id: r.lastInsertRowid };
}));
app.patch('/api/usuarios/:id', auth, exige('usuarios.gerenciar'), h(req => {
  const u = db.prepare('SELECT * FROM usuarios WHERE id=?').get(req.params.id); if (!u) throw new ErroRegra('Funcionário não encontrado.', 404);
  const b = req.body || {}, mud = {};
  for (const k of ['nome', 'email', 'login', 'cargo', 'departamento']) if (k in b) mud[k] = b[k] || null;
  if ('papeis' in b) mud.papeis = JSON.stringify(papeisValidos(b.papeis));
  if ('permissoes_extra' in b) mud.permissoes_extra = JSON.stringify(permsValidas(b.permissoes_extra));
  if ('permissoes_negadas' in b) mud.permissoes_negadas = JSON.stringify(permsValidas(b.permissoes_negadas));
  if ('ativo' in b) {
    if (!b.ativo && u.id === req.u.id) throw new ErroRegra('Você não pode desativar a própria conta.');
    mud.ativo = b.ativo ? 1 : 0;
  }
  if (u.id === req.u.id && 'papeis' in b && !papeisValidos(b.papeis).includes('admin')) throw new ErroRegra('Você não pode remover a própria função de administrador.');
  if (!Object.keys(mud).length) return { ok: true };
  db.prepare(`UPDATE usuarios SET ${Object.keys(mud).map(k => k + '=?').join(',')} WHERE id=?`).run(...Object.values(mud), u.id);
  if (mud.ativo === 0) C.encerrarSessoesDe(u.id);
  C.registrar({ usuario_id: req.u.id, acao: 'usuario_alterado', descricao: `${req.u.nome} alterou o cadastro de ${u.nome}: ${Object.keys(mud).join(', ')}`, ip: ipDe(req), dados: { id: u.id, campos: Object.keys(mud) } });
  C.transmitir('mudanca', { tipo: 'equipe' });
  return { ok: true };
}));
app.post('/api/usuarios/:id/senha', auth, exige('usuarios.gerenciar'), h(req => {
  const u = db.prepare('SELECT * FROM usuarios WHERE id=?').get(req.params.id); if (!u) throw new ErroRegra('Funcionário não encontrado.', 404);
  const fraca = C.senhaForte(req.body?.senha); if (fraca) throw new ErroRegra(fraca);
  db.prepare('UPDATE usuarios SET senha_hash=?, trocar_senha=1, tentativas_falhas=0, bloqueado_ate=NULL WHERE id=?').run(C.hashSenha(req.body.senha), u.id);
  C.encerrarSessoesDe(u.id);
  C.registrar({ usuario_id: req.u.id, acao: 'senha_redefinida', descricao: `${req.u.nome} redefiniu a senha de ${u.nome}`, ip: ipDe(req) });
  return { ok: true };
}));
app.get('/api/usuarios/:id/atividades', auth, h(req => {
  if (+req.params.id !== req.u.id && !C.pode(req.u, 'usuarios.gerenciar')) throw new ErroRegra('Sem permissão.', 403);
  return {
    historico: db.prepare('SELECT h.*, c.nome cliente FROM historico h LEFT JOIN clientes c ON c.id=h.cliente_id WHERE h.usuario_id=? ORDER BY h.id DESC LIMIT 300').all(req.params.id),
    acessos: db.prepare('SELECT * FROM atividades_acesso WHERE usuario_id=? ORDER BY id DESC LIMIT 100').all(req.params.id),
  };
}));

// ---------- clientes ----------
const CAMPOS_CLIENTE = ['nome', 'cpf', 'rg', 'nascimento', 'telefone', 'whatsapp', 'email', 'endereco', 'cidade', 'uf', 'tipo_acao', 'parte_contraria', 'comarca', 'competencia', 'modelo_peticao', 'observacoes', 'drive_link'];
const CAMPOS_ADMIN = ['captador_id', 'doc_resp_id', 'peticao_resp_id', 'protocolo_resp_id', 'acomp_resp_id', 'data_entrada'];
function cpfDuplicado(cpf, exceto) {
  const d = C.soDigitos(cpf); if (!d) return null;
  return db.prepare("SELECT id,nome,etapa FROM clientes WHERE replace(replace(cpf,'.',''),'-','')=? AND id<>? AND ambiente=?").get(d, exceto || 0, AMBIENTE);
}
app.get('/api/clientes', auth, h(req => {
  const f = C.filtroClientes(req.u), w = [f.sql, 'c.ambiente=?'], p = [...f.params, AMBIENTE], q = req.query;
  if (q.etapa) { w.push('c.etapa=?'); p.push(q.etapa); }
  if (q.uf) { w.push('c.uf=?'); p.push(q.uf); }
  if (q.tipo) { w.push('c.tipo_acao=?'); p.push(q.tipo); }
  if (q.captador) { w.push('c.captador_id=?'); p.push(q.captador); }
  if (q.q) { w.push("(c.nome LIKE ? OR replace(replace(c.cpf,'.',''),'-','') LIKE ? OR c.telefone LIKE ? OR c.whatsapp LIKE ?)"); const s = '%' + q.q + '%'; p.push(s, '%' + C.soDigitos(q.q) + '%', s, s); }
  const rows = db.prepare(`SELECT c.*, (SELECT t.id FROM tarefas t WHERE t.cliente_id=c.id AND t.status NOT IN ('concluida','cancelada') AND t.etapa=c.etapa ORDER BY t.id DESC LIMIT 1) tarefa_atual,
    (SELECT t.responsavel_id FROM tarefas t WHERE t.cliente_id=c.id AND t.status NOT IN ('concluida','cancelada') AND t.etapa=c.etapa ORDER BY t.id DESC LIMIT 1) resp_atual,
    (SELECT t.prazo FROM tarefas t WHERE t.cliente_id=c.id AND t.status NOT IN ('concluida','cancelada') AND t.etapa=c.etapa ORDER BY t.id DESC LIMIT 1) prazo_atual,
    (SELECT t.status FROM tarefas t WHERE t.cliente_id=c.id AND t.status NOT IN ('concluida','cancelada') AND t.etapa=c.etapa ORDER BY t.id DESC LIMIT 1) status_atual
    FROM clientes c WHERE ${w.join(' AND ')} ORDER BY c.atualizado_em DESC LIMIT 2000`).all(...p);
  return rows.map(r => ({ ...r, campos_extra: j(r.campos_extra, {}) }));
}));
app.get('/api/clientes/duplicidade', auth, h(req => ({ existente: cpfDuplicado(req.query.cpf, req.query.exceto) || null })));
app.post('/api/clientes', auth, exige('clientes.criar'), h(req => {
  const b = req.body || {};
  if (!b.nome || b.nome.trim().length < 4) throw new ErroRegra('Informe o nome completo.');
  if (b.cpf && !C.cpfValido(b.cpf)) throw new ErroRegra('CPF inválido.');
  const dup = cpfDuplicado(b.cpf);
  if (dup) throw new ErroRegra(`Possível duplicidade: o CPF já está cadastrado para ${dup.nome} (cliente nº ${dup.id}). Abra o cadastro existente em vez de criar outro.`, 409);
  const campos = Object.fromEntries(CAMPOS_CLIENTE.filter(k => k in b).map(k => [k, k === 'cpf' ? C.fmtCpf(b[k]) : (b[k] ?? null)]));
  const ins = db.transaction(() => {
    const r = db.prepare(`INSERT INTO clientes(${Object.keys(campos).join(',')}${Object.keys(campos).length ? ',' : ''}captador_id,criado_por,ambiente,campos_extra) VALUES(${Object.keys(campos).map(() => '?').join(',')}${Object.keys(campos).length ? ',' : ''}?,?,?,?)`)
      .run(...Object.values(campos), req.u.id, req.u.id, AMBIENTE, JSON.stringify(b.campos_extra || {}));
    const c = F.cliente(r.lastInsertRowid);
    C.registrar({ cliente_id: c.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'cliente_cadastrado', descricao: `Cliente cadastrado por ${req.u.nome}` });
    const tid = F.criarTarefaEtapa({ c, chave: 'captacao', resp: req.u.id, por: req.u.id, ip: ipDe(req) });
    return { id: c.id, tarefa_id: tid };
  });
  return ins();
}));
app.get('/api/clientes/:id', auth, h(req => {
  const c = verCliente(req, +req.params.id);
  return {
    cliente: { ...c, campos_extra: j(c.campos_extra, {}) },
    tarefas: db.prepare('SELECT * FROM tarefas WHERE cliente_id=? ORDER BY id DESC').all(c.id).map(t => ({ ...t, checklist: j(t.checklist, []), dados: j(t.dados, {}) })),
    documentos: db.prepare('SELECT id,tipo,nome_original,mime,tamanho,origem,revisado,revisado_por,revisado_em,drive_arquivo_id,enviado_por,enviado_em,tarefa_id FROM documentos WHERE cliente_id=? AND excluido=0 ORDER BY id DESC').all(c.id),
    processos: db.prepare('SELECT * FROM processos WHERE cliente_id=? ORDER BY id DESC').all(c.id),
    historico: db.prepare('SELECT * FROM historico WHERE cliente_id=? ORDER BY id').all(c.id).map(x => ({ ...x, dados: j(x.dados, {}) })),
    nomes: nomes(),
  };
}));
app.patch('/api/clientes/:id', auth, exige('clientes.editar'), h(req => {
  const c = verCliente(req, +req.params.id), b = req.body || {}, mud = {};
  for (const k of CAMPOS_CLIENTE) if (k in b && String(b[k] ?? '') !== String(c[k] ?? '')) mud[k] = b[k] === '' ? null : b[k];
  for (const k of CAMPOS_ADMIN) if (k in b && String(b[k] ?? '') !== String(c[k] ?? '')) {
    if (!C.pode(req.u, 'tarefas.atribuir')) throw new ErroRegra('Só o administrador altera os responsáveis do cliente.', 403);
    mud[k] = b[k] || null;
  }
  if ('cpf' in mud && mud.cpf) {
    if (!C.cpfValido(mud.cpf)) throw new ErroRegra('CPF inválido.');
    const dup = cpfDuplicado(mud.cpf, c.id); if (dup) throw new ErroRegra(`Possível duplicidade: este CPF já pertence a ${dup.nome} (cliente nº ${dup.id}).`, 409);
    mud.cpf = C.fmtCpf(mud.cpf);
  }
  if ('drive_link' in mud && mud.drive_link && !/^https:\/\/drive\.google\.com\//.test(mud.drive_link)) throw new ErroRegra('O link precisa ser de uma pasta do Google Drive (https://drive.google.com/...).');
  if ('campos_extra' in b) { const ce = { ...j(c.campos_extra, {}), ...b.campos_extra }; if (JSON.stringify(ce) !== c.campos_extra) mud.campos_extra = JSON.stringify(ce); }
  if (!Object.keys(mud).length) return { ok: true, sem_mudanca: true };
  db.prepare(`UPDATE clientes SET ${Object.keys(mud).map(k => k + '=?').join(',')}, atualizado_em=datetime('now') WHERE id=?`).run(...Object.values(mud), c.id);
  const n = nomes(), mostra = (k, v) => (k.endsWith('_id') ? n[v] || '—' : k === 'campos_extra' ? '(campos personalizados)' : v ?? '—');
  C.registrar({ cliente_id: c.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'cliente_editado',
    descricao: `${req.u.nome} alterou ` + Object.keys(mud).map(k => `${k}: "${String(mostra(k, c[k])).slice(0, 60)}" → "${String(mostra(k, mud[k])).slice(0, 60)}"`).join('; '), dados: { campos: Object.keys(mud) } });
  return { ok: true };
}));

// ---------- documentos ----------
const upload = multer({
  storage: multer.diskStorage({ destination: path.join(DATA_DIR, 'arquivos'), filename: (r, f, cb) => cb(null, 'up-' + crypto.randomBytes(12).toString('hex')) }),
  limits: { fileSize: 30 * 1024 * 1024, files: 20 },
  fileFilter: (r, f, cb) => cb(null, /^(application\/pdf|image\/(png|jpe?g|webp|heic)|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/msword|text\/plain)$/.test(f.mimetype)),
});
app.post('/api/clientes/:id/documentos', auth, exige('documentos.enviar'), upload.array('arquivos', 20), h(req => {
  const c = verCliente(req, +req.params.id);
  if (!req.files?.length) throw new ErroRegra('Envie ao menos um arquivo PDF, imagem ou Word.');
  const tipo = String(req.body.tipo || 'Outro').slice(0, 80), ids = [];
  for (const f of req.files) {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(f.path)).digest('hex');
    const r = db.prepare('INSERT INTO documentos(cliente_id,tarefa_id,tipo,nome_original,arquivo,mime,tamanho,sha256,enviado_por) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(c.id, req.body.tarefa_id || null, tipo, Buffer.from(f.originalname, 'latin1').toString('utf8'), f.filename, f.mimetype, f.size, sha, req.u.id);
    ids.push(r.lastInsertRowid);
  }
  marcarChecklistDoc(c.id, tipo);
  C.registrar({ cliente_id: c.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'documento_anexado', descricao: `${req.u.nome} anexou ${req.files.length} arquivo(s) do tipo "${tipo}"` });
  return { ids };
}));
function marcarChecklistDoc(cid, tipo) {
  const t = db.prepare("SELECT * FROM tarefas WHERE cliente_id=? AND etapa='documentos' AND status NOT IN ('concluida','cancelada') ORDER BY id DESC LIMIT 1").get(cid);
  if (!t) return;
  const l = j(t.checklist, []); let m = false;
  for (const x of l) if (x.item === tipo && !x.feito) { x.feito = true; x.em = new Date().toISOString(); x.auto = true; m = true; }
  if (m) db.prepare("UPDATE tarefas SET checklist=?, atualizado_em=datetime('now') WHERE id=?").run(JSON.stringify(l), t.id);
}
app.get('/api/documentos/:id/arquivo', auth, h((req, res) => {
  const d = db.prepare('SELECT * FROM documentos WHERE id=? AND excluido=0').get(req.params.id); if (!d) throw new ErroRegra('Documento não encontrado.', 404);
  verCliente(req, d.cliente_id);
  C.registrar({ cliente_id: d.cliente_id, usuario_id: req.u.id, ip: ipDe(req), acao: 'documento_aberto', descricao: `${req.u.nome} abriu o documento "${d.nome_original}"` });
  res.set('Content-Type', d.mime || 'application/octet-stream');
  res.set('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(d.nome_original)}`);
  res.sendFile(path.join(DATA_DIR, 'arquivos', d.arquivo));
}));
app.post('/api/documentos/:id/revisar', auth, exige('documentos.revisar'), h(req => {
  const d = db.prepare('SELECT * FROM documentos WHERE id=? AND excluido=0').get(req.params.id); if (!d) throw new ErroRegra('Documento não encontrado.', 404);
  verCliente(req, d.cliente_id);
  db.prepare("UPDATE documentos SET revisado=1, revisado_por=?, revisado_em=datetime('now') WHERE id=?").run(req.u.id, d.id);
  C.registrar({ cliente_id: d.cliente_id, usuario_id: req.u.id, ip: ipDe(req), acao: 'documento_revisado', descricao: `${req.u.nome} marcou como revisado: ${d.tipo} — "${d.nome_original}"` });
  return { ok: true };
}));
app.delete('/api/documentos/:id', auth, h(req => {
  const d = db.prepare('SELECT * FROM documentos WHERE id=? AND excluido=0').get(req.params.id); if (!d) throw new ErroRegra('Documento não encontrado.', 404);
  verCliente(req, d.cliente_id);
  if (d.enviado_por !== req.u.id && !C.pode(req.u, 'tarefas.atribuir')) throw new ErroRegra('Só quem anexou (ou o administrador) pode remover.', 403);
  db.prepare('UPDATE documentos SET excluido=1 WHERE id=?').run(d.id);
  C.registrar({ cliente_id: d.cliente_id, usuario_id: req.u.id, ip: ipDe(req), acao: 'documento_removido', descricao: `${req.u.nome} removeu o documento "${d.nome_original}" (${d.tipo}). O arquivo continua guardado.` });
  return { ok: true };
}));

// ---------- tarefas ----------
const tarefaJSON = t => ({ ...t, checklist: j(t.checklist, []), dados: j(t.dados, {}) });
app.get('/api/tarefas', auth, h(req => {
  const q = req.query, w = [], p = [];
  if (q.minhas) { w.push('t.responsavel_id=?'); p.push(req.u.id); }
  else if (!C.pode(req.u, 'clientes.ver_todos')) {
    const f = C.filtroClientes(req.u);
    w.push(`(t.responsavel_id=? OR t.criado_por=? OR (t.cliente_id IS NOT NULL AND EXISTS (SELECT 1 FROM clientes c WHERE c.id=t.cliente_id AND ${f.sql})))`); p.push(req.u.id, req.u.id, ...f.params);
  }
  if (q.etapa) { w.push('t.etapa=?'); p.push(q.etapa); }
  if (q.abertas) w.push("t.status NOT IN ('concluida','cancelada')");
  if (q.responsavel) { w.push('t.responsavel_id=?'); p.push(q.responsavel); }
  if (q.criadas) { w.push('t.criado_por=? AND t.responsavel_id<>?'); p.push(req.u.id, req.u.id); }
  return db.prepare(`SELECT t.*, c.nome cliente_nome, c.cpf cliente_cpf, c.tipo_acao, c.uf, c.comarca, c.captador_id, c.drive_link, c.parte_contraria, c.competencia, c.modelo_peticao, c.data_entrada, c.observacoes cliente_obs
    FROM tarefas t LEFT JOIN clientes c ON c.id=t.cliente_id WHERE (c.id IS NULL OR c.ambiente=?) ${w.length ? 'AND ' + w.join(' AND ') : ''} ORDER BY COALESCE(t.prazo,'9999'), t.id LIMIT 3000`).all(AMBIENTE, ...p).map(tarefaJSON);
}));
function verTarefa(req, id) {
  const t = F.tarefa(id);
  if (t.responsavel_id === req.u.id || t.criado_por === req.u.id || C.pode(req.u, 'clientes.ver_todos')) return t;
  if (t.cliente_id && C.podeVerCliente(req.u, t.cliente_id)) return t;
  throw new ErroRegra('Você não tem acesso a esta tarefa.', 403);
}
app.get('/api/tarefas/:id', auth, h(req => tarefaJSON(verTarefa(req, +req.params.id))));
app.post('/api/tarefas', auth, h(req => {
  const b = req.body || {};
  if (!b.titulo?.trim()) throw new ErroRegra('Descreva a tarefa.');
  if (b.cliente_id) verCliente(req, +b.cliente_id);
  const resp = b.responsavel_id || req.u.id;
  if (!db.prepare('SELECT 1 FROM usuarios WHERE id=? AND ativo=1').get(resp)) throw new ErroRegra('Responsável inválido.');
  const r = db.prepare('INSERT INTO tarefas(cliente_id,titulo,descricao,responsavel_id,prazo,prioridade,criado_por,checklist) VALUES(?,?,?,?,?,?,?,?)')
    .run(b.cliente_id || null, b.titulo.trim(), b.descricao || null, resp, b.prazo || null, b.prioridade === 'alta' ? 'alta' : 'normal', req.u.id, JSON.stringify((b.checklist || []).map(i => ({ item: String(i), obrigatorio: true, feito: false }))));
  C.registrar({ cliente_id: b.cliente_id || null, tarefa_id: r.lastInsertRowid, usuario_id: req.u.id, ip: ipDe(req), acao: 'tarefa_criada', descricao: `${req.u.nome} criou a tarefa "${b.titulo.trim()}" para ${C.nomeUsuario(resp)}` });
  if (resp !== req.u.id) C.notificar(resp, 'atribuida', `${req.u.nome} atribuiu uma tarefa a você: ${b.titulo.trim()}`, { tarefa_id: r.lastInsertRowid, cliente_id: b.cliente_id || null });
  C.transmitir('mudanca', { tipo: 'tarefa' });
  return { id: r.lastInsertRowid };
}));
app.patch('/api/tarefas/:id', auth, h(req => {
  const t = verTarefa(req, +req.params.id), b = req.body || {};
  const dono = t.responsavel_id === req.u.id || C.pode(req.u, 'tarefas.atribuir');
  if (!dono) throw new ErroRegra('Só o responsável pode alterar esta tarefa.', 403);
  if (['concluida', 'cancelada'].includes(t.status)) throw new ErroRegra('Tarefa encerrada não pode ser alterada.');
  const mud = {}, desc = [];
  if (b.status && b.status !== t.status) {
    if (!['a_fazer', 'em_andamento', 'aguardando_terceiros', 'aguardando_documentos', 'devolvida'].includes(b.status)) throw new ErroRegra('Use o botão de encaminhar para concluir a etapa.');
    mud.status = b.status; desc.push(`situação: ${D.STATUS_TAREFA[t.status]} → ${D.STATUS_TAREFA[b.status]}`);
  }
  if ('prazo' in b && b.prazo !== t.prazo) { mud.prazo = b.prazo || null; desc.push(`prazo: ${t.prazo || '—'} → ${b.prazo || '—'}`); }
  if ('responsavel_id' in b && +b.responsavel_id !== t.responsavel_id) {
    if (!C.pode(req.u, 'tarefas.atribuir')) throw new ErroRegra('Só o administrador reatribui tarefas.', 403);
    if (t.etapa === 'pasta') throw new ErroRegra('Regra do escritório: a criação da pasta fica com quem confeccionou a procuração e o contrato.');
    mud.responsavel_id = +b.responsavel_id; desc.push(`responsável: ${C.nomeUsuario(t.responsavel_id)} → ${C.nomeUsuario(+b.responsavel_id)}`);
    C.notificar(+b.responsavel_id, 'atribuida', `Tarefa atribuída a você: ${t.titulo}`, { tarefa_id: t.id, cliente_id: t.cliente_id });
  }
  if (Array.isArray(b.checklist)) {
    const velho = j(t.checklist, []), novo = velho.map((x, i) => {
      const n = b.checklist[i]; if (!n || !!n.feito === !!x.feito) return x;
      desc.push(`${n.feito ? 'marcou' : 'desmarcou'} "${x.item}"`);
      return { ...x, feito: !!n.feito, por: req.u.id, em: new Date().toISOString(), auto: false };
    });
    if (b.checklist_novo_item && C.pode(req.u, 'tarefas.atribuir') || b.checklist_novo_item && t.etapa === 'documentos') { novo.push({ item: String(b.checklist_novo_item).slice(0, 120), obrigatorio: !!b.checklist_novo_obrigatorio, feito: false }); desc.push(`incluiu o item "${b.checklist_novo_item}"`); }
    mud.checklist = JSON.stringify(novo);
  }
  if (b.dados && typeof b.dados === 'object') {
    const atual = j(t.dados, {}), novo = { ...atual };
    for (const [k, v] of Object.entries(b.dados)) if (!/^(devolvida_|motivo_devolucao|consulta_registrada|zapsign_)/.test(k) && JSON.stringify(atual[k]) !== JSON.stringify(v)) { novo[k] = v; desc.push(`${k}: ${typeof v === 'boolean' ? (v ? 'sim' : 'não') : String(v).slice(0, 60)}`); }
    mud.dados = JSON.stringify(novo);
  }
  if ('titulo' in b && !t.etapa) mud.titulo = b.titulo;
  if ('descricao' in b) mud.descricao = b.descricao;
  if (!Object.keys(mud).length) return { ok: true };
  db.prepare(`UPDATE tarefas SET ${Object.keys(mud).map(k => k + '=?').join(',')}, atualizado_em=datetime('now') WHERE id=?`).run(...Object.values(mud), t.id);
  if (desc.length) C.registrar({ cliente_id: t.cliente_id, tarefa_id: t.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'tarefa_atualizada', descricao: `${req.u.nome} atualizou "${F.nomeEtapa(t.etapa) || t.titulo}": ${desc.join('; ')}` });
  C.transmitir('mudanca', { tipo: 'tarefa', cliente_id: t.cliente_id });
  return tarefaJSON(F.tarefa(t.id));
}));
app.post('/api/tarefas/:id/devolver', auth, h(req => {
  verTarefa(req, +req.params.id);
  const r = F.devolver({ usuario: req.u, tarefa_id: +req.params.id, motivo: req.body?.motivo, para: req.body?.para, ip: ipDe(req) });
  C.transmitir('mudanca', { tipo: 'tarefa' });
  return r;
}));
// Peticionador pede documentos complementares ao captador sem perder a tarefa.
app.post('/api/tarefas/:id/solicitar-documentos', auth, h(req => {
  const t = verTarefa(req, +req.params.id), c = F.cliente(t.cliente_id), o = String(req.body?.descricao || '').trim();
  if (o.length < 5) throw new ErroRegra('Descreva quais documentos faltam.');
  if (t.responsavel_id !== req.u.id && !C.pode(req.u, 'tarefas.atribuir')) throw new ErroRegra('Só o responsável pode pedir documentos.', 403);
  const r = db.prepare('INSERT INTO tarefas(cliente_id,titulo,descricao,responsavel_id,prazo,criado_por,dados,checklist) VALUES(?,?,?,?,?,?,?,?)')
    .run(c.id, `Documentos complementares — ${c.nome}`, o, c.captador_id, C.somaDiasUteis(3), req.u.id, JSON.stringify({ pedido_por_tarefa: t.id }), JSON.stringify([{ item: 'Documentos solicitados ao cliente', obrigatorio: true, feito: false }, { item: 'Documentos recebidos e anexados', obrigatorio: true, feito: false }]));
  db.prepare("UPDATE tarefas SET status='aguardando_documentos', atualizado_em=datetime('now') WHERE id=?").run(t.id);
  C.registrar({ cliente_id: c.id, tarefa_id: t.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'documentos_solicitados', descricao: `${req.u.nome} solicitou documentos complementares ao captador: ${o}` });
  C.notificar(c.captador_id, 'atribuida', `${req.u.nome} pediu documentos complementares: ${c.nome}`, { cliente_id: c.id, tarefa_id: r.lastInsertRowid });
  C.transmitir('mudanca', { tipo: 'tarefa', cliente_id: c.id });
  return { tarefa_id: r.lastInsertRowid };
}));
// Quando a tarefa de documentos complementares é concluída, a tarefa original volta para "em andamento".
const concluirOriginal = F.concluir;
F.concluirComRetorno = (args) => {
  const t = F.tarefa(args.tarefa_id); const r = concluirOriginal(args);
  const orig = j(t.dados, {}).pedido_por_tarefa;
  if (orig) { const o = F.tarefa(orig); if (o.status === 'aguardando_documentos') { db.prepare("UPDATE tarefas SET status='em_andamento' WHERE id=?").run(o.id); C.notificar(o.responsavel_id, 'documentos_recebidos', `Documentos complementares recebidos: ${o.titulo}`, { cliente_id: o.cliente_id, tarefa_id: o.id }); } }
  return r;
};
app.post('/api/tarefas/:id/concluir', auth, h(req => {
  verTarefa(req, +req.params.id);
  const r = F.concluirComRetorno({ usuario: req.u, tarefa_id: +req.params.id, responsavel_id: req.body?.responsavel_id ? +req.body.responsavel_id : null, ip: ipDe(req) });
  C.transmitir('mudanca', { tipo: 'tarefa' });
  return r;
}));

// ---------- Google Drive ----------
app.post('/api/clientes/:id/drive/criar-pasta', auth, exige('drive.usar'), h(async req => {
  const c = verCliente(req, +req.params.id);
  if (!I.drive.configurado()) throw new ErroRegra('A integração com o Google Drive ainda não foi configurada pelo administrador. Até lá, crie a pasta no Drive e cole o link no cadastro.', 409);
  if (c.drive_pasta_id) throw new ErroRegra('Este cliente já tem pasta criada no Drive.');
  const raiz = await I.drive.criarPasta(`${c.nome.toUpperCase()}${c.cpf ? ' — ' + c.cpf : ''}`, process.env.GOOGLE_DRIVE_PASTA_RAIZ_ID);
  const subs = getConfig('subpastas', D.SUBPASTAS), criadas = {};
  for (const s of subs) criadas[s] = (await I.drive.criarPasta(s, raiz.id)).id;
  const conf = await I.drive.verificar(raiz.id); // confirma que existe de fato
  if (!conf?.id || conf.trashed) throw new ErroRegra('O Drive não confirmou a pasta criada.', 502);
  db.prepare("UPDATE clientes SET drive_pasta_id=?, drive_link=?, campos_extra=json_set(campos_extra,'$._drive_subpastas',json(?)), atualizado_em=datetime('now') WHERE id=?").run(raiz.id, conf.webViewLink, JSON.stringify(criadas), c.id);
  C.registrar({ cliente_id: c.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'pasta_criada', descricao: `${req.u.nome} criou a pasta no Google Drive com ${subs.length} subpastas`, dados: { link: conf.webViewLink } });
  return { link: conf.webViewLink };
}));
app.post('/api/clientes/:id/drive/enviar-documentos', auth, exige('drive.usar'), h(async req => {
  const c = verCliente(req, +req.params.id);
  if (!I.drive.configurado()) throw new ErroRegra('Integração com o Google Drive não configurada.', 409);
  if (!c.drive_pasta_id) throw new ErroRegra('Crie a pasta do cliente no Drive primeiro.');
  const subs = j(c.campos_extra, {})._drive_subpastas || {}, mapa = getConfig('mapa_subpastas', D.MAPA_SUBPASTAS);
  const docs = db.prepare('SELECT * FROM documentos WHERE cliente_id=? AND excluido=0 AND drive_arquivo_id IS NULL').all(c.id);
  let ok = 0; const falhas = [];
  for (const d of docs) {
    const destino = subs[mapa[d.tipo]] || subs['04 – DOCUMENTOS DO CLIENTE'] || c.drive_pasta_id;
    try { const r = await I.drive.enviarArquivo(path.join(DATA_DIR, 'arquivos', d.arquivo), `${d.tipo} — ${d.nome_original}`, d.mime, destino); db.prepare('UPDATE documentos SET drive_arquivo_id=? WHERE id=?').run(r.id, d.id); ok++; }
    catch (e) { falhas.push(d.nome_original); }
  }
  C.registrar({ cliente_id: c.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'drive_envio', descricao: `${req.u.nome} enviou ${ok} documento(s) para a pasta do Drive${falhas.length ? `; ${falhas.length} falharam` : ''}` });
  return { enviados: ok, falhas };
}));
app.get('/api/clientes/:id/drive/arquivos', auth, h(async req => {
  const c = verCliente(req, +req.params.id);
  if (!I.drive.configurado() || !c.drive_pasta_id) return { configurado: I.drive.configurado(), arquivos: [] };
  const subs = j(c.campos_extra, {})._drive_subpastas || {}, out = [];
  for (const [nome, id] of Object.entries(subs)) out.push({ pasta: nome, arquivos: await I.drive.listar(id) });
  return { configurado: true, arquivos: out };
}));

// ---------- Central de tribunais ----------
app.get('/api/processos', auth, exige('processos.ver'), h(req => {
  const q = req.query, w = ['c.ambiente=?'], p = [AMBIENTE];
  for (const [k, col] of [['uf', 'p.uf'], ['sistema', 'p.sistema'], ['tribunal', 'p.tribunal'], ['responsavel', 'p.responsavel_id'], ['situacao', 'p.situacao']]) if (q[k]) { w.push(col + '=?'); p.push(q[k]); }
  if (q.q) { w.push("(c.nome LIKE ? OR p.numero LIKE ? OR replace(replace(c.cpf,'.',''),'-','') LIKE ?)"); p.push('%' + q.q + '%', '%' + q.q + '%', '%' + C.soDigitos(q.q) + '%'); }
  if (q.alerta === 'sem_atualizacao') { w.push("(p.ultima_consulta IS NULL OR p.ultima_consulta < datetime('now', ?))"); p.push(`-${getConfig('alerta_dias_sem_atualizacao', 30)} days`); }
  if (q.alerta === 'novas') w.push('EXISTS (SELECT 1 FROM movimentacoes m WHERE m.processo_id=p.id AND m.nova=1)');
  if (q.alerta === 'prazo') w.push('EXISTS (SELECT 1 FROM movimentacoes m WHERE m.processo_id=p.id AND m.prazo IS NOT NULL AND m.prazo_validado=0)');
  return db.prepare(`SELECT p.*, c.nome cliente_nome, c.cpf cliente_cpf, (SELECT COUNT(*) FROM movimentacoes m WHERE m.processo_id=p.id AND m.nova=1) novas,
    (SELECT COUNT(*) FROM movimentacoes m WHERE m.processo_id=p.id AND m.prazo IS NOT NULL AND m.prazo_validado=0) prazos_pendentes
    FROM processos p JOIN clientes c ON c.id=p.cliente_id WHERE ${w.join(' AND ')} ORDER BY p.atualizado_em DESC LIMIT 3000`).all(...p);
}));
app.get('/api/processos/:id', auth, exige('processos.ver'), h(req => {
  const p = db.prepare('SELECT p.*, c.nome cliente_nome, c.cpf cliente_cpf FROM processos p JOIN clientes c ON c.id=p.cliente_id WHERE p.id=?').get(req.params.id);
  if (!p) throw new ErroRegra('Processo não encontrado.', 404);
  return { processo: p, movimentacoes: db.prepare('SELECT * FROM movimentacoes WHERE processo_id=? ORDER BY COALESCE(data_mov,registrado_em) DESC').all(p.id),
    consultas: db.prepare('SELECT * FROM consultas_processuais WHERE processo_id=? ORDER BY id DESC LIMIT 50').all(p.id), nomes: nomes() };
}));
app.patch('/api/processos/:id', auth, exige('processos.editar'), h(req => {
  const p = db.prepare('SELECT * FROM processos WHERE id=?').get(req.params.id); if (!p) throw new ErroRegra('Processo não encontrado.', 404);
  const b = req.body || {}, mud = {};
  for (const k of ['numero', 'uf', 'tribunal', 'comarca', 'vara', 'sistema', 'classe', 'assunto', 'situacao', 'link_portal', 'responsavel_id']) if (k in b && String(b[k] ?? '') !== String(p[k] ?? '')) mud[k] = b[k] || null;
  if (mud.link_portal && !/^https:\/\//.test(mud.link_portal)) throw new ErroRegra('O link do portal precisa começar com https://');
  if (!Object.keys(mud).length) return { ok: true };
  db.prepare(`UPDATE processos SET ${Object.keys(mud).map(k => k + '=?').join(',')}, atualizado_em=datetime('now') WHERE id=?`).run(...Object.values(mud), p.id);
  C.registrar({ cliente_id: p.cliente_id, processo_id: p.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'processo_editado', descricao: `${req.u.nome} alterou o processo ${p.numero}: ${Object.keys(mud).join(', ')}` });
  return { ok: true };
}));
function registrarConsulta(p, uid, fonte, resumo, novas) {
  db.prepare('INSERT INTO consultas_processuais(processo_id,fonte,resultado,novas,usuario_id) VALUES(?,?,?,?,?)').run(p.id, fonte, resumo, novas, uid);
  const ult = db.prepare('SELECT * FROM movimentacoes WHERE processo_id=? ORDER BY COALESCE(data_mov,registrado_em) DESC LIMIT 1').get(p.id);
  db.prepare("UPDATE processos SET ultima_consulta=datetime('now'), ultima_mov=?, ultima_mov_data=?, situacao=CASE WHEN situacao='Aguardando acompanhamento' THEN 'Em acompanhamento' ELSE situacao END, atualizado_em=datetime('now') WHERE id=?").run(ult?.descricao || p.ultima_mov, ult?.data_mov || p.ultima_mov_data, p.id);
  // Libera a conclusão da tarefa de acompanhamento deste processo.
  db.prepare("UPDATE tarefas SET dados=json_set(dados,'$.consulta_registrada',json('true')) WHERE processo_id=? AND etapa='acompanhamento' AND status NOT IN ('concluida','cancelada')").run(p.id);
}
app.post('/api/processos/:id/movimentacoes', auth, exige('processos.editar'), h(req => {
  const p = db.prepare('SELECT * FROM processos WHERE id=?').get(req.params.id); if (!p) throw new ErroRegra('Processo não encontrado.', 404);
  const b = req.body || {};
  if (!b.descricao?.trim()) throw new ErroRegra('Descreva a movimentação.');
  db.prepare('INSERT INTO movimentacoes(processo_id,data_mov,descricao,fonte,chave,nova,proxima_providencia,prazo,registrado_por) VALUES(?,?,?,?,?,0,?,?,?)')
    .run(p.id, b.data_mov || null, b.descricao.trim(), 'manual', 'm-' + crypto.randomBytes(6).toString('hex'), b.proxima_providencia || null, b.prazo || null, req.u.id);
  registrarConsulta(p, req.u.id, 'manual', 'Consulta manual no portal: ' + b.descricao.trim().slice(0, 200), 1);
  C.registrar({ cliente_id: p.cliente_id, processo_id: p.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'movimentacao_registrada', descricao: `${req.u.nome} registrou movimentação no processo ${p.numero}: ${b.descricao.trim().slice(0, 120)}${b.prazo ? ` (prazo sugerido ${b.prazo}, aguardando validação)` : ''}` });
  if (b.prazo) for (const u of C.usuariosComPapel('admin')) C.notificar(u.id, 'prazo', `Prazo aguardando validação: ${p.numero}`, { processo_id: p.id, cliente_id: p.cliente_id });
  C.transmitir('mudanca', { tipo: 'processo', processo_id: p.id });
  return { ok: true };
}));
app.post('/api/processos/:id/consultar', auth, exige('processos.consultar'), h(async req => {
  const p = db.prepare('SELECT * FROM processos WHERE id=?').get(req.params.id); if (!p) throw new ErroRegra('Processo não encontrado.', 404);
  if (!I.datajud.configurado()) throw new ErroRegra('A consulta automática ao DataJud ainda não foi configurada (falta a chave pública da API). Consulte no portal oficial e registre a movimentação manualmente.', 409);
  const trib = getConfig('tribunais', D.TRIBUNAIS).find(t => t.sigla === p.tribunal);
  const r = await I.datajud.consultar(p.numero, trib?.datajud);
  if (!r.encontrado) { registrarConsulta(p, req.u.id, 'datajud', 'Processo não encontrado no DataJud (pode estar em segredo de justiça ou ainda não indexado).', 0); return { encontrado: false }; }
  let novas = 0;
  const ins = db.prepare('INSERT OR IGNORE INTO movimentacoes(processo_id,data_mov,descricao,codigo,fonte,chave,nova,registrado_por) VALUES(?,?,?,?,?,?,1,?)');
  for (const m of r.movimentos) novas += ins.run(p.id, m.data, m.descricao, m.codigo, 'datajud', `dj-${m.codigo}-${m.data}`, req.u.id).changes;
  db.prepare('UPDATE processos SET classe=COALESCE(NULLIF(classe,\'\'),?), assunto=COALESCE(NULLIF(assunto,\'\'),?), vara=COALESCE(NULLIF(vara,\'\'),?) WHERE id=?').run(r.classe || null, r.assuntos || null, r.orgao || null, p.id);
  registrarConsulta(p, req.u.id, 'datajud', `DataJud: ${r.movimentos.length} movimentações, ${novas} novas. Última atualização na base do CNJ: ${r.atualizado || '—'}`, novas);
  C.registrar({ cliente_id: p.cliente_id, processo_id: p.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'consulta_datajud', descricao: `${req.u.nome} consultou o processo ${p.numero} no DataJud: ${novas} movimentação(ões) nova(s)` });
  if (novas && p.responsavel_id && p.responsavel_id !== req.u.id) C.notificar(p.responsavel_id, 'movimentacao', `${novas} movimentação(ões) nova(s) no processo ${p.numero}`, { processo_id: p.id, cliente_id: p.cliente_id });
  C.transmitir('mudanca', { tipo: 'processo', processo_id: p.id });
  return { encontrado: true, novas, total: r.movimentos.length };
}));
app.post('/api/movimentacoes/:id/analisar', auth, exige('processos.editar'), h(req => {
  const m = db.prepare('SELECT m.*, p.numero, p.cliente_id FROM movimentacoes m JOIN processos p ON p.id=m.processo_id WHERE m.id=?').get(req.params.id); if (!m) throw new ErroRegra('Movimentação não encontrada.', 404);
  const b = req.body || {};
  db.prepare('UPDATE movimentacoes SET nova=0, proxima_providencia=COALESCE(?,proxima_providencia), prazo=COALESCE(?,prazo), prazo_validado=CASE WHEN ? IS NOT NULL THEN 0 ELSE prazo_validado END WHERE id=?').run(b.proxima_providencia || null, b.prazo || null, b.prazo || null, m.id);
  C.registrar({ cliente_id: m.cliente_id, processo_id: m.processo_id, usuario_id: req.u.id, ip: ipDe(req), acao: 'movimentacao_analisada', descricao: `${req.u.nome} analisou movimentação do processo ${m.numero}${b.proxima_providencia ? ': ' + b.proxima_providencia : ''}${b.prazo ? ` · prazo sugerido ${b.prazo} (aguarda validação)` : ''}` });
  return { ok: true };
}));
app.post('/api/movimentacoes/:id/validar-prazo', auth, exige('processos.validar_prazo'), h(req => {
  const m = db.prepare('SELECT m.*, p.numero, p.cliente_id FROM movimentacoes m JOIN processos p ON p.id=m.processo_id WHERE m.id=?').get(req.params.id); if (!m) throw new ErroRegra('Movimentação não encontrada.', 404);
  const prazo = req.body?.prazo || m.prazo; if (!/^\d{4}-\d{2}-\d{2}$/.test(prazo || '')) throw new ErroRegra('Informe a data do prazo para validar.');
  db.prepare("UPDATE movimentacoes SET prazo=?, prazo_validado=1, validado_por=?, validado_em=datetime('now'), nova=0 WHERE id=?").run(prazo, req.u.id, m.id);
  const prox = db.prepare('SELECT MIN(prazo) p FROM movimentacoes WHERE processo_id=? AND prazo_validado=1 AND prazo>=date(\'now\')').get(m.processo_id).p;
  db.prepare('UPDATE processos SET proximo_prazo=?, prazo_validado=1 WHERE id=?').run(prox, m.processo_id);
  C.registrar({ cliente_id: m.cliente_id, processo_id: m.processo_id, usuario_id: req.u.id, ip: ipDe(req), acao: 'prazo_validado', descricao: `${req.u.nome} validou o prazo de ${prazo} no processo ${m.numero}` });
  return { ok: true };
}));

// ---------- dashboard ----------
app.get('/api/dashboard', auth, h(req => {
  const global = C.pode(req.u, 'relatorios.ver');
  const f = global ? { sql: '1=1', params: [] } : C.filtroClientes(req.u);
  const amb = [AMBIENTE];
  const cnt = (where, ...p) => db.prepare(`SELECT COUNT(*) n FROM clientes c WHERE c.ambiente=? AND ${f.sql} AND ${where}`).get(...amb, ...f.params, ...p).n;
  const abertaNa = e => cnt(`EXISTS (SELECT 1 FROM tarefas t WHERE t.cliente_id=c.id AND t.etapa='${e}' AND t.status NOT IN ('concluida','cancelada'))`);
  const tf = global ? '' : ` AND t.responsavel_id=${+req.u.id}`;
  const ind = {
    total_clientes: cnt('1=1'), captacao: abertaNa('captacao'), confeccao: abertaNa('confeccao'), assinatura: abertaNa('assinatura'),
    documentos: abertaNa('documentos'), pasta: abertaNa('pasta'),
    peticao_aguardando: cnt(`EXISTS (SELECT 1 FROM tarefas t WHERE t.cliente_id=c.id AND t.etapa='peticionamento' AND t.status IN ('a_fazer','devolvida'))`),
    peticao_elaboracao: cnt(`EXISTS (SELECT 1 FROM tarefas t WHERE t.cliente_id=c.id AND t.etapa='peticionamento' AND t.status IN ('em_andamento','aguardando_documentos','aguardando_terceiros'))`),
    protocolo: abertaNa('protocolo'),
    protocolados: db.prepare(`SELECT COUNT(*) n FROM processos p JOIN clientes c ON c.id=p.cliente_id WHERE c.ambiente=? AND ${f.sql}`).get(...amb, ...f.params).n,
    aguardando_acompanhamento: db.prepare(`SELECT COUNT(*) n FROM processos p JOIN clientes c ON c.id=p.cliente_id WHERE c.ambiente=? AND ${f.sql} AND p.situacao='Aguardando acompanhamento'`).get(...amb, ...f.params).n,
    atrasadas: db.prepare(`SELECT COUNT(*) n FROM tarefas t WHERE t.status NOT IN ('concluida','cancelada') AND t.prazo < date('now')${tf}`).get().n,
    concluidas: db.prepare(`SELECT COUNT(*) n FROM tarefas t WHERE t.status='concluida'${tf}`).get().n,
    concluidas_30d: db.prepare(`SELECT COUNT(*) n FROM tarefas t WHERE t.status='concluida' AND t.concluida_em >= datetime('now','-30 days')${tf}`).get().n,
  };
  const prod = global ? {
    por_funcionario: db.prepare(`SELECT u.id, u.nome, SUM(t.status='concluida' AND t.concluida_em>=datetime('now','-30 days')) concluidas, SUM(t.status NOT IN ('concluida','cancelada')) abertas, SUM(t.status NOT IN ('concluida','cancelada') AND t.prazo<date('now')) atrasadas FROM usuarios u LEFT JOIN tarefas t ON t.responsavel_id=u.id WHERE u.ativo=1 GROUP BY u.id ORDER BY concluidas DESC`).all(),
    por_etapa: db.prepare(`SELECT t.etapa, SUM(t.status='concluida' AND t.concluida_em>=datetime('now','-30 days')) concluidas, SUM(t.status NOT IN ('concluida','cancelada')) abertas FROM tarefas t WHERE t.etapa IS NOT NULL GROUP BY t.etapa`).all(),
    por_estado: db.prepare(`SELECT COALESCE(NULLIF(c.uf,''),'—') uf, COUNT(*) n FROM clientes c WHERE c.ambiente=? GROUP BY 1 ORDER BY n DESC`).all(AMBIENTE),
    por_tipo: db.prepare(`SELECT COALESCE(NULLIF(c.tipo_acao,''),'Não informado') tipo, COUNT(*) n FROM clientes c WHERE c.ambiente=? GROUP BY 1 ORDER BY n DESC`).all(AMBIENTE),
  } : null;
  return { global, indicadores: ind, produtividade: prod };
}));

// ---------- histórico, notificações, busca ----------
app.get('/api/historico', auth, h(req => {
  const q = req.query, w = [], p = [];
  if (!C.pode(req.u, 'historico.geral')) { const f = C.filtroClientes(req.u); w.push(`(h.usuario_id=? OR EXISTS (SELECT 1 FROM clientes c WHERE c.id=h.cliente_id AND ${f.sql}))`); p.push(req.u.id, ...f.params); }
  if (q.cliente) { w.push('h.cliente_id=?'); p.push(q.cliente); }
  if (q.usuario) { w.push('h.usuario_id=?'); p.push(q.usuario); }
  if (q.acao) { w.push('h.acao=?'); p.push(q.acao); }
  if (q.de) { w.push('h.em >= ?'); p.push(q.de); }
  if (q.ate) { w.push('h.em <= ?'); p.push(q.ate + 'T23:59:59Z'); }
  if (q.q) { w.push('(h.descricao LIKE ? OR c2.nome LIKE ?)'); p.push('%' + q.q + '%', '%' + q.q + '%'); }
  return db.prepare(`SELECT h.*, c2.nome cliente_nome, u.nome usuario_nome FROM historico h LEFT JOIN clientes c2 ON c2.id=h.cliente_id LEFT JOIN usuarios u ON u.id=h.usuario_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY h.id DESC LIMIT ${Math.min(+q.limite || 300, 2000)}`).all(...p);
}));
app.get('/api/notificacoes', auth, h(req => db.prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY id DESC LIMIT 100').all(req.u.id)));
app.post('/api/notificacoes/lidas', auth, h(req => { const ids = req.body?.ids; if (Array.isArray(ids) && ids.length) db.prepare(`UPDATE notificacoes SET lida=1 WHERE usuario_id=? AND id IN (${ids.map(() => '?').join(',')})`).run(req.u.id, ...ids.map(Number)); else db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(req.u.id); return { ok: true }; }));
app.get('/api/busca', auth, h(req => {
  const s = String(req.query.q || '').trim(); if (s.length < 2) return { clientes: [], processos: [], tarefas: [] };
  const f = C.filtroClientes(req.u), like = '%' + s + '%', dig = C.soDigitos(s);
  return {
    clientes: db.prepare(`SELECT c.id,c.nome,c.cpf,c.etapa,c.situacao FROM clientes c WHERE c.ambiente=? AND ${f.sql} AND (c.nome LIKE ? OR (? <> '' AND replace(replace(c.cpf,'.',''),'-','') LIKE ?) OR c.telefone LIKE ? OR c.whatsapp LIKE ? OR c.email LIKE ?) LIMIT 15`).all(AMBIENTE, ...f.params, like, dig, '%' + dig + '%', like, like, like),
    processos: C.pode(req.u, 'processos.ver') ? db.prepare(`SELECT p.id,p.numero,p.tribunal,c.nome cliente_nome FROM processos p JOIN clientes c ON c.id=p.cliente_id WHERE c.ambiente=? AND (p.numero LIKE ? OR (? <> '' AND replace(replace(p.numero,'.',''),'-','') LIKE ?)) LIMIT 10`).all(AMBIENTE, like, dig, '%' + dig + '%') : [],
    tarefas: db.prepare(`SELECT t.id,t.titulo,t.status,t.cliente_id FROM tarefas t WHERE (t.responsavel_id=? OR t.criado_por=?) AND t.titulo LIKE ? ORDER BY t.id DESC LIMIT 10`).all(req.u.id, req.u.id, like),
  };
}));

// ---------- configurações ----------
const CHAVES_CONFIG = ['departamentos', 'abas_personalizadas', 'rotulos_status', 'etapas', 'permissoes', 'tipos_acao', 'subpastas', 'mapa_subpastas', 'tribunais', 'sistemas', 'portais', 'campos_personalizados', 'abas', 'marca', 'alerta_dias_sem_atualizacao'];
app.get('/api/config', auth, h(() => configPublica()));
app.put('/api/config/:chave', auth, exige('config.gerenciar'), h(req => {
  const k = req.params.chave, v = req.body?.valor;
  if (!CHAVES_CONFIG.includes(k)) throw new ErroRegra('Configuração desconhecida.');
  if (k === 'etapas') validarEtapas(v);
  if (k === 'permissoes') { if (typeof v !== 'object') throw new ErroRegra('Formato inválido.'); v.admin = ['*']; for (const p of Object.keys(v)) v[p] = permsValidas(v[p]).concat(p === 'admin' ? ['*'] : []); }
  if (k === 'marca' && v?.logo && !/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(v.logo)) throw new ErroRegra('Logo inválido.');
  if (k === 'marca' && v?.logo && v.logo.length > 400000) throw new ErroRegra('Logo grande demais (máximo de cerca de 300 KB).');
  setConfig(k, v, req.u.id);
  C.registrar({ usuario_id: req.u.id, ip: ipDe(req), acao: 'config_alterada', descricao: `${req.u.nome} alterou a configuração "${k}"` });
  C.transmitir('mudanca', { tipo: 'config', chave: k });
  return { ok: true };
}));
function validarEtapas(v) {
  if (!Array.isArray(v) || !v.length) throw new ErroRegra('Lista de etapas inválida.');
  const nucleo = D.ETAPAS.map(e => e.chave), presentes = v.filter(e => nucleo.includes(e.chave)).map(e => e.chave);
  if (presentes.join() !== nucleo.join()) throw new ErroRegra('As 8 etapas principais são obrigatórias e precisam ficar nesta ordem: ' + D.ETAPAS.map(e => e.nome).join(' → ') + '. Você pode renomear, mudar prazos e checklists, e incluir etapas extras entre elas.');
  const chaves = new Set();
  for (const e of v) {
    if (!/^[a-z0-9_]{3,30}$/.test(e.chave || '') || chaves.has(e.chave)) throw new ErroRegra('Cada etapa precisa de um identificador único (letras minúsculas, números e _).');
    chaves.add(e.chave);
    if (!e.nome?.trim()) throw new ErroRegra('Toda etapa precisa de nome.');
    if (!D.PAPEIS[e.papel]) throw new ErroRegra(`Função responsável inválida na etapa ${e.nome}.`);
    e.nucleo = nucleo.includes(e.chave); e.prazo_dias = Math.max(0, Math.min(365, parseInt(e.prazo_dias) || 0));
    e.checklist = (Array.isArray(e.checklist) ? e.checklist : []).map(String).map(s => s.trim()).filter(Boolean).slice(0, 40);
  }
  if (v[v.length - 1].chave !== 'acompanhamento') throw new ErroRegra('O Acompanhamento processual precisa ser a última etapa.');
}
app.get('/api/erros-integracao', auth, exige('config.gerenciar'), h(() => db.prepare('SELECT * FROM erros_integracao ORDER BY id DESC LIMIT 200').all()));
app.post('/api/backup', auth, exige('config.gerenciar'), h(async req => { const n = await backup(); C.registrar({ usuario_id: req.u.id, acao: 'backup', descricao: `${req.u.nome} gerou um backup manual (${n})` }); return { arquivo: n }; }));

// ---------- WhatsApp ----------
app.get('/webhooks/whatsapp', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && process.env.WHATSAPP_VERIFY_TOKEN && req.query['hub.verify_token'] === process.env.WHATSAPP_VERIFY_TOKEN) return res.send(String(req.query['hub.challenge'] || ''));
  res.sendStatus(403);
});
app.post('/webhooks/whatsapp', async (req, res) => {
  if (!I.whatsapp.assinaturaValida(req.body, req.headers['x-hub-signature-256'])) { C.erroIntegracao('WhatsApp', 'webhook', 'Assinatura inválida: mensagem ignorada'); return res.sendStatus(401); }
  res.sendStatus(200); // a Meta exige resposta rápida; o processamento segue abaixo
  let corpo; try { corpo = JSON.parse(req.body.toString('utf8')); } catch { return; }
  for (const ent of corpo.entry || []) for (const ch of ent.changes || []) {
    const v = ch.value || {}, contatos = Object.fromEntries((v.contacts || []).map(c => [c.wa_id, c.profile?.name]));
    for (const m of v.messages || []) {
      const midia = m.document || m.image || m.audio || m.video;
      const tel = C.soDigitos(m.from);
      const cli = db.prepare("SELECT id FROM clientes WHERE ambiente=? AND (replace(replace(replace(replace(replace(whatsapp,'(',''),')',''),'-',''),' ',''),'+','') LIKE ? OR replace(replace(replace(replace(replace(telefone,'(',''),')',''),'-',''),' ',''),'+','') LIKE ?)").get(AMBIENTE, '%' + tel.slice(-9), '%' + tel.slice(-9));
      const r = db.prepare('INSERT OR IGNORE INTO whatsapp_recebidos(mensagem_id,telefone,nome_contato,tipo,texto,media_id,mime,nome_arquivo,cliente_id) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(m.id, tel, contatos[m.from] || null, m.type, m.text?.body || midia?.caption || null, midia?.id || null, midia?.mime_type || null, m.document?.filename || null, cli?.id || null);
      if (!r.changes || !midia?.id) continue;
      try {
        const b = await I.whatsapp.baixarMidia(midia.id);
        db.prepare('UPDATE whatsapp_recebidos SET arquivo=?, mime=COALESCE(?,mime), tamanho=? WHERE id=?').run(b.arquivo, b.mime, b.tamanho, r.lastInsertRowid);
      } catch (e) { db.prepare("UPDATE whatsapp_recebidos SET status='erro' WHERE id=?").run(r.lastInsertRowid); }
      for (const u of db.prepare('SELECT * FROM usuarios WHERE ativo=1').all().filter(u => C.pode(u, 'whatsapp.importar'))) C.notificar(u.id, 'whatsapp', `Documento recebido pelo WhatsApp de ${contatos[m.from] || tel}`, { cliente_id: cli?.id });
    }
  }
  C.transmitir('mudanca', { tipo: 'whatsapp' });
});
app.get('/api/whatsapp', auth, exige('whatsapp.importar'), h(req => ({ configurado: I.whatsapp.configurado(),
  itens: db.prepare(`SELECT w.*, c.nome cliente_nome FROM whatsapp_recebidos w LEFT JOIN clientes c ON c.id=w.cliente_id WHERE w.status=? ORDER BY w.id DESC LIMIT 300`).all(req.query.status || 'pendente') })));
app.get('/api/whatsapp/:id/arquivo', auth, exige('whatsapp.importar'), (req, res) => {
  const w = db.prepare('SELECT * FROM whatsapp_recebidos WHERE id=?').get(req.params.id);
  if (!w?.arquivo) return res.status(404).json({ erro: 'Arquivo não disponível.' });
  res.set('Content-Type', w.mime || 'application/octet-stream'); res.sendFile(path.join(DATA_DIR, 'arquivos', w.arquivo));
});
app.post('/api/whatsapp/:id/importar', auth, exige('whatsapp.importar'), h(req => {
  const w = db.prepare("SELECT * FROM whatsapp_recebidos WHERE id=? AND status='pendente'").get(req.params.id);
  if (!w) throw new ErroRegra('Item não encontrado ou já tratado.', 404);
  if (!w.arquivo) throw new ErroRegra('Esta mensagem não tem arquivo baixado para importar.');
  const c = verCliente(req, +req.body?.cliente_id);
  const tipo = String(req.body?.tipo || 'Outro').slice(0, 80);
  const buf = fs.readFileSync(path.join(DATA_DIR, 'arquivos', w.arquivo));
  const r = db.prepare('INSERT INTO documentos(cliente_id,tipo,nome_original,arquivo,mime,tamanho,sha256,origem,enviado_por) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(c.id, tipo, w.nome_arquivo || `whatsapp-${w.id}`, w.arquivo, w.mime, buf.length, crypto.createHash('sha256').update(buf).digest('hex'), 'whatsapp', req.u.id);
  db.prepare("UPDATE whatsapp_recebidos SET status='importado', cliente_id=?, documento_id=?, tratado_por=?, tratado_em=datetime('now') WHERE id=?").run(c.id, r.lastInsertRowid, req.u.id, w.id);
  marcarChecklistDoc(c.id, tipo);
  C.registrar({ cliente_id: c.id, usuario_id: req.u.id, ip: ipDe(req), acao: 'whatsapp_importado', descricao: `${req.u.nome} conferiu e importou do WhatsApp (${w.telefone}) o documento "${w.nome_arquivo || tipo}" como ${tipo}` });
  return { documento_id: r.lastInsertRowid };
}));
app.post('/api/whatsapp/:id/descartar', auth, exige('whatsapp.importar'), h(req => {
  const w = db.prepare("SELECT * FROM whatsapp_recebidos WHERE id=? AND status='pendente'").get(req.params.id); if (!w) throw new ErroRegra('Item não encontrado ou já tratado.', 404);
  db.prepare("UPDATE whatsapp_recebidos SET status='descartado', tratado_por=?, tratado_em=datetime('now') WHERE id=?").run(req.u.id, w.id);
  C.registrar({ usuario_id: req.u.id, ip: ipDe(req), acao: 'whatsapp_descartado', descricao: `${req.u.nome} descartou mensagem do WhatsApp de ${w.telefone}` });
  return { ok: true };
}));

// ---------- Assistente de IA (Claude) ----------
const SISTEMA_IA = `Você é o assistente de pesquisa jurídica da equipe da Matos Advocacia (direito bancário e do consumidor, Brasil).
Responda em português do Brasil, de forma objetiva e organizada.
Regras:
- Use a pesquisa na web para legislação, jurisprudência, súmulas, normas do BACEN/INSS e notícias; prefira fontes oficiais (planalto.gov.br, stj.jus.br, stf.jus.br, cnj.jus.br, tribunais, bcb.gov.br, gov.br).
- Cite as fontes. Nunca invente número de processo, julgado, súmula ou artigo; se não encontrar, diga que não encontrou.
- Prazos, contagens e estratégias são sugestões para análise: sempre diga que precisam de validação de um advogado.
- Os dados de cliente enviados foram reduzidos de propósito (sem CPF, RG, endereço ou telefone). Não peça esses dados.`;
function contextoIA(req, cliente_id, processo_id) {
  const partes = [];
  if (cliente_id) {
    const c = verCliente(req, +cliente_id);
    partes.push(`DADOS DO CASO (sem dados pessoais): tipo de ação: ${c.tipo_acao || '—'}; parte contrária: ${c.parte_contraria || '—'}; estado: ${c.uf || '—'}; comarca: ${c.comarca || '—'}; competência: ${c.competencia || '—'}; etapa atual: ${F.nomeEtapa(c.etapa)}; situação: ${c.situacao}; observações da equipe: ${(c.observacoes || '—').slice(0, 1500)}`);
  }
  if (processo_id) {
    if (!C.pode(req.u, 'processos.ver')) throw new ErroRegra('Sem acesso à Central de Tribunais.', 403);
    const p = db.prepare('SELECT * FROM processos WHERE id=?').get(processo_id); if (!p) throw new ErroRegra('Processo não encontrado.', 404);
    const movs = db.prepare('SELECT data_mov, descricao FROM movimentacoes WHERE processo_id=? ORDER BY COALESCE(data_mov,registrado_em) DESC LIMIT 30').all(p.id);
    partes.push(`PROCESSO: nº ${p.numero}; tribunal ${p.tribunal}; sistema ${p.sistema}; classe ${p.classe || '—'}; assunto ${p.assunto || '—'}; situação ${p.situacao}.\nÚLTIMAS MOVIMENTAÇÕES:\n` + (movs.map(m => `- ${m.data_mov || 's/ data'}: ${m.descricao}`).join('\n') || '(nenhuma registrada)'));
  }
  return partes.join('\n\n');
}
app.post('/api/ia', auth, exige('ia.usar'), h(async req => {
  if (!I.claude.configurado()) throw new ErroRegra('O Assistente de IA ainda não foi ligado: o administrador precisa informar a chave da API do Claude (ANTHROPIC_API_KEY).', 409);
  const b = req.body || {}, pergunta = String(b.pergunta || '').trim();
  if (pergunta.length < 3) throw new ErroRegra('Escreva sua pergunta.');
  if (pergunta.length > 6000) throw new ErroRegra('Pergunta longa demais.');
  const ctx = contextoIA(req, b.cliente_id, b.processo_id);
  // Conversa: as últimas perguntas e respostas desta pessoa no mesmo contexto
  const ant = b.continuar ? db.prepare('SELECT pergunta, resposta FROM ia_consultas WHERE usuario_id=? AND COALESCE(cliente_id,0)=? AND COALESCE(processo_id,0)=? ORDER BY id DESC LIMIT 4').all(req.u.id, +b.cliente_id || 0, +b.processo_id || 0).reverse() : [];
  const mensagens = [];
  for (const a of ant) if (a.resposta) mensagens.push({ role: 'user', content: a.pergunta }, { role: 'assistant', content: a.resposta });
  mensagens.push({ role: 'user', content: (ctx ? ctx + '\n\nPERGUNTA: ' : '') + pergunta });
  const r = await I.claude.perguntar({ sistema: SISTEMA_IA, mensagens, pesquisaWeb: b.pesquisa_web !== false });
  const ins = db.prepare('INSERT INTO ia_consultas(usuario_id,cliente_id,processo_id,pergunta,resposta,fontes,pesquisas,modelo) VALUES(?,?,?,?,?,?,?,?)')
    .run(req.u.id, b.cliente_id || null, b.processo_id || null, pergunta, r.texto, JSON.stringify(r.fontes), JSON.stringify(r.pesquisas), r.modelo || null);
  if (b.cliente_id) C.registrar({ cliente_id: +b.cliente_id, processo_id: b.processo_id || null, usuario_id: req.u.id, ip: ipDe(req), acao: 'ia_consulta', descricao: `${req.u.nome} consultou o Assistente de IA: "${pergunta.slice(0, 120)}"` });
  return { id: ins.lastInsertRowid, ...r };
}));
app.get('/api/ia', auth, exige('ia.usar'), h(req => db.prepare(`SELECT i.*, c.nome cliente_nome, p.numero processo_numero FROM ia_consultas i LEFT JOIN clientes c ON c.id=i.cliente_id LEFT JOIN processos p ON p.id=i.processo_id WHERE i.usuario_id=? ${req.query.cliente ? 'AND i.cliente_id=' + (+req.query.cliente) : ''} ${req.query.processo ? 'AND i.processo_id=' + (+req.query.processo) : ''} ORDER BY i.id DESC LIMIT 50`).all(req.u.id).map(x => ({ ...x, fontes: j(x.fontes, []), pesquisas: j(x.pesquisas, []) }))));

// ---------- interface ----------
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: 0 }));
app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));
app.get(/^\/(?!api|webhooks).*/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// ---------- rotinas automáticas: alertas e backup ----------
function rotinas() {
  try {
    const hj = C.hoje();
    for (const t of db.prepare("SELECT t.*, c.nome cn FROM tarefas t LEFT JOIN clientes c ON c.id=t.cliente_id WHERE t.status NOT IN ('concluida','cancelada') AND t.prazo IS NOT NULL AND t.responsavel_id IS NOT NULL").all()) {
      if (t.prazo < hj) {
        C.notificar(t.responsavel_id, 'atrasada', `Tarefa atrasada: ${t.titulo}`, { tarefa_id: t.id, cliente_id: t.cliente_id }, `atraso-${t.id}-${hj}`);
        for (const a of C.usuariosComPapel('admin')) if (a.id !== t.responsavel_id) C.notificar(a.id, 'atrasada', `Atrasada com ${C.nomeUsuario(t.responsavel_id)}: ${t.titulo}`, { tarefa_id: t.id, cliente_id: t.cliente_id }, `atraso-adm-${t.id}-${hj}`);
      } else if (t.prazo <= C.somaDiasUteis(1)) C.notificar(t.responsavel_id, 'prazo', `Prazo próximo (${t.prazo}): ${t.titulo}`, { tarefa_id: t.id, cliente_id: t.cliente_id }, `prazo-${t.id}-${t.prazo}`);
    }
    const dias = getConfig('alerta_dias_sem_atualizacao', 30);
    for (const p of db.prepare("SELECT * FROM processos WHERE responsavel_id IS NOT NULL AND (ultima_consulta IS NULL OR ultima_consulta < datetime('now', ?))").all(`-${dias} days`))
      C.notificar(p.responsavel_id, 'sem_atualizacao', `Processo sem consulta há mais de ${dias} dias: ${p.numero}`, { processo_id: p.id, cliente_id: p.cliente_id }, `semat-${p.id}-${hj.slice(0, 7)}-${Math.floor(+hj.slice(8) / 7)}`);
    for (const m of db.prepare("SELECT m.*, p.numero, p.responsavel_id, p.cliente_id FROM movimentacoes m JOIN processos p ON p.id=m.processo_id WHERE m.prazo IS NOT NULL AND m.prazo_validado=0").all())
      for (const u of [m.responsavel_id, ...C.usuariosComPapel('admin').map(a => a.id)]) C.notificar(u, 'prazo', `Prazo aguardando validação humana: ${m.numero}`, { processo_id: m.processo_id, cliente_id: m.cliente_id }, `valida-${m.id}-${hj}`);
    // Vincula o responsável do processo à tarefa de acompanhamento.
    db.prepare("UPDATE processos SET responsavel_id=(SELECT t.responsavel_id FROM tarefas t WHERE t.processo_id=processos.id AND t.etapa='acompanhamento' ORDER BY t.id DESC LIMIT 1) WHERE responsavel_id IS NULL").run();
  } catch (e) { console.error('rotinas', e); }
}
let ultimoBackup = '';
setInterval(() => { rotinas(); const d = C.hoje(); if (d !== ultimoBackup && new Date().getHours() >= 2) { ultimoBackup = d; backup().catch(e => console.error('backup', e)); } }, 10 * 60 * 1000).unref();
setTimeout(rotinas, 3000).unref();

// Primeiro acesso: cria o administrador inicial se não houver ninguém.
function primeiroAdmin() {
  if (db.prepare('SELECT COUNT(*) n FROM usuarios').get().n) return;
  const login = process.env.ADMIN_LOGIN || 'admin';
  const senha = process.env.ADMIN_SENHA || crypto.randomBytes(9).toString('base64url') + '7a';
  db.prepare('INSERT INTO usuarios(nome,login,senha_hash,cargo,papeis,trocar_senha) VALUES(?,?,?,?,?,1)').run(process.env.ADMIN_NOME || 'Administrador', login, C.hashSenha(senha), 'Administrador', JSON.stringify(['admin']));
  console.log(`\n=== Administrador inicial criado ===\nLogin: ${login}\nSenha provisória: ${senha}\n(troque no primeiro acesso)\n`);
}
primeiroAdmin();

if (require.main === module) {
  const porta = +process.env.PORT || 3000;
  app.listen(porta, () => console.log(`Sistema jurídico rodando em http://localhost:${porta} (ambiente: ${AMBIENTE})`));
}
module.exports = app;
