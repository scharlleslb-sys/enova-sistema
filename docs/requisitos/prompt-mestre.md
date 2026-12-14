PROMPT MESTRE — DESENVOLVIMENTO DO ENOVA SISTEMA DE GESTÃO DE ASSISTÊNCIA TÉCNICA
1. OBJETIVO DO PROJETO
Desenvolva um sistema profissional de gestão para assistência técnica de informática, com o nome:
ENOVA — SISTEMA DE GESTÃO DE ASSISTÊNCIA TÉCNICA
O sistema será inicialmente um programa desktop instalado no Windows, com funcionamento totalmente local, sem depender de hospedagem, servidor externo ou conexão com a internet para suas operações principais.
O programa será utilizado na gestão da assistência técnica Enova Informática.
ATENÇÃO: embora a primeira versão seja exclusivamente Windows, a arquitetura deverá ser planejada desde o início para permitir:

1. Futura integração com aplicativo Android.
2. Sincronização de dados entre o computador e o celular.
3. Futura migração completa para uma plataforma online.
4. Possibilidade de acesso por outros computadores e dispositivos.
5. Migração do banco de dados local para PostgreSQL, sem reconstruir todas as funcionalidades.

Não desenvolver agora hospedagem, servidor online ou aplicativo Android. Esses recursos pertencem às próximas etapas do projeto.
O objetivo é criar um sistema completo, estável, intuitivo, moderno e profissional.
2. TECNOLOGIAS E ARQUITETURA
Utilize a seguinte arquitetura:

* Electron: aplicativo desktop para Windows.
* React: interface gráfica.
* TypeScript: linguagem principal da aplicação.
* Node.js: processamento e serviços locais.
* SQLite: banco de dados local.
* Entity Framework não é obrigatório; utilize uma solução compatível com Node.js, como Prisma ou outra ORM adequada ao SQLite.
* HTML e CSS para estrutura e apresentação.
* Biblioteca profissional para geração de documentos PDF.

A arquitetura deverá separar claramente:

1. Interface gráfica.
2. Regras de negócio.
3. Serviços e processamento.
4. Acesso ao banco de dados.
5. Armazenamento de arquivos.
6. Camada de integração futura.

Não colocar regras de negócio diretamente nos componentes visuais.
Criar uma estrutura modular, organizada e documentada.
Regras fundamentais da arquitetura

* O banco SQLite ficará armazenado localmente no computador.
* O sistema deverá funcionar sem internet.
* Os dados deverão permanecer disponíveis após fechar e reabrir o programa.
* Utilizar UUIDs para identificação interna dos registros.
* Não depender de identificadores sequenciais como única forma de identificação.
* Criar uma camada de acesso aos dados que permita futuramente substituir SQLite por PostgreSQL.
* Não utilizar comandos SQL específicos do SQLite espalhados por toda a aplicação.
* Criar serviços independentes para clientes, equipamentos, OS, produtos, serviços, caixa e financeiro.
* Preparar uma camada de API que possa ser reutilizada futuramente.
* Manter os arquivos e fotografias fora do banco de dados, armazenando no banco apenas seus caminhos e metadados.
* Criar mecanismo de migração e versionamento do banco de dados.
* Garantir integridade dos relacionamentos entre tabelas.

Preparação para sincronização futura
Mesmo sem sincronização na primeira versão:

* Cada registro deverá possuir UUID.
* Registrar data de criação e última atualização.
* Registrar usuário responsável pelas alterações.
* Prever controle de versão dos registros.
* Prever identificação de alterações e exclusões.
* Não apagar registros financeiros e históricos de maneira definitiva.
* Preparar estrutura para fila futura de sincronização.
* Prever tratamento de conflitos entre alterações locais e remotas.
* Separar os serviços de negócio da tecnologia de armazenamento.

Não implementar sincronização fictícia. Apenas preparar a arquitetura.
3. IDENTIDADE VISUAL E INTERFACE
Criar uma interface moderna, profissional e intuitiva.
A identidade visual deverá respeitar a marca Enova Informática.
Aparência

* Menu lateral grafite escuro.
* Verde original da Enova como cor de destaque.
* Área principal clara.
* Cartões brancos.
* Ícones modernos.
* Tipografia legível.
* Cantos levemente arredondados.
* Sombras discretas.
* Tabelas organizadas.
* Botões com identificação clara.
* Espaçamento consistente.

