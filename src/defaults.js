'use strict';
// Configuração inicial. Tudo aqui é editável pelo administrador em Configurações e fica salvo no banco.

const ETAPAS = [
  { chave: 'captacao', nome: 'Captação', papel: 'captador', prazo_dias: 2, nucleo: true,
    checklist: ['Contato realizado com o cliente', 'Dados registrados', 'Tipo de ação informado'],
    botao: 'ENCAMINHAR PARA CONFECÇÃO DE PROCURAÇÃO E CONTRATO' },
  { chave: 'confeccao', nome: 'Confecção de procuração e contrato', papel: 'documentacao', prazo_dias: 1, nucleo: true,
    checklist: ['Procuração confeccionada', 'Contrato confeccionado', 'Documentos revisados', 'Documentos disponibilizados para assinatura'],
    botao: 'DOCUMENTOS CONFECCIONADOS — ENCAMINHAR AO CAPTADOR' },
  { chave: 'assinatura', nome: 'Assinaturas pendentes', papel: 'captador', prazo_dias: 3, nucleo: true,
    checklist: [],
    botao: 'ASSINATURAS CONFERIDAS — LIBERAR SOLICITAÇÃO DE DOCUMENTOS' },
  { chave: 'documentos', nome: 'Solicitação de documentos', papel: 'captador', prazo_dias: 5, nucleo: true,
    checklist: [],
    botao: 'DOCUMENTAÇÃO RECEBIDA — ENCAMINHAR PARA CRIAÇÃO DA PASTA' },
  { chave: 'pasta', nome: 'Criação e organização de pastas', papel: 'documentacao', prazo_dias: 1, nucleo: true,
    checklist: ['Pasta criada no Google Drive', 'Subpastas organizadas', 'Documentos enviados para a pasta', 'Link da pasta registrado'],
    botao: 'PASTA ORGANIZADA — ENCAMINHAR PARA PETICIONAMENTO' },
  { chave: 'peticionamento', nome: 'Peticionamento', papel: 'peticionador', prazo_dias: 3, nucleo: true,
    checklist: ['Documentos da pasta analisados', 'Modelo de petição aplicado', 'Petição elaborada', 'Petição revisada'],
    botao: 'PETIÇÃO FINALIZADA — ENCAMINHAR PARA PROTOCOLO' },
  { chave: 'protocolo', nome: 'Protocolo de ações', papel: 'protocolador', prazo_dias: 2, nucleo: true,
    checklist: ['Petição conferida', 'Documentos conferidos', 'Tribunal competente identificado', 'Protocolo realizado no sistema judicial'],
    botao: 'PROTOCOLO REALIZADO — ENCAMINHAR PARA ACOMPANHAMENTO' },
  { chave: 'acompanhamento', nome: 'Acompanhamento processual', papel: 'acompanhamento', prazo_dias: 7, nucleo: true,
    checklist: [], botao: '' },
];

const PAPEIS = {
  admin: 'Administrador',
  captador: 'Captador',
  documentacao: 'Responsável pela documentação',
  peticionador: 'Peticionador',
  protocolador: 'Protocolador',
  acompanhamento: 'Acompanhamento processual',
};

// Permissões por função. O administrador pode alterar esta matriz em Configurações.
const PERMISSOES = {
  admin: ['*'],
  captador: ['clientes.criar', 'clientes.ver_proprios', 'clientes.editar', 'etapa.captacao', 'etapa.assinatura', 'etapa.documentos', 'documentos.enviar', 'whatsapp.importar', 'ia.usar'],
  documentacao: ['clientes.ver_etapa', 'clientes.editar', 'etapa.confeccao', 'etapa.pasta', 'documentos.enviar', 'documentos.revisar', 'drive.usar', 'whatsapp.importar', 'ia.usar'],
  peticionador: ['clientes.ver_etapa', 'clientes.editar', 'etapa.peticionamento', 'documentos.enviar', 'documentos.revisar', 'drive.usar', 'ia.usar'],
  protocolador: ['clientes.ver_etapa', 'clientes.editar', 'etapa.protocolo', 'documentos.enviar', 'processos.ver', 'ia.usar'],
  acompanhamento: ['clientes.ver_etapa', 'etapa.acompanhamento', 'processos.ver', 'processos.editar', 'processos.consultar', 'ia.usar'],
};

const TODAS_PERMISSOES = {
  'clientes.criar': 'Cadastrar clientes',
  'clientes.ver_todos': 'Ver todos os clientes',
  'clientes.ver_proprios': 'Ver clientes que cadastrou ou que lhe foram atribuídos',
  'clientes.ver_etapa': 'Ver clientes que estão nas etapas em que atua',
  'clientes.editar': 'Editar dados de clientes visíveis',
  'clientes.excluir': 'Arquivar clientes',
  'etapa.captacao': 'Atuar na Captação',
  'etapa.confeccao': 'Atuar na Confecção de procuração e contrato',
  'etapa.assinatura': 'Atuar nas Assinaturas',
  'etapa.documentos': 'Atuar na Solicitação de documentos',
  'etapa.pasta': 'Atuar na Criação de pastas',
  'etapa.peticionamento': 'Atuar no Peticionamento',
  'etapa.protocolo': 'Atuar no Protocolo',
  'etapa.acompanhamento': 'Atuar no Acompanhamento processual',
  'documentos.enviar': 'Anexar documentos',
  'documentos.revisar': 'Marcar documentos como revisados',
  'drive.usar': 'Criar e organizar pastas no Google Drive',
  'whatsapp.importar': 'Importar documentos recebidos pelo WhatsApp',
  'processos.ver': 'Ver a Central de Tribunais',
  'processos.editar': 'Registrar movimentações e prazos',
  'processos.consultar': 'Consultar movimentações no DataJud',
  'processos.validar_prazo': 'Validar prazos processuais',
  'relatorios.ver': 'Ver dashboard geral e produtividade',
  'historico.geral': 'Ver o histórico geral de movimentações',
  'usuarios.gerenciar': 'Gerenciar funcionários e permissões',
  'config.gerenciar': 'Alterar configurações do sistema',
  'tarefas.atribuir': 'Reatribuir tarefas de outras pessoas',
  'ia.usar': 'Usar o Assistente de IA (Claude)',
};

