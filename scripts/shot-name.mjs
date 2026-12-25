import puppeteer from 'puppeteer-core';
const BASE='http://127.0.0.1:3100';
const browser = await puppeteer.launch({ executablePath:'/usr/bin/google-chrome', headless:'new', args:['--no-sandbox','--disable-dev-shm-usage']});
for (const locale of ['ar','en']) {
  const page = await browser.newPage();
  await page.setViewport({width:1280,height:900});
  await page.setCookie({name:'cms_lang',value:locale,domain:'127.0.0.1',path:'/'});
  await page.goto(`${BASE}/login`,{waitUntil:'networkidle2',timeout:25000});
  await new Promise(r=>setTimeout(r,800));
  await page.screenshot({path:`/downloads/screens/${locale}-login-name.png`});
  console.log('shot',locale, await page.title());
  await page.close();
}
await browser.close();
