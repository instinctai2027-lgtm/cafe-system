const BASE='http://localhost:3100';
const login=async(e)=>{const r=await fetch(BASE+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:e,password:'CafeDemo12345'})});return r.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');};
const c=await login('cashier.maadi@demo.local');
const r=await fetch(BASE+'/api/shifts',{method:'POST',headers:{'content-type':'application/json',cookie:c},body:JSON.stringify({branchId:'00000000-0000-4000-8000-000000000010',openingFloatMinor:50000})});
console.log('open', r.status, (await r.text()).slice(0,300));
const g=await fetch(BASE+'/api/shifts?branchId=00000000-0000-4000-8000-000000000010',{headers:{cookie:c}});
console.log('get', g.status, (await g.text()).slice(0,300));