Não inventar uma nova identidade visual para a marca.
Se a logo original da Enova for fornecida, utilizá-la preservando seu formato e suas proporções.
Menu principal
Criar menu lateral com as seguintes opções:

1. Início / Dashboard.
2. Clientes.
3. Equipamentos.
4. Ordens de Serviço.
5. Serviços.
6. Produtos.
7. Estoque.
8. Laudos Técnicos.
9. Garantias.
10. Financeiro.
11. Caixa.
12. Relatórios.
13. Usuários.
14. Configurações.

O menu deverá permitir expansão e recolhimento.
Todas as telas deverão seguir o mesmo padrão visual.
4. TELA DE LOGIN E USUÁRIOS
Criar uma tela de login obrigatória.
Funcionalidades:

* Login por usuário ou e-mail.
* Senha.
* Mostrar e ocultar senha.
* Manter conectado.
* Recuperação de senha por procedimento administrativo.
* Bloqueio temporário após tentativas excessivas.
* Logout.
* Controle de sessão.
* Bloqueio automático por inatividade, com tempo configurável.

Criar usuários individuais.
Perfis:

* Administrador.
* Funcionário.

O administrador poderá:

* Cadastrar usuários.
* Editar usuários.
* Bloquear usuários.
* Redefinir senhas.
* Definir permissões.
* Consultar histórico de atividades.

Permitir configurar permissões por módulo e operação:

* Visualizar.
* Cadastrar.
* Editar.
* Excluir, quando permitido.
* Aprovar orçamento.
* Registrar pagamento.
* Abrir e fechar caixa.
* Consultar relatórios financeiros.

As permissões deverão ser verificadas também nas regras de negócio, não apenas escondendo botões na interface.
Armazenar senhas com hash seguro, nunca em texto puro.
5. DASHBOARD — TELA INICIAL
O Dashboard será o painel de controle da assistência técnica.
Não criar uma simples tela de boas-vindas.
Apresentar informações reais do banco de dados.
Cartões de Ordens de Serviço
Exibir:

* Total de OS abertas.
* Aguardando avaliação.
* Em avaliação.
* Aguardando aprovação.
* Serviço em andamento.
* Aguardando peça.
* Em testes.
* Serviço concluído.
* Cliente avisado.
* Pronta para retirada.
* Entregue.
* Cancelada.

Cada cartão deverá ter sua cor correspondente e ser clicável.
Ao clicar, abrir a listagem de OS já filtrada pelo status escolhido.
Indicadores financeiros

* Total recebido hoje.
* Total recebido no mês.
* Saldo do caixa atual.
* Pagamentos pendentes.
* Valores a receber.
* Despesas.
* Total de vendas de produtos.
* Total de serviços realizados.

Separar faturamento, recebimentos efetivos e valores pendentes.
Alertas

* OS paradas há muitos dias.
* Orçamentos aguardando aprovação.
* Equipamentos prontos aguardando retirada.
* Garantias próximas do vencimento.
* Produtos abaixo do estoque mínimo.

Indicadores operacionais

* OS recebidas hoje.
* OS concluídas no mês.
* OS entregues no mês.
* Tempo médio de conclusão.

Atalhos

* Nova OS.
* Novo cliente.
* Novo equipamento.
* Novo laudo.
* Registrar pagamento.

6. CLIENTES
Criar cadastro completo de clientes.
Campos:

* Nome completo ou razão social.
* Tipo: pessoa física ou jurídica.
* CPF ou CNPJ.
* Telefone.
* WhatsApp.
* E-mail.
* CEP.
* Endereço.
* Número.
* Complemento.
* Bairro.
* Cidade.
* Estado.
* Observações.

Funcionalidades:

* Preenchimento automático do endereço pelo CEP, quando houver internet.
* Possibilidade de preenchimento manual sem internet.
* Validação de CPF e CNPJ.
* Máscaras nos campos.
* Pesquisa por nome, documento e telefone.
* Verificação de possíveis duplicidades.
* Edição do cadastro.
* Histórico de atendimentos.
* Visualização dos equipamentos vinculados.
* Visualização das OS do cliente.

Um cliente poderá possuir vários equipamentos.
Não cadastrar novamente o cliente a cada nova OS.
7. EQUIPAMENTOS
Criar cadastro de equipamentos vinculado aos clientes.
Tipos:

