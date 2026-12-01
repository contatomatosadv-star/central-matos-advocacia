'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, j, getConfig } = require('./db');
const D = require('./defaults');

// ---------- tempo real (Server-Sent Events) ----------
const conexoes = new Map(); // usuarioId -> Set(res)
function conectar(uid, res) { if (!conexoes.has(uid)) conexoes.set(uid, new Set()); conexoes.get(uid).add(res); }
function desconectar(uid, res) { conexoes.get(uid)?.delete(res); }
function enviar(uid, evento, dados) { for (const r of conexoes.get(uid) || []) r.write(`event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`); }
function transmitir(evento, dados) { for (const uid of conexoes.keys()) enviar(uid, evento, dados); }
const online = () => [...conexoes.entries()].filter(([, s]) => s.size).map(([u]) => u);

// ---------- histórico (somente inclusão) ----------
function registrar({ cliente_id = null, tarefa_id = null, processo_id = null, usuario_id = null, acao, descricao, dados = {}, ip = null }) {
  const r = db.prepare('INSERT INTO historico(cliente_id,tarefa_id,processo_id,usuario_id,acao,descricao,dados,ip) VALUES(?,?,?,?,?,?,?,?)')
    .run(cliente_id, tarefa_id, processo_id, usuario_id, acao, descricao, JSON.stringify(dados), ip);
  transmitir('mudanca', { tipo: 'historico', cliente_id });
  return r.lastInsertRowid;
}

// ---------- notificações internas ----------
function notificar(usuario_id, tipo, texto, ref = {}, chave = null) {
  if (!usuario_id) return;
  try {
    const r = db.prepare('INSERT INTO notificacoes(usuario_id,tipo,texto,cliente_id,tarefa_id,processo_id,chave) VALUES(?,?,?,?,?,?,?)')
      .run(usuario_id, tipo, texto, ref.cliente_id || null, ref.tarefa_id || null, ref.processo_id || null, chave);
    enviar(usuario_id, 'notificacao', { id: r.lastInsertRowid, tipo, texto, ...ref });
  } catch (e) { if (!String(e.message).includes('UNIQUE')) throw e; }
}
function notificarPapel(papel, tipo, texto, ref, exceto) {
  for (const u of usuariosComPapel(papel)) if (u.id !== exceto) notificar(u.id, tipo, texto, ref);
}

// ---------- usuários, senhas e permissões ----------
const hashSenha = s => bcrypt.hashSync(String(s), 11);
const confereSenha = (s, h) => bcrypt.compareSync(String(s), h);
function senhaForte(s) {
  s = String(s || '');
  if (s.length < 10) return 'A senha precisa ter pelo menos 10 caracteres.';
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) return 'A senha precisa ter letras e números.';
  return null;
}
function papeisDe(u) { return j(u.papeis, []); }
function permissoesDe(u) {
  if (!u || !u.ativo) return new Set();
  const matriz = getConfig('permissoes', D.PERMISSOES);
  const p = new Set();
  for (const papel of papeisDe(u)) for (const x of matriz[papel] || []) p.add(x);
  for (const x of j(u.permissoes_extra, [])) p.add(x);
  for (const x of j(u.permissoes_negadas, [])) p.delete(x);
  return p;
}
function pode(u, perm) { const p = permissoesDe(u); return p.has('*') || p.has(perm); }
function usuariosComPapel(papel) {
  return db.prepare('SELECT * FROM usuarios WHERE ativo=1').all().filter(u => papeisDe(u).includes(papel) || (papel !== 'admin' && false));
}
const publico = u => u && ({ id: u.id, nome: u.nome, email: u.email, login: u.login, cargo: u.cargo, departamento: u.departamento,
  papeis: papeisDe(u), permissoes_extra: j(u.permissoes_extra, []), permissoes_negadas: j(u.permissoes_negadas, []),
  ativo: !!u.ativo, trocar_senha: !!u.trocar_senha, criado_em: u.criado_em, ultimo_acesso: u.ultimo_acesso });
const nomeUsuario = id => (id && db.prepare('SELECT nome FROM usuarios WHERE id=?').get(id)?.nome) || '—';

