const assert = require('node:assert/strict');
const os = require('node:os');
const test = require('node:test');

const { sanitizeId, sessionKey, parseSessionKey, isWritableDir, maxReconnectAttempts } = require('../src/util');
const { resolveRecipient } = require('../src/sessions');

test('sanitizeId aceita identificadores válidos', () => {
  for (const id of ['default', 'mesa-ana', 'cliente.01', 'a_b-1', 'ABC123']) {
    assert.equal(sanitizeId(id, 'id'), id);
  }
});

test('sanitizeId rejeita path traversal e caracteres inválidos', () => {
  for (const bad of ['../../etc', 'a/b', 'a\\b', '..', '.', '', 'a b', 'a;b', 'x'.repeat(65), 'a\nb']) {
    assert.throws(() => sanitizeId(bad, 'id'), /id|inválido|obrigatório/i);
  }
});

test('chave de sessão isola clientes diferentes para a mesma estação', () => {
  const a = sessionKey('clienteA', 'mesa-ana');
  const b = sessionKey('clienteB', 'mesa-ana');
  assert.notEqual(a, b);
  assert.deepEqual(parseSessionKey(a), { clientId: 'clienteA', stationId: 'mesa-ana' });
  assert.deepEqual(parseSessionKey(b), { clientId: 'clienteB', stationId: 'mesa-ana' });
});

test('parseSessionKey trata a chave legada sem separador', () => {
  assert.deepEqual(parseSessionKey('mesa-ana'), { clientId: 'default', stationId: 'mesa-ana' });
});

test('maxReconnectAttempts usa o padrão 5 e respeita a variável de ambiente', () => {
  delete process.env.BAILEYS_MAX_RECONNECT;
  assert.equal(maxReconnectAttempts(), 5);
  process.env.BAILEYS_MAX_RECONNECT = '3';
  assert.equal(maxReconnectAttempts(), 3);
  process.env.BAILEYS_MAX_RECONNECT = 'invalido';
  assert.equal(maxReconnectAttempts(), 5);
  delete process.env.BAILEYS_MAX_RECONNECT;
});

test('isWritableDir reconhece um diretório gravável', () => {
  assert.equal(isWritableDir(os.tmpdir()), true);
  assert.equal(isWritableDir('\u0000inexistente'), false);
});

test('resolve número não salvo para o JID canônico do WhatsApp', async () => {
  let queried;
  const jid = await resolveRecipient({
    async onWhatsApp(number) {
      queried = number;
      return [{ jid: '5511999999999@s.whatsapp.net', exists: true }];
    }
  }, '5511999999999@s.whatsapp.net');
  assert.equal(queried, '5511999999999');
  assert.equal(jid, '5511999999999@s.whatsapp.net');
});

test('não tenta converter conversas LID ou grupo em telefone', async () => {
  const jid = '12345-67890@g.us';
  const result = await resolveRecipient({ onWhatsApp() { throw new Error('não deveria consultar') } }, jid);
  assert.equal(result, jid);
});

test('recusa números que não existem no WhatsApp com erro explícito', async () => {
  await assert.rejects(
    resolveRecipient({ async onWhatsApp() { return [{ jid: null, exists: false }] } }, '5511999999999'),
    /não foi encontrado/
  );
});
