# Central operacional — Matos Advocacia

Sistema de gestão jurídica e operacional para toda a equipe: clientes, fluxo de 8 etapas, tarefas, documentos, central de tribunais, histórico e integrações.

É um software próprio. Tem servidor, banco de dados persistente, login e senha individuais, permissões por função controladas pelo servidor e atualização em tempo real entre os computadores da equipe.

---

## 1. O que está pronto e testado

Os 13 testes foram rodados com dados **fictícios**, num banco de testes separado, e o resultado está em `RESULTADO-DOS-TESTES.md`.

| Módulo | Situação |
|---|---|
| Login e senha individuais, troca obrigatória no 1º acesso, bloqueio após 5 tentativas erradas, sessões que expiram | ✅ Pronto e testado |
| 6 funções (Administrador, Captador, Documentação, Peticionador, Protocolador, Acompanhamento); uma pessoa pode ter várias; permissões editáveis por função e por pessoa | ✅ Pronto e testado |
| Cadastro único do cliente, com alerta e bloqueio de CPF duplicado | ✅ Pronto e testado |
| Fluxo Captação → Procuração e contrato → Assinatura → Documentos → Pasta → Peticionamento → Protocolo → Acompanhamento | ✅ Pronto e testado |
| Confecção volta automaticamente para o **captador original** | ✅ Testado |
| Pasta vai **obrigatoriamente** para quem confeccionou a procuração e o contrato (o sistema recusa reatribuir) | ✅ Testado |
| Bloqueios: sem assinaturas anexadas e conferidas não avança; sem petição anexada **e revisada** não avança; sem comprovante, número CNJ e data não conclui o protocolo | ✅ Testado |
| Devolução para correção (volta para a mesma pessoa, com o motivo) e pedido de documentos complementares | ✅ Testado |
| Minhas tarefas (a fazer, em andamento, aguardando terceiros, aguardando documentos, devolvidas, atrasadas, concluídas) | ✅ Pronto |
| Abas de cada etapa em tabela e em quadro Kanban (arrastar muda a situação) | ✅ Pronto |
| Dashboard com indicadores e produtividade por funcionário, etapa, estado e tipo de demanda | ✅ Pronto |
| Histórico completo: cada evento com data, hora, autor e descrição. **Não pode ser apagado** nem direto no banco (trava no próprio banco de dados) | ✅ Testado |
| Notificações internas na hora (atribuição, conclusão, devolução, petição disponível, protocolo, atrasos, prazos, processos sem consulta) | ✅ Pronto |
| Central de Tribunais: filtros por estado, tribunal, sistema, responsável, situação e alertas; registro manual de movimentações; prazo só vale **depois da validação humana** | ✅ Testado |
| Configurações sem mexer no código: abas do menu, abas personalizadas, departamentos, etapas extras, prazos, checklists, permissões, tipos de ação e documentos, modelo de pastas, tribunais, sistemas, portais, campos personalizados, nomes das situações, identidade visual | ✅ Pronto |
| Pesquisa global, salvamento automático, uso no celular | ✅ Pronto |
| **Assistente de IA (Claude)**: pesquisa legislação e jurisprudência na web com fontes, analisa o caso ou o processo aberto; envia os dados do caso **sem CPF, RG, endereço ou telefone**; cada consulta fica salva | ✅ Testado com a API simulada (a chamada real depende da sua chave) |
| Backup automático diário do banco (guarda os 30 últimos) e backup manual | ✅ Testado |
| Ambiente de testes separado, com faixa de aviso | ✅ Pronto |

## 2. O que depende de você conectar

Estas integrações estão **programadas**, mas **não foram testadas de verdade**, porque dependem de contas e credenciais do escritório. Enquanto não forem configuradas, o sistema avisa e **nunca diz que fez algo que não fez**.

