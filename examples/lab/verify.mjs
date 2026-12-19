import assert from 'node:assert/strict';
import { chromium } from 'playwright';

export async function verify(url, examples) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const pages = {};
    for (const role of ['owner','worker','neighbor','substitute']) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(5000);
      page.on('pageerror', error => console.error(error.message));
      pages[role] = page;
    }
    const { owner, worker, neighbor, substitute } = pages;
    for (const item of examples) {
      console.log('Checking',item.table);
      const path = '/'+item.table;
      for (const [role,page] of Object.entries(pages)) {
        await page.goto(url+'?table='+item.table+'&role='+role);
        await page.locator('output').filter({hasText:'GET '+path+' → 200'}).waitFor();
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      }
      const sample = page => page.locator('article').filter({hasText:item.sample});
      await sample(owner).waitFor();
      assert.match(await sample(owner).innerText(),/Personal reminder/);
      assert.doesNotMatch(await sample(worker).innerText(),/Personal reminder/);
      const id = await sample(owner).getAttribute('data-id');
      // Send forbidden actions from the browser too. Hidden controls prove nothing.
      async function probe(page, method, body, target = id) {
        return page.evaluate(async ({path,method,body,target})=>{
          const { users } = await (await fetch('./session')).json();
          const role = new URLSearchParams(location.search).get('role');
          const response = await fetch(path+'/'+target,{
            method,headers:{Authorization:'Bearer '+users[role].token,'Content-Type':'application/json'},
            body:JSON.stringify(body),
          });
          return { status:response.status, json:await response.json() };
        },{path,method,body,target});
      }
      for (const page of [neighbor,substitute]) {
        assert.equal(await page.locator('article').count(),0);
        assert.equal((await probe(page,'GET')).status,404);
      }
      assert.equal((await probe(neighbor,'PATCH',{detail:'wrong owner'})).status,404);
      assert.equal((await probe(neighbor,'DELETE')).status,404);
      assert.equal((await probe(substitute,'PATCH',{stage:item.final})).status,404);
      const view = await probe(worker,'GET');
      assert.equal(view.status,200);
      assert.equal(view.json.data.private_note ?? null,null);
      assert.equal((await probe(worker,'PATCH',{stage:'Invalid'})).status,422);

      const draft = owner.locator('article').filter({hasText:'Extra'});
      await owner.getByLabel(item.field,{exact:true}).fill('Extra');
      await owner.getByRole('button',{name:'Create'}).click();
      await draft.waitFor();
      const extraId = await draft.getAttribute('data-id');
      owner.once('dialog', dialog=>dialog.accept('Extra edited'));
      await draft.getByText('Edit',{exact:true}).click();
      await draft.filter({hasText:'Extra edited'}).waitFor();
      await owner.reload();
      await draft.filter({hasText:'Extra edited'}).waitFor();
      await draft.getByText('Delete').click();
      await draft.waitFor({state:'detached'});
      assert.equal((await probe(owner,'GET',undefined,extraId)).status,404);

      await sample(worker).getByRole('button',{name:item.final}).click();
      await sample(worker).locator('small').filter({hasText:item.final}).waitFor();
      await owner.reload();
      await sample(owner).filter({hasText:item.final}).waitFor();
      assert.equal((await probe(owner,'DELETE')).status,404);
      assert.equal((await probe(owner,'PATCH',{detail:'late edit'})).status,404);
      assert.equal((await probe(worker,'PATCH',{stage:item.final})).status,404);
      assert.equal((await probe(owner,'GET')).json.data.detail,item.sample);
      console.log(JSON.stringify({example:item.table, result:'pass'}));
    }
  } finally {
    await browser.close();
  }
}