* Notebook.
* Notebook Gamer.
* PC Office.
* PC Gamer.
* Console.
* Outros equipamentos.

Campos:

* Cliente proprietário.
* Tipo.
* Marca.
* Modelo.
* Número de série.
* TAG ou identificação.
* Processador.
* Memória RAM.
* Placa de vídeo.
* Armazenamento.
* Sistema operacional.
* Observações.

Os campos de configuração deverão se adaptar ao tipo de equipamento.
Permitir cadastrar vários equipamentos para o mesmo cliente.
Cada equipamento deverá possuir histórico de ordens de serviço, manutenções e garantias.
8. CADASTRO DE ENTRADA DO EQUIPAMENTO
Criar um fluxo organizado para abertura de atendimento.
Etapas:

1. Selecionar ou cadastrar cliente.
2. Selecionar ou cadastrar equipamento.
3. Registrar defeito relatado.
4. Realizar avaliação visual.
5. Registrar acessórios recebidos.
6. Fotografar o equipamento.
7. Confirmar abertura da OS.

Defeito relatado
Campo de texto livre para registrar exatamente o que o cliente informou.
Não confundir relato do cliente com diagnóstico técnico.
Avaliação visual e estado físico do equipamento
Criar uma seção com o título:
AVALIAÇÃO VISUAL E ESTADO FÍSICO DO EQUIPAMENTO
Estado geral:

* Excelente: sem danos aparentes.
* Bom: pequenas marcas de uso.
* Regular: desgaste visível.
* Ruim: danos físicos.
* Danificado: avarias significativas.

Criar checklist:

* Riscos.
* Trincas.
* Carcaça quebrada.
* Dobradiças danificadas.
* Tela danificada.
* Teclas danificadas.
* Parafusos ausentes.
* Conectores danificados.
* Oxidação.
* Sujeira.
* Sinais de líquido ou umidade.
* Outros.

Cada item poderá receber observação complementar.
Permitir registrar acessórios recebidos:

* Carregador.
* Fonte.
* Cabo de alimentação.
* Mouse.
* Bolsa.
* Outros.

Registrar somente o que foi efetivamente observado.
Não presumir defeitos ou danos.
9. FOTOGRAFIAS DOS EQUIPAMENTOS
Permitir anexar diversas fotografias ao cadastro do equipamento e à OS.
Funcionalidades:

* Selecionar fotografias do computador.
* Pré-visualizar imagens.
* Ampliar.
* Excluir.
* Substituir.
* Adicionar descrição.
* Organizar por categoria.

Categorias:

* Equipamento completo.
* Tampa e carcaça.
* Tela.
* Teclado.
* Base inferior.
* Conectores.
* Avarias.
* Outros.

Registrar:

* Data e horário.
* Usuário responsável.
* Descrição.
* Categoria.

Armazenar as fotografias em pastas organizadas.
Não armazenar imagens diretamente como grandes arquivos binários no SQLite.
Preparar a estrutura para que futuramente as fotografias possam ser sincronizadas com o aplicativo Android.
Criar relatório fotográfico em PDF.
10. ORDENS DE SERVIÇO
A Ordem de Serviço será o módulo central do sistema.
Criar numeração automática, sequencial e sem duplicidade.
Cada OS deverá possuir:

* Número.
* Data de entrada.
* Cliente.
* Equipamento.
* Defeito relatado.
* Avaliação visual.
* Acessórios recebidos.
* Fotografias.
* Diagnóstico técnico.
* Serviços.
* Produtos e peças.
* Orçamento.
* Pagamentos.
* Histórico.
* Laudo.
* Garantia.
* Data de conclusão.
* Data de entrega.

Status oficiais
Utilizar os seguintes status:

1. Aguardando avaliação.
2. Em avaliação.
3. Aguardando aprovação.
4. Serviço em andamento.
5. Aguardando peça.
6. Em testes.
7. Serviço concluído.
8. Cliente avisado.
9. Pronta para retirada.
10. Entregue.
11. Cancelada.

Cores oficiais dos status

* Aguardando avaliação: #64748B.
* Em avaliação: #2563EB.
* Aguardando aprovação: #D97706.
* Serviço em andamento: #7C3AED.
* Aguardando peça: #C2410C.
* Em testes: #0891B2.
* Serviço concluído: #0D9488.
* Cliente avisado: #16A34A.
* Pronta para retirada: #65A30D.
* Entregue: #166534.
* Cancelada: #DC2626.