| Integração | O que precisa | Enquanto não conecta |
|---|---|---|
| **Google Drive** | Projeto no Google Cloud com a API do Drive ativada + acesso do escritório (passo 5.1) | O funcionário cria a pasta no Drive e cola o link no cadastro; o sistema confere se o link é do Drive |
| **DataJud (CNJ)** | Chave pública da API (passo 5.2) | Consulta manual no portal oficial e registro da movimentação no sistema |
| **WhatsApp** | Conta na **WhatsApp Business Platform (Meta)** com o número do escritório (passo 5.3) | Documentos são anexados pelo botão Anexar |
| **Claude (IA)** | Chave da API em platform.claude.com (passo 5.5) | A página do assistente avisa que falta a chave |
| **ZapSign** (opcional) | Token da API da ZapSign | Assinatura registrada manualmente |

**Sobre o WhatsApp:** a integração usa a API oficial da Meta. Os documentos que o cliente envia ao número oficial do escritório chegam ao sistema, o funcionário confere, escolhe o cliente e importa. A assinatura digital de cada mensagem da Meta é conferida (já testado). O sistema **não** lê conversas do WhatsApp comum de um celular, porque isso não é permitido.

**Sobre os tribunais:** o DataJud traz capa e movimentações de processos públicos, mas não traz processos em segredo de justiça e pode ter atraso em relação ao portal. O sistema não tenta burlar CAPTCHA, login ou outras proteções dos tribunais, e não guarda senhas de acesso aos sistemas judiciais.

## 3. Como colocar no ar

O sistema precisa de um servidor com **disco persistente**, porque o banco e os arquivos ficam em disco. Três caminhos, do mais simples ao mais controlado:

**A) Render ou Railway (sem administrar servidor)**
1. Suba esta pasta para um repositório **privado** no GitHub.
2. Crie um "Web Service" a partir do repositório. Comando de início: `npm start`.
3. Adicione um **disco persistente** (Render: *Disk*; Railway: *Volume*) montado em `/dados` e defina `DATA_DIR=/dados`.
4. Copie as variáveis de `.env.example` para as variáveis de ambiente do serviço e preencha. Use `HTTPS=1`.
5. Abra o endereço gerado e entre com o login do administrador definido em `ADMIN_LOGIN` / `ADMIN_SENHA`.

**B) Servidor próprio (VPS no Brasil, recomendado pela LGPD), com Docker**
```bash
docker build -t central-matos .
docker run -d --name central-matos -p 3000:3000 -v /srv/central-matos:/dados --env-file .env --restart unless-stopped central-matos
```
Coloque na frente um proxy com HTTPS, como Caddy ou Nginx com certificado Let's Encrypt, e defina `HTTPS=1`.

**C) Teste no seu computador**
```bash
npm install
npm start          # abre em http://localhost:3000
npm run testes     # roda os 12 testes com dados fictícios
```
Se não definir `ADMIN_SENHA`, a senha provisória do administrador aparece no terminal na primeira execução.

**Ambiente de testes para treinar a equipe:** rode uma segunda cópia com `AMBIENTE=testes` e outra pasta de dados. Por exemplo, com `DATA_DIR=./dados-teste` e `PORT=3001`, rode `npm start` e depois `npm run dados-de-teste` (informe `BASE`, `ADMIN_LOGIN` e `ADMIN_SENHA`). Isso cria uma equipe e clientes fictícios em várias etapas.

## 4. Primeiros passos no sistema
1. Entre como administrador e troque a senha.
2. **Funcionários** › cadastre cada pessoa com login, senha provisória, cargo, departamento e funções. Cada pessoa troca a senha no primeiro acesso.
3. **Configurações** › confira os tipos de ação e os documentos exigidos, o modelo de pastas, os prazos de cada etapa e as permissões.
4. Os captadores começam pelo botão **+ Novo cliente**.

## 5. Configurando as integrações

### 5.1 Google Drive
1. Em console.cloud.google.com, crie um projeto e ative a **Google Drive API**.
2. Escolha **uma** forma de acesso:
   - **Conta do escritório (OAuth):** crie uma credencial "ID do cliente OAuth" (aplicativo da Web), gere um *refresh token* com escopo `https://www.googleapis.com/auth/drive` (pelo OAuth Playground do Google, usando a sua credencial) e preencha `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` e `GOOGLE_OAUTH_REFRESH_TOKEN`.
   - **Conta de serviço:** crie a conta de serviço, baixe a chave JSON, adicione o e-mail dela como membro de um **Drive compartilhado** e preencha `GOOGLE_SERVICE_ACCOUNT_JSON`.
