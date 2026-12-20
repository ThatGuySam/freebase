import { randomUUID } from 'node:crypto';
import { catalog, recipe } from './catalog.mjs';

import {challengeRecipe} from './challenges.mjs';
export async function seed(url, admin, examples = catalog) {
  async function post(path, body, token) {
    const response = await fetch(url + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok)
      throw Error(path + ' ' + response.status + ' ' + result.error?.message);
    return result.data;
  }
  const { access_token: root } = await post('/system/login', admin);
  const setup = (name, body) => post('/system/' + name, body, root);
  const users = {};
  for (const name of ['owner', 'worker', 'neighbor', 'substitute']) {
    const credentials = { email: name + '@example.test', password: randomUUID() };
    const { id } = await setup('users', credentials);
    const { access_token: token } = await post('/system/login', credentials);
    users[name] = { id, token };
  }
  const recipes = examples.map((item) => item.kind ? challengeRecipe(item) : recipe(item, users.worker.id));
  for (const { schema } of recipes) await setup('schema/tables', schema);
  for (const [name, actors] of [
    ['customers', ['owner', 'neighbor']],
    ['staff', ['worker', 'substitute']],
  ]) {
    const policy = await setup('policies', {
      name,
      rules: recipes.flatMap((r) => r[name]),
    });
    for (const actor of actors)
      await setup('user_policies', { user_id: users[actor].id, policy_id: policy.id });
  }
  for (const item of examples.filter(x=>!x.kind)) {
    await post(
      '/' + item.table,
      {
        owner_id: users.owner.id,
        worker_id: users.worker.id,
        detail: item.sample,
        private_note: 'Personal reminder',
      },
      users.owner.token,
    );
  }
  return { users, examples, recipes };
}
