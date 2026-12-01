'use strict';
// Banco de dados central (SQLite em modo WAL). Um único arquivo, persistente, com backup automático.
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'arquivos'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'backups'), { recursive: true });

const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'juridico.db');
const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  email TEXT,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash TEXT NOT NULL,
  cargo TEXT,
  departamento TEXT,
  papeis TEXT NOT NULL DEFAULT '[]',          -- lista de funções: admin, captador, documentacao, peticionador, protocolador, acompanhamento
  permissoes_extra TEXT NOT NULL DEFAULT '[]', -- permissões adicionais individuais
  permissoes_negadas TEXT NOT NULL DEFAULT '[]',
  ativo INTEGER NOT NULL DEFAULT 1,
  trocar_senha INTEGER NOT NULL DEFAULT 1,
  tentativas_falhas INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  ultimo_acesso TEXT
);
CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  expira_em TEXT NOT NULL,
  ip TEXT, agente TEXT,
  ativa INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_por INTEGER
);
CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  cpf TEXT,
  rg TEXT, nascimento TEXT, telefone TEXT, whatsapp TEXT, email TEXT,
  endereco TEXT, cidade TEXT, uf TEXT,
  tipo_acao TEXT, parte_contraria TEXT,
  comarca TEXT, competencia TEXT, modelo_peticao TEXT,
  captador_id INTEGER REFERENCES usuarios(id),
  doc_resp_id INTEGER REFERENCES usuarios(id),
  peticao_resp_id INTEGER REFERENCES usuarios(id),
  protocolo_resp_id INTEGER REFERENCES usuarios(id),
  acomp_resp_id INTEGER REFERENCES usuarios(id),
  data_entrada TEXT NOT NULL DEFAULT (date('now')),
  etapa TEXT NOT NULL DEFAULT 'captacao',
  situacao TEXT NOT NULL DEFAULT 'Em captação',
  observacoes TEXT,
  drive_pasta_id TEXT, drive_link TEXT,
  campos_extra TEXT NOT NULL DEFAULT '{}',
  ambiente TEXT NOT NULL DEFAULT 'producao',
  criado_por INTEGER REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_clientes_cpf ON clientes(cpf);
CREATE INDEX IF NOT EXISTS ix_clientes_etapa ON clientes(etapa);
CREATE TABLE IF NOT EXISTS tarefas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER REFERENCES clientes(id),
  processo_id INTEGER REFERENCES processos(id),
  etapa TEXT,
  titulo TEXT NOT NULL,
  descricao TEXT,
  responsavel_id INTEGER REFERENCES usuarios(id),
  status TEXT NOT NULL DEFAULT 'a_fazer', -- a_fazer, em_andamento, aguardando_terceiros, aguardando_documentos, devolvida, concluida, cancelada
  prioridade TEXT NOT NULL DEFAULT 'normal',
  prazo TEXT,
  checklist TEXT NOT NULL DEFAULT '[]',
  dados TEXT NOT NULL DEFAULT '{}',
  criado_por INTEGER REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now')),
  concluida_em TEXT,
  concluida_por INTEGER REFERENCES usuarios(id)
);
CREATE INDEX IF NOT EXISTS ix_tarefas_resp ON tarefas(responsavel_id, status);
CREATE INDEX IF NOT EXISTS ix_tarefas_cliente ON tarefas(cliente_id);
CREATE TABLE IF NOT EXISTS documentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id),
  tarefa_id INTEGER REFERENCES tarefas(id),
  tipo TEXT NOT NULL,
  nome_original TEXT NOT NULL,
  arquivo TEXT NOT NULL,
  mime TEXT, tamanho INTEGER,
  sha256 TEXT,
  origem TEXT NOT NULL DEFAULT 'upload',
  revisado INTEGER NOT NULL DEFAULT 0,
  revisado_por INTEGER REFERENCES usuarios(id),
  revisado_em TEXT,
  drive_arquivo_id TEXT,
  enviado_por INTEGER REFERENCES usuarios(id),
  enviado_em TEXT NOT NULL DEFAULT (datetime('now')),
  excluido INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_docs_cliente ON documentos(cliente_id);
CREATE TABLE IF NOT EXISTS processos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id),
  numero TEXT,
  uf TEXT, tribunal TEXT, comarca TEXT, vara TEXT, sistema TEXT,
  classe TEXT, assunto TEXT,
  data_protocolo TEXT,
  responsavel_id INTEGER REFERENCES usuarios(id),
  situacao TEXT NOT NULL DEFAULT 'Aguardando acompanhamento',
  ultima_mov TEXT, ultima_mov_data TEXT,
  ultima_consulta TEXT,
  proximo_prazo TEXT, prazo_validado INTEGER NOT NULL DEFAULT 0,
  link_portal TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_proc_uf ON processos(uf, sistema);
