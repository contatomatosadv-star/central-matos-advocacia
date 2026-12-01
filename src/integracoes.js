'use strict';
// Integrações externas. Nenhuma credencial fica no código ou no banco: tudo vem de variáveis de ambiente.
// Cada operação só é dada como concluída quando a API responde com sucesso; falhas vão para "erros_integracao".
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./core');
const { DATA_DIR } = require('./db');

const env = k => (process.env[k] || '').trim();
async function http(url, opt = {}, integracao = 'http', operacao = '') {
  let r;
  try { r = await fetch(url, { ...opt, signal: AbortSignal.timeout(opt.timeout || 30000) }); }
  catch (e) { C.erroIntegracao(integracao, operacao, 'Falha de conexão: ' + e.message); throw new C.ErroRegra(`Não foi possível conectar ao ${integracao}. Tente de novo em instantes.`, 502); }
  if (!r.ok) {
    const corpo = await r.text().catch(() => '');
    C.erroIntegracao(integracao, operacao, `HTTP ${r.status}`, corpo);
    throw new C.ErroRegra(`${integracao} recusou a operação (HTTP ${r.status}). Detalhes em Configurações › Erros de integração.`, 502);
  }
  return r;
}

// =================== GOOGLE DRIVE ===================
// Duas formas de autenticar: (1) OAuth de uma conta do escritório (GOOGLE_OAUTH_CLIENT_ID/SECRET/REFRESH_TOKEN)
// ou (2) conta de serviço (GOOGLE_SERVICE_ACCOUNT_JSON) com acesso a um Drive compartilhado.
let tokenCache = { valor: null, expira: 0 };
const drive = {
  configurado() { return !!((env('GOOGLE_OAUTH_REFRESH_TOKEN') && env('GOOGLE_OAUTH_CLIENT_ID')) || env('GOOGLE_SERVICE_ACCOUNT_JSON')) && !!env('GOOGLE_DRIVE_PASTA_RAIZ_ID'); },
  async token() {
    if (tokenCache.valor && Date.now() < tokenCache.expira - 60000) return tokenCache.valor;
    let body;
    if (env('GOOGLE_OAUTH_REFRESH_TOKEN')) {
      body = new URLSearchParams({ client_id: env('GOOGLE_OAUTH_CLIENT_ID'), client_secret: env('GOOGLE_OAUTH_CLIENT_SECRET'), refresh_token: env('GOOGLE_OAUTH_REFRESH_TOKEN'), grant_type: 'refresh_token' });
    } else {
      const raw = env('GOOGLE_SERVICE_ACCOUNT_JSON');
      const sa = JSON.parse(raw.startsWith('{') ? raw : fs.readFileSync(raw, 'utf8'));
      const agora = Math.floor(Date.now() / 1000);
      const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
      const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive', aud: 'https://oauth2.googleapis.com/token', iat: agora, exp: agora + 3600 });
      const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
      body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig });
    }
    const r = await http('https://oauth2.googleapis.com/token', { method: 'POST', body }, 'Google Drive', 'autenticar');
    const d = await r.json();
    tokenCache = { valor: d.access_token, expira: Date.now() + d.expires_in * 1000 };
    return d.access_token;
  },
  async api(caminho, opt = {}, op = '') {
    const t = await drive.token();
    const r = await http('https://www.googleapis.com/drive/v3/' + caminho + (caminho.includes('?') ? '&' : '?') + 'supportsAllDrives=true', { ...opt, headers: { Authorization: 'Bearer ' + t, ...(opt.headers || {}) } }, 'Google Drive', op);
    return r.json();
  },
  async criarPasta(nome, pai) {
    const d = await drive.api('files?fields=id,name,webViewLink', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nome, mimeType: 'application/vnd.google-apps.folder', parents: [pai] }) }, 'criar pasta');
    if (!d.id) throw new C.ErroRegra('O Google Drive não confirmou a criação da pasta.', 502);
    return d;
  },
  async verificar(id) { return drive.api(`files/${encodeURIComponent(id)}?fields=id,name,webViewLink,trashed`, {}, 'verificar'); },
  async listar(pastaId) {
    const q = encodeURIComponent(`'${pastaId}' in parents and trashed=false`);
    const d = await drive.api(`files?q=${q}&fields=files(id,name,mimeType,webViewLink,size,modifiedTime)&orderBy=name&includeItemsFromAllDrives=true&pageSize=200`, {}, 'listar');
    return d.files || [];
  },
  async enviarArquivo(caminhoLocal, nome, mime, pai) {
    const t = await drive.token();
    const meta = JSON.stringify({ name: nome, parents: [pai] });
    const limite = 'lim' + crypto.randomBytes(8).toString('hex');
    const corpo = Buffer.concat([
      Buffer.from(`--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${limite}\r\nContent-Type: ${mime || 'application/octet-stream'}\r\n\r\n`),
      fs.readFileSync(caminhoLocal), Buffer.from(`\r\n--${limite}--`)]);
    const r = await http('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
      { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'multipart/related; boundary=' + limite }, body: corpo, timeout: 120000 }, 'Google Drive', 'enviar arquivo');
    const d = await r.json();
    if (!d.id) throw new C.ErroRegra('O Google Drive não confirmou o envio do arquivo.', 502);
    return d;
  },
};