const DOCS_BASE = ['RG', 'CPF', 'Comprovante de residência', 'Procuração assinada', 'Contrato assinado'];
const TIPOS_ACAO = [
  { nome: 'Descontos indevidos em conta (Bradesco)', docs: [...DOCS_BASE, 'Extratos bancários dos últimos 5 anos'], opcionais: ['Comprovante de renda'] },
  { nome: 'Consignado migrado / portado sem consentimento', docs: [...DOCS_BASE, 'Extrato de empréstimos do INSS (HISCON)'], opcionais: ['Extratos bancários'] },
  { nome: 'Previdenciário', docs: [...DOCS_BASE, 'CNIS', 'Documentos previdenciários'], opcionais: ['Comprovante de renda'] },
  { nome: 'Apostas (bets)', docs: [...DOCS_BASE, 'Extratos bancários', 'Comprovantes das transferências'], opcionais: [] },
  { nome: 'Revisional bancária', docs: [...DOCS_BASE, 'Contrato bancário', 'Extratos bancários'], opcionais: ['Comprovante de renda'] },
  { nome: 'Outra', docs: [...DOCS_BASE], opcionais: ['Demais documentos específicos da ação'] },
];

const SUBPASTAS = ['01 – DOCUMENTOS PESSOAIS', '02 – PROCURAÇÃO', '03 – CONTRATO', '04 – DOCUMENTOS DO CLIENTE', '05 – EXTRATOS',
  '06 – DOCUMENTOS PREVIDENCIÁRIOS', '07 – FICHA DO CASO', '08 – PETIÇÃO', '09 – PROTOCOLO', '10 – DOCUMENTOS PROCESSUAIS'];

// Para onde vai cada tipo de documento dentro da pasta do Drive.
const MAPA_SUBPASTAS = {
  'RG': '01 – DOCUMENTOS PESSOAIS', 'CPF': '01 – DOCUMENTOS PESSOAIS', 'Comprovante de residência': '01 – DOCUMENTOS PESSOAIS',
  'Procuração': '02 – PROCURAÇÃO', 'Procuração assinada': '02 – PROCURAÇÃO',
  'Contrato': '03 – CONTRATO', 'Contrato assinado': '03 – CONTRATO',
  'Extratos bancários': '05 – EXTRATOS', 'Extratos bancários dos últimos 5 anos': '05 – EXTRATOS', 'Extrato de empréstimos do INSS (HISCON)': '05 – EXTRATOS',
  'CNIS': '06 – DOCUMENTOS PREVIDENCIÁRIOS', 'Documentos previdenciários': '06 – DOCUMENTOS PREVIDENCIÁRIOS',
  'Ficha do caso': '07 – FICHA DO CASO', 'Petição': '08 – PETIÇÃO', 'Comprovante de protocolo': '09 – PROTOCOLO',
};

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
const SISTEMAS = ['PJe', 'e-SAJ', 'eproc', 'Projudi', 'Sistema próprio do tribunal', 'Outro'];
// Tribunal de Justiça de cada UF, com o "alias" usado pela API pública do DataJud.
const TRIBUNAIS = UFS.map(uf => ({ sigla: 'TJ' + uf, nome: 'Tribunal de Justiça — ' + uf, uf, datajud: 'api_publica_tj' + uf.toLowerCase() }))
  .concat([1, 2, 3, 4, 5, 6].map(n => ({ sigla: 'TRF' + n, nome: 'Tribunal Regional Federal da ' + n + 'ª Região', uf: '', datajud: 'api_publica_trf' + n })));

const PORTAIS = {
  'PJe': 'https://www.pje.jus.br/navegador/',
  'e-SAJ': 'https://esaj.tjsp.jus.br/cpopg/open.do',
  'eproc': 'https://eproc1g.tjrs.jus.br/eproc/',
  'Projudi': 'https://projudi.tjpr.jus.br/projudi/',
};

const STATUS_TAREFA = {
  a_fazer: 'A fazer', em_andamento: 'Em andamento', aguardando_terceiros: 'Aguardando terceiros',
  aguardando_documentos: 'Aguardando documentos', devolvida: 'Devolvida para correção', concluida: 'Concluída', cancelada: 'Cancelada',
};

const ABAS = ['dashboard', 'minhas', 'clientes', 'etapa:captacao', 'etapa:confeccao', 'etapa:assinatura', 'etapa:documentos', 'etapa:pasta',
  'etapa:peticionamento', 'etapa:protocolo', 'tribunais', 'ia', 'whatsapp', 'historico', 'usuarios', 'config'];

const MARCA = { nome: 'Matos Advocacia', subtitulo: 'Central operacional', cor: '#0f4c5c', ouro: '#b08d57', logo: '' };

module.exports = { ETAPAS, PAPEIS, PERMISSOES, TODAS_PERMISSOES, TIPOS_ACAO, SUBPASTAS, MAPA_SUBPASTAS, UFS, SISTEMAS, TRIBUNAIS, PORTAIS, STATUS_TAREFA, ABAS, MARCA };