CREATE TABLE IF NOT EXISTS movimentacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  processo_id INTEGER NOT NULL REFERENCES processos(id),
  data_mov TEXT,
  descricao TEXT NOT NULL,
  codigo TEXT,
  fonte TEXT NOT NULL DEFAULT 'manual', -- manual, datajud
  chave TEXT,                            -- para evitar duplicidade de importação
  nova INTEGER NOT NULL DEFAULT 1,
  proxima_providencia TEXT,
  prazo TEXT,
  prazo_validado INTEGER NOT NULL DEFAULT 0,
  validado_por INTEGER REFERENCES usuarios(id),
  validado_em TEXT,
  registrado_por INTEGER REFERENCES usuarios(id),
  registrado_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(processo_id, chave)
);
CREATE TABLE IF NOT EXISTS consultas_processuais (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  processo_id INTEGER NOT NULL REFERENCES processos(id),
  fonte TEXT NOT NULL,
  resultado TEXT NOT NULL,
  novas INTEGER NOT NULL DEFAULT 0,
  usuario_id INTEGER REFERENCES usuarios(id),
  em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER REFERENCES clientes(id),
  tarefa_id INTEGER,
  processo_id INTEGER,
  usuario_id INTEGER REFERENCES usuarios(id),
  acao TEXT NOT NULL,
  descricao TEXT NOT NULL,
  dados TEXT NOT NULL DEFAULT '{}',
  ip TEXT,
  em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_hist_cliente ON historico(cliente_id, id);
CREATE INDEX IF NOT EXISTS ix_hist_usuario ON historico(usuario_id, id);
-- O histórico é somente de inclusão: ninguém altera nem apaga, nem o administrador pela aplicação.
CREATE TRIGGER IF NOT EXISTS historico_sem_update BEFORE UPDATE ON historico BEGIN SELECT RAISE(ABORT, 'historico e somente leitura'); END;
CREATE TRIGGER IF NOT EXISTS historico_sem_delete BEFORE DELETE ON historico BEGIN SELECT RAISE(ABORT, 'historico e somente leitura'); END;
CREATE TABLE IF NOT EXISTS notificacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  tipo TEXT NOT NULL,
  texto TEXT NOT NULL,
  cliente_id INTEGER, tarefa_id INTEGER, processo_id INTEGER,
  lida INTEGER NOT NULL DEFAULT 0,
  chave TEXT,
  em TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_notif ON notificacoes(usuario_id, lida, id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notif_chave ON notificacoes(usuario_id, chave) WHERE chave IS NOT NULL;
CREATE TABLE IF NOT EXISTS whatsapp_recebidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mensagem_id TEXT UNIQUE,
  telefone TEXT NOT NULL,
  nome_contato TEXT,
  tipo TEXT,
  texto TEXT,
  media_id TEXT,
  arquivo TEXT, mime TEXT, nome_arquivo TEXT, tamanho INTEGER,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente, importado, descartado, erro
  cliente_id INTEGER REFERENCES clientes(id),
  documento_id INTEGER REFERENCES documentos(id),
  tratado_por INTEGER REFERENCES usuarios(id),
  tratado_em TEXT,
  recebido_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS erros_integracao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  integracao TEXT NOT NULL,
  operacao TEXT,
  mensagem TEXT NOT NULL,
  detalhe TEXT,
  usuario_id INTEGER,
  em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ia_consultas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  cliente_id INTEGER, processo_id INTEGER,
  pergunta TEXT NOT NULL,
  resposta TEXT,
  fontes TEXT NOT NULL DEFAULT '[]',
  pesquisas TEXT NOT NULL DEFAULT '[]',
  modelo TEXT,
  em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS atividades_acesso (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER,
  login TEXT,
  evento TEXT NOT NULL,
  ip TEXT, agente TEXT,
  em TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

const j = (s, d) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
const getConfig = (k, d) => { const r = db.prepare('SELECT valor FROM config WHERE chave=?').get(k); return r ? j(r.valor, d) : d; };
const setConfig = (k, v, uid) => db.prepare(`INSERT INTO config(chave,valor,atualizado_em,atualizado_por) VALUES(?,?,datetime('now'),?)
  ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em, atualizado_por=excluded.atualizado_por`).run(k, JSON.stringify(v), uid || null);

// Backup: cópia consistente do banco (API de backup do SQLite), guardando os últimos N.
async function backup(manter = 30) {
  const dir = path.join(DATA_DIR, 'backups');
  const nome = 'juridico-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db';
  await db.backup(path.join(dir, nome));
  const arqs = fs.readdirSync(dir).filter(f => f.endsWith('.db')).sort();
  while (arqs.length > manter) fs.unlinkSync(path.join(dir, arqs.shift()));
  return nome;
}

module.exports = { db, j, getConfig, setConfig, backup, DATA_DIR };
