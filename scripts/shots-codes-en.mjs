import puppeteer from 'puppeteer-core';
const BASE='http://127.0.0.1:3100';
async function login(email){const r=await fetch(`${BASE}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password:(process.env.SEED_PASSWORD ?? '')})});return /cms_session=([^;]+)/.exec(r.headers.get('set-cookie')??'')[1];}
const manager=await login('manager.maadi@demo.local');
const cashier=await login('cashier.maadi@demo.local');
const waiter=await login('waiter.maadi@demo.local');
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage']});
async function shot(session,path,file){const p=await b.newPage();await p.setViewport({width:1280,height:1000});await p.setCookie({name:'cms_lang',value:'en',domain:'127.0.0.1',path:'/'});await p.setCookie({name:'cms_session',value:session,domain:'127.0.0.1',path:'/'});await p.goto(`${BASE}${path}`,{waitUntil:'networkidle2',timeout:25000});await new Promise(r=>setTimeout(r,900));await p.screenshot({path:`/downloads/screens/${file}`});console.log('shot',file);await p.close();}
await shot(cashier,'/cashier','en-cashier-total-locked.png');
await shot(manager,'/admin/discount-codes','en-discount-codes.png');
await shot(waiter,'/waiter','en-waiter-grid.png');
await b.close();