Utilizar essas cores no Dashboard, listagens, detalhes, filtros e histórico.
Sempre apresentar o nome do status junto da cor.
Centralizar as cores em uma configuração única.
Histórico da OS
Registrar automaticamente:

* Mudança de status.
* Alterações de orçamento.
* Aprovações.
* Reprovações.
* Pagamentos.
* Estornos.
* Inclusão e remoção de serviços.
* Inclusão e remoção de produtos.
* Alterações de diagnóstico.
* Entrega do equipamento.

Registrar data, horário e usuário responsável.
Não permitir apagar o histórico.
Fluxo de atendimento
Entrada do equipamento → Aguardando avaliação → Em avaliação → Aguardando aprovação → Serviço em andamento → Aguardando peça, se necessário → Em testes → Serviço concluído → Cliente avisado → Pronta para retirada → Entregue.
Também permitir cancelamento com justificativa.
11. SERVIÇOS
Criar uma aba independente para cadastrar os serviços executados pela assistência técnica.
O usuário deverá cadastrar seus próprios serviços.
Campos:

* Nome do serviço.
* Categoria.
* Descrição.
* Preço padrão.
* Tempo estimado.
* Prazo de garantia.
* Observações.
* Ativo ou inativo.

Exemplos:

* Formatação.
* Instalação de SSD.
* Higienização de notebook.
* Manutenção preventiva.
* Reparo de placa-mãe.
* Instalação de sistema operacional.

Dentro da OS, permitir selecionar serviços cadastrados.
Permitir:

* Quantidade.
* Valor unitário.
* Desconto.
* Total.
* Observações.

Alterar o valor dentro da OS não poderá alterar o preço original do cadastro.
12. PRODUTOS
Criar aba independente para cadastro de produtos e componentes.
O usuário deverá cadastrar seus próprios produtos.
Campos:

* Nome.
* Categoria.
* Marca.
* Modelo.
* Especificações.
* Código interno.
* Código de barras opcional.
* Custo.
* Preço de venda.
* Estoque atual.
* Estoque mínimo.
* Fornecedor.
* Garantia.
* Fotografia.
* Ativo ou inativo.

Dentro da OS, permitir selecionar produtos cadastrados.
Permitir informar:

* Quantidade.
* Valor unitário.
* Desconto.
* Total.
* Instalação.
* Substituição.
* Adição de componente.
* Número de série, quando aplicável.

Alterações de preço dentro da OS não devem alterar o cadastro original.
Itens inativos deverão continuar aparecendo no histórico de OS antigas.
13. ORÇAMENTO, DESCONTOS E PAGAMENTOS
Criar uma área completa de orçamento dentro da OS.
O sistema deverá permitir informar se o cliente já realizou algum pagamento.
Composição do orçamento
Apresentar separadamente:

* Subtotal de serviços.
* Subtotal de produtos.
* Desconto nos serviços.
* Desconto nos produtos.
* Desconto geral.
* Total final.

Permitir descontos em reais ou porcentagem.
Pagamentos
Permitir registrar um ou vários pagamentos na mesma OS.
Cada pagamento deverá possuir:

* Valor.
* Data.
* Forma de pagamento.
* Observação.
* Funcionário responsável.

Formas de pagamento:

* Dinheiro.
* PIX.
* Cartão de crédito.
* Cartão de débito.
* Transferência bancária.
* Boleto.
* Outra forma cadastrável.

Permitir pagamentos parciais e combinações de formas de pagamento.
Resumo financeiro da OS
Exibir:

* Valor total.
* Total já pago.
* Saldo restante.
* Situação financeira.

Situações:

* Pendente.
* Parcial.
* Pago.
* Estornado.

Fórmula:
Saldo restante = Total final - Pagamentos válidos.
Não confundir aprovação do orçamento com pagamento.
Segurança financeira

* Não duplicar pagamentos.
* Não apagar pagamentos registrados.
* Cancelamentos deverão gerar estorno ou reversão auditável.
* Exigir justificativa para cancelamentos.
* Tratar pagamentos excedentes com confirmação e registro adequado de crédito ou adiantamento.
* Gerar comprovante de pagamento em PDF.

14. CAIXA INTEGRADO ÀS ORDENS DE SERVIÇO
Criar um módulo de caixa integrado automaticamente aos pagamentos das OS.
Abertura de caixa
Registrar:

