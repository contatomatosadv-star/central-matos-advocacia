'use strict';
(() => {
// ================= utilidades =================
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { eu: null, perms: new Set(), cfg: null, equipe: [], notifs: [], integ: {}, amb: '', abertas: [], cache: {} };
const pode = p => S.perms.has('*') || S.perms.has(p);
const hoje = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const fd = s => { if (!s) return '—'; const [y, m, d] = String(s).slice(0, 10).split('-'); return d ? `${d}/${m}/${y}` : s; };
const fdt = s => { if (!s) return '—'; const d = new Date(String(s).includes('T') ? s : s.replace(' ', 'T') + 'Z'); return isNaN(d) ? s : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const nome = id => S.equipe.find(u => u.id === +id)?.nome || (id ? 'Usuário ' + id : '—');
const etapas = () => S.cfg.etapas;
const etNome = k => etapas().find(e => e.chave === k)?.nome || k || 'Tarefa avulsa';
const stNome = s => S.cfg.rotulos_status[s] || s;
const atrasada = t => t.prazo && t.prazo < hoje() && !['concluida', 'cancelada'].includes(t.status);
const abertas = t => !['concluida', 'cancelada'].includes(t.status);
const opts = (lista, sel, vazio) => (vazio !== undefined ? `<option value="">${esc(vazio)}</option>` : '') + lista.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(l)}</option>`; }).join('');
const comPapel = p => S.equipe.filter(u => u.ativo && (u.papeis.includes(p) || u.papeis.includes('admin')));
let tt; function toast(m, erro) { const t = $('#toast'); t.textContent = m; t.className = 'on' + (erro ? ' erro' : ''); clearTimeout(tt); tt = setTimeout(() => t.className = '', erro ? 5000 : 2600); }

async function api(metodo, url, corpo) {
  const o = { method: metodo, headers: {} };
  if (corpo instanceof FormData) o.body = corpo; else if (corpo !== undefined) { o.body = JSON.stringify(corpo); o.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(url, o);
  let d = null; try { d = (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text(); } catch {}
  if (r.status === 401 && !url.endsWith('/login')) { S.eu = null; telaLogin(); throw new Error('Sua sessão expirou. Entre novamente.'); }
  if (r.status === 428) { telaTrocaSenha(); throw new Error('Defina uma nova senha para continuar.'); }
  if (!r.ok) throw new Error((d && d.erro) || 'Erro ' + r.status);
  return d;
}
const tenta = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

function modal(html) { $('#mdc').innerHTML = html; $('#modal').hidden = false; setTimeout(() => $('#mdc input:not([type=checkbox]),#mdc select,#mdc textarea')?.focus(), 30); }
function fechar() { $('#modal').hidden = true; $('#mdc').innerHTML = ''; }
function confirmar(msg, ok = 'Confirmar', campo) {
  return new Promise(res => {
    modal(`<div class="cab"><h2>Confirmar</h2></div><p>${esc(msg)}</p>${campo ? `<label>${esc(campo)}<textarea id="cfv" maxlength="1000"></textarea></label>` : ''}<div class="linha" style="margin-top:14px"><span class="sp"></span><button class="btn" id="cfn">Cancelar</button><button class="btn pri" id="cfy">${esc(ok)}</button></div>`);
    $('#cfn').onclick = () => { fechar(); res(false); };
    $('#cfy').onclick = () => { const v = campo ? $('#cfv').value.trim() : true; if (campo && v.length < 5) return toast('Escreva o motivo (pelo menos 5 letras).', true); fechar(); res(v); };
  });
}

// ================= login =================
function telaLogin(msg) {
  const m = S.cfg?.marca || {};
  $('#app').innerHTML = `<div class="login"><form class="cartao" id="flogin" autocomplete="on">
    ${m.logo ? `<img src="${esc(m.logo)}" alt="" style="max-height:60px;max-width:200px;object-fit:contain">` : ''}
    <div><h1>${esc(m.nome || 'Matos Advocacia')}</h1><div class="fio" style="margin-top:8px"></div><p class="mut" style="margin:10px 0 0">Central operacional · acesso da equipe</p></div>
    ${msg ? `<div class="aviso">${esc(msg)}</div>` : ''}
    <label>Login<input name="login" autocomplete="username" required></label>
    <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
    <button class="btn pri grande" style="justify-content:center">Entrar</button>
    <p class="mut" style="margin:0">Esqueceu a senha? Peça ao administrador para redefinir.</p></form></div>`;
  $('#flogin').onsubmit = tenta(async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    const r = await api('POST', '/api/login', f);
    if (r.trocar_senha) return telaTrocaSenha(f.senha);
    await iniciar();
  });
}
function telaTrocaSenha(atual) {
  $('#app').innerHTML = `<div class="login"><form class="cartao" id="fts">
    <div><h1>Defina sua senha</h1><div class="fio" style="margin-top:8px"></div></div>
    <p class="mut" style="margin:0">É o seu primeiro acesso ou sua senha foi redefinida. Escolha uma senha pessoal com pelo menos 10 caracteres, letras e números. Ninguém da equipe terá acesso a ela.</p>
    <label>Senha atual<input name="atual" type="password" value="${esc(atual || '')}" required autocomplete="current-password"></label>
    <label>Nova senha<input name="nova" type="password" required minlength="10" autocomplete="new-password"></label>
    <label>Repita a nova senha<input name="rep" type="password" required autocomplete="new-password"></label>
    <button class="btn pri grande" style="justify-content:center">Salvar e entrar</button></form></div>`;
  $('#fts').onsubmit = tenta(async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    if (f.nova !== f.rep) throw new Error('As senhas não conferem.');
    await api('POST', '/api/eu/senha', { atual: f.atual, nova: f.nova }); toast('Senha definida.'); await iniciar();
  });
}

// ================= estrutura =================
const ROTULOS = { dashboard: 'Dashboard', minhas: 'Minhas tarefas', clientes: 'Clientes', tribunais: 'Central de Tribunais', ia: 'Assistente de IA (Claude)', whatsapp: 'Importar do WhatsApp', historico: 'Histórico geral', usuarios: 'Funcionários', config: 'Configurações' };
function abaVisivel(a) {
  if (a.startsWith('etapa:')) { const k = a.slice(6); return pode('etapa.' + k) || pode('clientes.ver_todos') || S.cfg.etapas.find(e => e.chave === k && !e.nucleo && S.eu.papeis.includes(e.papel)); }
  if (a.startsWith('view:')) return true;
  return { tribunais: pode('processos.ver'), ia: pode('ia.usar'), whatsapp: pode('whatsapp.importar'), usuarios: pode('usuarios.gerenciar'), config: pode('config.gerenciar') }[a] ?? true;
}
function abasMenu() {
  const lista = [...S.cfg.abas];
  for (const e of etapas()) if (!e.nucleo && !lista.includes('etapa:' + e.chave)) lista.splice(lista.indexOf('tribunais'), 0, 'etapa:' + e.chave);
  if (!lista.includes('ia')) lista.splice(Math.max(0, lista.indexOf('whatsapp')), 0, 'ia');
  for (const v of S.cfg.abas_personalizadas) if (!lista.includes('view:' + v.id)) lista.splice(lista.indexOf('tribunais'), 0, 'view:' + v.id);
  return lista.filter(a => a !== 'etapa:acompanhamento' && abaVisivel(a));
}
function rotuloAba(a) {
  if (a.startsWith('etapa:')) return etNome(a.slice(6));
  if (a.startsWith('view:')) return S.cfg.abas_personalizadas.find(v => 'view:' + v.id === a)?.nome || 'Visão';
  return ROTULOS[a] || a;
}
const rotaAba = a => a.startsWith('etapa:') ? '#/etapa/' + a.slice(6) : a.startsWith('view:') ? '#/visao/' + a.slice(5) : '#/' + (a === 'dashboard' ? '' : a);

function montar() {
  const m = S.cfg.marca;
  document.title = (m.nome || 'Matos Advocacia') + ' · Central operacional';
  $('#app').innerHTML = `<div class="lay"><aside class="side" id="side">
    <button class="sino fmenu" id="fmenu" aria-label="Fechar menu">✕</button><div class="marca">${m.logo ? `<img src="${esc(m.logo)}" alt="">` : ''}<div><b>${esc(m.nome)}</b><small>${esc(m.subtitulo || '')}</small><div class="fio"></div></div></div>
    <div class="busca"><input type="search" id="gbusca" placeholder="Pesquisar cliente, CPF, processo…" aria-label="Pesquisa global" autocomplete="off"><div id="gres"></div></div>
    <nav class="nav" id="nav"></nav>
    <div class="pe"><div class="nome"><b>${esc(S.eu.nome)}</b><small>${esc(S.eu.cargo || S.eu.papeis.map(p => S.cfg.papeis[p]).join(', '))}</small></div>
      <button class="sino" id="sino" aria-label="Notificações">🔔<span class="b" id="nb" hidden></span></button>
      <button class="sino" data-acao="sair" aria-label="Sair" title="Sair">⎋</button></div>
  </aside><div class="main">${S.amb === 'testes' ? '<div class="amb">AMBIENTE DE TESTES · dados fictícios, separados do ambiente real</div>' : ''}<div class="topo"><button class="btn menu" id="bmenu" aria-label="Abrir menu">☰</button><span class="sp"></span><span id="online" class="mut"></span></div><div class="conteudo" id="view"></div></div></div>
  <div class="painel-notif" id="pnotif" hidden></div>`;
  $('#bmenu').onclick = () => $('#side').classList.toggle('aberta');
  $('#sino').onclick = abrirNotifs;
  ligarBusca();
  menu();
}
function menu() {
  const ab = S.abertas, minhas = ab.filter(t => t.responsavel_id === S.eu.id), late = minhas.filter(atrasada).length;
  const grupos = { dashboard: 'Visão geral', 'etapa:captacao': 'Fluxo operacional', tribunais: 'Ferramentas', usuarios: 'Administração' };
  const atual = location.hash || '#/';
  $('#nav').innerHTML = abasMenu().map(a => {
    const r = rotaAba(a), ct = a === 'minhas' ? minhas.length : a.startsWith('etapa:') ? ab.filter(t => t.etapa === a.slice(6)).length : 0;
    const al = a === 'minhas' && late;
    return `${grupos[a] ? `<div class="grp">${grupos[a]}</div>` : ''}<a href="${r}" ${atual === r || (r !== '#/' && atual.startsWith(r + '/')) || (r === '#/' && atual === '#/') ? 'aria-current="page"' : ''}>${esc(rotuloAba(a))}${ct ? `<span class="ct ${al ? 'al' : ''}">${al ? late + ' atras.' : ct}</span>` : ''}</a>`;
  }).join('');
  const n = S.notifs.filter(x => !x.lida).length; $('#nb').hidden = !n; $('#nb').textContent = n > 99 ? '99+' : n;
  const on = S.equipe.filter(u => u.online && u.id !== S.eu.id).length; $('#online').textContent = on ? `${on} colega${on > 1 ? 's' : ''} conectado${on > 1 ? 's' : ''} agora` : '';
}
async function atualizarBase() {
  const [eq, ab, nt] = await Promise.all([api('GET', '/api/equipe'), api('GET', '/api/tarefas?abertas=1'), api('GET', '/api/notificacoes')]);
  S.equipe = eq; S.abertas = ab; S.notifs = nt; menu();
}

// ================= notificações e tempo real =================
function abrirNotifs() {
  const p = $('#pnotif'); if (!p.hidden) { p.hidden = true; return; }
  p.innerHTML = `<div class="linha" style="margin-bottom:6px"><h3>Notificações</h3><span class="sp"></span><button class="btn peq fant" data-acao="lerTodas">Marcar todas como lidas</button></div>
    <ul class="lim">${S.notifs.map(n => `<li class="${n.lida ? '' : 'nl'}" data-notif="${n.id}" data-cli="${n.cliente_id || ''}" data-tar="${n.tarefa_id || ''}" data-proc="${n.processo_id || ''}">${esc(n.texto)}<br><small class="mut">${fdt(n.em)}</small></li>`).join('') || '<li class="mut">Nada por aqui.</li>'}</ul>`;
  p.hidden = false;
}
let es, pend = false, tmud;
function tempoReal() {
  es?.close(); es = new EventSource('/api/eventos');
  es.addEventListener('notificacao', e => { const n = JSON.parse(e.data); S.notifs.unshift({ ...n, lida: 0, em: new Date().toISOString() }); menu(); toast('🔔 ' + n.texto); });
  es.addEventListener('mudanca', () => { clearTimeout(tmud); tmud = setTimeout(async () => { await atualizarBase().catch(() => {}); const a = document.activeElement; if ($('#modal').hidden && !(a && $('#view')?.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) rota(true); else pend = true; }, 700); });
}
document.addEventListener('focusout', () => setTimeout(() => { const a = document.activeElement; if (pend && !(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) { pend = false; rota(true); } }, 200));

// ================= busca global =================
function ligarBusca() {
  const i = $('#gbusca'), r = $('#gres'); let t;
  i.oninput = () => { clearTimeout(t); if (i.value.trim().length < 2) { r.innerHTML = ''; return; } t = setTimeout(tenta(async () => {
    const d = await api('GET', '/api/busca?q=' + encodeURIComponent(i.value.trim()));
    const it = [...d.clientes.map(c => [`#/cliente/${c.id}`, `${c.nome} <span class="mut">${esc(c.cpf || '')} · ${esc(etNome(c.etapa))}</span>`, 'Clientes']),
      ...d.processos.map(p => [`#/processo/${p.id}`, `${esc(p.numero)} <span class="mut">${esc(p.cliente_nome)}</span>`, 'Processos']),
      ...d.tarefas.map(x => [x.cliente_id ? `#/cliente/${x.cliente_id}?t=${x.id}` : `#/minhas`, esc(x.titulo), 'Tarefas'])];
    let g = ''; r.innerHTML = it.length ? `<div class="res-busca">${it.map(([h, l, gr]) => { const cab = gr !== g ? `<div class="g">${gr}</div>` : ''; g = gr; return cab + `<a href="${h}">${l.replace(/^([^<]*)/, m => esc(m))}</a>`; }).join('')}</div>` : '<div class="res-busca"><div class="g">Nada encontrado</div></div>';
  }), 250); };
  i.onkeydown = e => { if (e.key === 'Enter') { const a = $('#gres a'); if (a) { location.hash = a.getAttribute('href'); r.innerHTML = ''; i.value = ''; } } if (e.key === 'Escape') { r.innerHTML = ''; i.blur(); } };
  document.addEventListener('click', e => { if (!e.target.closest('.busca')) r.innerHTML = ''; });
}

