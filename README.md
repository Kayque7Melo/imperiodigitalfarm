# Império Digital Farm · Backend WhatsApp

Backend para receber eventos da WhatsApp Cloud API, validá-los, deduplicá-los e enviar mensagens por números oficiais associados a estações.

## Antes do deploy

1. No Meta Developers, abra o app já criado e adicione o produto **WhatsApp**.
2. Crie um token de System User com as permissões necessárias e registre cada número comercial na sua WABA.
3. Crie um banco Redis com API REST. Ele é obrigatório em produção para impedir duplicação de webhooks e reter o histórico.
4. No Vercel, copie as chaves de `.env.example` para **Project Settings → Environment Variables**. Nunca publique `.env`. O backend aceita `DASHBOARD_API_KEY` (preferencial) ou `CHAVE_API_DO_PAINEL` para compatibilidade com a variável já cadastrada.
5. Preencha `META_APP_ID`, `META_EMBEDDED_SIGNUP_CONFIG_ID` e `APP_BASE_URL`. Em **Facebook Login for Business**, inclua exatamente `https://SEU-DOMINIO/onboarding.html` nas URIs de redirecionamento OAuth válidas e `https://SEU-DOMINIO` nos domínios permitidos do SDK JavaScript.
6. Faça o deploy. Use `https://SEU-DOMINIO/api/webhook` como Callback URL no painel da Meta e informe o mesmo `WHATSAPP_VERIFY_TOKEN`. Assine o campo `messages`.

## Conexão oficial por estação (Embedded Signup)

1. Um operador autenticado pelo backend chama `POST /api/onboarding` com `Authorization: Bearer DASHBOARD_API_KEY` e `{"action":"start","stationId":"mesa-ana","agent":"Ana"}`.
2. Abra a `launchUrl` devolvida. Ela apresenta o fluxo hospedado da Meta, recebe somente o código OAuth curto e os IDs da WABA/número retornados pela Meta.
3. O servidor troca o código usando o segredo do app, inscreve o webhook na WABA e persiste apenas o vínculo `estação → funcionário → WABA → phoneNumberId` no Redis. O token temporário não é devolvido nem gravado.

Esse fluxo conecta números à WhatsApp Cloud API oficial. O token temporário não é devolvido ao navegador nem persistido pelo aplicativo.

## Central WhatsApp com Baileys (opcional)

O repositório também inclui uma Central WhatsApp baseada em Baileys, servida por `central.html` e pelo serviço independente em `baileys-server/`. Esse modo conecta uma sessão do WhatsApp Web por QR Code ou código de pareamento e exige um servidor Node separado; ele não roda nas funções serverless da Vercel. Configure `BAILEYS_SERVER_URL`, `BAILEYS_SERVER_SECRET` e, se necessário, `BAILEYS_CLIENT_ID` no backend da Vercel. No serviço, configure o mesmo segredo e `DATABASE_URL` para persistência durável das sessões. Consulte `baileys-server/README.md` para implantação.

As sessões Baileys usam credenciais do WhatsApp Web e são independentes dos vínculos oficiais Cloud API criados pelo Embedded Signup. Escolha o modo adequado à sua integração e às regras aplicáveis da plataforma.

## Endpoints

| Endpoint | Uso |
| --- | --- |
| `GET /api/health` | Confere se o serviço está de pé e se Redis está configurado. |
| `GET /api/webhook` | Validação inicial feita pela Meta. |
| `POST /api/webhook` | Recebe mensagens oficiais da Meta com assinatura HMAC. |
| `GET /api/messages` | Retorna o histórico. Exige `Authorization: Bearer DASHBOARD_API_KEY`. |
| `POST /api/messages` | Envia texto pela Cloud API. Exige a mesma autorização. |
| `GET /api/dashboard` | Métricas agregadas de mensagens e ranking de operações. Exige autorização. |
| `POST /api/operations` | Registra uma operação concluída por um sistema confiável; não deve ser chamado pelo navegador. |
| `GET /api/onboarding?action=config` | Entrega apenas App ID/configuração pública do Embedded Signup. |
| `POST /api/onboarding` | Inicia (protegido) ou conclui (estado temporário único) o onboarding oficial. |

Exemplo de envio:

```bash
curl -X POST https://SEU-DOMINIO/api/messages \
  -H "Authorization: Bearer SUA_DASHBOARD_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"stationId":"mesa-ana","to":"5511999999999","text":"Olá!"}'
```

O backend não coleta senhas de clientes nem automatiza verificações. Clientes devem consultar `GET /api/messages` com credenciais de servidor; não exponha tokens de integração no navegador.