// Sessões: o token vai num cookie httpOnly; no banco guardamos só o hash dele.
const hashToken = t => crypto.createHash('sha256').update(t).digest('hex');
function criarSessao(uid, ip, agente, horas = 12) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO sessoes(token_hash,usuario_id,expira_em,ip,agente) VALUES(?,?,datetime('now',?),?,?)").run(hashToken(token), uid, `+${horas} hours`, ip, agente);
  return token;
}
function usuarioDaSessao(token) {
  if (!token) return null;
  const s = db.prepare("SELECT * FROM sessoes WHERE token_hash=? AND ativa=1 AND expira_em > datetime('now')").get(hashToken(token));
  if (!s) return null;
  const u = db.prepare('SELECT * FROM usuarios WHERE id=? AND ativo=1').get(s.usuario_id);
  return u || null;
}
const encerrarSessao = token => db.prepare('UPDATE sessoes SET ativa=0 WHERE token_hash=?').run(hashToken(token || ''));
const encerrarSessoesDe = uid => db.prepare('UPDATE sessoes SET ativa=0 WHERE usuario_id=?').run(uid);

// ---------- visibilidade de clientes ----------
function etapasDoUsuario(u) {
  const p = permissoesDe(u);
  return D.ETAPAS.map(e => e.chave).filter(k => p.has('*') || p.has('etapa.' + k)).concat(etapasExtras().filter(e => p.has('*') || papeisDe(u).includes(e.papel)).map(e => e.chave));
}
function etapasExtras() { return getConfig('etapas', D.ETAPAS).filter(e => !e.nucleo); }
// Filtro SQL de clientes que o usuário pode ver.
function filtroClientes(u, alias = 'c') {
  if (pode(u, 'clientes.ver_todos')) return { sql: '1=1', params: [] };
  const partes = [`${alias}.captador_id = ?`, `${alias}.doc_resp_id = ?`, `${alias}.peticao_resp_id = ?`, `${alias}.protocolo_resp_id = ?`, `${alias}.acomp_resp_id = ?`,
    `EXISTS (SELECT 1 FROM tarefas t WHERE t.cliente_id=${alias}.id AND t.responsavel_id=?)`];
  const params = [u.id, u.id, u.id, u.id, u.id, u.id];
  if (pode(u, 'clientes.ver_etapa')) {
    const et = etapasDoUsuario(u);
    if (et.length) { partes.push(`${alias}.etapa IN (${et.map(() => '?').join(',')})`); params.push(...et); }
  }
  return { sql: '(' + partes.join(' OR ') + ')', params };
}
function podeVerCliente(u, cid) {
  const f = filtroClientes(u);
  return !!db.prepare(`SELECT 1 FROM clientes c WHERE c.id=? AND ${f.sql}`).get(cid, ...f.params);
}

// ---------- utilidades ----------
const soDigitos = s => String(s || '').replace(/\D/g, '');
function cpfValido(cpf) {
  const c = soDigitos(cpf);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = n => { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +c[9] && dv(10) === +c[10];
}
const fmtCpf = c => { c = soDigitos(c); return c.length === 11 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c; };
function hoje() { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
function somaDiasUteis(dias, base = hoje()) {
  const d = new Date(base + 'T12:00:00'); let n = 0;
  while (n < dias) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) n++; }
  return d.toISOString().slice(0, 10);
}
function erroIntegracao(integracao, operacao, mensagem, detalhe, usuario_id) {
  db.prepare('INSERT INTO erros_integracao(integracao,operacao,mensagem,detalhe,usuario_id) VALUES(?,?,?,?,?)')
    .run(integracao, operacao, String(mensagem).slice(0, 500), detalhe ? String(detalhe).slice(0, 4000) : null, usuario_id || null);
}
class ErroRegra extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

module.exports = {
  conectar, desconectar, enviar, transmitir, online, registrar, notificar, notificarPapel,
  hashSenha, confereSenha, senhaForte, papeisDe, permissoesDe, pode, usuariosComPapel, publico, nomeUsuario,
  criarSessao, usuarioDaSessao, encerrarSessao, encerrarSessoesDe, hashToken,
  etapasDoUsuario, etapasExtras, filtroClientes, podeVerCliente,
  soDigitos, cpfValido, fmtCpf, hoje, somaDiasUteis, erroIntegracao, ErroRegra,
};