* Valor inicial em dinheiro.
* Data e horário.
* Funcionário responsável.

Entradas automáticas
Quando um pagamento for registrado em uma OS, criar automaticamente uma movimentação de entrada no caixa.
Registrar:

* Número da OS.
* Cliente.
* Valor.
* Data e horário.
* Forma de pagamento.
* Usuário.
* Identificador do pagamento de origem.

Não exigir que o funcionário registre novamente a mesma entrada.
Implementar proteção contra duplicidade.
Entradas manuais
Permitir registrar recebimentos fora das OS.
Saídas
Permitir registrar:

* Despesas.
* Compras.
* Pagamentos de fornecedores.
* Retiradas.
* Sangrias.

Suprimentos
Permitir adicionar dinheiro ao caixa.
Formas de pagamento
Separar:

* Dinheiro.
* PIX.
* Cartão de crédito.
* Cartão de débito.
* Transferência.
* Boleto.
* Outras formas.

Não somar PIX e cartões ao dinheiro físico da gaveta.
Diferenciar valores recebidos de valores efetivamente disponíveis na conta bancária.
Fechamento
Exibir:

* Saldo inicial.
* Entradas.
* Saídas.
* Total por forma de pagamento.
* Dinheiro esperado.
* Dinheiro contado.
* Diferença.
* Justificativa.
* Saldo final.

Permitir gerar relatório PDF.
Manter histórico dos caixas abertos e fechados.
Somente administrador poderá reabrir caixa fechado, mediante registro de auditoria.
Se não existir caixa aberto, o sistema deverá alertar o funcionário e aplicar uma regra configurável, sem perder o registro do pagamento.
15. ESTOQUE
Criar controle de estoque integrado aos produtos e às OS.
Funcionalidades:

* Entrada de produtos.
* Saída de produtos.
* Ajustes.
* Estoque mínimo.
* Histórico de movimentações.
* Fornecedores.
* Custo médio, se implementado.
* Relatórios de estoque.

Atenção:
Adicionar um produto ao orçamento não significa que ele foi utilizado.
Não baixar estoque de orçamento não aprovado.
A baixa deverá ocorrer somente quando a peça for efetivamente utilizada ou quando a OS atingir o evento de confirmação definido nas configurações.
Cada movimentação deverá registrar data, quantidade, produto, motivo e usuário responsável.
Não apagar movimentações antigas.
16. FINANCEIRO
Criar módulo financeiro integrado ao caixa e às OS.
Apresentar:

* Receitas.
* Despesas.
* Valores a receber.
* Valores recebidos.
* Pagamentos pendentes.
* Compras.
* Fornecedores.
* Relatórios por período.
* Relatórios por categoria.
* Relatórios por forma de pagamento.

Não duplicar lançamentos financeiros.
O recebimento registrado na OS deverá ser a origem do lançamento correspondente.
Diferenciar faturamento, recebimento e disponibilidade financeira.
17. LAUDOS TÉCNICOS
Criar módulo independente para emissão de laudos técnicos.
Campos:

* Número do laudo.
* Cliente.
* Equipamento.
* Configuração.
* Defeito relatado.
* Diagnóstico.
* Testes realizados.
* Resultados.
* Componentes defeituosos.
* Recomendações.
* Fotografias.
* Parecer técnico.
* Técnico responsável.
* Data de emissão.

Permitir gerar laudos a partir de uma OS ou independentemente dela.
Gerar PDF profissional, com identificação da Enova Informática.
18. GARANTIAS
Criar módulo de controle de garantias.
Campos:

* Número da garantia.
* Cliente.
* Equipamento.
* OS de origem.
* Serviço ou produto.
* Data de início.
* Prazo.
* Data de vencimento.
* Termos.
* Observações.

Calcular vencimento automaticamente.
Prazos deverão ser configuráveis por serviço e produto.
Status:

* Vigente.
* Vencida.
* Em análise.
* Encerrada.

Permitir registrar solicitações de garantia, análises e pareceres.
Gerar comprovante em PDF.
19. DESINSTALADOR E CONTROLE DE USUÁRIOS
A área de usuários deverá permitir administrar contas e permissões.
Também manter registros de auditoria das operações relevantes.
Não permitir que funcionários removam registros financeiros ou alterem históricos sem autorização.
20. RELATÓRIOS
Criar relatórios profissionais e com filtros.
Relatórios de:

* Ordens de Serviço.
* Clientes.
* Equipamentos.
* Serviços executados.
* Produtos vendidos.
* Estoque.
* Caixa.
* Financeiro.
* Pagamentos.
* Despesas.
* Garantias.
* Laudos.
* Produtividade por funcionário.

Filtros por:

* Período.
* Cliente.
* Funcionário.
* Status.
* Forma de pagamento.
* Categoria.

Permitir exportação em PDF e, quando adequado, CSV ou Excel.
21. MIGRAÇÃO DO SHOFICINA
Atualmente utilizo o sistema SHOficina e possuo um backup que será fornecido posteriormente.
Criar um módulo específico para importar os dados do SHOficina.
O objetivo é migrar o máximo possível:

* Clientes.
* Equipamentos.
* Ordens de Serviço.
* Histórico.
* Orçamentos.
* Serviços.
* Produtos.
* Estoque.
* Movimentações.
* Financeiro.
* Laudos.
* Garantias.
* Fornecedores.
* Fotografias.
* Documentos.

A importação deverá depender da estrutura real do backup.
Não inventar dados ausentes.
Antes de importar:

1. Analisar o arquivo.
2. Identificar tabelas e relacionamentos.
3. Apresentar prévia dos dados.
4. Identificar possíveis duplicidades.
5. Informar registros que não poderão ser importados.
6. Solicitar confirmação.

Criar relatório da migração.
Preservar identificadores, datas, valores e histórico sempre que possível.
A importação deverá ser segura e não duplicar registros se for executada novamente.
Fazer backup antes de qualquer migração.
Não modificar o arquivo original do SHOficina.
22. BACKUP E RESTAURAÇÃO
Criar um módulo de segurança dos dados.
Funcionalidades:

* Backup manual.
* Backup automático.
* Agendamento.
* Escolha de pasta de destino.
* Backup do banco de dados.
* Backup das fotografias.
* Backup dos documentos.
* Restauração.
* Histórico de backups.
* Verificação de integridade.

O backup deverá conter tudo o que for necessário para restaurar o sistema em outro computador.
Criar opção de exportação completa dos dados.
Nunca realizar restauração sem confirmação e proteção dos dados existentes.
23. ARMAZENAMENTO LOCAL
Criar uma estrutura organizada de pastas.
Exemplo:
ENOVA/

* Database/
* Backups/
* Clientes/
* Equipamentos/
* OrdensServico/
* Fotografias/
* Laudos/
* Garantias/
* Relatorios/
* Documentos/

A localização deverá ser configurável.
Não armazenar arquivos importantes em diretórios temporários.
Criar mecanismos para localizar arquivos ausentes e informar problemas ao usuário.
Garantir que backup e restauração preservem os vínculos dos arquivos.
24. FUTURA INTEGRAÇÃO COM ANDROID E ONLINE
IMPORTANTE: NÃO IMPLEMENTAR AGORA.
Preparar o projeto para que, futuramente, seja possível:
Aplicativo Android

* Consultar clientes.
* Cadastrar clientes.
* Consultar equipamentos.
* Fotografar equipamentos.
* Abrir OS.
* Consultar status.
* Consultar orçamentos.
* Registrar informações de atendimento.
* Sincronizar dados.

Plataforma online

* Migrar SQLite para PostgreSQL.
* Criar API Node.js hospedada em servidor.
* Criar autenticação online.
* Permitir acesso por vários computadores.
* Sincronizar informações entre dispositivos.
* Sincronizar fotografias e documentos.
* Permitir acesso remoto.

A arquitetura atual não deverá dificultar essas futuras expansões.
Não criar dependência de uma hospedagem específica.
Não exigir ValueHost ou VPS na primeira versão.
25. REQUISITOS DE SEGURANÇA E CONFIABILIDADE

* Validar dados de entrada.
* Tratar erros adequadamente.
* Utilizar transações nas operações financeiras.
* Proteger senhas.
* Registrar auditoria.
* Evitar duplicidades.
* Evitar perda de dados.
* Implementar recuperação em caso de falha.
* Não apagar histórico financeiro.
* Proteger o banco contra operações incompletas.
* Garantir integridade dos relacionamentos.
* Criar testes automatizados para regras críticas.

O sistema deverá continuar funcionando corretamente após fechar e abrir o programa.
26. INSTALADOR WINDOWS
Criar instalador profissional para Windows 10 e Windows 11.
O instalador deverá:

* Instalar o programa.
* Criar atalhos.
* Aplicar ícone da Enova.
* Permitir desinstalação.
* Preservar os dados do usuário durante atualizações.
* Não apagar o banco de dados ao atualizar o programa.
* Permitir atualização de versão sem perda de informações.

Criar também um procedimento seguro de atualização.
A desinstalação do programa não deverá excluir automaticamente os dados da assistência técnica.
27. PLANO DE DESENVOLVIMENTO
Desenvolva o projeto por etapas, com entregas funcionais.
Não tente construir todo o sistema de uma só vez.
ETAPA 1 — Planejamento e arquitetura

* Estrutura de pastas.
* Configuração do Electron.
* React e TypeScript.
* SQLite.
* Modelagem do banco.
* Camada de serviços.
* Migrações.
* Login.
* Segurança.
* Backup inicial.

ETAPA 2 — Interface e Dashboard

* Layout principal.
* Menu lateral.
* Identidade visual.
* Tela inicial.
* Cartões por status.
* Indicadores.

ETAPA 3 — Clientes e equipamentos

* Cadastro.
* Edição.
* Pesquisa.
* Histórico.
* Avaliação visual.
* Fotografias.

ETAPA 4 — Ordens de Serviço

* Abertura.
* Numeração.
* Status.
* Histórico.
* Diagnóstico.
* Fluxo completo.

ETAPA 5 — Serviços e produtos

* Cadastro independente.
* Seleção dentro da OS.
* Quantidades.
* Valores.
* Descontos.

ETAPA 6 — Orçamentos e pagamentos

* Composição do orçamento.
* Aprovação.
* Pagamentos parciais.
* Formas de pagamento.
* Comprovantes.

ETAPA 7 — Caixa

* Abertura.
* Entradas automáticas.
* Entradas manuais.
* Saídas.
* Sangria.
* Suprimento.
* Fechamento.

ETAPA 8 — Estoque e financeiro

* Movimentações.
* Compras.
* Despesas.
* Receitas.
* Relatórios.

ETAPA 9 — Laudos e garantias

* Cadastro.
* Emissão.
* PDFs.
* Histórico.

ETAPA 10 — Relatórios e documentos

* OS.
* Orçamentos.
* Comprovantes.
* Laudos.
* Garantias.
* Relatórios gerenciais.

ETAPA 11 — Importação SHOficina
Executar quando o backup for fornecido e analisado.
ETAPA 12 — Testes e publicação

* Testes funcionais.
* Testes financeiros.
* Testes de integridade.
* Testes de backup.
* Testes de restauração.
* Testes de atualização.
* Instalador Windows.
* Documentação.

28. INSTRUÇÕES IMPORTANTES PARA O DESENVOLVIMENTO
Quero que você atue como arquiteto de software, desenvolvedor full-stack e especialista em sistemas de gestão para assistência técnica.
Não entregue somente telas demonstrativas.
Todas as funções deverão ser realmente implementadas e conectadas ao banco de dados.
Não utilizar dados fictícios no sistema final.
Não criar botões sem funcionalidade.
Não simular pagamentos, movimentações ou registros.
Não deixar funcionalidades importantes apenas como placeholders.
Antes de iniciar a programação, apresente:

1. Arquitetura completa.
2. Estrutura de pastas.
3. Modelagem inicial do banco de dados.
4. Relacionamentos entre as entidades.
5. Estratégia de backup.
6. Estratégia de futura migração para online.
7. Plano de desenvolvimento por etapas.

Aguarde minha aprovação do planejamento antes de iniciar a implementação.
Ao concluir cada etapa:

* Informar o que foi desenvolvido.
* Informar quais arquivos foram criados.
* Explicar como executar.
* Executar testes.
* Corrigir erros.
* Verificar se as funções anteriores continuam funcionando.

Não avançar para a próxima etapa enquanto a atual não estiver funcional e testada.
Se alguma decisão técnica comprometer a futura integração Android ou a migração online, explique o problema e apresente uma alternativa antes de implementá-la.
O resultado deverá ser um software profissional, confiável, organizado, rápido e adequado à rotina de uma assistência técnica de informática.
NOME OFICIAL: ENOVA — SISTEMA DE GESTÃO DE ASSISTÊNCIA TÉCNICA.