// ================= roteador =================
const VIEWS = {};
async function rota(silencioso) {
  if (!S.eu) return;
  const [caminho, qs] = (location.hash.slice(1) || '/').split('?');
  const p = caminho.split('/').filter(Boolean), q = Object.fromEntries(new URLSearchParams(qs || ''));
  const nomeView = p[0] || 'dashboard';
  const fn = VIEWS[nomeView] || VIEWS.dashboard;
  $('#side')?.classList.remove('aberta'); $('#pnotif') && ($('#pnotif').hidden = true);
  if (!silencioso) $('#view').innerHTML = '<p class="carregando">Carregando…</p>';
  menu();
  const y = window.scrollY;
  try { await fn(p.slice(1), q); if (silencioso) window.scrollTo(0, y); }
  catch (e) { $('#view').innerHTML = `<div class="aviso verm">${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', () => rota());

// ================= DASHBOARD =================
VIEWS.dashboard = async () => {
  const d = await api('GET', '/api/dashboard'), i = d.indicadores;
  const K = [['total_clientes', 'Clientes cadastrados', '#/clientes'], ['captacao', 'Em captação', '#/etapa/captacao'], ['confeccao', 'Procurações e contratos pendentes', '#/etapa/confeccao'],
    ['assinatura', 'Assinaturas pendentes', '#/etapa/assinatura'], ['documentos', 'Documentos pendentes', '#/etapa/documentos'], ['pasta', 'Pastas aguardando criação', '#/etapa/pasta'],
    ['peticao_aguardando', 'Petições aguardando elaboração', '#/etapa/peticionamento'], ['peticao_elaboracao', 'Petições em elaboração', '#/etapa/peticionamento'],
    ['protocolo', 'Petições aguardando protocolo', '#/etapa/protocolo'], ['protocolados', 'Processos protocolados', '#/tribunais'],
    ['aguardando_acompanhamento', 'Aguardando acompanhamento', '#/tribunais?situacao=Aguardando acompanhamento'], ['atrasadas', 'Tarefas atrasadas', '#/minhas', 1], ['concluidas_30d', 'Concluídas em 30 dias', '#/historico']];
  const pr = d.produtividade, barras = (l, k, n, cls) => { const mx = Math.max(1, ...l.map(x => x[n] || 0)); return `<div class="barras">${l.map(x => `<div class="lin"><span>${esc(x[k])}</span><div class="bar ${cls || ''}" style="width:${Math.round((x[n] || 0) / mx * 100)}%"></div><span class="num">${x[n] || 0}</span></div>`).join('') || '<p class="mut">Sem dados ainda.</p>'}</div>`; };
  $('#view').innerHTML = `<div class="linha" style="margin-bottom:16px"><div><h1>Olá, ${esc(S.eu.nome.split(' ')[0])}</h1><p class="mut" style="margin:6px 0 0">${d.global ? 'Visão de toda a operação, atualizada automaticamente.' : 'Seus números, atualizados automaticamente.'}</p></div><span class="sp"></span>${pode('clientes.criar') ? '<button class="btn pri" data-acao="novoCliente">+ Novo cliente</button>' : ''}</div>
  <div class="kpis">${K.map(([k, l, h, al]) => `<button class="kpi ${al && i[k] ? 'al' : ''}" data-go="${h}"><b>${i[k] ?? 0}</b><span>${l}</span></button>`).join('')}</div>
  ${pr ? `<div class="g2" style="margin-top:18px">
    <div class="cartao"><h3>Produtividade por funcionário · 30 dias</h3>${barras(pr.por_funcionario.map(u => ({ ...u, nome: u.nome + (u.atrasadas ? ` · ${u.atrasadas} atras.` : '') })), 'nome', 'concluidas')}</div>
    <div class="cartao"><h3>Por etapa / departamento · concluídas em 30 dias</h3>${barras(pr.por_etapa.map(x => ({ ...x, n: etNome(x.etapa) })), 'n', 'concluidas', 'o')}<p class="mut">Em aberto agora: ${pr.por_etapa.map(x => `${esc(etNome(x.etapa))} ${x.abertas}`).join(' · ')}</p></div>
    <div class="cartao"><h3>Clientes por estado</h3>${barras(pr.por_estado, 'uf', 'n')}</div>
    <div class="cartao"><h3>Clientes por tipo de demanda</h3>${barras(pr.por_tipo, 'tipo', 'n', 'o')}</div></div>` : ''}`;
};

// ================= MINHAS TAREFAS =================
VIEWS.minhas = async () => {
  const [l, pedidas] = await Promise.all([api('GET', '/api/tarefas?minhas=1'), api('GET', '/api/tarefas?criadas=1&abertas=1')]);
  const ab = l.filter(abertas), G = [['Atrasadas', ab.filter(atrasada), 'verm'], ['Devolvidas para correção', ab.filter(t => t.status === 'devolvida' && !atrasada(t))], ['A fazer', ab.filter(t => t.status === 'a_fazer' && !atrasada(t))],
    ['Em andamento', ab.filter(t => t.status === 'em_andamento' && !atrasada(t))], ['Aguardando terceiros', ab.filter(t => t.status === 'aguardando_terceiros' && !atrasada(t))], ['Aguardando documentos', ab.filter(t => t.status === 'aguardando_documentos' && !atrasada(t))]];
  const fe = l.filter(t => t.status === 'concluida').sort((a, b) => String(b.concluida_em).localeCompare(a.concluida_em)).slice(0, 30);
  $('#view').innerHTML = `<div class="linha" style="margin-bottom:14px"><h1>Minhas tarefas</h1><span class="sp"></span><button class="btn pri" data-acao="novaTarefa">+ Nova tarefa</button></div>
  ${ab.length ? '' : '<div class="aviso info">Nenhuma tarefa aberta com você agora.</div>'}
  ${G.filter(g => g[1].length).map(([t, l, c]) => `<h3 style="margin:22px 0 8px" class="${c ? 'atraso' : ''}">${t} · ${l.length}</h3>${tabelaTarefas(l)}`).join('')}
  ${pedidas.length ? `<h3 style="margin:28px 0 8px">Pedidas por você, com outras pessoas · ${pedidas.length}</h3>${tabelaTarefas(pedidas, true)}` : ''}
  ${fe.length ? `<details style="margin-top:24px"><summary class="mut" style="cursor:pointer">Concluídas recentemente (${fe.length})</summary>${tabelaTarefas(fe)}</details>` : ''}`;
};
function tabelaTarefas(l, comResp) {
  return `<div class="tw"><table><thead><tr><th>Tarefa</th><th>Cliente</th><th>Etapa</th>${comResp ? '<th>Com</th>' : ''}<th>Situação</th><th>Prazo</th></tr></thead><tbody>${l.map(t => `<tr class="cl" data-tarefa="${t.id}" data-cli="${t.cliente_id || ''}">
    <td><b>${esc(t.titulo.split(' — ')[0])}</b>${t.prioridade === 'alta' ? ' <span class="tag verm">Urgente</span>' : ''}</td><td>${esc(t.cliente_nome || '—')}</td><td>${esc(t.etapa ? etNome(t.etapa) : 'Avulsa')}</td>${comResp ? `<td>${esc(nome(t.responsavel_id))}</td>` : ''}
    <td><span class="tag ${t.status === 'devolvida' ? 'verm' : t.status === 'concluida' ? 'verde' : t.status.startsWith('aguardando') ? 'amar' : ''}">${esc(stNome(t.status))}</span></td><td class="${atrasada(t) ? 'atraso' : ''}">${fd(t.prazo)}</td></tr>`).join('')}</tbody></table></div>`;
}

// ================= CLIENTES =================
VIEWS.clientes = async (p, q) => viewClientes(q, 'Clientes');
VIEWS.visao = async (p) => { const v = S.cfg.abas_personalizadas.find(x => x.id === p[0]); if (!v) throw new Error('Visão não encontrada.'); return viewClientes({ ...v.filtros }, v.nome); };
async function viewClientes(q, titulo) {
  const f = { q: q.q || '', etapa: q.etapa || '', uf: q.uf || '', tipo: q.tipo || '', captador: q.captador || '' };
  const modo = q.modo || localStorage.getItem('fx-modo-cli') || 'tabela';
  const l = await api('GET', '/api/clientes?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v)));
  const filtros = `<div class="filtros"><input type="search" id="fq" placeholder="Nome, CPF ou telefone" value="${esc(f.q)}" aria-label="Buscar">
    <select id="fe" aria-label="Etapa">${opts(etapas().map(e => [e.chave, e.nome]), f.etapa, 'Todas as etapas')}</select>
    <select id="fu" aria-label="Estado">${opts(S.cfg.ufs, f.uf, 'Todos os estados')}</select>
    <select id="ft" aria-label="Tipo de ação">${opts(S.cfg.tipos_acao.map(t => t.nome), f.tipo, 'Todos os tipos')}</select>
    <select id="fc" aria-label="Captador">${opts(comPapel('captador').map(u => [u.id, u.nome]), f.captador, 'Todos os captadores')}</select>
    <span class="sp"></span><div class="segm"><button data-modo="tabela" aria-pressed="${modo === 'tabela'}">Tabela</button><button data-modo="kanban" aria-pressed="${modo === 'kanban'}">Quadro</button></div></div>`;
  const tabela = `<div class="tw"><table><thead><tr><th>Cliente</th><th>CPF</th><th>Tipo de ação</th><th>UF</th><th>Etapa</th><th>Com</th><th>Prazo</th><th>Captador</th><th>Entrada</th></tr></thead><tbody>${l.map(c => `<tr class="cl" data-go="#/cliente/${c.id}">
    <td><b>${esc(c.nome)}</b></td><td>${esc(c.cpf || '—')}</td><td>${esc(c.tipo_acao || '—')}</td><td>${esc(c.uf || '—')}</td><td><span class="tag">${esc(etNome(c.etapa))}</span></td>
    <td>${esc(nome(c.resp_atual))}</td><td class="${c.prazo_atual && c.prazo_atual < hoje() ? 'atraso' : ''}">${fd(c.prazo_atual)}</td><td>${esc(nome(c.captador_id))}</td><td>${fd(c.data_entrada)}</td></tr>`).join('')}</tbody></table></div>`;
  const kanban = `<div class="kanban">${etapas().map(e => { const cs = l.filter(c => c.etapa === e.chave); return `<div class="kcol"><h4>${esc(e.nome)} <span class="tag cinza">${cs.length}</span></h4>${cs.map(c => `<div class="kcard" data-go="#/cliente/${c.id}"><b>${esc(c.nome)}</b><span class="mut">${esc(c.tipo_acao || '')}</span><span>${esc(nome(c.resp_atual))} · <span class="${c.prazo_atual && c.prazo_atual < hoje() ? 'atraso' : ''}">${fd(c.prazo_atual)}</span></span></div>`).join('')}</div>`; }).join('')}</div>`;
  $('#view').innerHTML = `<div class="linha" style="margin-bottom:14px"><h1>${esc(titulo)}</h1><span class="mut">${l.length} cliente${l.length === 1 ? '' : 's'}</span><span class="sp"></span>${pode('clientes.criar') ? '<button class="btn pri" data-acao="novoCliente">+ Novo cliente</button>' : ''}</div>
    ${filtros}${l.length ? (modo === 'kanban' ? kanban : tabela) : '<div class="vazio">Nenhum cliente com esses filtros.</div>'}`;
  const ir = () => { const n = { q: $('#fq').value, etapa: $('#fe').value, uf: $('#fu').value, tipo: $('#ft').value, captador: $('#fc').value, modo }; location.hash = (titulo === 'Clientes' ? '#/clientes?' : '#/clientes?') + new URLSearchParams(Object.entries(n).filter(([, v]) => v)); };
  let tq; $('#fq').oninput = () => { clearTimeout(tq); tq = setTimeout(ir, 400); };
  ['#fe', '#fu', '#ft', '#fc'].forEach(s => $(s).onchange = ir);
  $$('[data-modo]').forEach(b => b.onclick = () => { localStorage.setItem('fx-modo-cli', b.dataset.modo); location.hash = '#/clientes?' + new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), modo: b.dataset.modo }); });
}
function formCliente() {
  modal(`<div class="cab"><h2>Novo cliente</h2><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div>
  <form id="fnc" class="grade"><div class="g2"><label>Nome completo *<input name="nome" required minlength="4"></label><label>CPF *<input name="cpf" id="ncpf" inputmode="numeric" required></label></div>
  <div id="dup"></div>
  <div class="g3"><label>Telefone<input name="telefone" inputmode="tel"></label><label>WhatsApp<input name="whatsapp" inputmode="tel"></label><label>E-mail<input name="email" type="email"></label></div>
  <div class="g3"><label>Tipo de ação *<select name="tipo_acao" required>${opts(S.cfg.tipos_acao.map(t => t.nome), '', 'Selecione')}</select></label><label>Banco / parte contrária<input name="parte_contraria"></label><label>Estado<select name="uf">${opts(S.cfg.ufs, '', '—')}</select></label></div>
  <div class="g2"><label>Cidade<input name="cidade"></label><label>RG<input name="rg"></label></div>
  <label>Observações<textarea name="observacoes"></textarea></label>
  <div class="linha"><span class="mut">O cliente entra na Captação com você como captador responsável.</span><span class="sp"></span><button class="btn pri">Cadastrar cliente</button></div></form>`);
  $('#ncpf').onblur = tenta(async () => { const v = $('#ncpf').value; if (v.replace(/\D/g, '').length < 11) return; const r = await api('GET', '/api/clientes/duplicidade?cpf=' + encodeURIComponent(v)); $('#dup').innerHTML = r.existente ? `<div class="aviso verm">Possível duplicidade: este CPF já pertence a <b>${esc(r.existente.nome)}</b>. <a href="#/cliente/${r.existente.id}" data-acao="fecharIr">Abrir cadastro existente</a></div>` : ''; });
  $('#fnc').onsubmit = tenta(async e => { e.preventDefault(); const r = await api('POST', '/api/clientes', Object.fromEntries(new FormData(e.target))); fechar(); toast('Cliente cadastrado.'); location.hash = `#/cliente/${r.id}?t=${r.tarefa_id}`; });
}

// ================= ABA DE ETAPA =================
VIEWS.etapa = async (p, q) => {
  const k = p[0], e = etapas().find(x => x.chave === k); if (!e) throw new Error('Etapa não encontrada.');
  const modo = q.modo || localStorage.getItem('fx-modo-et') || 'tabela';
  let l = await api('GET', '/api/tarefas?abertas=1&etapa=' + k);
  const fr = q.resp || '', fs = q.q || '';
  if (fr) l = l.filter(t => String(t.responsavel_id) === fr);
  if (fs) l = l.filter(t => (t.cliente_nome + ' ' + (t.cliente_cpf || '')).toLowerCase().includes(fs.toLowerCase()));
  const cols = {
    confeccao: [['Captador', t => nome(t.captador_id)], ['Responsável', t => nome(t.responsavel_id)]],
    peticionamento: [['UF', t => t.uf || '—'], ['Comarca', t => t.comarca || '—'], ['Competência', t => t.competencia || '—'], ['Parte contrária', t => t.parte_contraria || '—'], ['Pasta', t => t.drive_link ? 'Drive ✓' : '—'], ['Modelo', t => t.modelo_peticao || '—'], ['Peticionador', t => nome(t.responsavel_id)]],
    protocolo: [['UF', t => t.uf || '—'], ['Comarca', t => t.comarca || '—'], ['Tribunal', t => t.dados.tribunal || '—'], ['Sistema', t => t.dados.sistema || '—'], ['Nº processo', t => t.dados.numero_processo || '—'], ['Protocolador', t => nome(t.responsavel_id)]],
    assinatura: [['Envio', t => t.dados.data_envio ? fd(t.dados.data_envio) : 'Não enviado'], ['Procuração', t => t.dados.proc_assinada ? 'Assinada' : 'Pendente'], ['Contrato', t => t.dados.contr_assinado ? 'Assinado' : 'Pendente'], ['Correção', t => t.dados.correcao ? 'Sim' : '—']],
    documentos: [['Recebidos', t => `${t.checklist.filter(x => x.feito).length}/${t.checklist.length}`], ['Captador', t => nome(t.responsavel_id)]],
  }[k] || [['Responsável', t => nome(t.responsavel_id)]];
  const filtros = `<div class="filtros"><input type="search" id="eq" placeholder="Cliente ou CPF" value="${esc(fs)}" aria-label="Buscar"><select id="er" aria-label="Responsável">${opts(S.equipe.map(u => [u.id, u.nome]), fr, 'Todos os responsáveis')}</select><span class="sp"></span><div class="segm"><button data-m="tabela" aria-pressed="${modo === 'tabela'}">Tabela</button><button data-m="kanban" aria-pressed="${modo === 'kanban'}">Quadro</button></div></div>`;
  const tabela = `<div class="tw"><table><thead><tr><th>Cliente</th><th>CPF</th><th>Tipo de ação</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}<th>Entrada</th><th>Prazo</th><th>Situação</th><th>Observações</th></tr></thead><tbody>${l.map(t => `<tr class="cl" data-go="#/cliente/${t.cliente_id}?t=${t.id}">
    <td><b>${esc(t.cliente_nome)}</b></td><td>${esc(t.cliente_cpf || '—')}</td><td>${esc(t.tipo_acao || '—')}</td>${cols.map(c => `<td>${esc(c[1](t))}</td>`).join('')}<td>${fd(t.criado_em)}</td><td class="${atrasada(t) ? 'atraso' : ''}">${fd(t.prazo)}</td>
    <td><span class="tag ${t.status === 'devolvida' ? 'verm' : t.status.startsWith('aguardando') ? 'amar' : ''}">${esc(stNome(t.status))}</span></td><td class="mut">${esc((t.cliente_obs || '').slice(0, 60))}</td></tr>`).join('')}</tbody></table></div>`;
  const ST = ['a_fazer', 'em_andamento', 'aguardando_terceiros', 'aguardando_documentos', 'devolvida'];
  const kanban = `<div class="kanban">${ST.map(s => { const ts = l.filter(t => t.status === s); return `<div class="kcol" data-col="${s}"><h4>${esc(stNome(s))} <span class="tag cinza">${ts.length}</span></h4>${ts.map(t => `<div class="kcard" draggable="${t.responsavel_id === S.eu.id || pode('tarefas.atribuir')}" data-drag="${t.id}" data-go="#/cliente/${t.cliente_id}?t=${t.id}"><b>${esc(t.cliente_nome)}</b><span class="mut">${esc(t.tipo_acao || '')}</span><span>${esc(nome(t.responsavel_id))} · <span class="${atrasada(t) ? 'atraso' : ''}">${fd(t.prazo)}</span></span></div>`).join('')}</div>`; }).join('')}</div>`;
  $('#view').innerHTML = `<div class="linha" style="margin-bottom:6px"><h1>${esc(e.nome)}</h1><span class="tag ouro">${l.length} na fila</span><span class="sp"></span>${k === 'captacao' && pode('clientes.criar') ? '<button class="btn pri" data-acao="novoCliente">+ Novo cliente</button>' : ''}</div>
  <p class="mut" style="margin:0 0 14px">Função responsável: ${esc(S.cfg.papeis[e.papel])} · prazo padrão de ${e.prazo_dias} dia(s) útil(eis)</p>${filtros}${l.length ? (modo === 'kanban' ? kanban : tabela) : '<div class="vazio">Nenhum cliente aguardando nesta etapa.</div>'}`;
  const ir = (m = modo) => { localStorage.setItem('fx-modo-et', m); location.hash = `#/etapa/${k}?` + new URLSearchParams(Object.entries({ q: $('#eq').value, resp: $('#er').value, modo: m }).filter(([, v]) => v)); };
  let tq; $('#eq').oninput = () => { clearTimeout(tq); tq = setTimeout(() => ir(), 400); }; $('#er').onchange = () => ir();
  $$('[data-m]').forEach(b => b.onclick = () => ir(b.dataset.m));
  // arrastar para mudar a situação
  $$('[data-drag]').forEach(c => c.ondragstart = ev => ev.dataTransfer.setData('text/plain', c.dataset.drag));
  $$('[data-col]').forEach(col => { col.ondragover = ev => { ev.preventDefault(); col.classList.add('sobre'); }; col.ondragleave = () => col.classList.remove('sobre');
    col.ondrop = tenta(async ev => { ev.preventDefault(); col.classList.remove('sobre'); const id = ev.dataTransfer.getData('text/plain'); await api('PATCH', '/api/tarefas/' + id, { status: col.dataset.col }); toast('Situação atualizada.'); rota(true); }); });
};

// ================= PÁGINA DO CLIENTE =================
VIEWS.cliente = async (p, q) => {
  const d = await api('GET', '/api/clientes/' + p[0]); S.cache.cli = d;
  const c = d.cliente, aba = q.aba || (q.t || d.tarefas.some(t => abertas(t) && t.responsavel_id === S.eu.id) ? 'etapa' : 'dados');
  const iAt = etapas().findIndex(e => e.chave === c.etapa);
  $('#view').innerHTML = `<div class="linha"><a href="#/clientes" class="mut">← Clientes</a></div>
  <div class="linha" style="margin-top:8px"><h1>${esc(c.nome)}</h1><span class="tag">${esc(etNome(c.etapa))}</span><span class="tag ouro">${esc(c.situacao)}</span>${c.drive_link ? `<a class="btn peq" href="${esc(c.drive_link)}" target="_blank" rel="noopener">Abrir pasta no Drive ↗</a>` : ''}${pode('ia.usar') ? `<a class="btn peq ouro" href="#/ia?cliente=${c.id}">Perguntar à IA sobre este caso</a>` : ''}</div>
  <p class="mut" style="margin:6px 0 0">CPF ${esc(c.cpf || '—')} · ${esc(c.tipo_acao || 'tipo de ação não informado')} · captador ${esc(nome(c.captador_id))} · entrada ${fd(c.data_entrada)}</p>
  <div class="trilha">${etapas().map((e, i) => `<div class="${i < iAt ? 'feita' : i === iAt ? 'atual' : ''}">${esc(e.nome)}</div>`).join('')}</div>
  <div class="abas">${[['etapa', 'Etapa atual'], ['dados', 'Dados do cliente'], ['documentos', `Documentos (${d.documentos.length})`], ['tarefas', `Tarefas (${d.tarefas.length})`], ['processos', `Processos (${d.processos.length})`], ['historico', 'Histórico']].map(([k, l]) => `<button data-aba="${k}" aria-pressed="${aba === k}">${l}</button>`).join('')}</div>
  <div id="corpo"></div>`;
  $$('[data-aba]').forEach(b => b.onclick = () => { location.hash = `#/cliente/${c.id}?aba=${b.dataset.aba}${q.t ? '&t=' + q.t : ''}`; });
  ({ etapa: abaEtapa, dados: abaDados, documentos: abaDocs, tarefas: abaTarefas, processos: abaProcessos, historico: abaHistorico }[aba] || abaDados)(d, q);
};

function campo(cid, k, rot, tipo = 'text', extra = '') {
  const c = S.cache.cli.cliente, v = c[k] ?? '', ed = pode('clientes.editar');
  if (tipo === 'select') return `<label>${rot}<select data-save="cliente:${cid}:${k}" ${ed ? '' : 'disabled'}>${extra}</select></label>`;
  if (tipo === 'textarea') return `<label>${rot}<textarea data-save="cliente:${cid}:${k}" ${ed ? '' : 'readonly'}>${esc(v)}</textarea></label>`;
  return `<label>${rot}<input type="${tipo}" data-save="cliente:${cid}:${k}" value="${esc(v)}" ${ed ? '' : 'readonly'} ${extra}></label>`;
}
function abaDados(d) {
  const c = d.cliente, id = c.id, adm = pode('tarefas.atribuir');
  const respSel = (k, papel, rot) => `<label>${rot}<select data-save="cliente:${id}:${k}" ${adm ? '' : 'disabled'}>${opts(comPapel(papel).map(u => [u.id, u.nome]), c[k], '—')}</select></label>`;
  const cp = S.cfg.campos_personalizados;
  $('#corpo').innerHTML = `<div class="grade">
  <div class="cartao"><h3>Identificação</h3><div class="grade"><div class="g3">${campo(id, 'nome', 'Nome completo')}${campo(id, 'cpf', 'CPF')}${campo(id, 'rg', 'RG')}</div>
   <div class="g3">${campo(id, 'nascimento', 'Data de nascimento', 'date')}${campo(id, 'telefone', 'Telefone')}${campo(id, 'whatsapp', 'WhatsApp')}</div>
   <div class="g3">${campo(id, 'email', 'E-mail', 'email')}${campo(id, 'endereco', 'Endereço')}${campo(id, 'cidade', 'Cidade')}</div></div></div>
  <div class="cartao"><h3>Demanda</h3><div class="grade"><div class="g3">${campo(id, 'tipo_acao', 'Tipo de ação', 'select', opts(S.cfg.tipos_acao.map(t => t.nome), c.tipo_acao, '—'))}${campo(id, 'parte_contraria', 'Banco ou parte contrária')}${campo(id, 'uf', 'Estado', 'select', opts(S.cfg.ufs, c.uf, '—'))}</div>
   <div class="g3">${campo(id, 'comarca', 'Comarca')}${campo(id, 'competencia', 'Competência')}${campo(id, 'modelo_peticao', 'Modelo de petição')}</div>
   ${campo(id, 'drive_link', 'Link da pasta no Google Drive', 'url', 'placeholder="https://drive.google.com/..."')}${campo(id, 'observacoes', 'Observações', 'textarea')}</div></div>
  <div class="cartao"><h3>Responsáveis</h3><div class="g3">${respSel('captador_id', 'captador', 'Captador')}${respSel('doc_resp_id', 'documentacao', 'Procuração, contrato e pasta')}${respSel('peticao_resp_id', 'peticionador', 'Petição')}${respSel('protocolo_resp_id', 'protocolador', 'Protocolo')}${respSel('acomp_resp_id', 'acompanhamento', 'Acompanhamento')}<label>Situação atual<input value="${esc(c.situacao)}" readonly></label></div>
   ${adm ? '' : '<p class="mut">Só o administrador altera os responsáveis.</p>'}</div>
  ${cp.length ? `<div class="cartao"><h3>Campos personalizados</h3><div class="g3">${cp.map(f => `<label>${esc(f.rotulo)}${f.tipo === 'lista' ? `<select data-save="extra:${id}:${esc(f.chave)}">${opts(f.opcoes || [], c.campos_extra[f.chave], '—')}</select>` : `<input type="${f.tipo === 'numero' ? 'number' : f.tipo === 'data' ? 'date' : 'text'}" data-save="extra:${id}:${esc(f.chave)}" value="${esc(c.campos_extra[f.chave] ?? '')}">`}</label>`).join('')}</div></div>` : ''}
  <p class="mut">As alterações são salvas automaticamente e registradas no histórico com seu nome.</p></div>`;
}
function listaDocs(d, filtro) {
  const ds = filtro ? d.documentos.filter(filtro) : d.documentos;
  return ds.map(x => `<div class="doc"><span class="tag ${x.tipo === 'Petição' ? 'ouro' : ''}">${esc(x.tipo)}</span><a href="/api/documentos/${x.id}/arquivo" target="_blank" rel="noopener">${esc(x.nome_original)}</a>
    <span class="mut">${esc(nome(x.enviado_por))} · ${fdt(x.enviado_em)}${x.origem === 'whatsapp' ? ' · via WhatsApp' : ''}${x.drive_arquivo_id ? ' · no Drive ✓' : ''}</span><span class="sp"></span>
    ${x.revisado ? `<span class="tag verde">Revisado por ${esc(nome(x.revisado_por))}</span>` : pode('documentos.revisar') ? `<button class="btn peq" data-acao="revisar" data-id="${x.id}">Marcar revisado</button>` : '<span class="tag cinza">Não revisado</span>'}
    ${x.enviado_por === S.eu.id || pode('tarefas.atribuir') ? `<button class="btn peq fant perigo" data-acao="remDoc" data-id="${x.id}">Remover</button>` : ''}</div>`).join('') || '<p class="mut">Nenhum documento.</p>';
}
const envio = (cid, tipo, tid, rot) => pode('documentos.enviar') ? `<form class="linha" data-upload="${cid}" data-tipo="${esc(tipo || '')}" data-tid="${tid || ''}">
  ${tipo ? `<b style="font-size:14px">${esc(rot || tipo)}</b>` : `<select name="tipo" style="width:auto">${opts(S.cfg.tipos_documento, 'Outro')}</select>`}
  <input type="file" name="arquivos" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.doc,.docx,.txt" style="width:auto;flex:1;min-width:200px" required><button class="btn">Anexar</button></form>` : '';
function abaDocs(d) {
  $('#corpo').innerHTML = `<div class="grade"><div class="cartao"><h3>Anexar documentos</h3>${envio(d.cliente.id)}<p class="mut">PDF, imagens ou Word, até 30 MB por arquivo. Os arquivos ficam guardados no servidor do escritório, com acesso só para quem pode ver este cliente.</p></div>
  <div class="cartao"><h3>Documentos do cliente</h3>${listaDocs(d)}</div>${blocoDrive(d)}</div>`;
}
function blocoDrive(d) {
  const c = d.cliente, pode2 = pode('drive.usar');
  return `<div class="cartao"><h3>Pasta no Google Drive</h3>
   ${c.drive_link ? `<div class="linha"><a class="btn" href="${esc(c.drive_link)}" target="_blank" rel="noopener">Abrir pasta ↗</a><button class="btn" data-acao="copiar" data-txt="${esc(c.drive_link)}">Copiar link</button><span class="mut">${esc(c.drive_link)}</span></div>` : '<p class="mut">Ainda sem pasta registrada.</p>'}
   ${S.integ.drive ? (pode2 ? `<div class="linha" style="margin-top:10px">${!c.drive_pasta_id ? '<button class="btn pri" data-acao="criarPasta">Criar pasta e subpastas no Drive</button>' : '<button class="btn" data-acao="enviarDrive">Enviar documentos para o Drive</button><button class="btn" data-acao="verDrive">Ver arquivos no Drive</button>'}</div><div id="arqDrive"></div>` : '')
    : `<div class="aviso" style="margin-top:10px">A criação automática de pastas ainda não está ligada: o administrador precisa conectar o Google Drive (veja Configurações › Integrações). Enquanto isso, crie a pasta no Drive com a estrutura abaixo e cole o link em <b>Dados do cliente</b>.</div>`}
   <p class="mut" style="margin-bottom:0">Estrutura de subpastas: ${S.cfg.subpastas.map(esc).join(' · ')}</p></div>`;
}
function abaTarefas(d) {
  $('#corpo').innerHTML = `<div class="linha" style="margin-bottom:10px"><span class="sp"></span><button class="btn" data-acao="novaTarefa" data-cli="${d.cliente.id}">+ Tarefa para este cliente</button></div>${tabelaTarefas(d.tarefas.map(t => ({ ...t, cliente_nome: d.cliente.nome })), true)}`;
}
function abaProcessos(d) {
  $('#corpo').innerHTML = d.processos.length ? `<div class="tw"><table><thead><tr><th>Número</th><th>Tribunal</th><th>Sistema</th><th>Comarca</th><th>Situação</th><th>Última movimentação</th></tr></thead><tbody>${d.processos.map(p => `<tr class="cl" data-go="#/processo/${p.id}"><td><b>${esc(p.numero)}</b></td><td>${esc(p.tribunal)}</td><td>${esc(p.sistema)}</td><td>${esc(p.comarca)}</td><td>${esc(p.situacao)}</td><td>${esc((p.ultima_mov || '—').slice(0, 80))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="vazio">O processo aparece aqui depois do protocolo.</div>';
}
function abaHistorico(d) {
  $('#corpo').innerHTML = `<div class="cartao"><ul class="lim tl">${[...d.historico].reverse().map(h => `<li>${esc(h.descricao)}<small>${fdt(h.em)} · ${esc(d.nomes[h.usuario_id] || 'Sistema')}</small></li>`).join('')}</ul><p class="mut">O histórico não pode ser editado nem apagado.</p></div>`;
}

// ---------- painel da etapa ----------
function abaEtapa(d, q) {
  const c = d.cliente, ab = d.tarefas.filter(abertas);
  const t = ab.find(x => x.id === +q.t) || ab.find(x => x.etapa === c.etapa) || ab[0];
  if (!t) { $('#corpo').innerHTML = `<div class="vazio">Nenhuma tarefa aberta para este cliente.${c.etapa === 'acompanhamento' ? '' : ''}</div>`; return; }
  const dono = t.responsavel_id === S.eu.id || pode('tarefas.atribuir'), e = etapas().find(x => x.chave === t.etapa);
  const outras = ab.filter(x => x.id !== t.id);
  const dv = t.dados.motivo_devolucao;
  $('#corpo').innerHTML = `<div class="grade">
  ${outras.length ? `<div class="linha"><span class="mut">Outras tarefas abertas:</span>${outras.map(o => `<a class="tag" href="#/cliente/${c.id}?aba=etapa&t=${o.id}">${esc(o.etapa ? etNome(o.etapa) : o.titulo)} · ${esc(nome(o.responsavel_id))}</a>`).join('')}</div>` : ''}
  <div class="cartao"><div class="linha"><h2>${esc(t.etapa ? etNome(t.etapa) : t.titulo)}</h2><span class="tag ${t.status === 'devolvida' ? 'verm' : ''}">${esc(stNome(t.status))}</span><span class="sp"></span><span class="mut">com <b>${esc(nome(t.responsavel_id))}</b></span></div>
   ${!dono ? `<div class="aviso info" style="margin-top:10px">Esta tarefa está com ${esc(nome(t.responsavel_id))}. Você pode acompanhar, mas só o responsável a executa.</div>` : ''}
   ${dv ? `<div class="aviso verm" style="margin-top:10px">Devolvida para correção por ${esc(nome(t.dados.devolvida_por))}: ${esc(dv)}</div>` : ''}
   ${t.descricao && !dv ? `<p>${esc(t.descricao)}</p>` : ''}
   <div class="g3" style="margin-top:12px"><label>Situação<select data-tsave="${t.id}:status" ${dono ? '' : 'disabled'}>${opts(['a_fazer', 'em_andamento', 'aguardando_terceiros', 'aguardando_documentos', 'devolvida'].map(s => [s, stNome(s)]), t.status)}</select></label>
   <label>Prazo<input type="date" data-tsave="${t.id}:prazo" value="${esc(t.prazo || '')}" ${dono ? '' : 'readonly'}></label>
   ${pode('tarefas.atribuir') && t.etapa !== 'pasta' ? `<label>Responsável<select data-tsave="${t.id}:responsavel_id">${opts(S.equipe.filter(u => u.ativo).map(u => [u.id, u.nome]), t.responsavel_id)}</select></label>` : `<label>Criada em<input value="${fdt(t.criado_em)}" readonly></label>`}</div></div>
  ${blocoEspecifico(t, d, dono)}
  ${t.checklist.length ? `<div class="cartao"><h3>Checklist</h3><ul class="lim ck">${t.checklist.map((x, i) => `<li><input type="checkbox" id="ck${i}" data-ck="${t.id}:${i}" ${x.feito ? 'checked' : ''} ${dono ? '' : 'disabled'}><label for="ck${i}" class="cb" style="flex:1">${esc(x.item)}${x.obrigatorio === false ? ' <small>(quando necessário)</small>' : ''}</label>${x.feito && x.em ? `<small>${x.auto ? 'automático' : esc(nome(x.por))} · ${fdt(x.em)}</small>` : ''}</li>`).join('')}</ul>
   ${dono && (t.etapa === 'documentos' || pode('tarefas.atribuir')) ? `<form class="linha" id="fnovoit" style="margin-top:8px"><input name="item" placeholder="Incluir item no checklist" maxlength="120" style="flex:1"><label class="cb"><input type="checkbox" name="obr" checked>Obrigatório</label><button class="btn peq">Incluir</button></form>` : ''}</div>` : ''}
  ${dono ? blocoAcao(t, c, e) : ''}</div>`;
  const f = $('#fnovoit'); if (f) f.onsubmit = tenta(async ev => { ev.preventDefault(); const v = f.item.value.trim(); if (!v) return; await api('PATCH', '/api/tarefas/' + t.id, { checklist: t.checklist.map(x => ({ feito: x.feito })), checklist_novo_item: v, checklist_novo_obrigatorio: f.obr.checked }); rota(true); });
}
function blocoEspecifico(t, d, dono) {
  const c = d.cliente, id = c.id, ro = dono ? '' : 'disabled';
  const dado = (k, rot, tipo = 'text', extra = '') => tipo === 'checkbox' ? `<label class="cb"><input type="checkbox" data-tsave="${t.id}:dados.${k}" ${t.dados[k] ? 'checked' : ''} ${ro}>${rot}</label>`
    : tipo === 'select' ? `<label>${rot}<select data-tsave="${t.id}:dados.${k}" ${ro}>${extra}</select></label>` : `<label>${rot}<input type="${tipo}" data-tsave="${t.id}:dados.${k}" value="${esc(t.dados[k] ?? '')}" ${ro} ${extra}></label>`;
  const docsTipo = tp => listaDocs(d, x => x.tipo === tp);
  switch (t.etapa) {
    case 'captacao': return `<div class="cartao"><h3>Dados da captação</h3><div class="grade"><div class="g3">${campo(id, 'nome', 'Nome completo *')}${campo(id, 'cpf', 'CPF *')}${campo(id, 'tipo_acao', 'Tipo de ação *', 'select', opts(S.cfg.tipos_acao.map(x => x.nome), c.tipo_acao, '—'))}</div>
      <div class="g3">${campo(id, 'telefone', 'Telefone')}${campo(id, 'whatsapp', 'WhatsApp')}${campo(id, 'uf', 'Estado', 'select', opts(S.cfg.ufs, c.uf, '—'))}</div>${campo(id, 'observacoes', 'Observações', 'textarea')}</div></div>`;
    case 'confeccao': return `<div class="cartao"><h3>Documentos para assinatura</h3><div class="grade">${envio(id, 'Procuração', t.id, 'Procuração confeccionada')}${docsTipo('Procuração')}${envio(id, 'Contrato', t.id, 'Contrato confeccionado')}${docsTipo('Contrato')}</div><p class="mut">Dados do cliente para preencher os modelos estão em <a href="#/cliente/${id}?aba=dados">Dados do cliente</a>.</p></div>`;
    case 'assinatura': return `<div class="cartao"><h3>Acompanhamento das assinaturas</h3><div class="grade">
      <div class="g3">${dado('proc_enviada', 'Procuração enviada', 'checkbox')}${dado('contr_enviado', 'Contrato enviado', 'checkbox')}${dado('data_envio', 'Data de envio', 'date')}</div>
      <div class="g3">${dado('proc_assinada', 'Procuração assinada', 'checkbox')}${dado('contr_assinado', 'Contrato assinado', 'checkbox')}${dado('data_assinatura', 'Data da assinatura', 'date')}</div>
      <div class="g2">${dado('pendencias', 'Pendências')}${dado('conferido', 'Assinaturas conferidas', 'checkbox')}</div>${dado('correcao', 'Precisa de correção nos documentos', 'checkbox')}
      <h3 style="margin-top:6px">Documentos assinados</h3>${envio(id, 'Procuração assinada', t.id)}${docsTipo('Procuração assinada')}${envio(id, 'Contrato assinado', t.id)}${docsTipo('Contrato assinado')}
      <details><summary class="mut">Ver documentos confeccionados</summary>${docsTipo('Procuração')}${docsTipo('Contrato')}</details></div>
      <p class="mut">O cliente só avança quando os dois documentos estiverem assinados, anexados e conferidos. Se precisar corrigir, use “Devolver para correção”.</p></div>`;
    case 'documentos': return `<div class="cartao"><h3>Documentos recebidos do cliente</h3><p class="mut">Ao anexar um arquivo do tipo do item, ele é marcado como recebido. Itens obrigatórios precisam estar marcados e anexados.</p>
      <ul class="lim">${t.checklist.map(x => `<li class="doc"><span class="tag ${x.feito ? 'verde' : x.obrigatorio === false ? 'cinza' : 'amar'}">${x.feito ? 'Recebido' : x.obrigatorio === false ? 'Se necessário' : 'Pendente'}</span><b>${esc(x.item)}</b><span class="sp"></span>${dono ? envio(id, x.item, t.id, ' ') : ''}</li>`).join('')}</ul>
      ${S.integ.whatsapp && pode('whatsapp.importar') ? '<p class="mut">Documentos enviados pelo cliente no WhatsApp do escritório aparecem em <a href="#/whatsapp">Importar do WhatsApp</a>.</p>' : ''}</div>`;
    case 'pasta': return blocoDrive(d) + `<div class="cartao"><h3>Documentos do cliente</h3>${listaDocs(d)}</div>`;
    case 'peticionamento': return `<div class="cartao"><h3>Dados para a petição</h3><div class="grade"><div class="g3">${campo(id, 'uf', 'Estado *', 'select', opts(S.cfg.ufs, c.uf, '—'))}${campo(id, 'comarca', 'Comarca *')}${campo(id, 'competencia', 'Competência')}</div>
      <div class="g3">${campo(id, 'parte_contraria', 'Parte contrária')}${campo(id, 'modelo_peticao', 'Modelo de petição aplicável')}<label>Pasta do cliente${c.drive_link ? `<a class="btn" href="${esc(c.drive_link)}" target="_blank" rel="noopener">Abrir no Drive ↗</a>` : '<input value="Sem link" readonly>'}</label></div></div></div>
      <div class="cartao"><h3>Petição finalizada</h3>${envio(id, 'Petição', t.id, 'Anexar petição')}${docsTipo('Petição')}<p class="mut">A etapa só é concluída com a petição anexada e marcada como revisada.</p></div>
      <div class="cartao"><h3>Documentos disponíveis</h3>${listaDocs(d, x => x.tipo !== 'Petição')}</div>`;
    case 'protocolo': {
      const tribs = S.cfg.tribunais.filter(x => !c.uf || !x.uf || x.uf === c.uf);
      return `<div class="cartao"><h3>Dados do protocolo</h3><div class="grade"><div class="g3"><label>Estado<input value="${esc(c.uf || '—')}" readonly></label><label>Comarca<input value="${esc(c.comarca || '—')}" readonly></label>${dado('tribunal', 'Tribunal *', 'select', opts(tribs.map(x => [x.sigla, x.nome]), t.dados.tribunal, 'Selecione'))}</div>
        <div class="g3">${dado('sistema', 'Sistema judicial *', 'select', opts(S.cfg.sistemas, t.dados.sistema, 'Selecione'))}${dado('vara', 'Vara')}${dado('numero_processo', 'Número do processo *', 'text', 'placeholder="0000000-00.0000.0.00.0000"')}</div>
        <div class="g3">${dado('data_protocolo', 'Data do protocolo *', 'date')}${dado('link_portal', 'Link do processo no portal', 'url')}<label>Portal oficial${S.cfg.portais[t.dados.sistema] ? `<a class="btn" href="${esc(S.cfg.portais[t.dados.sistema])}" target="_blank" rel="noopener">Abrir ${esc(t.dados.sistema)} ↗</a>` : '<input value="Escolha o sistema" readonly>'}</label></div></div></div>
        <div class="cartao"><h3>Petição para conferir</h3>${docsTipo('Petição')}</div>
        <div class="cartao"><h3>Comprovante de protocolo</h3>${envio(id, 'Comprovante de protocolo', t.id, 'Anexar comprovante ou recibo')}${docsTipo('Comprovante de protocolo')}<p class="mut">O protocolo só é considerado concluído com o comprovante anexado, o número do processo e a data registrados.</p></div>`;
    }
    case 'acompanhamento': return `<div class="cartao"><h3>Acompanhamento processual</h3><p>Consulte o processo, registre a movimentação na Central de Tribunais e depois conclua esta tarefa. A próxima consulta é agendada sozinha.</p>${t.processo_id ? `<a class="btn pri" href="#/processo/${t.processo_id}">Abrir processo na Central de Tribunais</a>` : ''}${t.dados.consulta_registrada ? ' <span class="tag verde">Consulta registrada</span>' : ' <span class="tag amar">Consulta ainda não registrada</span>'}</div>`;
    default: return t.cliente_id ? `<div class="cartao"><h3>Documentos</h3>${envio(id, '', t.id)}${listaDocs(d)}</div>` : '';
  }
}
function blocoAcao(t, c, e) {
  if (!t.etapa) return `<div class="acao"><button class="btn ouro grande" data-acao="concluir" data-id="${t.id}">CONCLUIR TAREFA</button></div>`;
  const i = etapas().findIndex(x => x.chave === t.etapa), nx = etapas()[i + 1];
  const escolhe = nx && !['assinatura', 'documentos', 'pasta'].includes(nx.chave) && t.etapa !== 'acompanhamento';
  const cands = escolhe ? comPapel(nx.papel) : [];
  return `<div class="acao">${escolhe ? `<label>Quem recebe a próxima etapa (${esc(nx.nome)})<select id="proxResp">${opts(cands.map(u => [u.id, u.nome]), '', 'Automático: quem estiver com menos tarefas')}</select></label>` : ''}
   ${nx?.chave === 'pasta' ? `<p class="mut" style="margin:0">Pela regra do escritório, a pasta vai para ${esc(nome(c.doc_resp_id))}, que confeccionou a procuração e o contrato.</p>` : ''}
   <button class="btn ouro grande" data-acao="concluir" data-id="${t.id}">${esc(e?.botao || (nx ? 'CONCLUIR E ENCAMINHAR PARA ' + nx.nome.toUpperCase() : 'CONCLUIR ETAPA'))}</button>
   <div class="linha">${i > 0 ? `<button class="btn" data-acao="devolver" data-id="${t.id}">Devolver para correção</button>` : ''}${t.etapa === 'peticionamento' ? `<button class="btn" data-acao="pedirDocs" data-id="${t.id}">Solicitar documentos complementares</button>` : ''}</div></div>`;
}

// ================= CENTRAL DE TRIBUNAIS =================
VIEWS.tribunais = async (p, q) => {
  const f = { uf: q.uf || '', sistema: q.sistema || '', tribunal: q.tribunal || '', responsavel: q.responsavel || '', situacao: q.situacao || '', alerta: q.alerta || '', q: q.q || '' };
  const l = await api('GET', '/api/processos?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v)));
  const ir = n => location.hash = '#/tribunais?' + new URLSearchParams(Object.entries({ ...f, ...n }).filter(([, v]) => v));
  const sist = ['', 'PJe', 'e-SAJ', 'eproc', 'Projudi', ...S.cfg.sistemas.filter(s => !['PJe', 'e-SAJ', 'eproc', 'Projudi'].includes(s))];
  $('#view').innerHTML = `<div class="linha"><h1>Central de Tribunais</h1><span class="mut">${l.length} processo(s)</span><span class="sp"></span>${S.integ.datajud ? '<span class="tag verde">DataJud conectado</span>' : '<span class="tag amar">DataJud não configurado: consultas manuais</span>'}</div>
  <div class="abas">${sist.map(s => `<button data-sis="${esc(s)}" aria-pressed="${f.sistema === s}">${s ? esc(s) : 'Todos os sistemas'}</button>`).join('')}</div>
  <div class="filtros"><input type="search" id="pq" placeholder="Cliente, CPF ou número" value="${esc(f.q)}" aria-label="Buscar"><select id="puf" aria-label="Estado">${opts(S.cfg.ufs, f.uf, 'Todos os estados e DF')}</select>
   <select id="ptr" aria-label="Tribunal">${opts(S.cfg.tribunais.filter(t => !f.uf || !t.uf || t.uf === f.uf).map(t => [t.sigla, t.sigla]), f.tribunal, 'Todos os tribunais')}</select>
   <select id="prp" aria-label="Responsável">${opts(comPapel('acompanhamento').map(u => [u.id, u.nome]), f.responsavel, 'Todos os responsáveis')}</select>
   <select id="pst" aria-label="Situação">${opts(['Aguardando acompanhamento', 'Em acompanhamento', 'Suspenso', 'Sentenciado', 'Em recurso', 'Arquivado'], f.situacao, 'Todas as situações')}</select>
   <select id="pal" aria-label="Alertas">${opts([['sem_atualizacao', `Sem consulta há +${S.cfg.alerta_dias_sem_atualizacao} dias`], ['novas', 'Com movimentações novas'], ['prazo', 'Prazos a validar']], f.alerta, 'Sem filtro de alerta')}</select></div>
  ${l.length ? `<div class="tw"><table><thead><tr><th>Cliente</th><th>CPF</th><th>Número</th><th>UF</th><th>Tribunal</th><th>Comarca / vara</th><th>Sistema</th><th>Classe · assunto</th><th>Protocolo</th><th>Última movimentação</th><th>Responsável</th><th>Próximo prazo</th><th>Situação</th></tr></thead><tbody>${l.map(x => `<tr class="cl" data-go="#/processo/${x.id}">
    <td><b>${esc(x.cliente_nome)}</b></td><td>${esc(x.cliente_cpf)}</td><td>${esc(x.numero)}</td><td>${esc(x.uf)}</td><td>${esc(x.tribunal)}</td><td>${esc([x.comarca, x.vara].filter(Boolean).join(' · ') || '—')}</td><td>${esc(x.sistema)}</td><td>${esc([x.classe, x.assunto].filter(Boolean).join(' · ').slice(0, 60) || '—')}</td><td>${fd(x.data_protocolo)}</td>
    <td>${esc((x.ultima_mov || '—').slice(0, 60))}${x.ultima_mov_data ? `<br><small class="mut">${fd(x.ultima_mov_data)}</small>` : ''}${x.novas ? ` <span class="tag ouro">${x.novas} nova(s)</span>` : ''}</td><td>${esc(nome(x.responsavel_id))}</td>
    <td>${x.proximo_prazo ? fd(x.proximo_prazo) : '—'}${x.prazos_pendentes ? ' <span class="tag verm">a validar</span>' : ''}</td><td>${esc(x.situacao)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="vazio">Nenhum processo com esses filtros.</div>'}`;
  $$('[data-sis]').forEach(b => b.onclick = () => ir({ sistema: b.dataset.sis }));
  let tq; $('#pq').oninput = () => { clearTimeout(tq); tq = setTimeout(() => ir({ q: $('#pq').value }), 400); };
  [['#puf', 'uf'], ['#ptr', 'tribunal'], ['#prp', 'responsavel'], ['#pst', 'situacao'], ['#pal', 'alerta']].forEach(([s, k]) => $(s).onchange = () => ir({ [k]: $(s).value, ...(k === 'uf' ? { tribunal: '' } : {}) }));
};
VIEWS.processo = async p => {
  const d = await api('GET', '/api/processos/' + p[0]), x = d.processo, ed = pode('processos.editar');
  const pc = (k, rot, tipo = 'text', extra = '') => tipo === 'select' ? `<label>${rot}<select data-psave="${x.id}:${k}" ${ed ? '' : 'disabled'}>${extra}</select></label>` : `<label>${rot}<input type="${tipo}" data-psave="${x.id}:${k}" value="${esc(x[k] ?? '')}" ${ed ? '' : 'readonly'}></label>`;
  $('#view').innerHTML = `<div class="linha"><a href="#/tribunais" class="mut">← Central de Tribunais</a></div>
  <div class="linha" style="margin-top:8px"><h1>${esc(x.numero)}</h1><span class="tag">${esc(x.situacao)}</span><span class="sp"></span>${x.link_portal ? `<a class="btn" href="${esc(x.link_portal)}" target="_blank" rel="noopener">Abrir no portal oficial ↗</a>` : ''}
   ${pode('ia.usar') ? `<a class="btn ouro" href="#/ia?processo=${x.id}">Analisar com a IA</a>` : ''}
   ${pode('processos.consultar') ? `<button class="btn pri" data-acao="datajud" data-id="${x.id}" ${S.integ.datajud ? '' : 'disabled title="DataJud não configurado"'}>Consultar no DataJud</button>` : ''}</div>
  <p class="mut">Cliente: <a href="#/cliente/${x.cliente_id}">${esc(x.cliente_nome)}</a> · CPF ${esc(x.cliente_cpf)} · última consulta ${fdt(x.ultima_consulta)}</p>
  ${S.integ.datajud ? '' : '<div class="aviso">A consulta automática pela API pública do CNJ (DataJud) ainda não foi configurada. Consulte no portal oficial e registre a movimentação abaixo.</div>'}
  <div class="grade" style="margin-top:14px"><div class="cartao"><h3>Dados do processo</h3><div class="grade"><div class="g4">${pc('numero', 'Número')}${pc('uf', 'Estado', 'select', opts(S.cfg.ufs, x.uf, '—'))}${pc('tribunal', 'Tribunal', 'select', opts(S.cfg.tribunais.map(t => [t.sigla, t.sigla]), x.tribunal, '—'))}${pc('sistema', 'Sistema', 'select', opts(S.cfg.sistemas, x.sistema, '—'))}</div>
   <div class="g4">${pc('comarca', 'Comarca')}${pc('vara', 'Vara')}${pc('classe', 'Classe processual')}${pc('assunto', 'Assunto')}</div>
   <div class="g4">${pc('situacao', 'Situação', 'select', opts(['Aguardando acompanhamento', 'Em acompanhamento', 'Suspenso', 'Sentenciado', 'Em recurso', 'Arquivado'], x.situacao))}${pc('responsavel_id', 'Responsável', 'select', opts(comPapel('acompanhamento').map(u => [u.id, u.nome]), x.responsavel_id, '—'))}${pc('link_portal', 'Link no portal oficial', 'url')}<label>Protocolo<input value="${fd(x.data_protocolo)}" readonly></label></div></div></div>
  ${ed ? `<form class="cartao grade" id="fmov"><h3>Registrar consulta / movimentação</h3><div class="g3"><label>Data da movimentação<input type="date" name="data_mov"></label><label>Próxima providência<input name="proxima_providencia"></label><label>Prazo identificado (será validado)<input type="date" name="prazo"></label></div><label>Descrição da movimentação *<textarea name="descricao" required></textarea></label><div class="linha"><span class="mut">Prazos só passam a valer depois da validação humana.</span><span class="sp"></span><button class="btn pri">Registrar</button></div></form>` : ''}
  <div class="cartao"><h3>Movimentações (${d.movimentacoes.length})</h3><ul class="lim">${d.movimentacoes.map(m => `<li class="doc"><div style="flex:1;min-width:240px"><b>${fd(m.data_mov)}</b> · ${esc(m.descricao)}${m.nova ? ' <span class="tag ouro">nova</span>' : ''}<br><small class="mut">${m.fonte === 'datajud' ? 'DataJud' : 'Registro manual'} · ${esc(d.nomes[m.registrado_por] || '—')} · ${fdt(m.registrado_em)}${m.proxima_providencia ? ' · Próxima providência: ' + esc(m.proxima_providencia) : ''}</small></div>
    ${m.prazo ? (m.prazo_validado ? `<span class="tag verde">Prazo ${fd(m.prazo)} validado por ${esc(d.nomes[m.validado_por] || '')}</span>` : `<span class="tag verm">Prazo ${fd(m.prazo)} a validar</span>${pode('processos.validar_prazo') ? `<button class="btn peq" data-acao="validarPrazo" data-id="${m.id}" data-prazo="${m.prazo}">Validar prazo</button>` : ''}`) : ''}
    ${ed && (m.nova || !m.prazo) ? `<button class="btn peq" data-acao="analisarMov" data-id="${m.id}">Analisar</button>` : ''}</li>`).join('') || '<p class="mut">Nenhuma movimentação registrada.</p>'}</ul></div>
  <div class="cartao"><h3>Consultas realizadas</h3><ul class="lim tl">${d.consultas.map(k => `<li>${esc(k.resultado)}<small>${fdt(k.em)} · ${esc(d.nomes[k.usuario_id] || '')} · ${k.fonte}</small></li>`).join('') || '<p class="mut">Nenhuma consulta ainda.</p>'}</ul></div></div>`;
  const f = $('#fmov'); if (f) f.onsubmit = tenta(async e => { e.preventDefault(); await api('POST', `/api/processos/${x.id}/movimentacoes`, Object.fromEntries(new FormData(f))); toast('Movimentação registrada.'); rota(true); });
};

// ================= ASSISTENTE DE IA =================
function md(t) { // markdown simples e seguro
  return esc(t).replace(/^### (.*)$/gm, '<h4>$1</h4>').replace(/^## (.*)$/gm, '<h3>$1</h3>').replace(/^# (.*)$/gm, '<h3>$1</h3>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/^\s*[-•] (.*)$/gm, '<li>$1</li>').replace(/(<li>.*<\/li>\n?)+/g, m => '<ul>' + m + '</ul>').replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');
}
VIEWS.ia = async (p, q) => {
  const cid = q.cliente || '', pid = q.processo || '';
  const hist = await api('GET', '/api/ia?' + new URLSearchParams(Object.entries({ cliente: cid, processo: pid }).filter(([, v]) => v)));
  let ctxNome = '';
  if (cid) ctxNome = 'Caso: ' + ((await api('GET', '/api/clientes/' + cid).catch(() => null))?.cliente.nome || 'cliente ' + cid);
  if (pid) ctxNome = 'Processo: ' + ((await api('GET', '/api/processos/' + pid).catch(() => null))?.processo.numero || pid);
  const sug = cid || pid ? ['Quais são os próximos passos recomendados para este caso?', 'Pesquise jurisprudência recente do STJ e do tribunal do estado sobre este tipo de ação.', pid ? 'Resuma as últimas movimentações e diga se alguma pede providência.' : 'Quais documentos costumam ser decisivos neste tipo de ação?']
    : ['Qual o entendimento atual do STJ sobre devolução em dobro de descontos indevidos em conta?', 'Pesquise súmulas e temas repetitivos sobre empréstimo consignado não contratado.', 'O que diz a regulamentação do Banco Central sobre tarifas de cesta de serviços?'];
  $('#view').innerHTML = `<div class="linha"><h1>Assistente de IA</h1><span class="tag ouro">Claude</span>${ctxNome ? `<span class="tag">${esc(ctxNome)}</span><a class="mut" href="#/ia">sair do caso</a>` : ''}</div>
  <p class="mut">Pesquisa legislação, jurisprudência e notícias na web e cita as fontes. ${cid || pid ? 'Os dados do caso vão sem CPF, RG, endereço ou telefone.' : 'Abra pela página de um cliente ou processo para perguntar sobre o caso.'} Respostas são apoio: prazos e estratégias precisam de validação de um advogado.</p>
  ${S.integ.claude ? '' : '<div class="aviso" style="margin:10px 0">O assistente ainda não foi ligado. O administrador precisa informar a chave da API do Claude (ANTHROPIC_API_KEY) no servidor. Veja Configurações › Integrações.</div>'}
  <form class="cartao grade" id="fia" style="margin-top:12px"><label>Sua pergunta<textarea name="pergunta" rows="4" required maxlength="6000" placeholder="Escreva sua pergunta…"></textarea></label>
   <div class="linha">${sug.map(x => `<button type="button" class="btn peq fant" data-sug="${esc(x)}">${esc(x)}</button>`).join('')}</div>
   <div class="linha"><label class="cb"><input type="checkbox" name="pesquisa_web" checked>Pesquisar na web</label><label class="cb"><input type="checkbox" name="continuar" ${hist.length ? 'checked' : ''}>Continuar a conversa anterior</label><span class="sp"></span><button class="btn pri" id="bia" ${S.integ.claude ? '' : 'disabled'}>Perguntar</button></div></form>
  <div id="iares"></div>
  ${hist.length ? `<h3 style="margin:24px 0 10px">Consultas anteriores</h3>` : ''}<div id="iahist">${hist.map(cartaoIA).join('')}</div>`;
  $$('[data-sug]').forEach(b => b.onclick = () => { $('#fia').pergunta.value = b.dataset.sug; $('#fia').pergunta.focus(); });
  $('#fia').onsubmit = tenta(async e => {
    e.preventDefault(); const f = e.target, bt = $('#bia');
    bt.disabled = true; bt.textContent = 'Pesquisando…'; $('#iares').innerHTML = '<div class="cartao mut">O Claude está pesquisando e escrevendo a resposta. Isso pode levar até um minuto.</div>';
    try {
      const r = await api('POST', '/api/ia', { pergunta: f.pergunta.value, pesquisa_web: f.pesquisa_web.checked, continuar: f.continuar.checked, cliente_id: cid ? +cid : null, processo_id: pid ? +pid : null });
      $('#iares').innerHTML = cartaoIA({ pergunta: f.pergunta.value, resposta: r.texto, fontes: r.fontes, pesquisas: r.pesquisas, em: new Date().toISOString() }); f.pergunta.value = '';
    } catch (err) { $('#iares').innerHTML = `<div class="aviso verm">${esc(err.message)}</div>`; }
    finally { bt.disabled = false; bt.textContent = 'Perguntar'; }
  });
};
function cartaoIA(x) {
  return `<div class="cartao" style="margin-bottom:12px"><p class="mut" style="margin:0 0 6px">${fdt(x.em)}${x.cliente_nome ? ' · ' + esc(x.cliente_nome) : ''}${x.processo_numero ? ' · ' + esc(x.processo_numero) : ''}</p><p style="margin:0 0 10px"><b>${esc(x.pergunta)}</b></p>
   <div class="ia-resp">${md(x.resposta || '')}</div>
   ${x.pesquisas?.length ? `<p class="mut">Pesquisou: ${x.pesquisas.map(esc).join(' · ')}</p>` : ''}
   ${x.fontes?.length ? `<details open><summary class="mut" style="cursor:pointer">Fontes (${x.fontes.length})</summary><ul>${x.fontes.map(f => `<li><a href="${esc(/^https:\/\//.test(f.url) ? f.url : '#')}" target="_blank" rel="noopener">${esc(f.titulo)}</a>${f.trecho ? `<br><small class="mut">“${esc(f.trecho)}”</small>` : ''}</li>`).join('')}</ul></details>` : ''}</div>`;
}

// ================= WHATSAPP =================
VIEWS.whatsapp = async (p, q) => {
  const st = q.status || 'pendente', d = await api('GET', '/api/whatsapp?status=' + st);
  const clis = d.itens.length ? await api('GET', '/api/clientes') : [];
  $('#view').innerHTML = `<h1>Importar documentos do WhatsApp</h1>
  ${d.configurado ? '<p class="mut">Arquivos que os clientes enviam ao número oficial do escritório (WhatsApp Business Platform) chegam aqui. Confira, escolha o cliente e o tipo, e importe para o cadastro.</p>' : `<div class="aviso" style="margin-top:12px"><b>Integração ainda não conectada.</b> Ela usa a API oficial do WhatsApp Business (Meta), num número cadastrado na plataforma. Não lê conversas do WhatsApp comum de um celular. O administrador encontra o passo a passo no arquivo LEIA-ME.md e em Configurações › Integrações.</div>`}
  <div class="abas">${[['pendente', 'Para conferir'], ['importado', 'Importados'], ['descartado', 'Descartados'], ['erro', 'Com erro']].map(([k, l]) => `<button data-go="#/whatsapp?status=${k}" aria-pressed="${st === k}">${l}</button>`).join('')}</div>
  ${d.itens.length ? `<ul class="lim">${d.itens.map(w => `<li class="cartao" style="margin-bottom:10px"><div class="linha"><b>${esc(w.nome_contato || w.telefone)}</b><span class="mut">${esc(w.telefone)} · ${fdt(w.recebido_em)}</span>${w.cliente_nome ? `<span class="tag">Cliente identificado: ${esc(w.cliente_nome)}</span>` : '<span class="tag amar">Cliente não identificado</span>'}</div>
   ${w.texto ? `<p>${esc(w.texto)}</p>` : ''}${w.arquivo ? `<p><a href="/api/whatsapp/${w.id}/arquivo" target="_blank" rel="noopener">Abrir arquivo recebido${w.nome_arquivo ? ': ' + esc(w.nome_arquivo) : ''}</a> <span class="mut">${esc(w.mime || '')}</span></p>` : w.media_id ? '<p class="aviso verm">O arquivo não pôde ser baixado da Meta. Veja os erros de integração.</p>' : ''}
   ${st === 'pendente' && w.arquivo ? `<form class="linha" data-wa="${w.id}"><select name="cliente_id" required style="flex:2">${opts(clis.map(c => [c.id, `${c.nome} · ${c.cpf || ''}`]), w.cliente_id, 'Escolha o cliente')}</select><select name="tipo" style="flex:1">${opts(S.cfg.tipos_documento, 'Outro')}</select><button class="btn pri">Conferido: importar</button><button type="button" class="btn" data-acao="waDescartar" data-id="${w.id}">Descartar</button></form>` : st === 'pendente' ? `<button class="btn" data-acao="waDescartar" data-id="${w.id}">Descartar mensagem</button>` : ''}</li>`).join('')}</ul>` : '<div class="vazio">Nada aqui.</div>'}`;
  $$('[data-wa]').forEach(f => f.onsubmit = tenta(async e => { e.preventDefault(); await api('POST', `/api/whatsapp/${f.dataset.wa}/importar`, Object.fromEntries(new FormData(f))); toast('Documento importado para o cadastro.'); rota(true); }));
};

// ================= HISTÓRICO GERAL =================
VIEWS.historico = async (p, q) => {
  const f = { q: q.q || '', usuario: q.usuario || '', acao: q.acao || '', de: q.de || '', ate: q.ate || '', cliente: q.cliente || '' };
  const l = await api('GET', '/api/historico?' + new URLSearchParams(Object.entries({ ...f, limite: 500 }).filter(([, v]) => v)));
  const ACOES = { cliente_cadastrado: 'Cliente cadastrado', tarefa_criada: 'Tarefa criada', etapa_concluida: 'Etapa concluída', confeccao_registrada: 'Procuração/contrato', documento_anexado: 'Documento anexado', documento_revisado: 'Documento revisado', devolvida: 'Devolução', pasta_criada: 'Pasta criada', processo_protocolado: 'Protocolo', movimentacao_registrada: 'Movimentação', consulta_datajud: 'Consulta DataJud', prazo_validado: 'Prazo validado', cliente_editado: 'Cadastro editado', whatsapp_importado: 'Importado do WhatsApp', usuario_criado: 'Funcionário criado', config_alterada: 'Configuração' };
  $('#view').innerHTML = `<h1>Histórico geral de movimentações</h1><p class="mut">Tudo o que aconteceu, com data, horário e responsável. O histórico não pode ser apagado.</p>
  <div class="filtros"><input type="search" id="hq" placeholder="Cliente ou descrição" value="${esc(f.q)}"><select id="hu">${opts(S.equipe.map(u => [u.id, u.nome]), f.usuario, 'Todos os funcionários')}</select><select id="ha">${opts(Object.entries(ACOES), f.acao, 'Todos os eventos')}</select><input type="date" id="hd" value="${esc(f.de)}" aria-label="De"><input type="date" id="hat" value="${esc(f.ate)}" aria-label="Até"></div>
  <div class="tw"><table><thead><tr><th>Data e hora</th><th>Responsável</th><th>Cliente</th><th>Descrição</th></tr></thead><tbody>${l.map(h => `<tr ${h.cliente_id ? `class="cl" data-go="#/cliente/${h.cliente_id}?aba=historico"` : ''}><td style="white-space:nowrap">${fdt(h.em)}</td><td>${esc(h.usuario_nome || 'Sistema')}</td><td>${esc(h.cliente_nome || '—')}</td><td>${esc(h.descricao)}</td></tr>`).join('')}</tbody></table></div>`;
  const ir = () => location.hash = '#/historico?' + new URLSearchParams(Object.entries({ q: $('#hq').value, usuario: $('#hu').value, acao: $('#ha').value, de: $('#hd').value, ate: $('#hat').value }).filter(([, v]) => v));
  let tq; $('#hq').oninput = () => { clearTimeout(tq); tq = setTimeout(ir, 500); }; ['#hu', '#ha', '#hd', '#hat'].forEach(s => $(s).onchange = ir);
};

// ================= FUNCIONÁRIOS =================
VIEWS.usuarios = async () => {
  const l = await api('GET', '/api/usuarios'); S.cache.usuarios = l;
  $('#view').innerHTML = `<div class="linha" style="margin-bottom:14px"><h1>Funcionários</h1><span class="sp"></span><button class="btn pri" data-acao="novoUsuario">+ Novo funcionário</button></div>
  <div class="tw"><table><thead><tr><th>Nome</th><th>Login</th><th>E-mail</th><th>Cargo</th><th>Departamento</th><th>Funções</th><th>Situação</th><th>Último acesso</th><th></th></tr></thead><tbody>${l.map(u => `<tr>
   <td><b>${esc(u.nome)}</b>${u.online ? ' <span class="tag verde">online</span>' : ''}</td><td>${esc(u.login)}</td><td>${esc(u.email || '—')}</td><td>${esc(u.cargo || '—')}</td><td>${esc(u.departamento || '—')}</td>
   <td>${u.papeis.map(p => `<span class="tag">${esc(S.cfg.papeis[p])}</span>`).join(' ')}</td><td>${u.ativo ? '<span class="tag verde">Ativa</span>' : '<span class="tag verm">Desativada</span>'}</td><td>${fdt(u.ultimo_acesso)}</td>
   <td style="white-space:nowrap"><button class="btn peq" data-acao="editarUsuario" data-id="${u.id}">Editar</button> <button class="btn peq fant" data-acao="atividades" data-id="${u.id}">Atividades</button></td></tr>`).join('')}</tbody></table></div>`;
};
function formUsuario(u) {
  const novo = !u; u = u || { papeis: [], permissoes_extra: [], permissoes_negadas: [], ativo: true };
  const P = S.cfg.todas_permissoes;
  modal(`<div class="cab"><h2>${novo ? 'Novo funcionário' : esc(u.nome)}</h2><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div>
  <form id="fu" class="grade"><div class="g2"><label>Nome completo *<input name="nome" required value="${esc(u.nome || '')}"></label><label>E-mail<input name="email" type="email" value="${esc(u.email || '')}"></label></div>
  <div class="g3"><label>Login *<input name="login" required value="${esc(u.login || '')}" autocomplete="off"></label><label>Cargo<input name="cargo" value="${esc(u.cargo || '')}"></label><label>Departamento<select name="departamento">${opts(S.cfg.departamentos, u.departamento, '—')}</select></label></div>
  ${novo ? '<label>Senha provisória * (mín. 10 caracteres, letras e números; a pessoa troca no 1º acesso)<input name="senha" type="password" required minlength="10" autocomplete="new-password"></label>' : ''}
  <fieldset style="border:1px solid var(--linha);border-radius:8px"><legend class="mut">Funções (pode ter mais de uma)</legend><div class="g3">${Object.entries(S.cfg.papeis).map(([k, l]) => `<label class="cb"><input type="checkbox" name="papeis" value="${k}" ${u.papeis.includes(k) ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div></fieldset>
  <details><summary class="mut" style="cursor:pointer">Personalizar permissões desta pessoa</summary><div class="g2" style="margin-top:10px">
   <div><b>Permissões a mais</b>${Object.entries(P).map(([k, l]) => `<label class="cb"><input type="checkbox" name="extra" value="${k}" ${u.permissoes_extra.includes(k) ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div>
   <div><b>Permissões bloqueadas</b>${Object.entries(P).map(([k, l]) => `<label class="cb"><input type="checkbox" name="negada" value="${k}" ${u.permissoes_negadas.includes(k) ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div></div></details>
  ${novo ? '' : `<label class="cb"><input type="checkbox" name="ativo" ${u.ativo ? 'checked' : ''}>Conta ativa (desativar encerra as sessões abertas)</label>`}
  <div class="linha">${novo ? '' : `<button type="button" class="btn" data-acao="redefinirSenha" data-id="${u.id}">Redefinir senha</button>`}<span class="sp"></span><button class="btn pri">${novo ? 'Cadastrar' : 'Salvar'}</button></div></form>`);
  $('#fu').onsubmit = tenta(async e => {
    e.preventDefault(); const fd2 = new FormData(e.target), b = Object.fromEntries(fd2);
    b.papeis = fd2.getAll('papeis'); b.permissoes_extra = fd2.getAll('extra'); b.permissoes_negadas = fd2.getAll('negada'); delete b.extra; delete b.negada;
    if (!novo) b.ativo = !!fd2.get('ativo');
    if (novo) await api('POST', '/api/usuarios', b); else await api('PATCH', '/api/usuarios/' + u.id, b);
    fechar(); toast('Funcionário salvo.'); await atualizarBase(); rota(true);
  });
}

// ================= CONFIGURAÇÕES =================
VIEWS.config = async (p, q) => {
  const sec = q.s || 'marca';
  const SEC = [['marca', 'Identidade'], ['abas', 'Abas e visões'], ['departamentos', 'Departamentos'], ['etapas', 'Etapas do fluxo'], ['permissoes', 'Permissões por função'], ['tipos', 'Tipos de ação'], ['pastas', 'Modelo de pastas'], ['tribunais', 'Tribunais e sistemas'], ['campos', 'Campos personalizados'], ['status', 'Status'], ['integracoes', 'Integrações'], ['erros', 'Erros de integração'], ['backup', 'Backup']];
  $('#view').innerHTML = `<h1>Configurações</h1><p class="mut">Tudo aqui vale para toda a equipe, fica salvo e registrado no histórico.</p><div class="abas">${SEC.map(([k, l]) => `<button data-go="#/config?s=${k}" aria-pressed="${sec === k}">${l}</button>`).join('')}</div><div id="cfg"></div>`;
  await (CFG[sec] || CFG.marca)();
};
const salvarCfg = async (chave, valor) => { await api('PUT', '/api/config/' + chave, { valor }); S.cfg = await api('GET', '/api/config'); toast('Configuração salva para toda a equipe.'); menu(); rota(true); };
const linhas = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
const CFG = {
  marca() {
    const m = S.cfg.marca;
    $('#cfg').innerHTML = `<form class="cartao grade" id="fm"><div class="g2"><label>Nome do escritório<input name="nome" value="${esc(m.nome)}" required></label><label>Subtítulo<input name="subtitulo" value="${esc(m.subtitulo || '')}"></label></div>
    <label>Logo (PNG, JPG ou SVG, até 300 KB)<input type="file" id="mlogo" accept="image/png,image/jpeg,image/svg+xml,image/webp"></label>${m.logo ? `<div class="linha"><img src="${esc(m.logo)}" alt="Logo atual" style="max-height:60px;background:var(--pet);padding:8px;border-radius:8px"><button type="button" class="btn peq perigo" id="semlogo">Remover logo</button></div>` : ''}
    <p class="mut">Cores da identidade: azul-petróleo, branco, marfim, cinza e dourado.</p><div class="linha"><span class="sp"></span><button class="btn pri">Salvar</button></div></form>`;
    let logo = m.logo || '';
    $('#mlogo').onchange = e => { const f = e.target.files[0]; if (!f) return; if (f.size > 300000) { toast('Logo grande demais (máx. 300 KB).', true); e.target.value = ''; return; } const r = new FileReader(); r.onload = () => { logo = r.result; toast('Logo carregado. Clique em Salvar.'); }; r.readAsDataURL(f); };
    if ($('#semlogo')) $('#semlogo').onclick = () => { logo = ''; toast('Logo removido. Clique em Salvar.'); };
    $('#fm').onsubmit = tenta(async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); await salvarCfg('marca', { ...m, nome: f.nome, subtitulo: f.subtitulo, logo }); montar(); rota(); });
  },
  abas() {
    let ab = [...S.cfg.abas]; const todas = ['dashboard', 'minhas', 'clientes', ...etapas().filter(e => e.chave !== 'acompanhamento').map(e => 'etapa:' + e.chave), 'tribunais', 'ia', 'whatsapp', 'historico', 'usuarios', 'config'];
    const vs = S.cfg.abas_personalizadas;
    const desenha = () => $('#cfg').innerHTML = `<div class="g2"><div class="cartao"><h3>Ordem e visibilidade do menu</h3><ul class="lim">${[...ab, ...todas.filter(a => !ab.includes(a))].map(a => `<li class="doc"><label class="cb" style="flex:1"><input type="checkbox" data-vis="${a}" ${ab.includes(a) ? 'checked' : ''} ${['config', 'dashboard'].includes(a) ? 'disabled' : ''}>${esc(rotuloAba(a))}</label>${ab.includes(a) ? `<button class="btn peq" data-up="${a}">↑</button><button class="btn peq" data-dn="${a}">↓</button>` : ''}</li>`).join('')}</ul><div class="linha" style="margin-top:10px"><span class="sp"></span><button class="btn pri" id="sab">Salvar menu</button></div></div>
     <div class="cartao"><h3>Abas personalizadas (visões salvas de clientes)</h3><ul class="lim">${vs.map(v => `<li class="doc"><b>${esc(v.nome)}</b><span class="mut">${esc(Object.entries(v.filtros).filter(([, x]) => x).map(([k, x]) => k + ': ' + (k === 'etapa' ? etNome(x) : x)).join(' · '))}</span><span class="sp"></span><button class="btn peq perigo" data-delv="${v.id}">Excluir</button></li>`).join('') || '<p class="mut">Nenhuma ainda.</p>'}</ul>
      <form id="fv" class="grade" style="margin-top:10px"><label>Nome da aba<input name="nome" required placeholder="Clientes do Maranhão"></label><div class="g3"><label>Etapa<select name="etapa">${opts(etapas().map(e => [e.chave, e.nome]), '', 'Qualquer')}</select></label><label>Estado<select name="uf">${opts(S.cfg.ufs, '', 'Qualquer')}</select></label><label>Tipo<select name="tipo">${opts(S.cfg.tipos_acao.map(t => t.nome), '', 'Qualquer')}</select></label></div><div class="linha"><span class="sp"></span><button class="btn">Criar aba</button></div></form></div></div>`;
    desenha();
    $('#cfg').onclick = tenta(async e => {
      const t = e.target; if (t.dataset.up || t.dataset.dn) { const a = t.dataset.up || t.dataset.dn, i = ab.indexOf(a), j = i + (t.dataset.up ? -1 : 1); if (j >= 0 && j < ab.length) [ab[i], ab[j]] = [ab[j], ab[i]]; desenha(); }
      if (t.id === 'sab') await salvarCfg('abas', ab);
      if (t.dataset.delv) await salvarCfg('abas_personalizadas', vs.filter(v => v.id !== t.dataset.delv));
    });
    $('#cfg').onchange = e => { const a = e.target.dataset.vis; if (!a) return; ab = e.target.checked ? [...ab, a] : ab.filter(x => x !== a); desenha(); };
    $('#cfg').onsubmit = tenta(async e => { if (e.target.id !== 'fv') return; e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); await salvarCfg('abas_personalizadas', [...vs, { id: 'v' + Date.now().toString(36), nome: f.nome, filtros: { etapa: f.etapa, uf: f.uf, tipo: f.tipo } }]); });
  },
  departamentos() {
    $('#cfg').innerHTML = `<form class="cartao grade" id="fd"><label>Departamentos (um por linha)<textarea name="l" rows="8">${esc(S.cfg.departamentos.join('\n'))}</textarea></label><div class="linha"><span class="sp"></span><button class="btn pri">Salvar</button></div></form>`;
    $('#fd').onsubmit = tenta(async e => { e.preventDefault(); await salvarCfg('departamentos', linhas(e.target.l.value)); });
  },
  etapas() {
    let l = JSON.parse(JSON.stringify(etapas()));
    const desenha = () => { $('#cfg').innerHTML = `<div class="aviso info">As 8 etapas principais seguem a ordem obrigatória do escritório. Você pode renomear, ajustar prazos, checklists e o texto do botão, e incluir etapas extras entre elas.</div>
     ${l.map((e, i) => `<div class="cartao grade" style="margin-top:12px" data-i="${i}"><div class="linha"><h3>${i + 1}. ${esc(e.nome)}</h3>${e.nucleo ? '<span class="tag">principal</span>' : '<span class="tag ouro">extra</span>'}<span class="sp"></span>${!e.nucleo ? `<button class="btn peq" data-mv="${i}:-1">↑</button><button class="btn peq" data-mv="${i}:1">↓</button><button class="btn peq perigo" data-rm="${i}">Remover</button>` : ''}</div>
      <div class="g3"><label>Nome<input data-k="nome" value="${esc(e.nome)}"></label><label>Função responsável<select data-k="papel">${opts(Object.entries(S.cfg.papeis), e.papel)}</select></label><label>Prazo (dias úteis)<input data-k="prazo_dias" type="number" min="0" max="365" value="${e.prazo_dias}"></label></div>
      <label>Texto do botão de encaminhar<input data-k="botao" value="${esc(e.botao || '')}"></label>
      ${e.chave === 'documentos' ? '<p class="mut">O checklist desta etapa vem do tipo de ação (aba Tipos de ação).</p>' : e.chave === 'assinatura' ? '<p class="mut">Esta etapa usa os campos de assinatura (envio, assinatura, conferência).</p>' : `<label>Checklist (um item por linha)<textarea data-k="checklist" rows="4">${esc((e.checklist || []).join('\n'))}</textarea></label>`}</div>`).join('')}
     <form class="cartao linha" id="fne" style="margin-top:12px"><input name="nome" placeholder="Nova etapa extra" required style="flex:1"><select name="depois">${opts(l.slice(0, -1).map((e, i) => [i, 'depois de ' + e.nome]), 3)}</select><button class="btn">Incluir etapa</button></form>
     <div class="linha" style="margin-top:12px"><span class="sp"></span><button class="btn pri" id="set">Salvar etapas</button></div>`; };
    const ler = () => $$('#cfg [data-i]').forEach(b => { const e = l[+b.dataset.i]; $$('[data-k]', b).forEach(i => { e[i.dataset.k] = i.dataset.k === 'checklist' ? linhas(i.value) : i.dataset.k === 'prazo_dias' ? +i.value : i.value; }); });
    desenha();
    $('#cfg').onclick = tenta(async e => { const t = e.target;
      if (t.dataset.mv) { ler(); const [i, d] = t.dataset.mv.split(':').map(Number), j = i + d; if (j > 0 && j < l.length - 1) [l[i], l[j]] = [l[j], l[i]]; try { desenha(); } catch {} }
      if (t.dataset.rm) { ler(); l.splice(+t.dataset.rm, 1); desenha(); }
      if (t.id === 'set') { ler(); await salvarCfg('etapas', l); } });
    $('#cfg').onsubmit = e => { e.preventDefault(); ler(); const f = Object.fromEntries(new FormData(e.target)); l.splice(+f.depois + 1, 0, { chave: 'x_' + Date.now().toString(36), nome: f.nome, papel: 'admin', prazo_dias: 2, checklist: [], botao: '', nucleo: false }); desenha(); };
  },
  permissoes() {
    const m = JSON.parse(JSON.stringify(S.cfg.permissoes)), P = S.cfg.todas_permissoes, papeis = Object.keys(S.cfg.papeis).filter(p => p !== 'admin');
    $('#cfg').innerHTML = `<p class="mut">O Administrador tem acesso total. Marque o que cada função pode fazer. Ajustes por pessoa ficam no cadastro do funcionário.</p><div class="tw"><table><thead><tr><th>Permissão</th>${papeis.map(p => `<th>${esc(S.cfg.papeis[p])}</th>`).join('')}</tr></thead><tbody>${Object.entries(P).map(([k, l]) => `<tr><td>${esc(l)}</td>${papeis.map(p => `<td style="text-align:center"><input type="checkbox" data-p="${p}" data-k="${k}" ${(m[p] || []).includes(k) ? 'checked' : ''} aria-label="${esc(l)} — ${esc(S.cfg.papeis[p])}"></td>`).join('')}</tr>`).join('')}</tbody></table></div><div class="linha" style="margin-top:12px"><span class="sp"></span><button class="btn pri" id="sp">Salvar permissões</button></div>`;
    $('#sp').onclick = tenta(async () => { for (const p of papeis) m[p] = $$(`[data-p="${p}"]`).filter(i => i.checked).map(i => i.dataset.k); await salvarCfg('permissoes', m); });
  },
  tipos() {
    const l = JSON.parse(JSON.stringify(S.cfg.tipos_acao));
    $('#cfg').innerHTML = `<p class="mut">Cada tipo de ação define o checklist da Solicitação de documentos.</p>${l.map((t, i) => `<div class="cartao grade" style="margin-bottom:12px" data-t="${i}"><div class="linha"><label style="flex:1">Nome<input data-k="nome" value="${esc(t.nome)}"></label><button class="btn peq perigo" data-rmt="${i}">Remover</button></div><div class="g2"><label>Documentos obrigatórios (um por linha)<textarea data-k="docs" rows="6">${esc(t.docs.join('\n'))}</textarea></label><label>Documentos “quando necessário”<textarea data-k="opcionais" rows="6">${esc((t.opcionais || []).join('\n'))}</textarea></label></div></div>`).join('')}
    <div class="linha"><button class="btn" id="nt">+ Novo tipo de ação</button><span class="sp"></span><button class="btn pri" id="st">Salvar tipos</button></div>`;
    const ler = () => $$('[data-t]').map(b => ({ nome: $('[data-k=nome]', b).value.trim(), docs: linhas($('[data-k=docs]', b).value), opcionais: linhas($('[data-k=opcionais]', b).value) })).filter(t => t.nome);
    $('#cfg').onclick = tenta(async e => { const t = e.target; if (t.id === 'nt') { await salvarCfg('tipos_acao', [...ler(), { nome: 'Novo tipo de ação', docs: ['RG', 'CPF', 'Comprovante de residência', 'Procuração assinada', 'Contrato assinado'], opcionais: [] }]); } if (t.dataset.rmt) { const a = ler(); a.splice(+t.dataset.rmt, 1); await salvarCfg('tipos_acao', a); } if (t.id === 'st') await salvarCfg('tipos_acao', ler()); });
  },
  pastas() {
    const subs = S.cfg.subpastas, mapa = S.cfg.mapa_subpastas;
    $('#cfg').innerHTML = `<div class="g2"><form class="cartao grade" id="fsp"><h3>Subpastas criadas para cada cliente</h3><textarea name="l" rows="12">${esc(subs.join('\n'))}</textarea><div class="linha"><span class="sp"></span><button class="btn pri">Salvar subpastas</button></div></form>
    <div class="cartao"><h3>Onde cada documento é guardado no Drive</h3>${S.cfg.tipos_documento.map(t => `<label style="margin-bottom:6px">${esc(t)}<select data-mp="${esc(t)}">${opts(subs, mapa[t], '04 – DOCUMENTOS DO CLIENTE (padrão)')}</select></label>`).join('')}<div class="linha"><span class="sp"></span><button class="btn pri" id="smp">Salvar destinos</button></div></div></div>`;
    $('#fsp').onsubmit = tenta(async e => { e.preventDefault(); await salvarCfg('subpastas', linhas(e.target.l.value)); });
    $('#smp').onclick = tenta(async () => { await salvarCfg('mapa_subpastas', Object.fromEntries($$('[data-mp]').filter(s => s.value).map(s => [s.dataset.mp, s.value]))); });
  },
  tribunais() {
    const tr = S.cfg.tribunais;
    $('#cfg').innerHTML = `<div class="g2"><form class="cartao grade" id="fsis"><h3>Sistemas judiciais</h3><textarea name="l" rows="7">${esc(S.cfg.sistemas.join('\n'))}</textarea><h3>Portais oficiais (sistema = endereço)</h3><textarea name="p" rows="6">${esc(Object.entries(S.cfg.portais).map(([k, v]) => k + ' = ' + v).join('\n'))}</textarea><div class="linha"><span class="sp"></span><button class="btn pri">Salvar sistemas</button></div></form>
    <div class="cartao"><h3>Tribunais (${tr.length})</h3><p class="mut">O “endereço DataJud” é o nome do tribunal na API pública do CNJ, por exemplo api_publica_tjto.</p><div class="tw" style="max-height:340px"><table><thead><tr><th>Sigla</th><th>Nome</th><th>UF</th><th>Endereço DataJud</th><th></th></tr></thead><tbody>${tr.map((t, i) => `<tr><td>${esc(t.sigla)}</td><td>${esc(t.nome)}</td><td>${esc(t.uf)}</td><td>${esc(t.datajud)}</td><td><button class="btn peq perigo" data-rmtr="${i}">×</button></td></tr>`).join('')}</tbody></table></div>
    <form id="ftr" class="grade" style="margin-top:10px"><div class="g2"><label>Sigla<input name="sigla" required placeholder="TRT16"></label><label>Nome<input name="nome" required></label></div><div class="g2"><label>UF<select name="uf">${opts(S.cfg.ufs, '', '—')}</select></label><label>Endereço DataJud<input name="datajud" placeholder="api_publica_trt16"></label></div><div class="linha"><span class="sp"></span><button class="btn">Adicionar tribunal</button></div></form></div></div>`;
    $('#fsis').onsubmit = tenta(async e => { e.preventDefault(); await api('PUT', '/api/config/sistemas', { valor: linhas(e.target.l.value) }); await salvarCfg('portais', Object.fromEntries(linhas(e.target.p.value).map(x => x.split('=').map(s => s.trim())).filter(x => x[0] && /^https:\/\//.test(x[1] || '')))); });
    $('#ftr').onsubmit = tenta(async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); await salvarCfg('tribunais', [...tr, f]); });
    $('#cfg').onclick = tenta(async e => { if (e.target.dataset.rmtr) await salvarCfg('tribunais', tr.filter((_, i) => i !== +e.target.dataset.rmtr)); });
  },
  campos() {
    const l = S.cfg.campos_personalizados;
    $('#cfg').innerHTML = `<div class="cartao"><h3>Campos extras no cadastro do cliente</h3><ul class="lim">${l.map((c, i) => `<li class="doc"><b>${esc(c.rotulo)}</b><span class="mut">${esc(c.tipo)}${c.opcoes?.length ? ': ' + esc(c.opcoes.join(', ')) : ''}</span><span class="sp"></span><button class="btn peq perigo" data-rmc="${i}">Remover</button></li>`).join('') || '<p class="mut">Nenhum campo extra.</p>'}</ul>
    <form id="fcp" class="grade" style="margin-top:10px"><div class="g3"><label>Rótulo<input name="rotulo" required></label><label>Tipo<select name="tipo">${opts([['texto', 'Texto'], ['numero', 'Número'], ['data', 'Data'], ['lista', 'Lista de opções']])}</select></label><label>Opções (se for lista, separadas por vírgula)<input name="opcoes"></label></div><div class="linha"><span class="sp"></span><button class="btn pri">Adicionar campo</button></div></form></div>`;
    $('#fcp').onsubmit = tenta(async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); await salvarCfg('campos_personalizados', [...l, { chave: 'c_' + Date.now().toString(36), rotulo: f.rotulo, tipo: f.tipo, opcoes: f.tipo === 'lista' ? f.opcoes.split(',').map(s => s.trim()).filter(Boolean) : [] }]); });
    $('#cfg').onclick = tenta(async e => { if (e.target.dataset.rmc) await salvarCfg('campos_personalizados', l.filter((_, i) => i !== +e.target.dataset.rmc)); });
  },
  status() {
    const r = S.cfg.rotulos_status;
    $('#cfg').innerHTML = `<form class="cartao grade" id="fst"><h3>Nomes das situações das tarefas</h3><div class="g3">${Object.entries(r).map(([k, v]) => `<label>${esc(k)}<input name="${k}" value="${esc(v)}"></label>`).join('')}</div><label>Alertar processos sem consulta há quantos dias<input type="number" name="_dias" min="1" max="365" value="${S.cfg.alerta_dias_sem_atualizacao}"></label><div class="linha"><span class="sp"></span><button class="btn pri">Salvar</button></div></form>`;
    $('#fst').onsubmit = tenta(async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const dias = +f._dias; delete f._dias; await api('PUT', '/api/config/alerta_dias_sem_atualizacao', { valor: dias }); await salvarCfg('rotulos_status', f); });
  },
  integracoes() {
    const I = S.integ, st = ok => ok ? '<span class="tag verde">Conectado</span>' : '<span class="tag amar">Não configurado</span>';
    $('#cfg').innerHTML = `<div class="grade"><div class="aviso info">As credenciais ficam só no servidor (variáveis de ambiente), nunca no banco nem na tela. O passo a passo de cada uma está no arquivo LEIA-ME.md entregue com o sistema.</div>
    <div class="cartao"><div class="linha"><h3>Google Drive</h3>${st(I.drive)}</div><p>Cria a pasta do cliente com as subpastas, envia os documentos e lista os arquivos. Precisa de: GOOGLE_DRIVE_PASTA_RAIZ_ID e um acesso do Google (OAuth do escritório ou conta de serviço com Drive compartilhado).</p></div>
    <div class="cartao"><div class="linha"><h3>DataJud — API pública do CNJ</h3>${st(I.datajud)}</div><p>Consulta capa e movimentações de processos públicos em todos os tribunais. Não traz processos em segredo de justiça e pode ter atraso em relação ao portal. Precisa de: DATAJUD_API_KEY (chave pública divulgada pelo CNJ).</p></div>
    <div class="cartao"><div class="linha"><h3>WhatsApp Business Platform (Meta)</h3>${st(I.whatsapp)}</div><p>Recebe os documentos enviados pelos clientes ao número oficial do escritório. Endereço do webhook: <code>${esc(location.origin)}/webhooks/whatsapp</code>. Precisa de: WHATSAPP_TOKEN, WHATSAPP_VERIFY_TOKEN e WHATSAPP_APP_SECRET.</p></div>
    <div class="cartao"><div class="linha"><h3>Assistente de IA — Claude (API da Anthropic)</h3>${st(I.claude)}</div><p>Pesquisa jurídica com fontes, análise de casos e de movimentações. Precisa de: ANTHROPIC_API_KEY (criada em platform.claude.com; a cobrança é por uso, separada da assinatura do Claude). Opcional: ANTHROPIC_MODEL.</p></div>
    <div class="cartao"><div class="linha"><h3>ZapSign (assinatura eletrônica)</h3>${st(I.zapsign)}</div><p>Estrutura preparada para enviar procuração e contrato para assinatura. Precisa de: ZAPSIGN_API_TOKEN.</p></div></div>`;
  },
  async erros() {
    const l = await api('GET', '/api/erros-integracao');
    $('#cfg').innerHTML = l.length ? `<div class="tw"><table><thead><tr><th>Quando</th><th>Integração</th><th>Operação</th><th>Erro</th><th>Detalhe</th></tr></thead><tbody>${l.map(x => `<tr><td>${fdt(x.em)}</td><td>${esc(x.integracao)}</td><td>${esc(x.operacao || '')}</td><td>${esc(x.mensagem)}</td><td class="mut">${esc((x.detalhe || '').slice(0, 200))}</td></tr>`).join('')}</tbody></table></div>` : '<div class="vazio">Nenhum erro registrado.</div>';
  },
  backup() {
    $('#cfg').innerHTML = `<div class="cartao grade"><p>O sistema faz uma cópia completa do banco de dados todos os dias, guardando as últimas 30. Os arquivos anexados ficam na pasta <code>data/arquivos</code> do servidor e devem entrar no backup do servidor.</p><div class="linha"><button class="btn pri" data-acao="backup">Gerar backup agora</button></div></div>`;
  },
};

// ================= ações (cliques) =================
const ACOES = {
  fechar: fechar, fecharIr: el => { fechar(); location.hash = el.getAttribute('href'); }, sair: async () => { await api('POST', '/api/logout'); es?.close(); S.eu = null; telaLogin(); },
  novoCliente: formCliente,
  novaTarefa: (el) => {
    const cid = el.dataset.cli || '';
    modal(`<div class="cab"><h2>Nova tarefa</h2><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div><form id="fnt" class="grade"><label>O que precisa ser feito *<input name="titulo" required maxlength="200"></label><label>Detalhes<textarea name="descricao"></textarea></label>
     <div class="g3"><label>Responsável<select name="responsavel_id">${opts(S.equipe.filter(u => u.ativo).map(u => [u.id, u.nome]), S.eu.id)}</select></label><label>Prazo<input type="date" name="prazo"></label><label>Prioridade<select name="prioridade">${opts([['normal', 'Normal'], ['alta', 'Urgente']])}</select></label></div>
     ${cid ? `<input type="hidden" name="cliente_id" value="${esc(cid)}">` : ''}<div class="linha"><span class="sp"></span><button class="btn pri">Criar tarefa</button></div></form>`);
    $('#fnt').onsubmit = tenta(async e => { e.preventDefault(); await api('POST', '/api/tarefas', Object.fromEntries(new FormData(e.target))); fechar(); toast('Tarefa criada.'); await atualizarBase(); rota(true); });
  },
  concluir: async el => {
    const resp = $('#proxResp')?.value || null;
    const r = await api('POST', `/api/tarefas/${el.dataset.id}/concluir`, { responsavel_id: resp ? +resp : null });
    toast(r.proxima ? 'Etapa concluída e encaminhada.' : 'Tarefa concluída.'); await atualizarBase();
    const d = S.cache.cli; if (d && location.hash.startsWith('#/cliente/')) location.hash = `#/cliente/${d.cliente.id}?aba=historico`; else rota(true);
  },
  devolver: async el => { const m = await confirmar('A tarefa volta para a etapa anterior, para a pessoa que cuidou dela, com o motivo registrado no histórico.', 'Devolver', 'Motivo da devolução'); if (!m) return; await api('POST', `/api/tarefas/${el.dataset.id}/devolver`, { motivo: m }); toast('Devolvida para correção.'); await atualizarBase(); rota(true); },
  pedirDocs: async el => { const m = await confirmar('O captador recebe uma tarefa para pedir os documentos ao cliente. Sua tarefa fica como “Aguardando documentos” e volta sozinha quando ele concluir.', 'Solicitar', 'Quais documentos faltam'); if (!m) return; await api('POST', `/api/tarefas/${el.dataset.id}/solicitar-documentos`, { descricao: m }); toast('Pedido enviado ao captador.'); rota(true); },
  revisar: async el => { await api('POST', `/api/documentos/${el.dataset.id}/revisar`); toast('Documento marcado como revisado.'); rota(true); },
  remDoc: async el => { if (!await confirmar('Remover este documento do cadastro? O arquivo continua guardado e a remoção fica no histórico.', 'Remover')) return; await api('DELETE', '/api/documentos/' + el.dataset.id); rota(true); },
  copiar: async el => { try { await navigator.clipboard.writeText(el.dataset.txt); toast('Link copiado.'); } catch { toast('Não foi possível copiar. Selecione o link e copie.', true); } },
  criarPasta: async () => { toast('Criando pasta no Google Drive…'); const r = await api('POST', `/api/clientes/${S.cache.cli.cliente.id}/drive/criar-pasta`); toast('Pasta criada e confirmada no Drive.'); rota(true); return r; },
  enviarDrive: async () => { toast('Enviando documentos…'); const r = await api('POST', `/api/clientes/${S.cache.cli.cliente.id}/drive/enviar-documentos`); toast(`${r.enviados} enviado(s) ao Drive${r.falhas.length ? `; ${r.falhas.length} falharam` : ''}.`, !!r.falhas.length); rota(true); },
  verDrive: async () => { const r = await api('GET', `/api/clientes/${S.cache.cli.cliente.id}/drive/arquivos`); $('#arqDrive').innerHTML = r.arquivos.map(p => `<p><b>${esc(p.pasta)}</b>: ${p.arquivos.map(a => `<a href="${esc(a.webViewLink)}" target="_blank" rel="noopener">${esc(a.name)}</a>`).join(', ') || '<span class="mut">vazia</span>'}</p>`).join(''); },
  datajud: async el => { toast('Consultando o DataJud…'); const r = await api('POST', `/api/processos/${el.dataset.id}/consultar`); toast(r.encontrado ? `${r.novas} movimentação(ões) nova(s) de ${r.total}.` : 'Processo não encontrado no DataJud (pode estar em segredo de justiça ou ainda não indexado).', !r.encontrado); rota(true); },
  analisarMov: el => {
    modal(`<div class="cab"><h2>Analisar movimentação</h2><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div><form id="fam" class="grade"><label>Próxima providência<input name="proxima_providencia"></label><label>Prazo identificado (fica pendente de validação humana)<input type="date" name="prazo"></label><div class="linha"><span class="sp"></span><button class="btn pri">Salvar análise</button></div></form>`);
    $('#fam').onsubmit = tenta(async e => { e.preventDefault(); await api('POST', `/api/movimentacoes/${el.dataset.id}/analisar`, Object.fromEntries(new FormData(e.target))); fechar(); rota(true); });
  },
  validarPrazo: async el => {
    modal(`<div class="cab"><h2>Validar prazo</h2><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div><form id="fvp" class="grade"><p>Confira a contagem antes de validar. A partir da validação, o prazo passa a valer no sistema.</p><label>Data final do prazo<input type="date" name="prazo" value="${esc(el.dataset.prazo)}" required></label><div class="linha"><span class="sp"></span><button class="btn pri">Conferi e valido</button></div></form>`);
    $('#fvp').onsubmit = tenta(async e => { e.preventDefault(); await api('POST', `/api/movimentacoes/${el.dataset.id}/validar-prazo`, Object.fromEntries(new FormData(e.target))); fechar(); toast('Prazo validado.'); rota(true); });
  },
  waDescartar: async el => { if (!await confirmar('Descartar esta mensagem?', 'Descartar')) return; await api('POST', `/api/whatsapp/${el.dataset.id}/descartar`); rota(true); },
  novoUsuario: () => formUsuario(),
  editarUsuario: el => formUsuario(S.cache.usuarios.find(u => u.id === +el.dataset.id)),
  redefinirSenha: async el => {
    modal(`<div class="cab"><h2>Redefinir senha</h2><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div><form id="frs" class="grade"><label>Nova senha provisória (a pessoa troca no próximo acesso)<input name="senha" type="password" minlength="10" required autocomplete="new-password"></label><div class="linha"><span class="sp"></span><button class="btn pri">Redefinir</button></div></form>`);
    $('#frs').onsubmit = tenta(async e => { e.preventDefault(); await api('POST', `/api/usuarios/${el.dataset.id}/senha`, Object.fromEntries(new FormData(e.target))); fechar(); toast('Senha redefinida. As sessões abertas dessa pessoa foram encerradas.'); });
  },
  atividades: async el => {
    const d = await api('GET', `/api/usuarios/${el.dataset.id}/atividades`);
    modal(`<div class="cab"><h2>Atividades de ${esc(nome(el.dataset.id))}</h2><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div><h3>Acessos</h3><ul class="lim tl">${d.acessos.slice(0, 20).map(a => `<li>${esc({ entrada: 'Entrou', falha: 'Tentativa com senha errada', bloqueado: 'Bloqueado por tentativas', inativo: 'Tentou entrar com conta desativada' }[a.evento] || a.evento)}<small>${fdt(a.em)} · IP ${esc(a.ip || '')}</small></li>`).join('') || '<p class="mut">Sem registros.</p>'}</ul><h3 style="margin-top:14px">O que fez no sistema</h3><ul class="lim tl">${d.historico.map(h => `<li>${esc(h.descricao)}${h.cliente ? ` <span class="mut">(${esc(h.cliente)})</span>` : ''}<small>${fdt(h.em)}</small></li>`).join('') || '<p class="mut">Sem registros.</p>'}</ul>`);
  },
  lerTodas: async () => { await api('POST', '/api/notificacoes/lidas', {}); S.notifs.forEach(n => n.lida = 1); menu(); $('#pnotif').hidden = true; },
  backup: async () => { const r = await api('POST', '/api/backup'); toast('Backup gerado: ' + r.arquivo); },
};
document.addEventListener('click', tenta(async e => {
  if (e.target === $('#modal')) return fechar();
  const sd = $('#side'); if (sd?.classList.contains('aberta') && (!e.target.closest('#side, #bmenu') || e.target.closest('#fmenu'))) { sd.classList.remove('aberta'); if (!e.target.closest('#side')) return; }
  const n = e.target.closest('[data-notif]');
  if (n) { await api('POST', '/api/notificacoes/lidas', { ids: [+n.dataset.notif] }); const x = S.notifs.find(y => y.id === +n.dataset.notif); if (x) x.lida = 1; $('#pnotif').hidden = true; location.hash = n.dataset.proc ? `#/processo/${n.dataset.proc}` : n.dataset.cli ? `#/cliente/${n.dataset.cli}${n.dataset.tar ? '?t=' + n.dataset.tar : ''}` : '#/minhas'; menu(); return; }
  const a = e.target.closest('[data-acao]'); if (a) { e.preventDefault(); await ACOES[a.dataset.acao]?.(a); return; }
  const tr = e.target.closest('[data-tarefa]'); if (tr) { location.hash = tr.dataset.cli ? `#/cliente/${tr.dataset.cli}?aba=etapa&t=${tr.dataset.tarefa}` : '#/minhas'; if (!tr.dataset.cli) abrirAvulsa(+tr.dataset.tarefa); return; }
  const g = e.target.closest('[data-go]'); if (g && !e.target.closest('a,button:not([data-go]),input,select,label')) { location.hash = g.dataset.go; }
}));
async function abrirAvulsa(id) {
  const t = await api('GET', '/api/tarefas/' + id), dono = t.responsavel_id === S.eu.id || pode('tarefas.atribuir');
  modal(`<div class="cab"><div><h2>${esc(t.titulo)}</h2><p class="mut">Com ${esc(nome(t.responsavel_id))} · criada por ${esc(nome(t.criado_por))} em ${fdt(t.criado_em)}</p></div><button class="x" data-acao="fechar" aria-label="Fechar">×</button></div>
  ${t.descricao ? `<p>${esc(t.descricao)}</p>` : ''}<div class="g2"><label>Situação<select data-tsave="${t.id}:status" ${dono && abertas(t) ? '' : 'disabled'}>${opts(['a_fazer', 'em_andamento', 'aguardando_terceiros', 'aguardando_documentos'].map(s => [s, stNome(s)]), t.status)}</select></label><label>Prazo<input type="date" data-tsave="${t.id}:prazo" value="${esc(t.prazo || '')}" ${dono && abertas(t) ? '' : 'readonly'}></label></div>
  ${t.checklist.length ? `<ul class="lim ck" style="margin-top:10px">${t.checklist.map((x, i) => `<li><input type="checkbox" data-ck="${t.id}:${i}" id="ak${i}" ${x.feito ? 'checked' : ''} ${dono ? '' : 'disabled'}><label class="cb" for="ak${i}">${esc(x.item)}</label></li>`).join('')}</ul>` : ''}
  ${dono && abertas(t) ? `<div class="acao" style="margin-top:14px"><button class="btn ouro grande" data-acao="concluir" data-id="${t.id}">CONCLUIR TAREFA</button></div>` : ''}`);
}

// ================= salvamento automático =================
const salvoEm = el => { el.classList.add('campo-salvo', 'ok'); setTimeout(() => el.classList.remove('ok'), 900); };
document.addEventListener('change', tenta(async e => {
  const el = e.target, v = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.save) {
    const [tipo, id, k] = el.dataset.save.split(':');
    if (tipo === 'cliente') { await api('PATCH', '/api/clientes/' + id, { [k]: v }); S.cache.cli.cliente[k] = v; }
    if (tipo === 'extra') await api('PATCH', '/api/clientes/' + id, { campos_extra: { [k]: v } });
    salvoEm(el);
  }
  if (el.dataset.tsave) {
    const [id, k] = el.dataset.tsave.split(':');
    const corpo = k.startsWith('dados.') ? { dados: { [k.slice(6)]: v } } : { [k]: k === 'responsavel_id' ? +v : v };
    await api('PATCH', '/api/tarefas/' + id, corpo); salvoEm(el);
    if (k === 'status' || k === 'responsavel_id' || k === 'dados.sistema' || k === 'dados.tribunal') { await atualizarBase(); rota(true); }
  }
  if (el.dataset.psave) { const [id, k] = el.dataset.psave.split(':'); await api('PATCH', '/api/processos/' + id, { [k]: v }); salvoEm(el); }
  if (el.dataset.ck) {
    const [id] = el.dataset.ck.split(':'), lista = $$(`[data-ck^="${id}:"]`).map(i => ({ feito: i.checked }));
    await api('PATCH', '/api/tarefas/' + id, { checklist: lista }); salvoEm(el.parentElement);
  }
}));
// Envio de arquivos (formulários data-upload)
document.addEventListener('submit', tenta(async e => {
  const f = e.target.closest('[data-upload]'); if (!f) return; e.preventDefault();
  const fd2 = new FormData(f); if (f.dataset.tipo) fd2.set('tipo', f.dataset.tipo); if (f.dataset.tid) fd2.set('tarefa_id', f.dataset.tid);
  if (!fd2.getAll('arquivos').some(x => x.size)) throw new Error('Escolha um arquivo.');
  toast('Enviando…'); await api('POST', `/api/clientes/${f.dataset.upload}/documentos`, fd2); toast('Documento anexado.'); rota(true);
}));
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('#modal').hidden) fechar(); else if ($('#pnotif') && !$('#pnotif').hidden) $('#pnotif').hidden = true; } });

// ================= início =================
async function iniciar() {
  let eu;
  try { const r = await fetch('/api/eu'); if (r.status === 401) { try { S.cfg = null; } catch {} return telaLogin(); } if (r.status === 428) return telaTrocaSenha(); eu = await r.json(); }
  catch { return telaLogin('Não foi possível conectar ao servidor.'); }
  if (eu.usuario.trocar_senha) return telaTrocaSenha();
  S.eu = eu.usuario; S.perms = new Set(eu.permissoes); S.cfg = eu.config; S.integ = eu.integracoes; S.amb = eu.ambiente;
  montar(); await atualizarBase(); tempoReal(); rota();
}
iniciar();
})();
