import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choisirWebhooks } from '../src/notify.js';

const env = {
  discordWebhook: 'unique',
  discordWebhooks: { urgent: 'u', fort: 'f', normal: 'n', favoris: 'fav' },
};

test('tri par pourcentage de remise', () => {
  assert.deepEqual(choisirWebhooks(env, { remise: 92 }), ['u']);
  assert.deepEqual(choisirWebhooks(env, { remise: 85 }), ['u']);
  assert.deepEqual(choisirWebhooks(env, { remise: 84 }), ['f']);
  assert.deepEqual(choisirWebhooks(env, { remise: 70 }), ['f']);
  assert.deepEqual(choisirWebhooks(env, { remise: 69 }), ['n']);
  assert.deepEqual(choisirWebhooks(env, { remise: 50 }), ['n']);
});

test('un favori part aussi dans le salon favoris', () => {
  assert.deepEqual(choisirWebhooks(env, { remise: 55, favori: true }), ['n', 'fav']);
});

test('repli sur le webhook unique sans webhooks de salon', () => {
  const simple = { discordWebhook: 'unique', discordWebhooks: {} };
  assert.deepEqual(choisirWebhooks(simple, { remise: 90 }), ['unique']);
  assert.deepEqual(choisirWebhooks({ discordWebhook: '', discordWebhooks: {} }, { remise: 90 }), []);
});
