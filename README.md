# Império Digital Farm · Backend WhatsApp

Backend para receber eventos da WhatsApp Cloud API, validá-los, deduplicá-los e enviar mensagens por números oficiais associados a estações.

## Antes do deploy

1. No Meta Developers, abra o app já criado e adicione o produto **WhatsApp**.
2. Crie um token de System User com as permissões necessárias e registre cada número comercial na sua WABA.
3. Crie um banco Redis com API REST. Ele é obrigatório em produção para impedir duplicação de webhooks e reter o histórico.
4. No Vercel, copie as chaves de `.env.example` para **Project Settings → Environment Variables**. Nunca publique `.env`. O backend aceita `DASHBOARD_API_KEY` (preferencial) ou `CHAVE_API_DO_PAINEL` para compatibilidade com a variável já cadastrada.
5. Faça o deploy. Use `https://SEU-DOMINIO/api/webhook` como Callback URL no painel da Meta e informe o mesmo `WHATSAPP_VERIFY_TOKEN`.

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

Exemplo de envio:

```bash
curl -X POST https://SEU-DOMINIO/api/messages \
  -H "Authorization: Bearer SUA_DASHBOARD_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"phoneNumberId":"ID_DO_NUMERO","to":"5511999999999","text":"Olá!"}'
```

O backend não coleta senhas de clientes e não automatiza logins ou verificações. O jogo deve consultar `GET /api/messages` com credenciais de servidor, nunca expor tokens no navegador.