// =================== DATAJUD (API pública do CNJ) ===================
const datajud = {
  configurado() { return !!env('DATAJUD_API_KEY'); },
  async consultar(numero, alias) {
    const n = String(numero).replace(/\D/g, '');
    if (n.length !== 20) throw new C.ErroRegra('Número do processo inválido para consulta (precisa ter 20 dígitos).');
    if (!/^api_publica_[a-z0-9]+$/.test(alias || '')) throw new C.ErroRegra('Tribunal sem endereço do DataJud configurado.');
    const r = await http(`https://api-publica.datajud.cnj.jus.br/${alias}/_search`, {
      method: 'POST', headers: { Authorization: 'APIKey ' + env('DATAJUD_API_KEY'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { match: { numeroProcesso: n } }, size: 1 }) }, 'DataJud', 'consultar ' + n);
    const d = await r.json();
    const src = d?.hits?.hits?.[0]?._source;
    if (!src) return { encontrado: false };
    const movs = (src.movimentos || []).map(m => ({
      data: m.dataHora, codigo: String(m.codigo ?? ''), descricao: [m.nome, ...(m.complementosTabelados || []).map(x => x.nome || x.descricao).filter(Boolean)].join(' — '),
    })).sort((a, b) => String(b.data).localeCompare(String(a.data)));
    return { encontrado: true, classe: src.classe?.nome, assuntos: (src.assuntos || []).map(a => a.nome).filter(Boolean).join('; '),
      orgao: src.orgaoJulgador?.nome, sistema: src.sistema?.nome, ajuizamento: src.dataAjuizamento, atualizado: src.dataHoraUltimaAtualizacao, movimentos: movs };
  },
};

// =================== WHATSAPP (WhatsApp Business Platform / Cloud API da Meta) ===================
const whatsapp = {
  configurado() { return !!(env('WHATSAPP_TOKEN') && env('WHATSAPP_VERIFY_TOKEN') && env('WHATSAPP_APP_SECRET')); },
  assinaturaValida(corpoBruto, cabecalho) {
    if (!env('WHATSAPP_APP_SECRET') || !cabecalho) return false;
    const esperado = 'sha256=' + crypto.createHmac('sha256', env('WHATSAPP_APP_SECRET')).update(corpoBruto).digest('hex');
    const a = Buffer.from(esperado), b = Buffer.from(String(cabecalho));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  },
  async baixarMidia(mediaId) {
    const v = env('WHATSAPP_GRAPH_VERSION') || 'v21.0';
    const meta = await (await http(`https://graph.facebook.com/${v}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: 'Bearer ' + env('WHATSAPP_TOKEN') } }, 'WhatsApp', 'obter mídia')).json();
    const r = await http(meta.url, { headers: { Authorization: 'Bearer ' + env('WHATSAPP_TOKEN') }, timeout: 120000 }, 'WhatsApp', 'baixar mídia');
    const buf = Buffer.from(await r.arrayBuffer());
    const arquivo = 'wa-' + crypto.randomBytes(12).toString('hex');
    fs.writeFileSync(path.join(DATA_DIR, 'arquivos', arquivo), buf);
    return { arquivo, mime: meta.mime_type, tamanho: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  },
};

// =================== ZAPSIGN (assinatura eletrônica) ===================
const zapsign = {
  configurado() { return !!env('ZAPSIGN_API_TOKEN'); },
  async criarDocumento({ nome, caminhoPdf, signatario }) {
    const base = env('ZAPSIGN_SANDBOX') === '1' ? 'https://sandbox.api.zapsign.com.br' : 'https://api.zapsign.com.br';
    const r = await http(`${base}/api/v1/docs/`, { method: 'POST', headers: { Authorization: 'Bearer ' + env('ZAPSIGN_API_TOKEN'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: nome, base64_pdf: fs.readFileSync(caminhoPdf).toString('base64'), lang: 'pt-br', signers: [signatario] }) }, 'ZapSign', 'criar documento');
    return r.json();
  },
};

// =================== CLAUDE (API da Anthropic) — assistente de pesquisa ===================
const claude = {
  configurado() { return !!env('ANTHROPIC_API_KEY'); },
  async perguntar({ sistema, mensagens, pesquisaWeb = true }) {
    const base = env('ANTHROPIC_BASE_URL') || 'https://api.anthropic.com';
    const corpo = { model: env('ANTHROPIC_MODEL') || 'claude-opus-5-5', max_tokens: 4096, system: sistema, messages: mensagens };
    if (pesquisaWeb) corpo.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: +env('ANTHROPIC_MAX_PESQUISAS') || 5,
      user_location: { type: 'approximate', country: 'BR', timezone: 'America/Sao_Paulo' } }];
    let msgs = [...mensagens], resp, rodadas = 0, blocos = [];
    do { // "pause_turn": a API pede para continuar a mesma resposta
      const r = await http(base + '/v1/messages', { method: 'POST', timeout: 180000, headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ ...corpo, messages: msgs }) }, 'Claude (IA)', 'perguntar');
      resp = await r.json();
      blocos = blocos.concat(resp.content || []);
      if (resp.stop_reason === 'pause_turn') msgs = [...mensagens, { role: 'assistant', content: blocos }];
    } while (resp.stop_reason === 'pause_turn' && ++rodadas < 4);
    const texto = blocos.filter(b => b.type === 'text').map(b => b.text).join('');
    const fontes = []; const vistos = new Set();
    for (const b of blocos) for (const c of b.citations || []) if (c.url && !vistos.has(c.url)) { vistos.add(c.url); fontes.push({ url: c.url, titulo: c.title || c.url, trecho: c.cited_text || '' }); }
    const pesquisas = blocos.filter(b => b.type === 'server_tool_use' && b.name === 'web_search').map(b => b.input?.query).filter(Boolean);
    return { texto, fontes, pesquisas, modelo: resp.model, uso: resp.usage };
  },
};

function status() {
  return {
    drive: drive.configurado(), datajud: datajud.configurado(), whatsapp: whatsapp.configurado(), zapsign: zapsign.configurado(), claude: claude.configurado(),
  };
}
module.exports = { drive, datajud, whatsapp, zapsign, claude, status };