3. Crie a pasta raiz dos clientes e copie o ID dela (o trecho final do link) para `GOOGLE_DRIVE_PASTA_RAIZ_ID`.
4. Reinicie o sistema. Em Configurações › Integrações, o Drive aparece como **Conectado**.
5. Faça o teste num cliente do ambiente de testes: "Criar pasta e subpastas no Drive" e depois "Enviar documentos para o Drive". O sistema só registra o link depois que o Google confirma que a pasta existe.

### 5.2 DataJud
1. Pegue a chave pública na página da API Pública do DataJud, no site do CNJ.
2. Preencha `DATAJUD_API_KEY` e reinicie.
3. Na Central de Tribunais, abra um processo **público** e clique em "Consultar no DataJud". Os endereços de cada tribunal (por exemplo, `api_publica_tjto`) estão em Configurações › Tribunais.

### 5.3 WhatsApp Business Platform
1. Em developers.facebook.com, crie um app do tipo Business, adicione o produto **WhatsApp** e vincule o número oficial do escritório.
2. Gere um **token permanente** (por um usuário do sistema no Gerenciador de Negócios) e preencha `WHATSAPP_TOKEN`.
3. Preencha `WHATSAPP_APP_SECRET` com a chave secreta do app e invente um `WHATSAPP_VERIFY_TOKEN`.
4. Em Configuração do webhook, informe o endereço `https://SEU-ENDERECO/webhooks/whatsapp`, o mesmo verify token, e assine o campo **messages**.
5. Mande um PDF de teste para o número e veja se ele aparece em **Importar do WhatsApp**.

### 5.4 ZapSign (opcional)
Preencha `ZAPSIGN_API_TOKEN`. O envio automático para assinatura está estruturado no servidor, mas ainda não tem botão na tela. Posso ligar isso numa próxima etapa.

### 5.5 Assistente de IA (Claude)
1. Entre em **platform.claude.com** com uma conta do escritório, cadastre um meio de pagamento e crie uma **API key**. A cobrança é por uso e é separada da assinatura do Claude que você usa no chat.
2. Preencha `ANTHROPIC_API_KEY` (no Render: Environment) e reinicie.
3. Em Configurações › Integrações, o assistente aparece como **Conectado**. Teste em **Assistente de IA** ou pelo botão "Perguntar à IA sobre este caso", na página de um cliente.
4. Quem pode usar é definido pela permissão "Usar o Assistente de IA", em Configurações › Permissões.

## 6. Segurança e LGPD
- Senhas guardadas só como hash (bcrypt). Sessões em cookie protegido (HttpOnly, SameSite). Bloqueio após tentativas erradas.
- Cada cliente só aparece para quem tem relação com ele (captador, responsáveis, etapa em que atua) ou para quem tem a permissão "Ver todos os clientes".
- Credenciais das integrações só em variáveis de ambiente, nunca no banco nem na tela.
- Documentos ficam no disco do servidor, fora da pasta pública, e cada abertura é registrada no histórico.
- Registro de acessos de cada funcionário (entradas, falhas, bloqueios) e de erros de integração.
- Recomendações: hospedar no Brasil, usar HTTPS, copiar a pasta de dados (`DATA_DIR`) para outro local diariamente, e definir no contrato com clientes e funcionários o tratamento dos dados.

## 7. Estrutura do código
- `src/server.js`: rotas da API, regras de acesso, webhooks e rotinas automáticas (alertas e backup).
- `src/flow.js`: motor do fluxo das 8 etapas e as regras do escritório.
- `src/integracoes.js`: Google Drive, DataJud, WhatsApp e ZapSign.
- `src/db.js`: banco de dados (SQLite em modo WAL), com o histórico travado contra alteração.
- `src/defaults.js`: configuração inicial (tudo editável na tela).
- `public/`: interface (sem dependências externas além das fontes).
- `tests/`: os 12 testes obrigatórios e o gerador de dados fictícios.
